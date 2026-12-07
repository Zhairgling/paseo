import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { AudioCaptureStartError, type AudioCaptureStartFailure } from "@/audio";
import type { TextSelectionRange } from "@/dictation/composer-dictation-zone";
import {
  DEFAULT_FINALIZE_TIMEOUT_MS,
  LiveDictationSession,
} from "@/dictation/live-dictation-session";
import {
  BLADE_QWEN_ASR_URL,
  checkQwenAsrHealth,
  decodeBase64Pcm16,
  transcribeQwenAsr,
} from "@/dictation/qwen-asr-client";
import { applyVoiceCommands } from "@/dictation/voice-commands";
import { useDictationAudioSource } from "@/hooks/use-dictation-audio-source";
import { isOnDeviceAsrReady, useOnDeviceSpeechStore } from "@/stores/ondevice-speech-store";
import { registerBeforeReadAloudListener, stopReadAloud } from "@/utils/read-aloud";
import { getOnDeviceSpeechModule } from "../../modules/aju-ondevice-speech";

export interface UseLiveDictationOptions {
  conversationKey: string;
  isPaneFocused: boolean;
  onZoneRendered: (rendered: { text: string; selection: TextSelectionRange }) => void;
  onError?: (message: string) => void;
  canStart?: () => boolean;
}

export interface UseLiveDictationResult {
  isDictating: boolean;
  isFinalizing: boolean;
  isDictatingActive: () => boolean;
  volume: number;
  error: string | null;
  startError: AudioCaptureStartFailure | null;
  clearStartError: () => void;
  startLiveDictation: (initialText: string, initialSelection: TextSelectionRange) => Promise<void>;
  stopLiveDictation: () => Promise<void>;
  finalizeBeforeSend: () => Promise<{ text: string; hadUncommittedAudio: boolean } | null>;
  freezeByUserInteraction: () => void;
}

export function useLiveDictation(options: UseLiveDictationOptions): UseLiveDictationResult {
  const { conversationKey, isPaneFocused, onZoneRendered, onError, canStart } = options;

  const [isDictating, setIsDictating] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [volume, setVolume] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [startError, setStartError] = useState<AudioCaptureStartFailure | null>(null);
  const clearStartError = useCallback(() => setStartError(null), []);

  const isDictatingRef = useRef(false);
  const isFinalizingRef = useRef(false);
  const actionGateRef = useRef({ starting: false, stopping: false });
  const usingParakeetFallbackRef = useRef(false);
  const parakeetBaseRef = useRef<{
    text: string;
    selection: TextSelectionRange;
  } | null>(null);

  const onZoneRenderedRef = useRef(onZoneRendered);
  onZoneRenderedRef.current = onZoneRendered;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const canStartRef = useRef(canStart);
  canStartRef.current = canStart;

  const onDeviceAsrReady = useOnDeviceSpeechStore(isOnDeviceAsrReady);
  const onDeviceAsrReadyRef = useRef(onDeviceAsrReady);
  onDeviceAsrReadyRef.current = onDeviceAsrReady;

  const sessionRef = useRef<LiveDictationSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new LiveDictationSession(
      {
        onZoneRendered: (rendered) => {
          onZoneRenderedRef.current(rendered);
        },
        onVolumeLevel: (level) => {
          setVolume(level);
        },
        onError: (message, details) => {
          const fullMsg = details.hasUncommittedAudio
            ? `${message} L'audio récent n'a pas pu être transcrit.`
            : message;
          setError(fullMsg);
          onErrorRef.current?.(fullMsg);
        },
      },
      {
        transcribe: (pcm16, opts) =>
          transcribeQwenAsr(pcm16, {
            baseUrl: BLADE_QWEN_ASR_URL,
            vocabulary: useOnDeviceSpeechStore.getState().dictationVocabulary,
            signal: opts.signal,
            timeoutMs: opts.timeoutMs,
          }),
      },
    );
  }

  const audio = useDictationAudioSource({
    onPcmSegment: (base64Pcm) => {
      if (!isDictatingRef.current) return;
      if (usingParakeetFallbackRef.current) {
        getOnDeviceSpeechModule()?.feedAsrPcm(base64Pcm);
        return;
      }
      const pcm16 = decodeBase64Pcm16(base64Pcm);
      sessionRef.current?.feedPcm(pcm16);
    },
    onError: (err) => {
      setError(err.message);
      onErrorRef.current?.(err.message);
    },
    onInterruption: () => {
      freezeImmediatelyImpl();
    },
  });

  const audioStopRef = useRef(audio.stop);
  audioStopRef.current = audio.stop;

  const freezeImmediatelyImpl = useCallback(() => {
    const wasActive = isDictatingRef.current || isFinalizingRef.current;
    isDictatingRef.current = false;
    isFinalizingRef.current = false;
    setIsDictating(false);
    setIsFinalizing(false);
    setVolume(0);

    if (usingParakeetFallbackRef.current) {
      usingParakeetFallbackRef.current = false;
      parakeetBaseRef.current = null;
      getOnDeviceSpeechModule()?.cancelAsr();
    }

    sessionRef.current?.freezeImmediately();
    if (wasActive) {
      void audioStopRef.current().catch(() => undefined);
    }
  }, []);

  // Parakeet fallback listener (only used if Blade is unreachable and Parakeet is already downloaded).
  useEffect(() => {
    if (!onDeviceAsrReady) return;
    const mod = getOnDeviceSpeechModule();
    if (!mod) return;
    const sub = mod.addListener("onAsrPartial", (event) => {
      if (!usingParakeetFallbackRef.current || !isDictatingRef.current) return;
      const base = parakeetBaseRef.current;
      if (!base) return;
      const cleaned = applyVoiceCommands(event.text ?? "");
      if (!cleaned) return;
      const start = Math.min(base.selection.start, base.selection.end);
      const end = Math.max(base.selection.start, base.selection.end);
      const prefix = base.text.slice(0, start);
      const suffix = base.text.slice(end);
      const pad = prefix.length > 0 && !/[\s\n]$/.test(prefix) ? " " : "";
      const nextText = `${prefix}${pad}${cleaned}${suffix}`;
      const cursor = prefix.length + pad.length + cleaned.length;
      onZoneRenderedRef.current({
        text: nextText,
        selection: { start: cursor, end: cursor },
      });
    });
    return () => {
      sub.remove();
    };
  }, [onDeviceAsrReady]);

  // Freeze immediately when app goes to background or screen turns off.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" && (isDictatingRef.current || isFinalizingRef.current)) {
        freezeImmediatelyImpl();
      }
    });
    return () => {
      sub.remove();
    };
  }, [freezeImmediatelyImpl]);

  // Freeze immediately when TTS ("Lire") starts so dictation never transcribes Iris.
  useEffect(() => {
    return registerBeforeReadAloudListener(() => {
      if (isDictatingRef.current || isFinalizingRef.current) {
        freezeImmediatelyImpl();
      }
    });
  }, [freezeImmediatelyImpl]);

  // Freeze on conversation switch or screen blur/unmount.
  const prevConversationKeyRef = useRef(conversationKey);
  useEffect(() => {
    if (prevConversationKeyRef.current !== conversationKey) {
      prevConversationKeyRef.current = conversationKey;
      freezeImmediatelyImpl();
    }
  }, [conversationKey, freezeImmediatelyImpl]);

  useEffect(() => {
    if (!isPaneFocused && (isDictatingRef.current || isFinalizingRef.current)) {
      freezeImmediatelyImpl();
    }
  }, [isPaneFocused, freezeImmediatelyImpl]);

  useEffect(() => {
    return () => {
      freezeImmediatelyImpl();
    };
  }, [freezeImmediatelyImpl]);

  const startLiveDictation = useCallback(
    async (initialText: string, initialSelection: TextSelectionRange) => {
      if (actionGateRef.current.starting || actionGateRef.current.stopping) {
        return;
      }
      if (isDictatingRef.current || isFinalizingRef.current) {
        return;
      }
      if (canStartRef.current && !canStartRef.current()) {
        return;
      }

      actionGateRef.current.starting = true;
      stopReadAloud();
      setError(null);
      setStartError(null);
      setVolume(0);
      usingParakeetFallbackRef.current = false;
      parakeetBaseRef.current = null;

      try {
        await audio.start();
        isDictatingRef.current = true;
        setIsDictating(true);
        const sessionGen = sessionRef.current?.start(initialText, initialSelection) ?? 0;

        // Non-blocking health check so capture starts immediately while verifying Blade reachability.
        void (async () => {
          const healthy = await checkQwenAsrHealth({
            baseUrl: BLADE_QWEN_ASR_URL,
            timeoutMs: 1_500,
          });
          if (
            healthy ||
            !isDictatingRef.current ||
            sessionRef.current?.getGenerationId() !== sessionGen
          ) {
            return;
          }
          const mod = onDeviceAsrReadyRef.current ? getOnDeviceSpeechModule() : null;
          if (mod) {
            try {
              sessionRef.current?.freezeImmediately();
              parakeetBaseRef.current = { text: initialText, selection: initialSelection };
              usingParakeetFallbackRef.current = true;
              await mod.startAsr();
              const fallbackNotice = "Blade injoignable : repli sur Parakeet local.";
              setError(fallbackNotice);
              onErrorRef.current?.(fallbackNotice);
              return;
            } catch {
              usingParakeetFallbackRef.current = false;
            }
          }
          const errMsg =
            "Serveur de dictée (Blade) injoignable. Vérifie Tailscale ou le service ASR.";
          setError(errMsg);
          onErrorRef.current?.(errMsg);
        })();
      } catch (err) {
        isDictatingRef.current = false;
        setIsDictating(false);
        await audio.stop().catch(() => undefined);
        const reason: AudioCaptureStartFailure =
          err instanceof AudioCaptureStartError ? err.reason : "startFailed";
        setStartError(reason);
        let msg = "Impossible de démarrer le micro.";
        if (reason === "permissionDenied") {
          msg = "Permission micro refusée.";
        } else if (err instanceof Error) {
          msg = err.message;
        }
        setError(msg);
        onErrorRef.current?.(msg);
      } finally {
        actionGateRef.current.starting = false;
      }
    },
    [audio],
  );

  const finalizeInternal = useCallback(async (): Promise<{
    text: string;
    hadUncommittedAudio: boolean;
  } | null> => {
    if (!isDictatingRef.current || actionGateRef.current.stopping) {
      return null;
    }
    actionGateRef.current.stopping = true;
    isDictatingRef.current = false;
    isFinalizingRef.current = true;
    setIsDictating(false);
    setIsFinalizing(true);
    setVolume(0);

    try {
      await audio.stop().catch(() => undefined);

      if (usingParakeetFallbackRef.current) {
        usingParakeetFallbackRef.current = false;
        const base = parakeetBaseRef.current;
        parakeetBaseRef.current = null;
        const mod = getOnDeviceSpeechModule();
        const raw = mod ? await mod.finishAsr() : "";
        const cleaned = applyVoiceCommands(raw);
        if (base && cleaned) {
          const start = Math.min(base.selection.start, base.selection.end);
          const end = Math.max(base.selection.start, base.selection.end);
          const prefix = base.text.slice(0, start);
          const suffix = base.text.slice(end);
          const pad = prefix.length > 0 && !/[\s\n]$/.test(prefix) ? " " : "";
          const nextText = `${prefix}${pad}${cleaned}${suffix}`;
          const cursor = prefix.length + pad.length + cleaned.length;
          onZoneRenderedRef.current({
            text: nextText,
            selection: { start: cursor, end: cursor },
          });
          return { text: nextText, hadUncommittedAudio: false };
        }
        return { text: base?.text ?? "", hadUncommittedAudio: false };
      }

      if (!sessionRef.current) {
        return null;
      }
      const result = await sessionRef.current.stopAndFinalize(DEFAULT_FINALIZE_TIMEOUT_MS);
      return { text: result.text, hadUncommittedAudio: result.hadUncommittedAudio };
    } finally {
      isFinalizingRef.current = false;
      setIsFinalizing(false);
      actionGateRef.current.stopping = false;
    }
  }, [audio]);

  const stopLiveDictation = useCallback(async () => {
    await finalizeInternal();
  }, [finalizeInternal]);

  const finalizeBeforeSend = useCallback(async () => {
    return finalizeInternal();
  }, [finalizeInternal]);

  const isDictatingActive = useCallback(() => isDictatingRef.current, []);

  return {
    isDictating,
    isFinalizing,
    isDictatingActive,
    volume,
    error,
    startError,
    clearStartError,
    startLiveDictation,
    stopLiveDictation,
    finalizeBeforeSend,
    freezeByUserInteraction: freezeImmediatelyImpl,
  };
}
