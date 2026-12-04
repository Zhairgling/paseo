const READ_ALOUD_MAX_CHARS = 800;

/**
 * An agent message as the voice assistant reads it: code blocks become "(bloc de code)", links
 * keep their label, Markdown marks go, and a long text is cut at a sentence end near 800
 * characters (`truncated` tells the assistant to offer the rest).
 */
const ORDINALS = ["Première", "Deuxième", "Troisième", "Quatrième", "Cinquième", "Sixième"];

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Markdown tables read as sentences (« Tableau de 3 lignes. Première ligne : Session, Montre ;
 * État, en cours. »): read raw, the pipes and cells meant nothing at all (Julien, 29/11).
 */
export function speakMarkdownTables(markdown: string): string {
  return markdown.replace(
    /(^|\n)(\|?[^\n]*\|[^\n]*)\n\|?\s*:?-{2,}[^\n]*\n((?:\|?[^\n]*\|[^\n]*(?:\n|$))+)/g,
    (_m, lead: string, headerLine: string, body: string) => {
      const header = splitRow(headerLine);
      const rows = body
        .split("\n")
        .filter((l) => l.includes("|"))
        .map(splitRow);
      const spoken = rows.map((cells, i) => {
        const label = i < ORDINALS.length ? `${ORDINALS[i]} ligne` : `Ligne ${i + 1}`;
        const pairs = cells
          .map((cell, j) => (header[j] && cell ? `${header[j]}, ${cell}` : cell))
          .filter(Boolean);
        return `${label} : ${pairs.join(" ; ")}.`;
      });
      const count = rows.length === 1 ? "1 ligne" : `${rows.length} lignes`;
      return `${lead}Tableau de ${count}. ${spoken.join(" ")}\n`;
    },
  );
}

export function toSpokenMessage(markdown: string): { message: string; truncated: boolean } {
  const plain = toSpokenPlain(markdown);
  if (plain.length <= READ_ALOUD_MAX_CHARS) return { message: plain, truncated: false };
  const head = plain.slice(0, READ_ALOUD_MAX_CHARS);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  return { message: end > 200 ? head.slice(0, end + 1) : head.trim(), truncated: true };
}

const SECRET_MASK = "(secret masqué)";

/**
 * Masks what must never be read aloud (the voice assistant reads agent messages in a room, and
 * transcripts hold dictated sudo passwords): private key blocks, auth headers, URL credentials,
 * `key=value` / `key: value` secrets, `sudo -S`/`echo pw | sudo` passwords, well-known token
 * prefixes and long base64/hex strings. Short ids, paths, numbers and git hashes are left alone.
 */
export function maskSecrets(text: string): string {
  return text
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
      SECRET_MASK,
    )
    .replace(/\b(Authorization\s*:\s*)(?:Bearer|Basic|Token)\s+[^\s'"]+/gi, `$1${SECRET_MASK}`)
    .replace(/\b(Authorization\s*:\s*)(?!\(secret)[^\s'"]+/gi, `$1${SECRET_MASK}`)
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${SECRET_MASK}`)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${SECRET_MASK}@`)
    .replace(
      /\b(echo|printf)\s+(['"]?)[^\s|'"]+\2\s*\|\s*sudo\s+-S\b/gi,
      `$1 ${SECRET_MASK} | sudo -S`,
    )
    .replace(/\bsudo\s+(?:-S\s+)?-p\s*\S+\s+\S+/gi, "sudo")
    .replace(
      /\b((?:mot de passe|mdp|password|passwd|pwd|passphrase|secret|token|jeton|api[ _-]?key|clé api|cle api|access[ _-]?key|private[ _-]?key|client[ _-]?secret)\s*(?:[:=]|est|is|:\s*)\s*)(['"]?)[^\s'",;]{3,}\2/gi,
      `$1${SECRET_MASK}`,
    )
    .replace(
      /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
      SECRET_MASK,
    )
    .replace(/\b[0-9a-fA-F]{40,}\b/g, SECRET_MASK)
    .replace(/(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9+/=_-])/g, (m) =>
      /[A-Za-z]/.test(m) &&
      /[0-9]/.test(m) &&
      !m.includes("/") &&
      !m.includes("-") &&
      !m.includes("_")
        ? SECRET_MASK
        : m,
    );
}

/** The whole message as plain speakable text (no length cut). */
export function toSpokenPlain(markdown: string): string {
  return maskSecrets(speakMarkdownTables(markdown))
    .replace(/```[\s\S]*?```/g, " (bloc de code) ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

const SUMMARY_MAX_CHARS = 600;
const MARKDOWN_MAX_CHARS = 1800;

/** `text` cut to `max` characters at the last sentence end (or line end) past `minKeep`, else at a word. */
function cutAtSentenceEnd(text: string, max: number, minKeep: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const end = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("! "),
    head.lastIndexOf("? "),
    head.lastIndexOf("\n"),
  );
  if (end >= minKeep) return head.slice(0, end + 1).trimEnd();
  const space = head.lastIndexOf(" ");
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`;
}

/**
 * summarize_session `last_message`: the start of another session's last agent message as plain
 * speakable text (secrets masked like read_aloud), cut at a sentence end near 600 characters.
 */
export function toSessionSummaryText(markdown: string, max = SUMMARY_MAX_CHARS): string {
  return cutAtSentenceEnd(toSpokenPlain(markdown), max, Math.floor(max / 3));
}

/**
 * read_markdown `content`: the file as Markdown (the model summarizes or reads it), secrets masked,
 * cut at a sentence or line end at 1800 characters at most.
 */
export function toMarkdownContent(markdown: string, max = MARKDOWN_MAX_CHARS): string {
  return cutAtSentenceEnd(maskSecrets(markdown).trim(), max, Math.floor(max / 2));
}

/**
 * Everything the agent wrote since the last user message, from timeline items oldest first
 * (a turn is cut into several assistant messages by tool calls).
 */
export function lastAgentTurnText(
  items: readonly { type: string; text?: string }[],
): string | null {
  const parts: string[] = [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type === "user_message") break;
    if (item.type !== "assistant_message" || !item.text?.trim()) continue;
    parts.unshift(item.text.trim());
  }
  return parts.length > 0 ? parts.join("\n\n") : null;
}

const PAGE_CHARS = 320;
/** About 4 minutes of speech; beyond, the assistant stops at a sentence end. */
const MAX_READ_CHARS = 4000;
const PAGE_MEMORY_MS = 3 * 60_000;

/** The spoken text cut into sentence-bounded pages of about PAGE_CHARS characters. */
export function toSpokenPages(markdown: string, pageChars = PAGE_CHARS): string[] {
  const plain = toSpokenPlain(markdown).slice(0, MAX_READ_CHARS);
  const sentences = plain.match(/[^.!?]+(?:[.!?]+|$)\s*/g) ?? [plain];
  const pages: string[] = [];
  let page = "";
  for (const sentence of sentences) {
    if (page && page.length + sentence.length > pageChars) {
      pages.push(page.trim());
      page = "";
    }
    page += sentence;
  }
  if (page.trim()) pages.push(page.trim());
  return pages;
}

let reading: { text: string; next: number; at: number } | null = null;

/** read_aloud output: every page at once; the server reads them back to back (no « la suite ? »). */
export function toReadAloudOutput(markdown: string): {
  message: string;
  pages: string[];
  truncated: false;
} {
  const pages = toSpokenPages(markdown);
  return { message: pages[0] ?? "", pages, truncated: false };
}

/**
 * read_aloud pages through a long agent message: LFM3 (fr3 LoRA, 29/11) reads about two sentences
 * per reply, then stops, so each call returns the next ~320 characters and `truncated` tells it to
 * offer the rest (« tu veux la suite ? » → read_aloud again). A new message, or 3 minutes without
 * asking, starts over.
 */
export function nextSpokenPage(
  markdown: string,
  now = Date.now(),
): { message: string; truncated: boolean; part: number; parts: number } {
  const pages = toSpokenPages(markdown);
  const fresh = !reading || reading.text !== markdown || now - reading.at > PAGE_MEMORY_MS;
  const index = fresh || !reading || reading.next >= pages.length ? 0 : reading.next;
  reading = { text: markdown, next: index + 1, at: now };
  return {
    message: pages[index] ?? "",
    truncated: index + 1 < pages.length,
    part: index + 1,
    parts: pages.length,
  };
}
