import * as Haptics from "expo-haptics";
import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { StyleSheet } from "react-native-unistyles";
import { supportsTouchHaptics } from "@/constants/touch-timing";
import { useMobilePanelGestureRefs } from "@/mobile-panels/provider";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import type { ActivePromptSource, ChatOutlinePrompt } from "./model";
import {
  TOUCH_RAIL_LONG_PRESS_MS,
  TOUCH_RAIL_WIDTH,
  layoutTouchRailTicks,
  touchRailIndexAtY,
  touchRailPreviewTop,
} from "./touch-rail";

export interface ChatOutlineRailProps {
  prompts: ChatOutlinePrompt[];
  activePrompt: ActivePromptSource;
  onJumpToPrompt: (seq: number) => void;
}

const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 64;
const PREVIEW_GAP = 8;
const TICK_HEIGHT = 2;
const TICK_WIDTH = 6;
const ACTIVE_TICK_WIDTH = 10;
const SCRUB_TICK_WIDTH = 14;

interface Scrub {
  index: number;
  fingerY: number;
}

/**
 * Native outline: a thin strip on the transcript's right edge with one tick per sent prompt.
 * Press and hold, then drag to preview a prompt; lifting the finger jumps to it. A quick swipe
 * fails the gesture, so the list still scrolls and the panel and system back gestures, which
 * are horizontal, keep working.
 */
export const ChatOutlineRail = memo(function ChatOutlineRail({
  prompts,
  activePrompt,
  onJumpToPrompt,
}: ChatOutlineRailProps) {
  const [railHeight, setRailHeight] = useState(0);
  const [scrub, setScrub] = useState<Scrub | null>(null);
  const scrubIndexRef = useRef<number | null>(null);
  const activeSeq = useSyncExternalStore(activePrompt.subscribe, activePrompt.getActiveSeq);
  const panelGestures = useMobilePanelGestureRefs();

  const ticks = useMemo(() => layoutTouchRailTicks(prompts, railHeight), [prompts, railHeight]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    setRailHeight(Math.max(0, event.nativeEvent.layout.height));
  }, []);

  const moveTo = useCallback(
    (y: number) => {
      const index = touchRailIndexAtY(y, railHeight, prompts.length);
      if (index === null) return;
      if (scrubIndexRef.current !== index && supportsTouchHaptics) {
        void Haptics.selectionAsync().catch(() => {});
      }
      scrubIndexRef.current = index;
      setScrub({ index, fingerY: y });
    },
    [prompts.length, railHeight],
  );

  const finish = useCallback(
    (jump: boolean) => {
      const index = scrubIndexRef.current;
      scrubIndexRef.current = null;
      setScrub(null);
      const prompt = index === null ? undefined : prompts[index];
      if (jump && prompt) {
        onJumpToPrompt(prompt.seq);
      }
    },
    [onJumpToPrompt, prompts],
  );

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .activateAfterLongPress(TOUCH_RAIL_LONG_PRESS_MS)
        .blocksExternalGesture(...panelGestures)
        .onStart((event) => moveTo(event.y))
        .onUpdate((event) => moveTo(event.y))
        .onEnd((_event, success) => finish(success))
        .onFinalize(() => {
          if (scrubIndexRef.current !== null) finish(false);
        }),
    [finish, moveTo, panelGestures],
  );

  const scrubPrompt = scrub ? prompts[scrub.index] : undefined;

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.rail}
        onLayout={handleLayout}
        testID="chat-outline-rail"
        accessibilityRole="adjustable"
        accessibilityLabel={`${prompts.length} messages`}
      >
        {ticks.map((tick) => {
          const isScrubbed = scrub?.index === tick.index;
          const isActive = tick.seq === activeSeq;
          let width = TICK_WIDTH;
          if (isScrubbed) width = SCRUB_TICK_WIDTH;
          else if (isActive) width = ACTIVE_TICK_WIDTH;
          return (
            <View
              key={tick.seq}
              pointerEvents="none"
              style={[
                styles.tick,
                scrub !== null && styles.tickScrubbing,
                isActive && styles.tickActive,
                isScrubbed && styles.tickScrubbed,
                inlineUnistylesStyle({ top: tick.y - TICK_HEIGHT / 2, width }),
              ]}
            />
          );
        })}
        {scrub && scrubPrompt ? (
          <View
            pointerEvents="none"
            testID="chat-outline-preview"
            style={[
              styles.preview,
              inlineUnistylesStyle({
                top: touchRailPreviewTop(scrub.fingerY, railHeight, PREVIEW_HEIGHT),
              }),
            ]}
          >
            <Text style={styles.previewIndex}>
              {scrub.index + 1}/{prompts.length}
            </Text>
            <Text style={styles.previewText} numberOfLines={2}>
              {scrubPrompt.preview}
            </Text>
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create((theme) => ({
  rail: {
    position: "absolute",
    right: 0,
    top: "8%",
    bottom: "8%",
    width: TOUCH_RAIL_WIDTH,
    zIndex: 2,
  },
  // Ticks hang from the screen edge and grow inward, like a scrollbar.
  tick: {
    position: "absolute",
    right: 2,
    height: TICK_HEIGHT,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.treeGuide,
  },
  tickScrubbing: {
    backgroundColor: theme.colors.foregroundExtraMuted,
  },
  tickActive: {
    backgroundColor: theme.colors.foregroundExtraMuted,
  },
  tickScrubbed: {
    backgroundColor: theme.colors.foreground,
  },
  preview: {
    position: "absolute",
    right: TOUCH_RAIL_WIDTH + PREVIEW_GAP,
    width: PREVIEW_WIDTH,
    height: PREVIEW_HEIGHT,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
    ...theme.shadow.md,
  },
  previewIndex: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  previewText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
  },
}));
