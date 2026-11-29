import { Mic } from "lucide-react-native";
import { useCallback, useSyncExternalStore, type ReactElement } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";
import { usePathname } from "expo-router";
import { Button } from "@/components/ui/button";
import { FORK_VOICE_ASSISTANT_IN_COMPOSER } from "./fork-features";
import { peekSharedLfm3VoiceClient, subscribeSharedLfm3VoiceClient } from "./lfm3-voice-shared";
import { shouldShowLfm3Indicator, summarizeLfm3Status } from "./lfm3-voice-summary";

const noopSubscribe = () => () => undefined;

/**
 * The voice assistant keeps listening after leaving the Team screen (see lfm3-voice-shared), so a
 * small pill shows it on every other screen; a tap hangs up. Hidden on the Team screen, which has
 * the full panel, and on conversation screens, whose composer has the assistant card.
 */
export function Lfm3VoiceIndicator(): ReactElement | null {
  const client = useSyncExternalStore(
    subscribeSharedLfm3VoiceClient,
    peekSharedLfm3VoiceClient,
    peekSharedLfm3VoiceClient,
  );
  const state = useSyncExternalStore(
    client ? client.subscribe : noopSubscribe,
    () => client?.getState() ?? null,
    () => client?.getState() ?? null,
  );
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const hangUp = useCallback(() => client?.disconnect(), [client]);
  if (
    !client ||
    !state ||
    state.connectionState !== "ready" ||
    !shouldShowLfm3Indicator(pathname, FORK_VOICE_ASSISTANT_IN_COMPOSER)
  ) {
    return null;
  }
  const label = summarizeLfm3Status(state).label;
  return (
    <View style={[styles.pill, { bottom: insets.bottom + 72 }]} pointerEvents="box-none">
      <Button
        size="sm"
        variant="default"
        leftIcon={Mic}
        onPress={hangUp}
        accessibilityLabel="Couper l'assistant vocal"
      >
        {`${label} · toucher pour couper`}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  pill: {
    position: "absolute",
    right: theme.spacing[3],
    zIndex: 1000,
    elevation: 8,
  },
}));
