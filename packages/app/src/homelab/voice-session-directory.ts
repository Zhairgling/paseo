import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { buildPinnedSessionKey, usePinnedSessionsStore } from "@/stores/pinned-sessions-store";
import { useSessionStore } from "@/stores/session-store";
import { generateMessageId } from "@/types/stream";
import { getAppUiSnapshot } from "./app-control-bridge";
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

async function loadVoiceSessionCandidates(): Promise<VoiceSessionCandidate[]> {
  const known = listVoiceSessionCandidates();
  if (known.length > 0) return known;
  await reloadAllDirectories();
  return listVoiceSessionCandidates();
}

export async function resolveSpokenSession(query: string): Promise<VoiceSessionResolution> {
  const snap = getAppUiSnapshot();
  const context = {
    activeAgentId: snap.activeAgentId,
    activeServerId: snap.activeServerId,
  };
  const first = resolveVoiceSession(query, await loadVoiceSessionCandidates(), context);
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
