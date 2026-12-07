import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";
import { useActiveSessionAgentId } from "@/hooks/use-active-session-agent-id";
import { homelabFetchJson, resolveHomelabDaemonTarget } from "@/homelab/api";
import {
  formatFinishedAgentNotification,
  formatPermissionAgentNotification,
} from "@/homelab/agent-notification-format";
import {
  buildAttentionDedupeKey,
  getCombinedAgentStreamItems,
  shouldDeliverLocalPermissionNotification,
  shouldDeliverLocalTurnNotification,
} from "@/homelab/agent-notification-policy";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { useSessionStore, type Agent, type SessionState } from "@/stores/session-store";
import type { StreamItem } from "@/types/stream";
import type { AgentPermissionRequest } from "@getpaseo/protocol/agent-types";
import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";
import { HOMELAB_AGENT_PING_PLUGIN_ID } from "@getpaseo/protocol/notification-preferences";

const PERMISSION_CATEGORY_ID = "paseo_permission";
const REPLY_CATEGORY_ID = "paseo_reply";
const ACTION_ALLOW = "paseo_permit_allow";
const ACTION_DENY = "paseo_permit_deny";
const ACTION_REPLY = "paseo_quick_reply";
const ANDROID_CHANNEL_ID = "ajucode_agents";

interface AgentNotifData {
  serverId?: unknown;
  agentId?: unknown;
  requestId?: unknown;
}

async function setupInteractiveCategories(): Promise<void> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: "Activité des agents",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 100, 180],
    });
  }
  await Notifications.setNotificationCategoryAsync(PERMISSION_CATEGORY_ID, [
    {
      identifier: ACTION_ALLOW,
      buttonTitle: "Autoriser",
      options: { opensAppToForeground: false },
    },
    {
      identifier: ACTION_DENY,
      buttonTitle: "Refuser",
      options: { opensAppToForeground: false, isDestructive: true },
    },
  ]);
  await Notifications.setNotificationCategoryAsync(REPLY_CATEGORY_ID, [
    {
      identifier: ACTION_REPLY,
      buttonTitle: "Répondre",
      textInput: {
        submitButtonTitle: "Envoyer",
        placeholder: "Réponse rapide…",
      },
      options: { opensAppToForeground: false },
    },
  ]);
}

async function sendPermissionDecision(
  serverId: string,
  agentId: string,
  requestId: string,
  decision: "allow" | "deny",
): Promise<void> {
  const client = getHostRuntimeStore().getClient(serverId);
  if (client) {
    try {
      await client.respondToPermission(agentId, requestId, { behavior: decision });
      return;
    } catch {
      // Fallback to Homelab HTTP endpoint below.
    }
  }
  const hosts = getHostRuntimeStore().getHosts();
  const target = resolveHomelabDaemonTarget(hosts);
  await homelabFetchJson(target, "/api/homelab/permit", {
    method: "POST",
    body: { agentId, requestId, decision },
  });
}

async function sendQuickReply(serverId: string, agentId: string, text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  const client = getHostRuntimeStore().getClient(serverId);
  if (client) {
    try {
      await client.sendMessage(agentId, trimmed);
      return;
    } catch {
      // Fallback to Homelab HTTP endpoint below.
    }
  }
  const target = resolveHomelabDaemonTarget(getHostRuntimeStore().getHosts());
  await homelabFetchJson(target, "/api/homelab/send", {
    method: "POST",
    body: { agentId, prompt: trimmed },
  });
}

function findLatestAssistantText(items: readonly StreamItem[] | undefined): string | null {
  if (!items || items.length === 0) return null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.kind === "assistant_message" && item.text.trim()) {
      return item.text;
    }
  }
  return null;
}

function scheduleAgentNotification(input: {
  identifier: string;
  title: string;
  subtitle: string;
  body: string;
  color: string;
  data: Record<string, string>;
  categoryIdentifier?: string;
}): void {
  void Notifications.scheduleNotificationAsync({
    identifier: input.identifier,
    content: {
      title: input.title,
      subtitle: input.subtitle,
      body: input.body,
      color: input.color,
      categoryIdentifier: input.categoryIdentifier,
      sound: "default",
      data: input.data,
    },
    trigger: Platform.OS === "android" ? { channelId: ANDROID_CHANNEL_ID } : null,
  }).catch(() => {});
}

function notifyPermissionRequest(
  session: SessionState,
  agent: Agent,
  perm: AgentPermissionRequest,
  meta: { serverId: string; workspaceId: string },
): void {
  const formatted = formatPermissionAgentNotification({
    agent,
    workspaces: session.workspaces,
    permission: perm,
  });
  scheduleAgentNotification({
    identifier: `${formatted.tone}:${meta.serverId}:${agent.id}:${perm.id}`,
    title: formatted.title,
    subtitle: formatted.subtitle,
    body: formatted.body,
    color: formatted.color,
    categoryIdentifier: formatted.tone === "question" ? undefined : PERMISSION_CATEGORY_ID,
    data: {
      kind: "agent",
      serverId: meta.serverId,
      workspaceId: meta.workspaceId,
      agentId: agent.id,
      requestId: perm.id,
    },
  });
}

const lastTurnNotificationIds = new Map<string, string>();

function notifyFinishedTurn(
  session: SessionState,
  agent: Agent,
  workspaceId: string,
  serverId: string,
): void {
  const items = getCombinedAgentStreamItems(session, agent.id);
  const rawAssistant = findLatestAssistantText(items);
  const formatted = formatFinishedAgentNotification({
    agent,
    workspaces: session.workspaces,
    assistantMessage: rawAssistant,
  });
  const agentKey = `${serverId}:${agent.id}`;
  const previousId = lastTurnNotificationIds.get(agentKey);
  if (previousId) {
    void Notifications.dismissNotificationAsync(previousId).catch(() => {});
  }
  const turnStamp = agent.attentionTimestamp?.getTime() ?? Date.now();
  const identifier = `done:${serverId}:${agent.id}:${turnStamp}`;
  lastTurnNotificationIds.set(agentKey, identifier);

  scheduleAgentNotification({
    identifier,
    title: formatted.title,
    subtitle: formatted.subtitle,
    body: formatted.body,
    color: formatted.color,
    categoryIdentifier: REPLY_CATEGORY_ID,
    data: {
      kind: "agent",
      serverId,
      workspaceId,
      agentId: agent.id,
    },
  });
}

type PluginNotificationPayload = Extract<
  SessionOutboundMessage,
  { type: "plugin.notification" }
>["payload"];

/**
 * The fork has no remote push, so plugin notifications are shown locally. Homelab agent pings
 * (`POST /api/homelab/notify`) always show, with the inline reply going back to the agent.
 */
export function notifyPluginNotification(
  serverId: string,
  payload: PluginNotificationPayload,
): void {
  const isAgentPing = payload.pluginId === HOMELAB_AGENT_PING_PLUGIN_ID;
  if (!isAgentPing && !payload.shouldNotify) return;

  const agentId = typeof payload.data?.agentId === "string" ? payload.data.agentId : "";
  const agent = agentId
    ? useSessionStore.getState().sessions[serverId]?.agents.get(agentId)
    : undefined;
  const data: Record<string, string> = agentId
    ? {
        kind: "agent",
        serverId,
        agentId,
        ...(agent?.workspaceId ? { workspaceId: agent.workspaceId } : {}),
      }
    : {
        kind: "plugin",
        serverId,
        pluginId: payload.pluginId,
        notificationId: payload.notificationId,
      };

  scheduleAgentNotification({
    identifier: `plugin:${payload.notificationId}`,
    title: payload.title,
    subtitle: agent?.title?.trim() ?? "",
    body: payload.body,
    color: "#E8A85A",
    categoryIdentifier: agentId ? REPLY_CATEGORY_ID : undefined,
    data,
  });
}

function inspectAgentTransitions(
  serverId: string,
  session: SessionState,
  agent: Agent,
  ctx: {
    seeded: boolean;
    seenPerms: ReadonlySet<string>;
    seenAttentionKeys: ReadonlyMap<string, string>;
    runningKeys: ReadonlySet<string>;
    viewingSameForeground: boolean;
    nextRunning: Set<string>;
    nextPerms: Set<string>;
    nextAttentionKeys: Map<string, string>;
  },
): void {
  const agentKey = `${serverId}:${agent.id}`;
  const isRunning = agent.status === "running" || agent.turn?.phase === "open";
  if (isRunning) ctx.nextRunning.add(agentKey);

  const dedupeKey = agent.requiresAttention ? buildAttentionDedupeKey(agent) : null;
  if (dedupeKey) {
    ctx.nextAttentionKeys.set(agentKey, dedupeKey);
  }

  const workspaceId = agent.workspaceId ?? "";
  const canNotify = ctx.seeded && !ctx.viewingSameForeground;

  for (const perm of agent.pendingPermissions ?? []) {
    const permKey = `${agentKey}:${perm.id}`;
    ctx.nextPerms.add(permKey);
    if (
      canNotify &&
      !ctx.seenPerms.has(permKey) &&
      shouldDeliverLocalPermissionNotification(agent)
    ) {
      notifyPermissionRequest(session, agent, perm, { serverId, workspaceId });
    }
  }

  const wasRunning = ctx.runningKeys.has(agentKey);
  if (canNotify && wasRunning && !isRunning && agent.requiresAttention) {
    const timelineItems = getCombinedAgentStreamItems(session, agent.id);
    if (
      shouldDeliverLocalTurnNotification({
        agent,
        timelineItems,
        lastSeenAttentionKey: ctx.seenAttentionKeys.get(agentKey),
      })
    ) {
      notifyFinishedTurn(session, agent, workspaceId, serverId);
    }
  }
}

function collectTransitions(
  sessions: Record<string, SessionState | undefined>,
  refs: {
    seeded: boolean;
    seenPerms: ReadonlySet<string>;
    seenAttentionKeys: ReadonlyMap<string, string>;
    runningKeys: ReadonlySet<string>;
    isAppActive: boolean;
    activeAgentId: string | null;
  },
): {
  nextRunning: Set<string>;
  nextPerms: Set<string>;
  nextAttentionKeys: Map<string, string>;
} {
  const nextRunning = new Set<string>();
  const nextPerms = new Set<string>();
  const nextAttentionKeys = new Map<string, string>();

  for (const [serverId, session] of Object.entries(sessions)) {
    if (!session) continue;
    for (const agent of session.agents.values()) {
      inspectAgentTransitions(serverId, session, agent, {
        seeded: refs.seeded,
        seenPerms: refs.seenPerms,
        seenAttentionKeys: refs.seenAttentionKeys,
        runningKeys: refs.runningKeys,
        viewingSameForeground: refs.isAppActive && refs.activeAgentId === agent.id,
        nextRunning,
        nextPerms,
        nextAttentionKeys,
      });
    }
  }
  return { nextRunning, nextPerms, nextAttentionKeys };
}

let listenerStarted = false;
let currentActiveAgentId: string | null = null;
let currentAppState = AppState.currentState;
let seenPermIds = new Set<string>();
let seenAttentionKeys = new Map<string, string>();
let runningKeys = new Set<string>();
let seeded = false;

/**
 * Starts the module-level notification listeners once so they work both from the React shell
 * and from the Android headless keepalive task after a reboot/APK update.
 */
export function ensureLocalAgentNotificationsStarted(): void {
  if (listenerStarted) return;
  listenerStarted = true;

  void setupInteractiveCategories().catch(() => {});

  AppState.addEventListener("change", (next) => {
    currentAppState = next;
  });

  Notifications.addNotificationResponseReceivedListener((response) => {
    const action = response.actionIdentifier;
    const data = response.notification.request.content.data as AgentNotifData | undefined;
    const serverId = typeof data?.serverId === "string" ? data.serverId.trim() : "";
    const agentId = typeof data?.agentId === "string" ? data.agentId.trim() : "";
    if (!serverId || !agentId) return;

    if (action === ACTION_REPLY) {
      const replyText = typeof response.userText === "string" ? response.userText.trim() : "";
      if (replyText) {
        void sendQuickReply(serverId, agentId, replyText).catch(() => {});
      }
      void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(
        () => {},
      );
      return;
    }

    if (action !== ACTION_ALLOW && action !== ACTION_DENY) return;
    const requestId = typeof data?.requestId === "string" ? data.requestId.trim() : "";
    if (!requestId) return;

    const decision = action === ACTION_ALLOW ? "allow" : "deny";
    void sendPermissionDecision(serverId, agentId, requestId, decision).catch(() => {});
    void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(
      () => {},
    );
  });

  useSessionStore.subscribe((state) => {
    const { nextRunning, nextPerms, nextAttentionKeys } = collectTransitions(state.sessions, {
      seeded,
      seenPerms: seenPermIds,
      seenAttentionKeys,
      runningKeys,
      isAppActive: currentAppState === "active",
      activeAgentId: currentActiveAgentId,
    });
    runningKeys = nextRunning;
    seenPermIds = nextPerms;
    seenAttentionKeys = nextAttentionKeys;
    if (!seeded && Object.keys(state.sessions).length > 0) {
      seeded = true;
    }
  });
}

/**
 * Interactive local Android notifications backed by live WebSocket state:
 * - displays workspace + state in subtitle and avoids repeating the app name
 * - provides Approve/Deny buttons for tool permissions and inline Reply on finished turns
 * - previews the essential takeaway of the assistant reply or concrete error
 * - filters out delegated/background workers, repeated unread wake-ups, and inter-agent chatter
 */
export function useLocalAgentNotifications(): void {
  const activeAgentId = useActiveSessionAgentId();
  const hosts = useHosts();

  useEffect(() => {
    currentActiveAgentId = activeAgentId;
  }, [activeAgentId]);

  useEffect(() => {
    ensureLocalAgentNotificationsStarted();
  }, [hosts.length]);
}
