import { useEffect } from "react";
import { useSessionStore } from "@/stores/session-store";
import { updateAppUiDisplayedAgent } from "./app-control-bridge";

/**
 * Tells the voice assistant which agent the focused workspace shows, so "cette session" and
 * "arrête l'agent" act on it. Retained workspace screens stay mounted unfocused: only the
 * focused one reports, and it withdraws its own agent when it loses focus.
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
  useEffect(() => {
    if (!isFocused || !agentId) return;
    updateAppUiDisplayedAgent({ serverId, agentId, title });
    return () => {
      updateAppUiDisplayedAgent({ serverId, agentId: null, previousAgentId: agentId });
    };
  }, [agentId, isFocused, serverId, title]);
}
