import type { VoiceSessionCandidate } from "./voice-session-resolver";

/**
 * Which sessions `list_sessions` says aloud. The voice directory holds every session (closed ones
 * included, so « mets la session satellite » finds them: 139 on 04/12), far too many to list. Julien
 * wants « les conversations dont je m'occupe en ce moment », not only pinned or running ones.
 *
 * A session is relevant when it is waiting for him, running, pinned, or active in the last
 * RECENT_WINDOW_MS, unless its title marks it as disposable (BOSS #, audits, reviews, tests).
 * Order: waiting, running, then most recent activity first.
 */
export const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_LISTED_SESSIONS = 6;

const DISPOSABLE_TITLE =
  /^\s*(boss\b|revue\b|audit\b|recherche\s*:|test\b|tests\b|essai\b|tmp\b|jetable)/i;

export type VoiceSessionState = "waiting" | "running" | "error" | "idle";

export interface ListedVoiceSession {
  id: string;
  title: string;
  folder: string;
  /** Same words as the fr7 training data (running / idle), plus waiting = needs Julien's answer. */
  status: VoiceSessionState;
}

export interface VoiceSessionListing {
  count_total: number;
  hidden: number;
  sessions: ListedVoiceSession[];
}

export function voiceSessionState(c: VoiceSessionCandidate): VoiceSessionState {
  if (c.awaitingUser) return "waiting";
  const status = c.status.toLowerCase();
  if (status === "running") return "running";
  if (status === "error") return "error";
  return "idle";
}

/** « Écho firmware (reprise 4830d03) » → « Écho firmware ». */
export function shortVoiceTitle(title: string | null | undefined, fallback: string): string {
  const cleaned = (title ?? "").replace(/\s*\((?:reprise|resume)[^)]*\)/gi, "").trim();
  return cleaned || fallback;
}

function basename(path: string): string {
  return path.split("/").findLast((part) => part !== "") ?? path;
}

export function isRelevantVoiceSession(c: VoiceSessionCandidate, now: number): boolean {
  const state = voiceSessionState(c);
  if (state === "waiting" || state === "running" || c.pinned) return true;
  if (DISPOSABLE_TITLE.test(c.title ?? "")) return false;
  return c.lastActivityAt != null && now - c.lastActivityAt <= RECENT_WINDOW_MS;
}

function matchesStatus(state: VoiceSessionState, filter: string): boolean {
  switch (filter) {
    case "active":
    case "running":
      return state === "running";
    case "idle":
      // fr7 asks « idle » for « qui a besoin de moi » : a session waiting for Julien is idle too.
      return state === "idle" || state === "waiting";
    case "waiting":
    case "attente":
      return state === "waiting";
    default:
      return true;
  }
}

export function buildVoiceSessionListing(
  candidates: VoiceSessionCandidate[],
  options: { now?: number; status?: string; limit?: number } = {},
): VoiceSessionListing {
  const now = options.now ?? Date.now();
  const filter = (options.status ?? "all").toLowerCase();
  const rank = { waiting: 0, running: 1, error: 2, idle: 2 } as const;
  const relevant = candidates
    .filter((c) => isRelevantVoiceSession(c, now))
    .filter((c) => matchesStatus(voiceSessionState(c), filter))
    .sort(
      (a, b) =>
        rank[voiceSessionState(a)] - rank[voiceSessionState(b)] ||
        (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0),
    );
  const limit = options.limit ?? MAX_LISTED_SESSIONS;
  return {
    count_total: relevant.length,
    hidden: Math.max(0, relevant.length - limit),
    sessions: relevant.slice(0, limit).map((c) => ({
      id: c.id.slice(0, 7),
      title: shortVoiceTitle(c.title, basename(c.cwd)),
      folder: basename(c.cwd),
      status: voiceSessionState(c),
    })),
  };
}
