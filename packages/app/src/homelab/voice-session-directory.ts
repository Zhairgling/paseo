import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { buildPinnedSessionKey, usePinnedSessionsStore } from "@/stores/pinned-sessions-store";
import { useSessionStore } from "@/stores/session-store";
import { generateMessageId } from "@/types/stream";
import { getAppUiSnapshot } from "./app-control-bridge";
import { lastAgentTurnText } from "./spoken-text";
import {
  resolveVoiceSession,
  type VoiceSessionCandidate,
  type VoiceSessionResolution,
} from "./voice-session-resolver";

/**
 * Every session the app knows, on every host: archived and background ones excluded. Closed
 * sessions stay in (03/12: « session satellite » answered « aucune session » because the Satellites
 * sessions were closed; the sidebar lists them and opening one resumes it).
 */
export function listVoiceSessionCandidates(): VoiceSessionCandidate[] {
  const pinned = new Set(usePinnedSessionsStore.getState().pinnedKeys);
  const out: VoiceSessionCandidate[] = [];
  for (const [serverId, session] of Object.entries(useSessionStore.getState().sessions)) {
    if (!session) continue;
    for (const agent of session.agents.values()) {
      if (agent.archivedAt || agent.background) continue;
      const workspace = agent.workspaceId ? session.workspaces.get(agent.workspaceId) : undefined;
      out.push({
        serverId,
        id: agent.id,
        title: agent.title,
        cwd: agent.cwd,
        workspaceName: workspace?.projectDisplayName ?? workspace?.name ?? null,
        status: agent.status,
        pinned: pinned.has(buildPinnedSessionKey(serverId, agent.id)),
        isSubagent: Boolean(agent.parentAgentId),
        lastActivityAt: agent.lastActivityAt?.getTime?.() ?? null,
        awaitingUser: agent.pendingPermissions.length > 0 || agent.attentionReason === "permission",
      });
    }
  }
  return out;
}

const DIRECTORY_DEMAND_HOLD_MS = 60_000;

/**
 * The session directory only syncs while something demands it (sidebar, session list): a bare
 * refreshDirectories() is a no-op without demand (29/11 on the phone, from the Team screen only
 * 2 of 7 sessions were known). Take a demand, refresh, and keep it a minute for follow-ups.
 */
async function reloadAllDirectories(): Promise<void> {
  const runtime = getHostRuntimeStore();
  await Promise.all(
    runtime.getHosts().map(async (host) => {
      const release = runtime.acquireDirectoryDemand(host.serverId);
      setTimeout(release, DIRECTORY_DEMAND_HOLD_MS);
      await runtime.refreshDirectories(host.serverId).catch(() => null);
    }),
  );
}

const FRESH_RELOAD_CAP_MS = 1500;

/**
 * The store keeps the last status it saw: a session that started or closed since can be stale (04/12 :
 * « sessions en cours » listed closed pinned ones and missed the running « Batterie »). Reload every
 * directory first, but never wait more than 1,5 s : a slow host answers from what is known.
 */
export async function freshVoiceSessionCandidates(): Promise<VoiceSessionCandidate[]> {
  await Promise.race([
    reloadAllDirectories(),
    new Promise((resolve) => setTimeout(resolve, FRESH_RELOAD_CAP_MS)),
  ]);
  return listVoiceSessionCandidates();
}

export async function resolveSpokenSession(query: string): Promise<VoiceSessionResolution> {
  const snap = getAppUiSnapshot();
  const context = {
    activeAgentId: snap.activeAgentId,
    activeServerId: snap.activeServerId,
  };
  const first = resolveVoiceSession(query, await freshVoiceSessionCandidates(), context);
  if (first.kind !== "none") return first;
  // The store may hold only the sessions of the screens opened so far (29/11 on the phone:
  // « montre » not found while only « echo ui » was loaded): reload every directory and retry.
  await reloadAllDirectories();
  return resolveVoiceSession(query, listVoiceSessionCandidates(), context);
}

/** The session on screen, if the app shows one. */
export function getDisplayedVoiceSession(): VoiceSessionCandidate | null {
  const snap = getAppUiSnapshot();
  if (!snap.activeAgentId) return null;
  return (
    listVoiceSessionCandidates().find(
      (c) =>
        c.id === snap.activeAgentId && (!snap.activeServerId || c.serverId === snap.activeServerId),
    ) ?? null
  );
}

function requireClient(serverId: string) {
  const client = getHostRuntimeStore().getClient(serverId);
  if (!client) throw new Error("Hôte de la session non connecté");
  return client;
}

/** Sends to this agent only. A running turn is steered (the host replaces it if it cannot). */
export async function sendToVoiceSession(
  session: VoiceSessionCandidate,
  text: string,
): Promise<void> {
  await requireClient(session.serverId).sendAgentMessage(session.id, text, {
    messageId: generateMessageId(),
    activeTurnBehavior: "steer",
  });
}

export async function interruptVoiceSession(session: VoiceSessionCandidate): Promise<void> {
  await requireClient(session.serverId).cancelAgent(session.id);
}

const LAST_MESSAGE_TAIL_ITEMS = 40;
const LAST_MESSAGE_TIMEOUT_MS = 5_000;

/**
 * What a session's agent last wrote (everything since Julien's last message), whether or not the
 * session is on screen. The store only holds the timelines of screens opened so far, so the
 * daemon is asked for the tail of the timeline (read only: unlike runtime.fetchAgentTimeline it
 * does not touch the stores); the store is the fallback when the host does not answer.
 * null when the session has no agent message yet.
 */
export async function getLastAgentMessage(session: VoiceSessionCandidate): Promise<string | null> {
  const client = getHostRuntimeStore().getClient(session.serverId);
  if (client) {
    try {
      const page = await client.fetchAgentTimeline(session.id, {
        direction: "tail",
        limit: LAST_MESSAGE_TAIL_ITEMS,
        projection: "projected",
        timeout: LAST_MESSAGE_TIMEOUT_MS,
      });
      const text = lastAgentTurnText(page.entries.map((entry) => entry.item));
      if (text) return text;
    } catch {
      // fall back on what the app already holds
    }
  }
  const stored = useSessionStore.getState().sessions[session.serverId];
  const items = [
    ...(stored?.agentStreamTail.get(session.id) ?? []),
    ...(stored?.agentStreamHead.get(session.id) ?? []),
  ].map((item) => ({
    type: item.kind,
    text: "text" in item ? item.text : undefined,
  }));
  return lastAgentTurnText(items);
}
