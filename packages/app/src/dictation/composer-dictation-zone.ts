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

function joinSegments(segments: readonly string[], partial: string): string {
  const parts: string[] = [];
  for (const seg of segments) {
    const clean = seg.trim();
    if (clean.length > 0) {
      parts.push(clean);
    }
  }
  const cleanPartial = partial.trim();
  if (cleanPartial.length > 0) {
    parts.push(cleanPartial);
  }
  if (parts.length === 0) return "";

  let combined = parts[0];
  for (let i = 1; i < parts.length; i += 1) {
    const next = parts[i];
    const endsWithNewline = combined.endsWith("\n");
    const startsWithPunct = /^[.,!?;:]/.test(next);
    if (endsWithNewline || startsWithPunct) {
      combined += next;
    } else {
      combined += ` ${next}`;
    }
  }
  return combined;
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

  const needsLeadingSpace =
    zone.prefix.length > 0 && !/[\s\n]$/.test(zone.prefix) && !/^[.,!?;:\n]/.test(body);
  const leadingPad = needsLeadingSpace ? " " : "";

  const needsTrailingSpace =
    zone.suffix.length > 0 && !/^[\s\n.,!?;:)\]"'»]/.test(zone.suffix) && !/[\s\n]$/.test(body);
  const trailingPad = needsTrailingSpace ? " " : "";

  const text = `${zone.prefix}${leadingPad}${body}${trailingPad}${zone.suffix}`;
  const cursor = zone.prefix.length + leadingPad.length + body.length;

  return {
    text,
    selection: { start: cursor, end: cursor },
  };
}
