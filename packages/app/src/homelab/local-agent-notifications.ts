import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";

/**
 * Web/Desktop fallback is handled by `os-notifications.ts` via Electron/Browser APIs.
 * Android interactive local notifications live in `local-agent-notifications.native.ts`.
 */
export function useLocalAgentNotifications(): void {}

export function notifyPluginNotification(
  _serverId: string,
  _payload: Extract<SessionOutboundMessage, { type: "plugin.notification" }>["payload"],
): void {}
