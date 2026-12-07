export const DEFAULT_SAMPLE_RATE = 16_000;
export const DEFAULT_SPEECH_RMS_THRESHOLD = 0.012;
export const DEFAULT_PRE_ROLL_MS = 240;
export const DEFAULT_MIN_SPEECH_MS = 220;
export const DEFAULT_PAUSE_COMMIT_MS = 850;
export const DEFAULT_MAX_SEGMENT_MS = 12_000;
export const DEFAULT_HARD_MAX_SEGMENT_MS = 15_000;

export interface AudioSegmenterConfig {
  sampleRate?: number;
  speechRmsThreshold?: number;
  preRollMs?: number;
  minSpeechMs?: number;
  pauseCommitMs?: number;
  maxSegmentMs?: number;
  hardMaxSegmentMs?: number;
}

export interface CommittedAudioSegment {
  index: number;
  pcm16: Int16Array;
}

export interface AudioSegmenterFeedResult {
  rms: number;
  level: number;
  hasActiveSpeech: boolean;
  committedSegments: CommittedAudioSegment[];
}

/** Computes normalized RMS energy in [0, 1] for PCM16 samples. */
export function computePcm16Rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const normalized = samples[i] / 32768;
    sumSquares += normalized * normalized;
  }
  return Math.sqrt(sumSquares / samples.length);
}

/** Maps RMS energy to a UI volume level in [0, 1]. */
export function rmsToVolumeLevel(rms: number): number {
  if (rms <= 0.002) return 0;
  return Math.min(1, Math.max(0, (rms - 0.002) / 0.14));
}

function concatInt16Chunks(chunks: Int16Array[], totalSamples: number): Int16Array {
  const merged = new Int16Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Segments continuous 16 kHz mono PCM16 audio into speech segments on pauses
 * so completed phrases can be frozen without ending the dictation turn.
 * Pure silence is never emitted to avoid ASR hallucinations.
 */
export class AudioSegmenter {
  private readonly sampleRate: number;
  private readonly speechRmsThreshold: number;
  private readonly preRollSamples: number;
  private readonly minSpeechSamples: number;
  private readonly pauseCommitSamples: number;
  private readonly maxSegmentSamples: number;
  private readonly hardMaxSegmentSamples: number;

  private preRollChunks: Int16Array[] = [];
  private preRollSampleCount = 0;

  private activeChunks: Int16Array[] = [];
  private activeSampleCount = 0;
  private speechSampleCount = 0;
  private trailingSilenceSamples = 0;
  private hasSpeech = false;
  private nextSegmentIndex = 0;

  constructor(config: AudioSegmenterConfig = {}) {
    this.sampleRate = config.sampleRate ?? DEFAULT_SAMPLE_RATE;
    this.speechRmsThreshold = config.speechRmsThreshold ?? DEFAULT_SPEECH_RMS_THRESHOLD;
    this.preRollSamples = Math.round(
      ((config.preRollMs ?? DEFAULT_PRE_ROLL_MS) * this.sampleRate) / 1000,
    );
    this.minSpeechSamples = Math.round(
      ((config.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS) * this.sampleRate) / 1000,
    );
    this.pauseCommitSamples = Math.round(
      ((config.pauseCommitMs ?? DEFAULT_PAUSE_COMMIT_MS) * this.sampleRate) / 1000,
    );
    this.maxSegmentSamples = Math.round(
      ((config.maxSegmentMs ?? DEFAULT_MAX_SEGMENT_MS) * this.sampleRate) / 1000,
    );
    this.hardMaxSegmentSamples = Math.round(
      ((config.hardMaxSegmentMs ?? DEFAULT_HARD_MAX_SEGMENT_MS) * this.sampleRate) / 1000,
    );
  }

  getActiveSegmentIndex(): number {
    return this.nextSegmentIndex;
  }

  hasPendingSpeech(): boolean {
    return this.hasSpeech && this.speechSampleCount >= this.minSpeechSamples;
  }

  getActiveDurationMs(): number {
    return Math.round((this.activeSampleCount * 1000) / this.sampleRate);
  }

  /** Returns a snapshot of the active speech buffer, or null if no speech has started yet. */
  snapshotActivePcm(): Int16Array | null {
    if (!this.hasPendingSpeech()) {
      return null;
    }
    return concatInt16Chunks(this.activeChunks, this.activeSampleCount);
  }

  /** Feeds a new PCM16 chunk and returns any segments committed on pauses or max length. */
  feed(chunk: Int16Array): AudioSegmenterFeedResult {
    if (chunk.length === 0) {
      return {
        rms: 0,
        level: 0,
        hasActiveSpeech: this.hasPendingSpeech(),
        committedSegments: [],
      };
    }

    const rms = computePcm16Rms(chunk);
    const level = rmsToVolumeLevel(rms);
    const isSpeech = rms >= this.speechRmsThreshold;
    const committedSegments: CommittedAudioSegment[] = [];

    if (!this.hasSpeech) {
      if (!isSpeech) {
        this.pushPreRoll(chunk);
        return {
          rms,
          level,
          hasActiveSpeech: false,
          committedSegments,
        };
      }
      // Onset detected: prepend pre-roll so the first consonant is preserved.
      this.hasSpeech = true;
      for (const pre of this.preRollChunks) {
        this.activeChunks.push(pre);
        this.activeSampleCount += pre.length;
      }
      this.preRollChunks = [];
      this.preRollSampleCount = 0;
    }

    this.activeChunks.push(chunk);
    this.activeSampleCount += chunk.length;

    if (isSpeech) {
      this.speechSampleCount += chunk.length;
      this.trailingSilenceSamples = 0;
    } else {
      this.trailingSilenceSamples += chunk.length;
    }

    const enoughSpeech = this.speechSampleCount >= this.minSpeechSamples;
    const reachedPause = enoughSpeech && this.trailingSilenceSamples >= this.pauseCommitSamples;
    const reachedSoftMaxWithMicroPause =
      enoughSpeech && this.activeSampleCount >= this.maxSegmentSamples && !isSpeech;
    const reachedHardMax = enoughSpeech && this.activeSampleCount >= this.hardMaxSegmentSamples;

    // A tap or cough must not keep the segment open: the following silence would
    // pile up and be sent as one huge block once speech resumes.
    if (!enoughSpeech && this.trailingSilenceSamples >= this.pauseCommitSamples) {
      // Long enough to be a short word ("non", "point"): transcribe it anyway.
      if (this.speechSampleCount >= this.minSpeechSamples / 2) {
        const short = this.commitActiveSegment(true);
        if (short) {
          committedSegments.push(short);
        }
      } else {
        this.commitActiveSegment();
        this.pushPreRoll(chunk);
      }
    } else if (reachedPause || reachedSoftMaxWithMicroPause || reachedHardMax) {
      const committed = this.commitActiveSegment();
      if (committed) {
        committedSegments.push(committed);
      }
    }

    return {
      rms,
      level,
      hasActiveSpeech: this.hasPendingSpeech(),
      committedSegments,
    };
  }

  /** Flushes any active speech segment (e.g. when user stops or hits Send). */
  flush(): CommittedAudioSegment | null {
    return this.commitActiveSegment();
  }

  reset(): void {
    this.preRollChunks = [];
    this.preRollSampleCount = 0;
    this.activeChunks = [];
    this.activeSampleCount = 0;
    this.speechSampleCount = 0;
    this.trailingSilenceSamples = 0;
    this.hasSpeech = false;
    this.nextSegmentIndex = 0;
  }

  private pushPreRoll(chunk: Int16Array): void {
    this.preRollChunks.push(chunk);
    this.preRollSampleCount += chunk.length;
    while (
      this.preRollChunks.length > 1 &&
      this.preRollSampleCount - this.preRollChunks[0].length >= this.preRollSamples
    ) {
      const dropped = this.preRollChunks.shift();
      if (dropped) {
        this.preRollSampleCount -= dropped.length;
      }
    }
  }

  private commitActiveSegment(force = false): CommittedAudioSegment | null {
    const canCommit = force || this.hasPendingSpeech();
    const pcm16 = canCommit ? concatInt16Chunks(this.activeChunks, this.activeSampleCount) : null;
    const index = this.nextSegmentIndex;

    this.activeChunks = [];
    this.activeSampleCount = 0;
    this.speechSampleCount = 0;
    this.trailingSilenceSamples = 0;
    this.hasSpeech = false;

    if (!pcm16) {
      return null;
    }
    this.nextSegmentIndex += 1;
    return { index, pcm16 };
  }
}
