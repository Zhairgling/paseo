import { describe, expect, it, vi } from "vitest";
import { LiveDictationSession } from "./live-dictation-session";

function speechChunk(ms = 100): Int16Array {
  const len = Math.round((16000 * ms) / 1000);
  const arr = new Int16Array(len);
  for (let i = 0; i < len; i += 1) {
    arr[i] = i % 2 === 0 ? 4000 : -4000;
  }
  return arr;
}

function silenceChunk(ms = 100): Int16Array {
  return new Int16Array(Math.round((16000 * ms) / 1000));
}

describe("LiveDictationSession", () => {
  it("never runs more than 1 transcription request in flight at a time", async () => {
    let inFlightCount = 0;
    let maxInFlight = 0;
    let resolveCurrent: ((val: string) => void) | null = null;
    const renders: string[] = [];

    const session = new LiveDictationSession(
      {
        onZoneRendered: (r) => renders.push(r.text),
      },
      {
        partialIntervalMs: 50,
        segmenter: { minSpeechMs: 100, pauseCommitMs: 500 },
        transcribe: () =>
          new Promise<string>((resolve) => {
            inFlightCount += 1;
            maxInFlight = Math.max(maxInFlight, inFlightCount);
            resolveCurrent = (val) => {
              inFlightCount -= 1;
              resolve(val);
            };
          }),
      },
    );

    session.start("", { start: 0, end: 0 });
    session.feedPcm(speechChunk(150));
    session.feedPcm(speechChunk(150));
    session.feedPcm(speechChunk(150));

    expect(maxInFlight).toBe(1);
    expect(inFlightCount).toBe(1);

    resolveCurrent!("Bonjour");
    await Promise.resolve();
    await Promise.resolve();
    expect(renders).toEqual(["Bonjour"]);
  });

  it("freezes immediately on user interaction and ignores late responses", async () => {
    let resolveLate: ((val: string) => void) | null = null;
    const renders: string[] = [];

    const session = new LiveDictationSession(
      {
        onZoneRendered: (r) => renders.push(r.text),
      },
      {
        partialIntervalMs: 0,
        segmenter: { minSpeechMs: 100 },
        transcribe: () =>
          new Promise<string>((resolve) => {
            resolveLate = resolve;
          }),
      },
    );

    session.start("Texte existant", { start: 14, end: 14 });
    session.feedPcm(speechChunk(200));

    // User taps the text -> freeze immediately
    session.freezeImmediately();
    expect(session.isActive()).toBe(false);

    // Late response arrives after freeze
    resolveLate!("ne doit jamais écrire");
    await Promise.resolve();
    await Promise.resolve();

    expect(renders).toEqual([]);
  });

  it("finalizes remaining audio on stopAndFinalize before send", async () => {
    const transcribe = vi.fn(async () => "bonjour point");
    const renders: string[] = [];

    let fakeNow = 1000;
    const session = new LiveDictationSession(
      {
        onZoneRendered: (r) => renders.push(r.text),
      },
      {
        partialIntervalMs: 5000, // prevent partial before stop
        now: () => fakeNow,
        segmenter: { minSpeechMs: 100, pauseCommitMs: 2000 },
        transcribe,
      },
    );

    session.start("", { start: 0, end: 0 });
    // First partial would fire immediately if lastPartialStartedAt=0; simulate partialIntervalMs=5000
    // by having start() or testing with 2 calls if immediate partial ran.
    // Wait: immediate first partial on onset is desired! Let's assert >= 1 call and final text = "Bonjour.".
    session.feedPcm(speechChunk(250));
    session.feedPcm(silenceChunk(100));

    const result = await session.stopAndFinalize(1500);
    expect(result.text).toBe("Bonjour.");
    expect(result.hadUncommittedAudio).toBe(false);
    expect(transcribe).toHaveBeenCalled();
    expect(renders[renders.length - 1]).toBe("Bonjour.");
  });

  it("preserves already committed text and reports error when network fails", async () => {
    let shouldFail = false;
    const errors: Array<{ msg: string; uncommitted: boolean }> = [];
    const renders: string[] = [];

    const session = new LiveDictationSession(
      {
        onZoneRendered: (r) => renders.push(r.text),
        onError: (msg, details) => errors.push({ msg, uncommitted: details.hasUncommittedAudio }),
      },
      {
        partialIntervalMs: 0,
        segmenter: { minSpeechMs: 100, pauseCommitMs: 200 },
        transcribe: async () => {
          if (shouldFail) {
            throw new Error("Blade injoignable");
          }
          return "Premier bout.";
        },
      },
    );

    session.start("", { start: 0, end: 0 });
    session.feedPcm(speechChunk(200));
    session.feedPcm(silenceChunk(250)); // commits segment 0
    await new Promise((r) => setTimeout(r, 20));
    expect(renders[renders.length - 1]).toBe("Premier bout.");

    shouldFail = true;
    session.feedPcm(speechChunk(200));
    session.feedPcm(silenceChunk(250)); // commits segment 1 -> fails
    await new Promise((r) => setTimeout(r, 20));

    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors[0]).toEqual({ msg: "Blade injoignable", uncommitted: true });
    // Text is preserved
    expect(renders[renders.length - 1]).toBe("Premier bout.");
  });
});
