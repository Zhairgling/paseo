import { describe, expect, it } from "vitest";
import type { StreamItem } from "@/types/stream";
import type { ChatOutlinePrompt } from "./model";
import {
  TOUCH_RAIL_VERTICAL_PADDING,
  layoutTouchRailTicks,
  promptsFromLoadedItems,
  touchRailIndexAtY,
  touchRailPreviewTop,
  truncatePromptPreview,
} from "./touch-rail";

function prompt(seq: number, preview = `prompt ${seq}`): ChatOutlinePrompt {
  return { seq, timestamp: "2026-12-12T10:00:00.000Z", preview };
}

function userMessage(
  id: string,
  text: string,
  cursor?: { epoch: string; seq: number },
): StreamItem {
  return {
    kind: "user_message",
    id,
    text,
    timestamp: new Date("2026-12-12T10:00:00.000Z"),
    ...(cursor ? { timelineCursor: cursor } : {}),
  } as StreamItem;
}

describe("layoutTouchRailTicks", () => {
  it("spreads ticks evenly inside the padded rail", () => {
    const ticks = layoutTouchRailTicks([prompt(1), prompt(5), prompt(9)], 324);
    expect(ticks.map((tick) => tick.seq)).toEqual([1, 5, 9]);
    expect(ticks.map((tick) => tick.y)).toEqual([
      TOUCH_RAIL_VERTICAL_PADDING + 50,
      TOUCH_RAIL_VERTICAL_PADDING + 150,
      TOUCH_RAIL_VERTICAL_PADDING + 250,
    ]);
  });

  it("returns no ticks without prompts or height", () => {
    expect(layoutTouchRailTicks([], 300)).toEqual([]);
    expect(layoutTouchRailTicks([prompt(1)], 0)).toEqual([]);
  });
});

describe("touchRailIndexAtY", () => {
  const height = 2 * TOUCH_RAIL_VERTICAL_PADDING + 100;

  it("picks the slot under the finger", () => {
    expect(touchRailIndexAtY(TOUCH_RAIL_VERTICAL_PADDING + 5, height, 4)).toBe(0);
    expect(touchRailIndexAtY(TOUCH_RAIL_VERTICAL_PADDING + 30, height, 4)).toBe(1);
    expect(touchRailIndexAtY(TOUCH_RAIL_VERTICAL_PADDING + 99, height, 4)).toBe(3);
  });

  it("clamps a finger dragged past either end", () => {
    expect(touchRailIndexAtY(-40, height, 4)).toBe(0);
    expect(touchRailIndexAtY(height + 200, height, 4)).toBe(3);
  });

  it("agrees with the tick layout", () => {
    const prompts = [prompt(1), prompt(2), prompt(3), prompt(4), prompt(5)];
    for (const tick of layoutTouchRailTicks(prompts, height)) {
      expect(touchRailIndexAtY(tick.y, height, prompts.length)).toBe(tick.index);
    }
  });

  it("has no answer without prompts or a usable position", () => {
    expect(touchRailIndexAtY(10, height, 0)).toBeNull();
    expect(touchRailIndexAtY(Number.NaN, height, 3)).toBeNull();
    expect(touchRailIndexAtY(10, 0, 3)).toBeNull();
  });
});

describe("touchRailPreviewTop", () => {
  it("centres the preview on the finger and keeps it inside the rail", () => {
    expect(touchRailPreviewTop(200, 400, 60)).toBe(170);
    expect(touchRailPreviewTop(5, 400, 60)).toBe(0);
    expect(touchRailPreviewTop(398, 400, 60)).toBe(340);
  });
});

describe("truncatePromptPreview", () => {
  it("flattens whitespace and shortens long prompts", () => {
    expect(truncatePromptPreview("  a\n\nb   c ")).toBe("a b c");
    const long = truncatePromptPreview("x".repeat(500));
    expect(long.length).toBe(140);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("promptsFromLoadedItems", () => {
  it("keeps placed user messages of the current epoch, in timeline order", () => {
    const items: StreamItem[] = [
      userMessage("b", "second", { epoch: "e1", seq: 8 }),
      userMessage("a", "first\nline", { epoch: "e1", seq: 2 }),
      userMessage("old", "other epoch", { epoch: "e0", seq: 1 }),
      userMessage("draft", "not placed yet"),
    ];
    expect(promptsFromLoadedItems(items, "e1")).toEqual([
      { seq: 2, timestamp: "2026-12-12T10:00:00.000Z", preview: "first line" },
      { seq: 8, timestamp: "2026-12-12T10:00:00.000Z", preview: "second" },
    ]);
  });

  it("has nothing to offer before the timeline has an epoch", () => {
    expect(promptsFromLoadedItems([userMessage("a", "x", { epoch: "e1", seq: 1 })], null)).toEqual(
      [],
    );
  });
});
