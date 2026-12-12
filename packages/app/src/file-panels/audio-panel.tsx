import { useFileUrl } from "@getpaseo/plugin/client";
import type { BuiltinFilePanelProps } from "./panels";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import Pause from "lucide-react-native/icons/pause";
import Play from "lucide-react-native/icons/play";
import RotateCcw from "lucide-react-native/icons/rotate-ccw";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { FilePanelLoading } from "./loading";

/** Audio: plays the file as soon as it opens, so tapping a link to it is enough to hear it. */
export function AudioFilePanel({ file }: BuiltinFilePanelProps) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{url.error.message}</Text>
      </View>
    );
  }
  // A new file, or a new version of it, gets a new player view: expo-audio swaps the player
  // object but its status hook keeps the previous player's state, which stalled the next file.
  return <AudioPlayerView key={url.url} uri={url.url} name={file.name} />;
}

function AudioPlayerView({ uri, name }: { uri: string; name: string }) {
  const { t } = useTranslation();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  // play() before the source has loaded is queued by the player, so start at once.
  useEffect(() => {
    player.play();
  }, [player]);

  const duration = status.duration > 0 ? status.duration : 0;
  const ended = !status.playing && duration > 0 && status.currentTime >= duration - 0.05;
  const progress = duration > 0 ? Math.min(1, status.currentTime / duration) : 0;

  const playing = status.playing;
  const finished = ended || status.didJustFinish;
  const toggle = useCallback(() => {
    if (playing) {
      player.pause();
      return;
    }
    // A finished player stays at its end; play() would end again at once.
    if (finished) void player.seekTo(0);
    player.play();
  }, [finished, player, playing]);

  const replay = useCallback(() => {
    void player.seekTo(0);
    player.play();
  }, [player]);

  return (
    <View style={styles.center} testID="audio-file-preview">
      <View style={styles.card}>
        <Text style={styles.name} numberOfLines={2}>
          {name}
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.time}>
          {formatTime(status.currentTime)} / {formatTime(duration)}
        </Text>
        <View style={styles.controls}>
          <Button
            variant="default"
            leftIcon={status.playing ? Pause : Play}
            onPress={toggle}
            testID="audio-file-toggle"
          >
            {status.playing
              ? t("panels.file.filePanels.audioPause")
              : t("panels.file.filePanels.audioPlay")}
          </Button>
          <Button variant="outline" leftIcon={RotateCcw} onPress={replay}>
            {t("panels.file.filePanels.audioReplay")}
          </Button>
        </View>
      </View>
    </View>
  );
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

const styles = StyleSheet.create((theme) => ({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
  },
  card: {
    width: "100%",
    maxWidth: 480,
    gap: theme.spacing[3],
  },
  name: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.border,
    overflow: "hidden",
  },
  fill: {
    height: 6,
    backgroundColor: theme.colors.foreground,
  },
  time: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  controls: {
    flexDirection: "row",
    justifyContent: "center",
    gap: theme.spacing[2],
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
