import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import AlertCircle from "lucide-react-native/icons/circle-alert";
import Pause from "lucide-react-native/icons/pause";
import Play from "lucide-react-native/icons/play";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { normalizeInlinePathTarget } from "@/assistant-file-links/parse";
import {
  persistAttachmentFromBytes,
  releaseAttachmentPreviewUrl,
  resolveAttachmentPreviewUrl,
} from "@/attachments/service";
import { createPreviewAttachmentId, getFileNameFromPath } from "@/attachments/utils";
import { Button } from "@/components/ui/button";
import { audioPathKey, extractAudioPaths, subscribeAudioPlayRequests } from "./audio-paths";

type ReadClient = Pick<DaemonClient, "readFile">;

/** One player per audio file a completed reply mentions, so tapping is enough to hear it. */
export const InlineAudioPlayers = memo(function InlineAudioPlayers({
  text,
  workspaceRoot,
  client,
}: {
  text: string;
  workspaceRoot?: string;
  client?: ReadClient | null;
}) {
  const files = useMemo(() => {
    if (!workspaceRoot) return [];
    return extractAudioPaths(text).flatMap((raw) => {
      const file = normalizeInlinePathTarget(raw, workspaceRoot)?.file;
      return file ? [file] : [];
    });
  }, [text, workspaceRoot]);
  if (files.length === 0 || !workspaceRoot || !client) return null;
  return (
    <View style={styles.list} testID="inline-audio-players">
      {files.map((file) => (
        <InlineAudioPlayer key={file} file={file} workspaceRoot={workspaceRoot} client={client} />
      ))}
    </View>
  );
});

type Source =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; uri: string }
  | { status: "error"; message: string };

function InlineAudioPlayer({
  file,
  workspaceRoot,
  client,
}: {
  file: string;
  workspaceRoot: string;
  client: ReadClient;
}) {
  const [source, setSource] = useState<Source>({ status: "idle" });
  const release = useRef<(() => void) | null>(null);
  const name = getFileNameFromPath(file) ?? file;

  useEffect(() => () => release.current?.(), []);

  // The bytes are read on the first tap only: a reply can mention many files.
  const load = useCallback(async () => {
    setSource({ status: "loading" });
    try {
      const read = await client.readFile(workspaceRoot, file);
      const attachment = await persistAttachmentFromBytes({
        id: createPreviewAttachmentId({
          mimeType: read.mime,
          path: `${workspaceRoot}/${file}`,
          contentLength: read.bytes.byteLength,
          contentKey: read.revision ?? read.modifiedAt,
        }),
        bytes: read.bytes,
        mimeType: read.mime,
        fileName: name,
      });
      const uri = await resolveAttachmentPreviewUrl(attachment);
      release.current?.();
      release.current = () => void releaseAttachmentPreviewUrl({ attachment, url: uri });
      setSource({ status: "ready", uri });
    } catch (error) {
      setSource({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [client, file, name, workspaceRoot]);

  // A tapped link to this file in the reply plays it here instead of opening a panel.
  const [playRequest, setPlayRequest] = useState(0);
  useEffect(
    () =>
      subscribeAudioPlayRequests(audioPathKey(file), () => {
        setPlayRequest((value) => value + 1);
      }),
    [file],
  );
  useEffect(() => {
    if (playRequest > 0 && (source.status === "idle" || source.status === "error")) void load();
  }, [load, playRequest, source.status]);

  if (source.status === "ready") {
    return <LoadedAudio key={source.uri} uri={source.uri} name={name} playRequest={playRequest} />;
  }
  return (
    <View style={styles.row}>
      <Button
        size="sm"
        variant="outline"
        leftIcon={source.status === "error" ? AlertCircle : Play}
        loading={source.status === "loading"}
        onPress={load}
        testID="inline-audio-play"
      >
        {name}
      </Button>
      {source.status === "error" ? (
        <Text style={styles.error} numberOfLines={2}>
          {source.message}
        </Text>
      ) : null}
    </View>
  );
}

function LoadedAudio({
  uri,
  name,
  playRequest,
}: {
  uri: string;
  name: string;
  playRequest: number;
}) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  // Mounted by a tap: play at once (play() before the source loads is queued by the player).
  // A later tap on the link replays from the start.
  useEffect(() => {
    void player.seekTo(0);
    player.play();
  }, [player, playRequest]);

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

  const fillStyle = useMemo(
    () => [styles.fill, { width: `${progress * 100}%` as const }],
    [progress],
  );

  return (
    <View style={styles.row} testID="inline-audio-loaded">
      <Button
        size="sm"
        variant={playing ? "default" : "outline"}
        leftIcon={playing ? Pause : Play}
        onPress={toggle}
        testID="inline-audio-toggle"
      >
        {name}
      </Button>
      <View style={styles.track}>
        <View style={fillStyle} />
      </View>
      <Text style={styles.time}>
        {formatTime(status.currentTime)} / {formatTime(duration)}
      </Text>
    </View>
  );
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const styles = StyleSheet.create((theme) => ({
  list: {
    gap: theme.spacing[2],
    marginTop: theme.spacing[2],
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
  track: {
    flexGrow: 1,
    flexBasis: 80,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.border,
    overflow: "hidden",
  },
  fill: {
    height: 4,
    backgroundColor: theme.colors.foreground,
  },
  time: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
    flexShrink: 1,
  },
}));
