import type { StreamItem } from "@/types/stream";
import type { ChatOutlinePrompt } from "./model";

// Geometry and picking for the native outline rail: a thin strip on the right edge of the
// transcript. Long-press then drag scrubs through the sent prompts, release jumps.

/** Width of the touch strip. Narrow so it does not steal taps from the transcript. */
export const TOUCH_RAIL_WIDTH = 18;
/** Space kept free at the top and bottom of the strip, so the rail clears the header and composer. */
export const TOUCH_RAIL_VERTICAL_PADDING = 12;
/** Hold before the drag takes over, so a quick swipe near the edge still scrolls the list. */
export const TOUCH_RAIL_LONG_PRESS_MS = 200;
const PREVIEW_MAX_CHARS = 140;

export interface TouchRailTick {
  index: number;
  seq: number;
  /** Centre of the tick, in rail coordinates. */
  y: number;
}

function usableSpan(railHeight: number): number {
  return Math.max(0, railHeight - 2 * TOUCH_RAIL_VERTICAL_PADDING);
}

/**
 * Ticks share the rail evenly, whatever the conversation length: a long conversation packs
 * them tighter instead of scrolling the rail.
 */
export function layoutTouchRailTicks(
  prompts: readonly ChatOutlinePrompt[],
  railHeight: number,
): TouchRailTick[] {
  const count = prompts.length;
  if (count === 0 || railHeight <= 0) {
    return [];
  }
  const slot = usableSpan(railHeight) / count;
  return prompts.map((prompt, index) => ({
    index,
    seq: prompt.seq,
    y: TOUCH_RAIL_VERTICAL_PADDING + (index + 0.5) * slot,
  }));
}

/** The prompt slot under a finger at `y` (rail coordinates), clamped to the first and last. */
export function touchRailIndexAtY(y: number, railHeight: number, count: number): number | null {
  if (count <= 0 || railHeight <= 0 || !Number.isFinite(y)) {
    return null;
  }
  const span = usableSpan(railHeight);
  if (span <= 0) {
    return count - 1;
  }
  const raw = Math.floor(((y - TOUCH_RAIL_VERTICAL_PADDING) / span) * count);
  return Math.min(count - 1, Math.max(0, raw));
}

/** Where the preview bubble sits: next to the finger, kept inside the rail's height. */
export function touchRailPreviewTop(
  fingerY: number,
  railHeight: number,
  previewHeight: number,
): number {
  const top = fingerY - previewHeight / 2;
  return Math.min(Math.max(0, railHeight - previewHeight), Math.max(0, top));
}

export function truncatePromptPreview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= PREVIEW_MAX_CHARS) {
    return flat;
  }
  return `${flat.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`;
}

/**
 * Prompts known from the loaded transcript. The rail uses them when the host has no prompt
 * index (an older daemon) or before the index arrives. Only messages the daemon has placed on
 * the timeline can be jumped to, so optimistic messages without a cursor are skipped.
 */
export function promptsFromLoadedItems(
  items: readonly StreamItem[],
  timelineEpoch: string | null,
): ChatOutlinePrompt[] {
  if (timelineEpoch === null) {
    return [];
  }
  const bySeq = new Map<number, ChatOutlinePrompt>();
  for (const item of items) {
    if (item.kind !== "user_message") continue;
    const cursor = item.timelineCursor;
    if (!cursor || cursor.epoch !== timelineEpoch) continue;
    bySeq.set(cursor.seq, {
      seq: cursor.seq,
      timestamp: item.timestamp.toISOString(),
      preview: truncatePromptPreview(item.text),
    });
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
