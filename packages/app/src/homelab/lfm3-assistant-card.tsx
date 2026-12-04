import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  PhoneOff,
  Square,
} from "lucide-react-native";
import { useCallback, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { toolbarGlyphTone, toolbarSlot, type ToolbarGlyph } from "@/components/ui/control-geometry";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHosts } from "@/runtime/host-runtime";
import type { Theme } from "@/styles/theme";
import { resolveHomelabDaemonTarget } from "./api";
import type { Lfm3ToolLogEntry, Lfm3VoiceClient, Lfm3VoiceState } from "./lfm3-voice-client";
import {
  getLfm3WsUrl,
  getSharedLfm3VoiceClient,
  peekSharedLfm3VoiceClient,
  subscribeSharedLfm3VoiceClient,
} from "./lfm3-voice-shared";
import {
  describeLfm3Tool,
  describeLfm3ToolCall,
  isLfm3AssistantActive,
  summarizeLfm3Status,
} from "./lfm3-voice-summary";

const noopSubscribe = () => () => undefined;

/** The shared voice client (see lfm3-voice-shared) and its state; null until the client exists. */
export function useSharedLfm3Voice(): {
  client: Lfm3VoiceClient | null;
  state: Lfm3VoiceState | null;
} {
  const client = useSyncExternalStore(
    subscribeSharedLfm3VoiceClient,
    peekSharedLfm3VoiceClient,
    peekSharedLfm3VoiceClient,
  );
  const getState = useCallback(() => client?.getState() ?? null, [client]);
  const state = useSyncExternalStore(client ? client.subscribe : noopSubscribe, getState, getState);
  return { client, state };
}

interface AssistantCardUiState {
  /** Shown above every composer while the assistant is connected; the Assistant button toggles it. */
  open: boolean;
  /** Collapsed, the card is its status line and controls only. */
  expanded: boolean;
  show: () => void;
  toggleOpen: () => void;
  toggleExpanded: () => void;
}

// App-wide like the voice client: switching conversations keeps the card as it was.
const useAssistantCardUi = create<AssistantCardUiState>((set) => ({
  open: true,
  expanded: true,
  show: () => set({ open: true }),
  toggleOpen: () => set((s) => ({ open: !s.open })),
  toggleExpanded: () => set((s) => ({ expanded: !s.expanded })),
}));

function needsConnect(state: Lfm3VoiceState | null): boolean {
  return !state || state.connectionState === "disconnected" || state.connectionState === "error";
}

interface Lfm3AssistantComposerButtonProps {
  glyph: ToolbarGlyph;
  /** The composer's dictation, kept on a long press. */
  onDictationPress: () => void;
  isDictationStartEnabled: boolean;
}

/**
 * Replaces the composer's dictation and voice mode buttons (FORK_VOICE_ASSISTANT_IN_COMPOSER).
 * A press connects the hands-free assistant, or shows and hides its card once connected.
 */
export function Lfm3AssistantComposerButton({
  glyph,
  onDictationPress,
  isDictationStartEnabled,
}: Lfm3AssistantComposerButtonProps): ReactElement {
  const { client, state } = useSharedLfm3Voice();
  const hosts = useHosts();
  const isLive = !needsConnect(state);

  const handlePress = useCallback(() => {
    if (!needsConnect(state)) {
      useAssistantCardUi.getState().toggleOpen();
      return;
    }
    const voice = client ?? getSharedLfm3VoiceClient(resolveHomelabDaemonTarget(hosts));
    useAssistantCardUi.getState().show();
    voice.connect(getLfm3WsUrl());
  }, [client, hosts, state]);

  const handleLongPress = useCallback(() => {
    if (isDictationStartEnabled) onDictationPress();
  }, [isDictationStartEnabled, onDictationPress]);

  const buttonStyle = useCallback(
    ({ hovered, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.toolbarButton,
      Boolean(hovered || pressed) && styles.toolbarButtonHovered,
      isLive && styles.toolbarButtonLive,
    ],
    [isLive],
  );

  const renderIcon = useCallback(
    ({ hovered }: PressableStateCallbackType & { hovered?: boolean }) => {
      let mapping =
        toolbarGlyphTone(glyph, Boolean(hovered)) === "foreground" ? fgMapping : mutedMapping;
      if (isLive) mapping = accentMapping;
      return (
        <ThemedAudioLines size={glyph.size} strokeWidth={glyph.strokeWidth} uniProps={mapping} />
      );
    },
    [glyph, isLive],
  );

  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={handlePress}
        onLongPress={handleLongPress}
        accessibilityRole="button"
        accessibilityLabel={isLive ? "Carte de l'assistant vocal" : "Connecter l'assistant vocal"}
        accessibilityHint="Appui long : dictée"
        style={buttonStyle}
      >
        {renderIcon}
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <Text style={styles.tooltipText}>Assistant vocal · appui long : dictée</Text>
      </TooltipContent>
    </Tooltip>
  );
}

/** Above the composer input in every conversation while the assistant is connected. */
export function Lfm3AssistantCard(): ReactElement | null {
  const { client, state } = useSharedLfm3Voice();
  const open = useAssistantCardUi((s) => s.open);
  const expanded = useAssistantCardUi((s) => s.expanded);
  const toggleExpanded = useAssistantCardUi((s) => s.toggleExpanded);

  const handleToggleMic = useCallback(() => {
    if (client && state) void client.setHandsFree(!state.handsFree);
  }, [client, state]);
  const handleStopTalking = useCallback(() => client?.cancelResponse(), [client]);
  const handleHangUp = useCallback(() => client?.disconnect(), [client]);

  const status = useMemo(() => (state ? summarizeLfm3Status(state) : null), [state]);
  const lastTool = state?.toolLogs[0];
  const toolLine = useMemo(() => (lastTool ? describeLfm3Tool(lastTool) : null), [lastTool]);

  if (!client || !state || !status || !open || !isLfm3AssistantActive(state)) return null;
  const isReady = state.connectionState === "ready";
  const reply = state.streamingText.trim();

  return (
    <View style={styles.card} testID="lfm3-assistant-card">
      <View style={styles.header}>
        <StatusBadge label={status.label} variant={status.variant} />
        <View style={styles.headerSpacer} />
        <Button
          size="sm"
          variant="ghost"
          leftIcon={state.handsFree ? Mic : MicOff}
          onPress={handleToggleMic}
          disabled={!isReady}
          accessibilityLabel={state.handsFree ? "Couper le micro" : "Ouvrir le micro"}
        />
        {state.isGenerating || state.speaking ? (
          <Button
            size="sm"
            variant="ghost"
            leftIcon={Square}
            onPress={handleStopTalking}
            accessibilityLabel="Arrêter de parler"
          />
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          leftIcon={PhoneOff}
          onPress={handleHangUp}
          accessibilityLabel="Raccrocher l'assistant"
        />
        <Button
          size="sm"
          variant="ghost"
          leftIcon={expanded ? ChevronDown : ChevronUp}
          onPress={toggleExpanded}
          accessibilityLabel={expanded ? "Replier la carte" : "Déplier la carte"}
        />
      </View>
      {expanded ? <Lfm3TurnTrace heard={state.heard} tools={state.toolLogs} /> : null}
      {expanded && reply ? (
        <Text style={styles.reply} numberOfLines={3}>
          {reply}
        </Text>
      ) : null}
      {expanded && toolLine ? (
        <Text style={styles.meta} numberOfLines={1}>
          {toolLine}
        </Text>
      ) : null}

      {expanded && state.lastError ? (
        <Text style={styles.error} numberOfLines={2}>
          {state.lastError}
        </Text>
      ) : null}
    </View>
  );
}

const ThemedAudioLines = withUnistyles(AudioLines);
const fgMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const accentMapping = (theme: Theme) => ({ color: theme.colors.accent });

/** What the model heard and the calls it made, raw, to see why it answered the way it did. */
function Lfm3TurnTrace({
  heard,
  tools,
}: {
  heard: string;
  tools: Lfm3ToolLogEntry[];
}): ReactElement {
  return (
    <>
      {heard ? (
        <Text style={styles.meta} numberOfLines={2}>
          {`Entendu : « ${heard} »`}
        </Text>
      ) : null}
      {tools.slice(0, 3).map((entry) => (
        <Text key={`${entry.id}-${entry.ts}`} style={styles.call} numberOfLines={2}>
          {describeLfm3ToolCall(entry)}
        </Text>
      ))}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  card: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface1,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    marginBottom: theme.spacing[2],
    gap: theme.spacing[1],
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  headerSpacer: {
    flex: 1,
  },
  reply: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
  meta: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  call: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.code,
    fontFamily: "monospace",
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
  },
  toolbarButton: {
    ...toolbarSlot(),
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  toolbarButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
  toolbarButtonLive: {
    backgroundColor: theme.colors.surface3,
  },
  tooltipText: {
    color: theme.colors.popoverForeground,
    fontSize: theme.fontSize.sm,
  },
}));
