import { describe, expect, it } from "vitest";
import { AudioSegmenter } from "./audio-segmenter";

function makeChunk(samples: number, amplitude: number): Int16Array {
  const arr = new Int16Array(samples);
  for (let i = 0; i < samples; i += 1) {
    arr[i] = i % 2 === 0 ? amplitude : -amplitude;
  }
  return arr;
}

describe("AudioSegmenter", () => {
  it("never emits pure silence", () => {
    const segmenter = new AudioSegmenter();
    for (let i = 0; i < 30; i += 1) {
      const res = segmenter.feed(makeChunk(1600, 10)); // 100ms near-silence
      expect(res.hasActiveSpeech).toBe(false);
      expect(res.committedSegments).toEqual([]);
    }
    expect(segmenter.snapshotActivePcm()).toBeNull();
    expect(segmenter.flush()).toBeNull();
  });

  it("prepends pre-roll and commits segment after pause", () => {
    const segmenter = new AudioSegmenter({
      preRollMs: 200,
      minSpeechMs: 200,
      pauseCommitMs: 500,
    });

    // 200ms silence pre-roll
    segmenter.feed(makeChunk(1600, 0));
    segmenter.feed(makeChunk(1600, 0));

    // 400ms speech
    for (let i = 0; i < 4; i += 1) {
      const r = segmenter.feed(makeChunk(1600, 4000));
      expect(r.committedSegments).toEqual([]);
    }
    expect(segmenter.hasPendingSpeech()).toBe(true);
    expect(segmenter.snapshotActivePcm()!.length).toBeGreaterThanOrEqual(1600 * 5);

    // 500ms pause -> commits segment 0
    let committedCount = 0;
    for (let i = 0; i < 5; i += 1) {
      const r = segmenter.feed(makeChunk(1600, 0));
      committedCount += r.committedSegments.length;
    }
    expect(committedCount).toBe(1);
    expect(segmenter.getActiveSegmentIndex()).toBe(1);
    expect(segmenter.hasPendingSpeech()).toBe(false);
  });

  it("splits long continuous speech at hardMaxSegmentMs", () => {
    const segmenter = new AudioSegmenter({
      minSpeechMs: 200,
      maxSegmentMs: 1000,
      hardMaxSegmentMs: 1200,
    });
    const committed: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const r = segmenter.feed(makeChunk(1600, 4000));
      for (const s of r.committedSegments) committed.push(s.index);
    }
    expect(committed).toEqual([0]);
  });
});
