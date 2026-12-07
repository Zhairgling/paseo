import * as Speech from "expo-speech";
import { useCallback, useSyncExternalStore } from "react";
import { trackUsageEvent } from "@/homelab/usage-stats";
import { resolveActiveOnDeviceTts, useOnDeviceSpeechStore } from "@/stores/ondevice-speech-store";
import { prepareTextForSpeech } from "@/utils/speech-text";
import { getOnDeviceSpeechModule } from "../../modules/aju-ondevice-speech";

let activeSpeakingId: string | null = null;
let speakSequence = 0;
const listeners = new Set<() => void>();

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
