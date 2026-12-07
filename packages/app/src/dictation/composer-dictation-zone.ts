export interface TextSelectionRange {
  start: number;
  end: number;
}

export interface DictationZoneSnapshot {
  prefix: string;
  suffix: string;
  committedSegments: string[];
  activePartial: string;
}

export interface RenderedDictationZone {
  text: string;
  selection: TextSelectionRange;
}

function shouldCapitalizeStart(prefix: string): boolean {
  const trimmed = prefix.trimEnd();
  if (trimmed.length === 0) return true;
  if (prefix.endsWith("\n")) return true;
  return /[.!?]$/.test(trimmed);
}

function adjustInitialCase(text: string, capitalize: boolean): string {
  if (!text) return text;
  if (capitalize) {
    return text.replace(/^([\p{Ll}])/u, (_m, c: string) => c.toUpperCase());
  }
  // When inserting mid-sentence, lowercase only if the first word is not an acronym (e.g. API, SSH).
  const firstWordMatch = text.match(/^([\p{L}]+)/u);
  if (!firstWordMatch) return text;
  const word = firstWordMatch[1];
  const isAcronym = word.length >= 2 && word === word.toUpperCase();
  if (isAcronym) return text;
  return text.replace(/^([\p{Lu}])/u, (_m, c: string) => c.toLowerCase());
}

/** Appends dictated text, merging punctuation and line breaks spoken after a pause. */
function appendPiece(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  if (right.startsWith("\n")) return `${left.replace(/[ \t]+$/, "")}${right}`;
  const punct = right.match(/^[.,!?;:]/)?.[0];
  if (!punct) return /\s$/.test(left) ? `${left}${right}` : `${left} ${right}`;

  let base = left.replace(/[ \t]+$/, "");
  if ((punct === "." || punct === ",") && /[!?]$/.test(base)) {
    return appendPiece(base, right.slice(1).replace(/^[ \t]+/, ""));
  }
  // The spoken mark replaces the one the model added at the pause.
  base = base.replace(/[ \t]*[.,]$/, "");
  const frenchSpace = /[?!:;]/.test(punct) && base.length > 0 && !base.endsWith("\n");
  return `${base}${frenchSpace ? " " : ""}${right}`;
}

function joinSegments(segments: readonly string[], partial: string): string {
  return [...segments, partial]
    .map((piece) => (piece ?? "").replace(/^[ \t]+|[ \t]+$/g, ""))
    .reduce(appendPiece, "");
}

/**
 * Pure model of the insertion zone inside the composer text input.
 * Supports starting at any cursor position or replacing an active selection,
 * freezing completed segments, and computing the exact expected selection.
 */
export function createDictationZone(
  initialText: string,
  initialSelection: TextSelectionRange,
): DictationZoneSnapshot {
  const clampedStart = Math.max(0, Math.min(initialSelection.start, initialText.length));
  const clampedEnd = Math.max(0, Math.min(initialSelection.end, initialText.length));
  const start = Math.min(clampedStart, clampedEnd);
  const end = Math.max(clampedStart, clampedEnd);

  return {
    prefix: initialText.slice(0, start),
    suffix: initialText.slice(end),
    committedSegments: [],
    activePartial: "",
  };
}

export function renderDictationZone(zone: DictationZoneSnapshot): RenderedDictationZone {
  const rawBody = joinSegments(zone.committedSegments, zone.activePartial);
  if (!rawBody) {
    const cursor = zone.prefix.length;
    return {
      text: `${zone.prefix}${zone.suffix}`,
      selection: { start: cursor, end: cursor },
    };
  }

  const capitalize = shouldCapitalizeStart(zone.prefix);
  const body = adjustInitialCase(rawBody, capitalize);

  const head = appendPiece(zone.prefix, body);

  const needsTrailingSpace =
    zone.suffix.length > 0 && !/^[\s\n.,!?;:)\]"'»]/.test(zone.suffix) && !/[\s\n]$/.test(body);
  const trailingPad = needsTrailingSpace ? " " : "";

  const text = `${head}${trailingPad}${zone.suffix}`;
  const cursor = head.length;

  return {
    text,
    selection: { start: cursor, end: cursor },
  };
}
