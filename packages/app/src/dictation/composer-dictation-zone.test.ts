import { describe, expect, it } from "vitest";
import { createDictationZone, renderDictationZone } from "./composer-dictation-zone";

describe("composer-dictation-zone", () => {
  it("inserts at end of empty draft with capital letter", () => {
    const zone = createDictationZone("", { start: 0, end: 0 });
    zone.activePartial = "bonjour Julien";
    expect(renderDictationZone(zone)).toEqual({
      text: "Bonjour Julien",
      selection: { start: 14, end: 14 },
    });
  });

  it("inserts in the middle of a sentence with proper spacing and lowercase", () => {
    const initial = "Je pense que c'est une bonne idée.";
    // Cursor right after "Je pense que " (index 13)
    const zone = createDictationZone(initial, { start: 13, end: 13 });
    zone.committedSegments.push("Vraiment");
    expect(renderDictationZone(zone)).toEqual({
      text: "Je pense que vraiment c'est une bonne idée.",
      selection: { start: 21, end: 21 },
    });
  });

  it("adds leading space when cursor is right after a word without trailing space", () => {
    const initial = "Bonjour monde";
    // Cursor right after "Bonjour" (index 7)
    const zone = createDictationZone(initial, { start: 7, end: 7 });
    zone.activePartial = "Cher";
    expect(renderDictationZone(zone)).toEqual({
      text: "Bonjour cher monde",
      selection: { start: 12, end: 12 },
    });
  });

  it("replaces an active selection", () => {
    const initial = "Bonjour ancien texte ici.";
    const zone = createDictationZone(initial, { start: 8, end: 20 }); // "ancien texte"
    zone.committedSegments.push("Nouveau message");
    expect(renderDictationZone(zone)).toEqual({
      text: "Bonjour nouveau message ici.",
      selection: { start: 23, end: 23 },
    });
  });

  it("capitalizes when inserting after sentence-ending punctuation", () => {
    const initial = "Première phrase. ";
    const zone = createDictationZone(initial, { start: initial.length, end: initial.length });
    zone.activePartial = "deuxième phrase";
    expect(renderDictationZone(zone)).toEqual({
      text: "Première phrase. Deuxième phrase",
      selection: { start: 32, end: 32 },
    });
  });
});
