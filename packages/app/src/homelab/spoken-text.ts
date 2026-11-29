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
