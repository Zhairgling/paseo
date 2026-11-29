import { type DaemonHttpTarget } from "./api";
import { registerLfm3Controller } from "./app-control-bridge";
import { DEFAULT_LFM3_WS_URL, Lfm3VoiceClient } from "./lfm3-voice-client";

/**
 * One voice client for the whole app. It used to live in the Team panel, so `switch_session`
 * (which leaves the Team screen) unmounted the panel and hung up mid-turn (29/11 on the phone):
 * the assistant must survive navigation. The panel and the global indicator are only views.
 */
let shared: Lfm3VoiceClient | null = null;
let wsUrl = DEFAULT_LFM3_WS_URL;
const createdListeners = new Set<() => void>();

/** For views mounted before the client exists (the global indicator). */
export function subscribeSharedLfm3VoiceClient(listener: () => void): () => void {
  createdListeners.add(listener);
  return () => createdListeners.delete(listener);
}

export function getSharedLfm3VoiceClient(target: DaemonHttpTarget): Lfm3VoiceClient {
  if (!shared) {
    shared = new Lfm3VoiceClient(target, wsUrl);
    for (const listener of createdListeners) listener();
  } else {
    shared.setTarget(target);
  }
  return shared;
}

export function peekSharedLfm3VoiceClient(): Lfm3VoiceClient | null {
  return shared;
}

export function getLfm3WsUrl(): string {
  return wsUrl;
}

export function setLfm3WsUrl(url: string): void {
  wsUrl = url.trim() || DEFAULT_LFM3_WS_URL;
}

/** App Control `lfm3.*` commands, registered once at the app root. */
export function registerSharedLfm3Controller(target: DaemonHttpTarget): () => void {
  const client = getSharedLfm3VoiceClient(target);
  return registerLfm3Controller({
    connect: (options) => client.connect(wsUrl, options),
    disconnect: () => client.disconnect(),
    sendText: (t) => client.sendTextPrompt(t),
    cancel: () => client.cancelResponse(),
    sendAudio: (pcm, more) => client.sendAudioClip(pcm, more),
    getState: () => client.getTestSnapshot(),
  });
}
