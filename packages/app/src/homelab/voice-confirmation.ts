/**
 * Spoken confirmation for the two voice tools that act on another agent (`send` to a session other
 * than the displayed one, `interrupt_session` stopping an agent). Room chatter was once taken for
 * a dictation (29/11), so the first call only returns `needs_confirmation` and does nothing.
 *
 * Mechanism (the client never sees Julien's words in VAD mode, only audio): the model asks the
 * question aloud, and the action runs only if the SAME tool is called again with the SAME
 * arguments (same resolved session, same text) within 20 s, in a LATER user turn than the one that
 * asked. A repeat in the same turn (model retry) never confirms; « non », silence, another action
 * or 20 s without a repeat drop the request.
 */
export const CONFIRMATION_WINDOW_MS = 20_000;

interface PendingConfirmation {
  key: string;
  turn: number;
  at: number;
}

let pending: PendingConfirmation | null = null;

export type ConfirmationVerdict = "ask" | "confirmed";

/** `turn` counts user turns; the client bumps it each time Julien starts speaking or types. */
export function checkConfirmation(
  key: string,
  turn: number,
  now: number = Date.now(),
): ConfirmationVerdict {
  const current = pending;
  if (
    current &&
    current.key === key &&
    now - current.at <= CONFIRMATION_WINDOW_MS &&
    turn !== current.turn
  ) {
    pending = null;
    return "confirmed";
  }
  pending = { key, turn, at: now };
  return "ask";
}

export function clearPendingConfirmation(): void {
  pending = null;
}

export function confirmationRequest(summary: string): Record<string, unknown> {
  return {
    ok: false,
    needs_confirmation: true,
    summary,
    instruction:
      "Rien n'a été fait. Pose cette question à Julien à voix haute. S'il confirme (oui, vas-y, confirme), rappelle le même outil avec exactement les mêmes arguments ; sinon ne fais rien.",
  };
}
