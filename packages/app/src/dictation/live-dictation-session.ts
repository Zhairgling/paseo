import {
  AudioSegmenter,
  type AudioSegmenterConfig,
  type CommittedAudioSegment,
} from "./audio-segmenter";
import {
  createDictationZone,
  renderDictationZone,
  type DictationZoneSnapshot,
  type TextSelectionRange,
} from "./composer-dictation-zone";
import { transcribeQwenAsr } from "./qwen-asr-client";
import { applyVoiceCommands } from "./voice-commands";

export const DEFAULT_PARTIAL_INTERVAL_MS = 450;
export const DEFAULT_FINALIZE_TIMEOUT_MS = 2_500;

export type TranscribeFn = (
  pcm16: Int16Array,
  options: { signal: AbortSignal; timeoutMs?: number },
) => Promise<string>;

export interface LiveDictationSessionCallbacks {
  onZoneRendered: (rendered: { text: string; selection: TextSelectionRange }) => void;
  onVolumeLevel?: (level: number) => void;
  onError?: (message: string, details: { hasUncommittedAudio: boolean }) => void;
  onLatencySample?: (ms: number) => void;
}

export interface LiveDictationSessionConfig {
  partialIntervalMs?: number;
  segmenter?: AudioSegmenterConfig;
  transcribe?: TranscribeFn;
  now?: () => number;
}

/**
 * Pure TypeScript coordinator for continuous live dictation:
 * - Segments speech on pauses without ending the turn
 * - Guarantees at most 1 HTTP transcription request in flight at a time (-np 1 on Blade)
 * - Uses a monotonic generationId so late / out-of-order responses never write after stop or user edit
 */
export class LiveDictationSession {
  private readonly segmenter: AudioSegmenter;
  private readonly partialIntervalMs: number;
  private readonly transcribe: TranscribeFn;
  private readonly now: () => number;
  private readonly callbacks: LiveDictationSessionCallbacks;

  private generationId = 0;
  private active = false;
  private zone: DictationZoneSnapshot | null = null;
  private inFlight = false;
  private inFlightController: AbortController | null = null;
  private pendingPartialNeeded = false;
  private lastPartialStartedAt = 0;
  private committedQueue: CommittedAudioSegment[] = [];
  private partialTimer: ReturnType<typeof setTimeout> | null = null;
  private uncommittedAudioOnError = false;

  constructor(callbacks: LiveDictationSessionCallbacks, config: LiveDictationSessionConfig = {}) {
    this.callbacks = callbacks;
    this.partialIntervalMs = config.partialIntervalMs ?? DEFAULT_PARTIAL_INTERVAL_MS;
    this.segmenter = new AudioSegmenter(config.segmenter);
    this.transcribe =
      config.transcribe ??
      ((pcm16, opts) =>
        transcribeQwenAsr(pcm16, { signal: opts.signal, timeoutMs: opts.timeoutMs }));
    this.now = config.now ?? (() => Date.now());
  }

  isActive(): boolean {
    return this.active;
  }

  getGenerationId(): number {
    return this.generationId;
  }

  hasUncommittedAudioError(): boolean {
    return this.uncommittedAudioOnError;
  }

  /** Starts a new live dictation session anchored at the current text and selection. */
  start(initialText: string, initialSelection: TextSelectionRange): number {
    this.abortInFlight();
    this.clearPartialTimer();
    this.generationId += 1;
    this.active = true;
    this.segmenter.reset();
    this.committedQueue = [];
    this.pendingPartialNeeded = false;
    this.lastPartialStartedAt = 0;
    this.uncommittedAudioOnError = false;
    this.zone = createDictationZone(initialText, initialSelection);
    return this.generationId;
  }

  /** Feeds a 16 kHz mono PCM16 chunk while listening. */
  feedPcm(chunk: Int16Array): void {
    if (!this.active || !this.zone) return;

    const result = this.segmenter.feed(chunk);
    this.callbacks.onVolumeLevel?.(result.level);

    if (result.committedSegments.length > 0) {
      for (const seg of result.committedSegments) {
        this.committedQueue.push(seg);
      }
      // Clear activePartial because the segment just moved to committedQueue;
      // keep it visually until finalization replaces it smoothly, or kick pump immediately.
      this.pump();
      return;
    }

    if (result.hasActiveSpeech) {
      this.schedulePartial();
    }
  }

  /**
   * Freezes the visible text immediately and drops any in-flight/pending requests.
   * Used when the user touches/edits the text, switches conversation, app backgrounds, or TTS starts.
   */
  freezeImmediately(): void {
    this.generationId += 1;
    this.active = false;
    this.clearPartialTimer();
    this.abortInFlight();
    this.committedQueue = [];
    this.pendingPartialNeeded = false;
    this.segmenter.reset();
    this.zone = null;
    this.callbacks.onVolumeLevel?.(0);
  }

  /**
   * Stops capture, flushes any remaining spoken audio, and waits up to `maxWaitMs`
   * for the tail transcription to land (used when pressing Stop or Send while dictating).
   */
  async stopAndFinalize(maxWaitMs = DEFAULT_FINALIZE_TIMEOUT_MS): Promise<{
    text: string;
    selection: TextSelectionRange;
    hadUncommittedAudio: boolean;
  }> {
    if (!this.active || !this.zone) {
      return { text: "", selection: { start: 0, end: 0 }, hadUncommittedAudio: false };
    }

    const gen = this.generationId;
    this.active = false;
    this.clearPartialTimer();
    this.callbacks.onVolumeLevel?.(0);

    const tailSegment = this.segmenter.flush();
    if (tailSegment) {
      this.committedQueue.push(tailSegment);
    }
    this.pendingPartialNeeded = false;

    const deadline = this.now() + maxWaitMs;
    await this.drainCommittedQueue(gen, deadline);

    if (this.generationId !== gen || !this.zone) {
      return {
        text: "",
        selection: { start: 0, end: 0 },
        hadUncommittedAudio: this.uncommittedAudioOnError,
      };
    }

    const rendered = renderDictationZone(this.zone);
    this.callbacks.onZoneRendered(rendered);
    const hadUncommittedAudio = this.committedQueue.length > 0 || this.uncommittedAudioOnError;

    // Advance generation so nothing can ever write into this session afterwards.
    this.generationId += 1;
    this.abortInFlight();
    this.committedQueue = [];
    this.zone = null;

    return {
      text: rendered.text,
      selection: rendered.selection,
      hadUncommittedAudio,
    };
  }

  private schedulePartial(): void {
    if (!this.active) return;

    const elapsed = this.now() - this.lastPartialStartedAt;
    if (!this.inFlight && elapsed >= this.partialIntervalMs) {
      this.pendingPartialNeeded = true;
      this.pump();
      return;
    }

    this.pendingPartialNeeded = true;
    if (!this.inFlight && !this.partialTimer) {
      const delay = Math.max(20, this.partialIntervalMs - elapsed);
      this.partialTimer = setTimeout(() => {
        this.partialTimer = null;
        this.pump();
      }, delay);
    }
  }

  private clearPartialTimer(): void {
    if (this.partialTimer) {
      clearTimeout(this.partialTimer);
      this.partialTimer = null;
    }
  }

  private abortInFlight(): void {
    if (this.inFlightController) {
      this.inFlightController.abort();
      this.inFlightController = null;
    }
    this.inFlight = false;
  }

  private pump(): void {
    if (this.inFlight || !this.active || !this.zone) {
      return;
    }

    // Priority 1: finalize any committed segments in order.
    const nextCommitted = this.committedQueue.shift();
    if (nextCommitted) {
      void this.runCommittedTranscription(nextCommitted, this.generationId);
      return;
    }

    // Priority 2: run latest partial on active speech if requested.
    if (this.pendingPartialNeeded) {
      const snapshot = this.segmenter.snapshotActivePcm();
      this.pendingPartialNeeded = false;
      if (snapshot) {
        const segmentIndex = this.segmenter.getActiveSegmentIndex();
        void this.runPartialTranscription(snapshot, segmentIndex, this.generationId);
      }
    }
  }

  private async runCommittedTranscription(
    segment: CommittedAudioSegment,
    gen: number,
  ): Promise<void> {
    this.inFlight = true;
    const controller = new AbortController();
    this.inFlightController = controller;
    const t0 = this.now();

    try {
      const raw = await this.transcribe(segment.pcm16, { signal: controller.signal });
      this.callbacks.onLatencySample?.(this.now() - t0);
      if (this.generationId !== gen || !this.zone) return;

      const processed = applyVoiceCommands(raw);
      if (processed) {
        this.zone.committedSegments[segment.index] = processed;
      }
      // Clear activePartial if it belonged to this committed segment or older
      if (this.segmenter.getActiveSegmentIndex() > segment.index) {
        this.zone.activePartial = "";
      }
      this.uncommittedAudioOnError = false;
      this.callbacks.onZoneRendered(renderDictationZone(this.zone));
    } catch (error) {
      if (this.generationId !== gen) return;
      if (controller.signal.aborted) return;
      this.uncommittedAudioOnError = true;
      const msg = error instanceof Error ? error.message : String(error);
      this.callbacks.onError?.(msg, { hasUncommittedAudio: true });
    } finally {
      if (this.inFlightController === controller) {
        this.inFlightController = null;
        this.inFlight = false;
      }
      if (this.active && this.generationId === gen) {
        this.pump();
      }
    }
  }

  private async runPartialTranscription(
    pcm16: Int16Array,
    segmentIndex: number,
    gen: number,
  ): Promise<void> {
    this.inFlight = true;
    this.lastPartialStartedAt = this.now();
    const controller = new AbortController();
    this.inFlightController = controller;
    const t0 = this.now();

    try {
      const raw = await this.transcribe(pcm16, { signal: controller.signal });
      this.callbacks.onLatencySample?.(this.now() - t0);
      if (this.generationId !== gen || !this.active || !this.zone) return;
      // Ignore stale partial if the segment was already committed while in flight
      if (this.segmenter.getActiveSegmentIndex() !== segmentIndex) return;

      const processed = applyVoiceCommands(raw);
      this.zone.activePartial = processed;
      this.uncommittedAudioOnError = false;
      this.callbacks.onZoneRendered(renderDictationZone(this.zone));
    } catch (error) {
      if (this.generationId !== gen || !this.active) return;
      if (controller.signal.aborted) return;
      const msg = error instanceof Error ? error.message : String(error);
      this.callbacks.onError?.(msg, { hasUncommittedAudio: true });
    } finally {
      if (this.inFlightController === controller) {
        this.inFlightController = null;
        this.inFlight = false;
      }
      if (this.active && this.generationId === gen) {
        this.pump();
      }
    }
  }

  private async drainCommittedQueue(gen: number, deadlineMs: number): Promise<void> {
    // Wait for any currently in-flight request up to deadlineMs
    while (this.inFlight && this.generationId === gen && this.now() < deadlineMs) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (this.generationId !== gen) return;
    if (this.inFlight) {
      // Timed out waiting for in-flight request
      this.abortInFlight();
      if (this.committedQueue.length > 0) {
        this.uncommittedAudioOnError = true;
      }
      return;
    }

    while (this.committedQueue.length > 0 && this.generationId === gen) {
      const remainingMs = deadlineMs - this.now();
      if (remainingMs <= 100) {
        this.uncommittedAudioOnError = true;
        this.callbacks.onError?.("Délai dépassé : la fin de l'audio n'a pas pu être transcrite.", {
          hasUncommittedAudio: true,
        });
        return;
      }

      const next = this.committedQueue.shift();
      if (!next) break;
      const controller = new AbortController();
      this.inFlight = true;
      this.inFlightController = controller;
      try {
        const raw = await this.transcribe(next.pcm16, {
          signal: controller.signal,
          timeoutMs: remainingMs,
        });
        if (this.generationId !== gen || !this.zone) return;
        const processed = applyVoiceCommands(raw);
        if (processed) {
          this.zone.committedSegments[next.index] = processed;
        }
        this.zone.activePartial = "";
        this.uncommittedAudioOnError = false;
      } catch (error) {
        if (this.generationId !== gen) return;
        this.uncommittedAudioOnError = true;
        const msg = error instanceof Error ? error.message : String(error);
        this.callbacks.onError?.(msg, { hasUncommittedAudio: true });
        return;
      } finally {
        if (this.inFlightController === controller) {
          this.inFlightController = null;
          this.inFlight = false;
        }
      }
    }
  }
}
