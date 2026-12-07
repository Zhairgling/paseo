/**
 * Post-processing of French voice punctuation and line-break commands
 * on Qwen3-ASR transcripts.
 *
 * Rules are calibrated from real Pocket TTS -> Qwen3-ASR outputs:
 * - Qwen often emits punctuation by itself AND/OR writes the command word
 *   (e.g. "Voilà. Point.", "Premier paragraphe. Nouveau paragraphe.").
 * - Normal French phrases ("faire le point", "un point important",
 *   "deux points de vue", "à la ligne 42", "point de vue") must NOT be rewritten.
 */

const DETERMINER_BEFORE_POINT_RE =
  /(?:^|[\s'’(["«])(?:le|un|ce|mon|ton|son|quel|bon|mauvais|autre|premier|dernier|deuxième|second|seul|chaque|aucun|du|au|à|en|sans|cet|petit|grand|gros|même|meilleur|nouveau|notre|votre|leur|nul)$/i;

const NOUN_COMPLEMENT_AFTER_POINT_RE =
  /^\s*(?:important|importante|essentiel|essentielle|crucial|cruciale|commun|faible|fort|final|mort|fixe|chaud|noir|blanc|rouge|bleu|vert|central|culminant|nommé|nommée|barre|de\s+vue|d['’]appui|d['’]arrêt|d['’]ancrage|d['’]orgue|d['’]honneur|sur\s+le|sur\s+ce|sur\s+la|sur\s+les)\b/i;

const DETERMINER_BEFORE_VIRGULE_RE =
  /(?:^|[\s'’(["«])(?:une|la|cette|ma|ta|sa|quelle|chaque|aucune)$/i;

const LINE_REFERENCE_AFTER_RE =
  /^\s*(?:\d+|zéro|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|mille|suivante|précédente|du|de|dans|numéro)\b/i;

const DETERMINER_BEFORE_NOUVELLE_LIGNE_RE =
  /(?:^|[\s'’(["«])(?:une|la|cette|ma|ta|sa|quelle|chaque|aucune)$/i;

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[\p{L}\p{N}_]/u.test(ch);
}

function hasWordBoundaries(text: string, start: number, end: number): boolean {
  const before = start > 0 ? text[start - 1] : undefined;
  const after = end < text.length ? text[end] : undefined;
  return !isWordChar(before) && !isWordChar(after);
}

interface CommandPattern {
  regex: RegExp;
  replacement: string;
  guard?: (text: string, start: number, end: number) => boolean;
}

const COMMAND_PATTERNS: CommandPattern[] = [
  {
    // "nouveau paragraphe" -> paragraph break
    regex: /nouveau\s+paragraphe/gi,
    replacement: "\n\n",
  },
  {
    // "à la ligne" -> newline, unless followed by a line reference ("à la ligne 42")
    regex: /à\s+la\s+ligne/gi,
    replacement: "\n",
    guard: (text, _start, end) => !LINE_REFERENCE_AFTER_RE.test(text.slice(end)),
  },
  {
    // "nouvelle ligne" -> newline, unless preceded by a determiner ("une nouvelle ligne")
    // or followed by a reference ("nouvelle ligne de code")
    regex: /nouvelle\s+ligne/gi,
    replacement: "\n",
    guard: (text, start, end) =>
      !DETERMINER_BEFORE_NOUVELLE_LIGNE_RE.test(text.slice(0, start).trimEnd()) &&
      !/^\s*(?:de|du|dans|sur)\b/i.test(text.slice(end)),
  },
  {
    regex: /point\s+d['’]interrogation/gi,
    replacement: "?",
  },
  {
    regex: /point\s+d['’]exclamation/gi,
    replacement: "!",
  },
  {
    regex: /point[-\s]+virgule/gi,
    replacement: ";",
  },
  {
    // "deux points" -> ":", unless "deux points de vue"
    regex: /deux[-\s]+points/gi,
    replacement: ":",
    guard: (text, _start, end) => !/^\s*de\s+vue\b/i.test(text.slice(end)),
  },
  {
    regex: /virgule/gi,
    replacement: ",",
    guard: (text, start) => !DETERMINER_BEFORE_VIRGULE_RE.test(text.slice(0, start).trimEnd()),
  },
  {
    // "point" -> ".", only when not part of a normal French nominal phrase
    regex: /point/gi,
    replacement: ".",
    guard: (text, start, end) => {
      const prefix = text.slice(0, start);
      if (DETERMINER_BEFORE_POINT_RE.test(prefix.trimEnd())) {
        return false;
      }
      const suffix = text.slice(end);
      if (NOUN_COMPLEMENT_AFTER_POINT_RE.test(suffix)) {
        return false;
      }
      return true;
    },
  },
];

function applyReplacementToken(out: string, token: string): string {
  // Trim trailing horizontal spaces before inserting punctuation or newlines
  let base = out.replace(/[ \t]+$/, "");

  if (token === "\n" || token === "\n\n") {
    // Avoid trailing redundant punctuation like ". \n\n" -> keep sentence punctuation if present,
    // or collapse extra newlines.
    if (token === "\n\n") {
      base = base.replace(/\n+$/, "");
      return `${base}\n\n`;
    }
    if (base.endsWith("\n")) {
      return base;
    }
    return `${base}\n`;
  }

  // Punctuation token: ., ,, ?, !, :, ;
  // Prevent duplicate punctuation if Qwen already emitted one right before the spoken command.
  const trailingPunctMatch = base.match(/([.,!?;:])$/);
  if (trailingPunctMatch) {
    const prev = trailingPunctMatch[1];
    // Replace weaker/identical punctuation (e.g., "." before "!", or "." before ".")
    if (prev === token || prev === "." || prev === ",") {
      base = base.slice(0, -1).replace(/[ \t]+$/, "");
    } else {
      return base;
    }
  }

  if (token === "." || token === ",") {
    return `${base}${token}`;
  }
  // ?, !, :, ; -> French spacing: space before if preceded by word/closing char
  if (base.length === 0 || base.endsWith("\n")) {
    return `${base}${token}`;
  }
  return `${base} ${token}`;
}

function normalizeSpacingAndCase(text: string): string {
  // Collapse duplicate punctuation emitted by Qwen + our rules
  let result = text
    .replace(/([.,!?;:])\s*\1+/g, "$1")
    // Remove spaces right before . or ,
    .replace(/[ \t]+([.,])/g, "$1")
    // Ensure at least one space after sentence/clause punctuation when followed by a word
    .replace(/([.,!?;:])([^\s.,!?;:\n\d)"'»])/g, "$1 $2")
    // Remove horizontal spaces right after newlines or at start
    .replace(/\n[ \t]+/g, "\n")
    // Collapse multiple horizontal spaces
    .replace(/[ \t]{2,}/g, " ")
    // Collapse >2 newlines
    .replace(/\n{3,}/g, "\n\n")
    // Keep leading/trailing newlines: a pause often follows "à la ligne".
    .replace(/^[ \t]+|[ \t]+$/g, "");

  // Capitalize first letter after ., ?, !, or newline
  result = result.replace(
    /(^|[.!?]\s+|\n+)([\p{Ll}])/gu,
    (_m, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`,
  );

  return result;
}

/**
 * Applies French voice punctuation & line-break commands to Qwen3-ASR output.
 */
export function applyVoiceCommands(rawText: string): string {
  if (!rawText) return "";

  let current = rawText;
  for (const pattern of COMMAND_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let out = "";
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.regex.exec(current)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (!hasWordBoundaries(current, start, end)) {
        continue;
      }
      if (pattern.guard && !pattern.guard(current, start, end)) {
        continue;
      }
      out += current.slice(lastIndex, start);
      out = applyReplacementToken(out, pattern.replacement);

      // Consume an immediate redundant punctuation mark right after the command
      // (e.g. "à la ligne." -> "\n", "point." -> ".")
      let nextCursor = end;
      const after = current.slice(end);
      const redundantAfter = after.match(/^\s*([.,!?;:])/);
      if (redundantAfter) {
        const sym = redundantAfter[1];
        if (
          pattern.replacement === "\n" ||
          pattern.replacement === "\n\n" ||
          sym === "." ||
          sym === pattern.replacement
        ) {
          nextCursor += redundantAfter[0].length;
        }
      }
      lastIndex = nextCursor;
      pattern.regex.lastIndex = nextCursor;
    }

    out += current.slice(lastIndex);
    current = out;
  }

  return normalizeSpacingAndCase(current);
}
