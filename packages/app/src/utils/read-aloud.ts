import * as Speech from "expo-speech";
import { useCallback, useSyncExternalStore } from "react";
import { trackUsageEvent } from "@/homelab/usage-stats";
import { resolveActiveOnDeviceTts, useOnDeviceSpeechStore } from "@/stores/ondevice-speech-store";
import { getOnDeviceSpeechModule } from "../../modules/aju-ondevice-speech";

/** Fallback outside Android when the native iris-texte library is unavailable. */
function cleanRawSpeechFallback(rawText: string): string {
  return rawText
    .replace(/\r\n/g, "\n")
    .replace(/```[\s\S]*?```/g, "\nBloc de code.\n")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~>#]+/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Prepares Markdown text for speech using native iris-texte on Android, with a simple cleanup fallback elsewhere. */
export function prepareTextForSpeech(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return "";
  }
  const native = getOnDeviceSpeechModule();
  if (native) {
    return native.prepareSpeechText(trimmed);
  }
  return cleanRawSpeechFallback(trimmed);
}

let voiceWarmedUp = false;

/** Loads the on-device voice ahead of the first "Lire", once per app run. */
function warmUpVoice(): void {
  if (voiceWarmedUp) return;
  const config = resolveActiveOnDeviceTts(useOnDeviceSpeechStore.getState());
  const native = config ? getOnDeviceSpeechModule() : null;
  if (!config || !native || config.engine === "supertonic-3") return;
  voiceWarmedUp = true;
  void native.preloadModel("tts-pocket-fr").catch(() => {
    voiceWarmedUp = false;
  });
}

useOnDeviceSpeechStore.subscribe?.(warmUpVoice);
warmUpVoice();

let activeSpeakingId: string | null = null;
let speakSequence = 0;
const listeners = new Set<() => void>();
const beforeStartListeners = new Set<() => void>();

/**
 * Registers a callback invoked right before TTS playback starts
 * (e.g. to stop active live dictation so it does not transcribe Iris).
 */
export function registerBeforeReadAloudListener(listener: () => void): () => void {
  beforeStartListeners.add(listener);
  return () => {
    beforeStartListeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getActiveSpeakingId(): string | null {
  return activeSpeakingId;
}

/** True while a message is being read aloud with the device voice. */
export function isReadAloudActive(): boolean {
  return activeSpeakingId !== null;
}

export function stopReadAloud(): void {
  trackUsageEvent("speech.stop");
  speakSequence += 1;
  if (activeSpeakingId !== null) {
    activeSpeakingId = null;
    notify();
  }
  getOnDeviceSpeechModule()?.stopSpeaking();
  void Speech.stop();
}

export function startReadAloud(id: string, rawText: string): void {
  const cleaned = prepareTextForSpeech(rawText);
  if (!cleaned) {
    return;
  }
  for (const listener of beforeStartListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors so TTS playback always proceeds.
    }
  }
  trackUsageEvent("speech.read_aloud");

  speakSequence += 1;
  const seq = speakSequence;
  getOnDeviceSpeechModule()?.stopSpeaking();
  void Speech.stop();
  activeSpeakingId = id;
  notify();

  const onDeviceConfig = resolveActiveOnDeviceTts(useOnDeviceSpeechStore.getState());
  const native = onDeviceConfig ? getOnDeviceSpeechModule() : null;
  if (native && onDeviceConfig) {
    void native
      .speak(cleaned, onDeviceConfig)
      .catch((err) => {
        console.warn("[read-aloud] On-device TTS failed:", err);
      })
      .finally(() => {
        if (speakSequence === seq && activeSpeakingId === id) {
          activeSpeakingId = null;
          notify();
        }
      });
    return;
  }

  Speech.speak(cleaned, {
    language: "fr-FR",
    rate: 1.15,
    onDone: () => {
      if (speakSequence === seq && activeSpeakingId === id) {
        activeSpeakingId = null;
        notify();
      }
    },
    onStopped: () => {
      if (speakSequence === seq && activeSpeakingId === id) {
        activeSpeakingId = null;
        notify();
      }
    },
    onError: () => {
      if (speakSequence === seq && activeSpeakingId === id) {
        activeSpeakingId = null;
        notify();
      }
    },
  });
}

export function restartReadAloud(id: string, rawText: string): void {
  startReadAloud(id, rawText);
}

export function toggleReadAloud(id: string, rawText: string): void {
  if (activeSpeakingId === id) {
    stopReadAloud();
    return;
  }

  startReadAloud(id, rawText);
}

export function useReadAloud(id: string): {
  isSpeaking: boolean;
  toggle: (rawText: string) => void;
} {
  const currentId = useSyncExternalStore(subscribe, getActiveSpeakingId, getActiveSpeakingId);
  const toggle = useCallback(
    (rawText: string) => {
      toggleReadAloud(id, rawText);
    },
    [id],
  );
  return { isSpeaking: currentId === id, toggle };
}
