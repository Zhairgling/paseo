const READ_ALOUD_MAX_CHARS = 800;

/**
 * An agent message as the voice assistant reads it: code blocks become "(bloc de code)", links
 * keep their label, Markdown marks go, and a long text is cut at a sentence end near 800
 * characters (`truncated` tells the assistant to offer the rest).
 */
export function toSpokenMessage(markdown: string): { message: string; truncated: boolean } {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " (bloc de code) ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= READ_ALOUD_MAX_CHARS) return { message: plain, truncated: false };
  const head = plain.slice(0, READ_ALOUD_MAX_CHARS);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  return { message: end > 200 ? head.slice(0, end + 1) : head.trim(), truncated: true };
}

const PAGE_CHARS = 320;
const PAGE_MEMORY_MS = 3 * 60_000;

/** The spoken text cut into sentence-bounded pages of about PAGE_CHARS characters. */
export function toSpokenPages(markdown: string, pageChars = PAGE_CHARS): string[] {
  const { message } = toSpokenMessage(markdown);
  const plain = message;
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
