import { describe, expect, it } from "vitest";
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
