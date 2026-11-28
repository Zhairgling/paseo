/** Audio files Paseo plays itself: in a reply's inline player and in the audio file panel. */
export const AUDIO_FILE_EXTENSIONS = [
  "wav",
  "mp3",
  "ogg",
  "oga",
  "opus",
  "m4a",
  "aac",
  "flac",
] as const;

const AUDIO_EXTENSION_SET: ReadonlySet<string> = new Set(AUDIO_FILE_EXTENSIONS);
const EXTENSION_PATTERN = AUDIO_FILE_EXTENSIONS.join("|");

// A path token ends at whitespace, quotes, brackets, backticks or trailing sentence punctuation.
const AUDIO_PATH_PATTERN = new RegExp(
  String.raw`(?:^|[\s\`'"(\[<])((?:~\/|\.{0,2}\/|\/)?[\wÀ-ɏ@%+\-][\wÀ-ɏ@%+.\-]*(?:\/[\wÀ-ɏ@%+.\-]+)*\.(?:${EXTENSION_PATTERN}))(?=$|[\s\`'")\]>,;:!?]|\.(?:\s|$))`,
  "gi",
);

export function isAudioFilePath(path: string): boolean {
  const name =
    path
      .trim()
      .replace(/[?#].*$/, "")
      .split(/[\\/]/)
      .pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && AUDIO_EXTENSION_SET.has(name.slice(dot + 1).toLowerCase());
}

/** The audio file paths a reply mentions, in order of first mention, each once. */
export function extractAudioPaths(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(AUDIO_PATH_PATTERN)) {
    const path = match[1];
    if (path && !/^[a-z][a-z0-9+.-]*:/i.test(path)) seen.add(path);
  }
  return [...seen];
}

/** Workspace-relative form used to match a tapped link with the player of the same file. */
export function audioPathKey(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

type PlayRequestListener = () => void;
const listeners = new Map<string, PlayRequestListener[]>();

/** An inline player registers here so a tapped link to its file plays it in place. */
export function subscribeAudioPlayRequests(key: string, listener: PlayRequestListener): () => void {
  const list = listeners.get(key) ?? [];
  list.push(listener);
  listeners.set(key, list);
  return () => {
    const current = listeners.get(key);
    if (!current) return;
    const next = current.filter((entry) => entry !== listener);
    if (next.length > 0) listeners.set(key, next);
    else listeners.delete(key);
  };
}

/**
 * Asks the most recently mounted inline player of this file to play. False when no reply on
 * screen has a player for it, so the caller opens the file another way.
 */
export function requestAudioPlay(key: string): boolean {
  const list = listeners.get(key);
  const listener = list?.[list.length - 1];
  if (!listener) return false;
  listener();
  return true;
}
