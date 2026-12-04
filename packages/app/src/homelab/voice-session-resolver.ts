/**
 * Turns a session name said aloud ("la montre", "satellites", "ef96ca0") into ONE agent.
 *
 * Tools that act on another session (send, switch, interrupt) must never guess: two plausible
 * sessions, or none, come back as candidates so the assistant asks which one. The transcription
 * mangles proper nouns, so the matching tolerates the deformations seen in Julien's transcripts
 * (lfm3-audio-rust-poc/docs/idees-outils-vocaux.md, § Pièges).
 */

import { isRelevantVoiceSession } from "./voice-session-relevance";

export interface VoiceSessionCandidate {
  serverId: string;
  id: string;
  title: string | null;
  cwd: string;
  /** Workspace or project name shown in the sidebar, when known. */
  workspaceName?: string | null;
  status: string;
  pinned: boolean;
  /** Subagents are only reachable by id: their titles shadow their parent's. */
  isSubagent?: boolean;
  /** Last activity (ms since epoch), for ranking what list_sessions says. */
  lastActivityAt?: number | null;
  /** A permission or question is waiting for Julien. */
  awaitingUser?: boolean;
}

export interface VoiceSessionSummary {
  id: string;
  title: string;
  folder: string;
  status: string;
}

export type VoiceSessionResolution =
  | {
      kind: "match";
      session: VoiceSessionCandidate;
      via: "id" | "name" | "current";
    }
  | { kind: "ambiguous"; candidates: VoiceSessionCandidate[] }
  | { kind: "none"; candidates: VoiceSessionCandidate[] };

export interface ResolveVoiceSessionOptions {
  /** The agent on screen, for "cette session", "l'agent", "ici". */
  activeAgentId?: string | null;
  activeServerId?: string | null;
  /** Clock for « active in the last 24 h » (tests). */
  now?: number;
}

// Spoken deformations, applied to the accent-free lowercase text.
const SPOKEN_ALIASES: Array<[RegExp, string]> = [
  [/\bclub (exetera|etcetera|et cetera|etc)\b/g, "colab"],
  [/\bcollab\b/g, "colab"],
  [/\b(rfm|lfm|elfm|elle fm) ?3\b/g, "lfm3"],
  [/\b(rfm|elfm|elle fm)\b/g, "lfm"],
  [/\bqueen\b/g, "qwen"],
  [/\b(a|ah) ?ji ?code\b/g, "ajucode"],
  [/\bpaceo\b/g, "paseo"],
  [/\bespe ?(homme|home)\b/g, "esphome"],
  [/\bmi ?pandes?\b/g, "miband"],
  [/\bmi ?bande?\b/g, "miband"],
  [/\bhomeland\b/g, "homelab"],
  [/\blia\b/g, "caporal"],
];

const NUMBER_WORDS: Record<string, string> = {
  zero: "0",
  deux: "2",
  trois: "3",
  quatre: "4",
  cinq: "5",
  six: "6",
  sept: "7",
  huit: "8",
  neuf: "9",
  dix: "10",
};

// Words that carry no session name: articles, "session", "agent", verbs the model leaves in.
const FILLER_WORDS = new Set([
  "a",
  "au",
  "aux",
  "l",
  "la",
  "le",
  "les",
  "d",
  "de",
  "du",
  "des",
  "un",
  "une",
  "en",
  "et",
  "sur",
  "pour",
  "dans",
  "avec",
  "the",
  "session",
  "sessions",
  "agent",
  "agents",
  "projet",
  "dossier",
  "conversation",
]);

const CURRENT_WORDS = new Set([
  "actuelle",
  "actuel",
  "courante",
  "courant",
  "affichee",
  "affiche",
  "ouverte",
  "ici",
  "ci",
  "cette",
  "ce",
  "celle",
  "celui",
  "current",
  "this",
]);

const MAX_CANDIDATES = 4;

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Lowercase, accent-free, alphanumeric words, with spoken aliases and number words applied. */
export function normalizeSpokenName(text: string): string {
  let out = stripAccents(text.toLowerCase())
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  for (const [pattern, replacement] of SPOKEN_ALIASES) {
    out = out.replace(pattern, replacement);
  }
  return out
    .split(" ")
    .filter(Boolean)
    .map((word) => NUMBER_WORDS[word] ?? word)
    .join(" ");
}

function stem(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function splitCamel(text: string): string {
  return text.replace(/([a-z])([A-Z0-9])/g, "$1 $2");
}

function basename(cwd: string): string {
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

interface HaystackPart {
  tokens: string[];
  compact: string;
}

interface Haystack {
  /** The title Julien sees in the sidebar: what he names a session by. */
  title: HaystackPart;
  /** Folder and workspace names: a weaker hint, shared by every session of the folder. */
  place: HaystackPart;
}

function buildPart(texts: string[]): HaystackPart {
  // "(reprise 53653ab4)" names the session it replaced: matching on it would confuse both.
  const cleaned = texts.map((text) => text.replace(/\(reprise [^)]*\)/gi, " "));
  // Both the camel-split and the glued form, so "miBand8" answers to "mi band" and "miband".
  const split = normalizeSpokenName(cleaned.map(splitCamel).join(" ")).split(" ").filter(Boolean);
  const glued = normalizeSpokenName(cleaned.join(" ")).split(" ").filter(Boolean);
  return {
    tokens: Array.from(new Set([...split, ...glued].map(stem))),
    compact: [...split, ...glued].join(""),
  };
}

function buildHaystack(candidate: VoiceSessionCandidate): Haystack {
  return {
    title: buildPart([candidate.title ?? ""]),
    place: buildPart([basename(candidate.cwd), candidate.workspaceName ?? ""]),
  };
}

function scorePart(query: string, part: HaystackPart): number {
  let best = 0;
  for (const token of part.tokens) {
    if (token === query) return 3;
    if (
      (query.length >= 3 && token.startsWith(query)) ||
      (token.length >= 4 && query.startsWith(token))
    ) {
      best = Math.max(best, 2);
      continue;
    }
    if (query.length >= 5) {
      const max = query.length >= 8 ? 2 : 1;
      if (editDistance(query, token, max) <= max) best = Math.max(best, 1);
    }
  }
  if (best < 2 && query.length >= 4 && part.compact.includes(query)) best = 2;
  return best;
}

function scoreToken(query: string, haystack: Haystack): number {
  const title = scorePart(query, haystack.title);
  // A folder hit counts two points less, so "écho" picks the session titled Écho (3) over the
  // other sessions that merely live in echo-libre (1): the 2-point gap makes it a clear win.
  const place = Math.max(0, scorePart(query, haystack.place) - 2);
  return Math.max(title, place);
}

interface Scored {
  candidate: VoiceSessionCandidate;
  score: number;
  coverage: number;
}

function scoreCandidate(queryTokens: string[], candidate: VoiceSessionCandidate): Scored {
  const haystack = buildHaystack(candidate);
  let score = 0;
  let matched = 0;
  for (const token of queryTokens) {
    const s = scoreToken(token, haystack);
    if (s > 0) matched += 1;
    score += s;
  }
  const glued = queryTokens.join("");
  if (
    queryTokens.length > 1 &&
    glued.length >= 5 &&
    (haystack.title.compact.includes(glued) || haystack.place.compact.includes(glued))
  ) {
    score += 2;
    matched = queryTokens.length;
  }
  return {
    candidate,
    score,
    coverage: queryTokens.length ? matched / queryTokens.length : 0,
  };
}

/** Share of the title's words the query names: « satellites » covers half of « Satellites ESP », a seventh of
 * « Satellites ESP : mémoire pour relais GATT (Hydrogène) ». */
function titleTightness(nameTokens: string[], candidate: VoiceSessionCandidate): number {
  const tokens = buildHaystack(candidate).title.tokens;
  if (tokens.length === 0) return 0;
  const hit = tokens.filter((tok) =>
    nameTokens.some((q) => scorePart(q, { tokens: [tok], compact: tok }) >= 2),
  ).length;
  return hit / tokens.length;
}

/**
 * Several sessions share the spoken words (04/12 : « satellite ESP » heard « satellite TVSP » gave three
 * Satellites sessions and no switch). Keep the live ones (open, and pinned / waiting / running / active in
 * the last 24 h); if one is left, or one title is clearly the closest to what was said, that is the one.
 */
function pickLiveSession(
  list: Scored[],
  nameTokens: string[],
  now: number,
): VoiceSessionCandidate | null {
  const open = list.filter((s) => s.candidate.status !== "closed");
  const live = open.filter((s) => isRelevantVoiceSession(s.candidate, now));
  let pool = list;
  if (live.length > 0) pool = live;
  else if (open.length > 0) pool = open;
  if (pool.length === 1) return pool[0].candidate;
  const ranked = pool
    .map((s) => ({ s, t: titleTightness(nameTokens, s.candidate) }))
    .sort((a, b) => b.t - a.t);
  if (ranked[0].t >= 0.5 && ranked[0].t - ranked[1].t >= 0.25) return ranked[0].s.candidate;
  return null;
}

/**
 * Same best score on several sessions. 04/12 : « la session montre » opened an old closed « montre » (pinned)
 * instead of the running « Montre », « ajucode » a closed « Je veux qu'on continue le projet ajucode. ».
 * Order: the one live session (open and pinned / waiting / running / active in 24 h), then the one open
 * session, then the one pinned, then the closest title; otherwise ask.
 */
function breakNameTie(
  top: Scored[],
  nameTokens: string[],
  now: number,
): VoiceSessionCandidate | null {
  const open = top.filter((s) => s.candidate.status !== "closed");
  const live = open.filter((s) => isRelevantVoiceSession(s.candidate, now));
  if (live.length === 1) return live[0].candidate;
  if (open.length === 1 && top.length > 1) return open[0].candidate;
  let pool = top;
  if (live.length > 1) pool = live;
  else if (open.length > 1) pool = open;
  const pinned = pool.filter((s) => s.candidate.pinned);
  if (pinned.length === 1) return pinned[0].candidate;
  return pickLiveSession(pool, nameTokens, now);
}

function byRank(a: Scored, b: Scored): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.candidate.pinned !== b.candidate.pinned) return a.candidate.pinned ? -1 : 1;
  return 0;
}

function resolveById(
  compact: string,
  candidates: VoiceSessionCandidate[],
): VoiceSessionResolution | null {
  // Ids are hex; demand a digit so a word like "cafe" or "bead" is not read as one.
  if (!/^[0-9a-f]{4,}$/.test(compact) || !/[0-9]/.test(compact)) return null;
  const hits = candidates.filter((c) => c.id.toLowerCase().replace(/-/g, "").startsWith(compact));
  if (hits.length === 1) return { kind: "match", session: hits[0], via: "id" };
  if (hits.length > 1) return { kind: "ambiguous", candidates: hits.slice(0, MAX_CANDIDATES) };
  return null;
}

function hintCandidates(candidates: VoiceSessionCandidate[]): VoiceSessionCandidate[] {
  return [...candidates]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (Boolean(a.isSubagent) !== Boolean(b.isSubagent)) return a.isSubagent ? 1 : -1;
      const ar = a.status === "running" ? 0 : 1;
      const br = b.status === "running" ? 0 : 1;
      return ar - br;
    })
    .slice(0, MAX_CANDIDATES);
}

export function resolveVoiceSession(
  query: string,
  candidates: VoiceSessionCandidate[],
  options: ResolveVoiceSessionOptions = {},
): VoiceSessionResolution {
  const raw = query.trim();
  const exact = candidates.find((c) => c.id === raw);
  if (exact) return { kind: "match", session: exact, via: "id" };

  const normalized = normalizeSpokenName(raw);
  const byId = resolveById(normalized.replace(/ /g, ""), candidates);
  if (byId) return byId;

  const words = normalized.split(" ").filter(Boolean);
  const queryTokens = words.filter((w) => !FILLER_WORDS.has(w)).map(stem);
  const nameTokens = queryTokens.filter((w) => !CURRENT_WORDS.has(w));

  if (nameTokens.length === 0) {
    const active = options.activeAgentId
      ? candidates.find(
          (c) =>
            c.id === options.activeAgentId &&
            (!options.activeServerId || c.serverId === options.activeServerId),
        )
      : undefined;
    if (active) return { kind: "match", session: active, via: "current" };
    return { kind: "none", candidates: hintCandidates(candidates) };
  }

  // Sessions started by another agent (`paseo run` from a session: the 28/11 "reprise" ones) carry
  // a parentAgentId but are full sessions Julien talks to: they stay matchable by name.
  const scored = candidates
    .map((c) => scoreCandidate(nameTokens, c))
    .filter((s) => s.score > 0)
    .sort(byRank);

  const fullAll = scored.filter((s) => s.coverage === 1);
  // Same name on a top-level session and on a child: the top-level one wins.
  const full = fullAll.some((s) => !s.candidate.isSubagent)
    ? fullAll.filter((s) => !s.candidate.isSubagent)
    : fullAll;
  if (full.length === 1) return { kind: "match", session: full[0].candidate, via: "name" };
  if (full.length > 1) {
    const [first, second] = full;
    if (first.score - second.score >= 2) {
      return { kind: "match", session: first.candidate, via: "name" };
    }
    const top = full.filter((s) => s.score === first.score);
    const winner = breakNameTie(top, nameTokens, options.now ?? Date.now());
    if (winner) return { kind: "match", session: winner, via: "name" };
    return {
      kind: "ambiguous",
      candidates: top.slice(0, MAX_CANDIDATES).map((s) => s.candidate),
    };
  }

  // Nothing matched every word: accept a partial match only when it is the only lead at all.
  const partial = scored.filter((s) => s.coverage >= 0.5 && s.score >= 2);
  if (partial.length === 1 && scored.length === 1) {
    return { kind: "match", session: partial[0].candidate, via: "name" };
  }
  if (partial.length > 1) {
    const live = pickLiveSession(partial, nameTokens, options.now ?? Date.now());
    if (live) return { kind: "match", session: live, via: "name" };
  }
  if (scored.length > 0) {
    return {
      kind: "ambiguous",
      candidates: scored.slice(0, MAX_CANDIDATES).map((s) => s.candidate),
    };
  }
  return { kind: "none", candidates: hintCandidates(candidates) };
}

export function summarizeVoiceSession(candidate: VoiceSessionCandidate): VoiceSessionSummary {
  return {
    id: candidate.id.slice(0, 7),
    title: candidate.title?.trim() || basename(candidate.cwd),
    folder: basename(candidate.cwd),
    status: candidate.status,
  };
}

/** What a tool returns when it cannot act on one session; nothing has been done. */
export function describeUnresolved(
  query: string,
  resolution: Exclude<VoiceSessionResolution, { kind: "match" }>,
): { ok: false; error: string; candidates: VoiceSessionSummary[] } {
  const candidates = resolution.candidates.map(summarizeVoiceSession);
  const names = candidates.map((c) => c.title).join(" ou ");
  const error =
    resolution.kind === "ambiguous"
      ? `Plusieurs sessions correspondent à « ${query} » : ${names}. Laquelle ?`
      : `Aucune session ne correspond à « ${query} ».`;
  return { ok: false, error, candidates };
}
