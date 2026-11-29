import { Mic } from "lucide-react-native";
import { useCallback, useSyncExternalStore, type ReactElement } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";
import { usePathname } from "expo-router";
import { Button } from "@/components/ui/button";
import { peekSharedLfm3VoiceClient, subscribeSharedLfm3VoiceClient } from "./lfm3-voice-shared";

const noopSubscribe = () => () => undefined;

function voiceLabel(state: {
  userSpeaking: boolean;
  isGenerating: boolean;
  handsFree: boolean;
}): string {
  if (state.userSpeaking) return "Je t'écoute…";
  if (state.isGenerating) return "Je réponds…";
  if (state.handsFree) return "Micro ouvert";
  return "Assistant connecté";
}

/**
 * The voice assistant keeps listening after leaving the Team screen (see lfm3-voice-shared), so a
 * small pill shows it on every other screen; a tap hangs up. Hidden on the Team screen, which has
 * the full panel.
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
  if (!client || !state || state.connectionState !== "ready" || pathname.startsWith("/team")) {
    return null;
  }
  const label = voiceLabel(state);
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
