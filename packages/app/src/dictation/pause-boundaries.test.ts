import { describe, expect, it } from "vitest";
import { AudioSegmenter } from "./audio-segmenter";
import { createDictationZone, renderDictationZone } from "./composer-dictation-zone";
import { applyVoiceCommands } from "./voice-commands";

// Each item is one segment as transcribed by the model: a pause separates them.
function dictate(segments: string[], initial = ""): string {
  const zone = createDictationZone(initial, { start: initial.length, end: initial.length });
  zone.committedSegments = segments.map(applyVoiceCommands);
  return renderDictationZone(zone).text;
}

describe("voice commands around pauses", () => {
  it("keeps a line break spoken just before or after a pause", () => {
    expect(dictate(["Bonjour à la ligne.", "Comment ça va ?"])).toBe("Bonjour\nComment ça va ?");
    expect(dictate(["Bonjour.", "À la ligne.", "Comment ça va ?"])).toBe(
      "Bonjour.\nComment ça va ?",
    );
    expect(dictate(["Premier. Nouveau paragraphe.", "Deuxième."])).toBe("Premier.\n\nDeuxième.");
  });

  it("does not double the punctuation added by the model at the pause", () => {
    expect(dictate(["Bonjour.", "Point.", "Suite."])).toBe("Bonjour. Suite.");
    expect(dictate(["Je viens demain.", "Point d'interrogation."])).toBe("Je viens demain ?");
    expect(dictate(["Point."], "Bonjour.")).toBe("Bonjour.");
  });

  it("leaves the noun « point » alone", () => {
    for (const phrase of [
      "Il faut revoir ce point.",
      "Je fais un petit point.",
      "On va faire le point.",
    ]) {
      expect(dictate([phrase])).toBe(phrase);
    }
  });
});

describe("silence after a noise", () => {
  const chunk = (amplitude: number) => new Int16Array(1600).fill(amplitude);

  it("does not send the silence piled up while reading", () => {
    const segmenter = new AudioSegmenter();
    segmenter.feed(chunk(3000));
    for (let i = 0; i < 600; i += 1) {
      expect(segmenter.feed(chunk(0)).committedSegments).toHaveLength(0);
    }
    expect(segmenter.getActiveDurationMs()).toBe(0);

    for (let i = 0; i < 5; i += 1) segmenter.feed(chunk(3000));
    expect(segmenter.flush()!.pcm16.length).toBeLessThan(16_000);
  });

  it("still transcribes a very short word followed by a pause", () => {
    const segmenter = new AudioSegmenter();
    segmenter.feed(chunk(3000));
    segmenter.feed(chunk(3000));
    const sent = [];
    for (let i = 0; i < 12; i += 1) sent.push(...segmenter.feed(chunk(0)).committedSegments);
    expect(sent).toHaveLength(1);
  });
});
