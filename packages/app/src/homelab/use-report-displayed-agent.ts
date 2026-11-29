import { useEffect } from "react";
import { useSessionStore, type SessionState } from "@/stores/session-store";
import {
  type RecentContextMessage,
  updateAppUiDisplayedAgent,
  updateLastAssistantMessage,
  updateRecentContextMessages,
} from "./app-control-bridge";

const RECENT_COUNT = 3;

interface DisplayedConversation {
  last: { id: string; text: string } | null;
  recent: RecentContextMessage[];
}

/** Newest assistant message and the last few user/assistant messages of the loaded timeline. */
export function summarizeDisplayedConversation(
  session: SessionState | undefined,
  agentId: string,
): DisplayedConversation {
  if (!session) return { last: null, recent: [] };
  // Head holds the newest items (same order as selectAgentSentMessages).
  const items = [
    ...(session.agentStreamTail.get(agentId) ?? []),
    ...(session.agentStreamHead.get(agentId) ?? []),
  ];
  const recent: RecentContextMessage[] = [];
  for (let i = items.length - 1; i >= 0 && recent.length < RECENT_COUNT; i -= 1) {
    const item = items[i];
    if (item.kind !== "assistant_message" && item.kind !== "user_message") continue;
    const text = item.text.trim();
    if (!text) continue;
    recent.unshift({ role: item.kind === "assistant_message" ? "assistant" : "user", text });
  }
  // « Le dernier message » is everything the agent wrote since Julien's last message: a turn is cut
  // into several assistant items by tool calls, and the last item alone was often one line (29/11).
  const turnTexts: string[] = [];
  let lastId: string | null = null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === "user_message") break;
    if (item.kind !== "assistant_message" || !item.text.trim()) continue;
    lastId ??= item.id;
    turnTexts.unshift(item.text.trim());
  }
  const last = lastId ? { id: lastId, text: turnTexts.join("\n\n") } : null;
  return { last, recent };
}

/**
 * Tells the voice assistant which agent the focused workspace shows, so "cette session" and
 * "arrête l'agent" act on it, and what was said last there, so "lis-moi le dernier message" and
 * "où on en est" have something to read (29/11: nothing ever filled them). Retained workspace
 * screens stay mounted unfocused: only the focused one reports, and it withdraws on blur.
 */
export function useReportDisplayedAgent(input: {
  isFocused: boolean;
  serverId: string;
  agentId: string | null;
}): void {
  const { isFocused, serverId, agentId } = input;
  const title = useSessionStore((state) =>
    agentId ? (state.sessions[serverId]?.agents.get(agentId)?.title ?? null) : null,
  );
  // A string key keeps the selector stable between store updates that do not change the text.
  const conversationKey = useSessionStore((state) =>
    agentId && isFocused
      ? JSON.stringify(summarizeDisplayedConversation(state.sessions[serverId], agentId))
      : "",
  );
  useEffect(() => {
    if (!isFocused || !agentId) return;
    updateAppUiDisplayedAgent({ serverId, agentId, title });
    return () => {
      updateAppUiDisplayedAgent({ serverId, agentId: null, previousAgentId: agentId });
    };
  }, [agentId, isFocused, serverId, title]);
  useEffect(() => {
    if (!isFocused || !agentId || !conversationKey) return;
    const { last, recent } = JSON.parse(conversationKey) as DisplayedConversation;
    updateLastAssistantMessage(last ? { ...last, agentId } : null);
    updateRecentContextMessages(recent);
    return () => {
      updateLastAssistantMessage(null);
      updateRecentContextMessages([]);
    };
  }, [agentId, conversationKey, isFocused]);
}
