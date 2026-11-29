import { describe, expect, it } from "vitest";
import {
  nextSpokenPage,
  speakMarkdownTables,
  toReadAloudOutput,
  toSpokenMessage,
} from "./spoken-text";

describe("toSpokenMessage", () => {
  it("drops code and Markdown so the assistant can read the message", () => {
    const md =
      "## Résultat\n- Le **build** passe.\n- Voir [la PR](https://x/pr/1).\n```rust\nfn main() {}\n```\nLance `cargo test`.";
    expect(toSpokenMessage(md)).toEqual({
      message: "Résultat Le build passe. Voir la PR. (bloc de code) Lance cargo test.",
      truncated: false,
    });
  });

  it("cuts a long message at a sentence end and says so", () => {
    const md = Array.from({ length: 40 }, (_, i) => `Phrase numéro ${i} du compte rendu.`).join(
      " ",
    );
    const { message, truncated } = toSpokenMessage(md);
    expect(truncated).toBe(true);
    expect(message.length).toBeLessThanOrEqual(800);
    expect(message.endsWith("compte rendu.")).toBe(true);
  });
});

describe("nextSpokenPage", () => {
  const long = Array.from({ length: 30 }, (_, i) => `Phrase numéro ${i} du compte rendu.`).join(
    " ",
  );

  it("reads a long message page by page, then starts over", () => {
    const first = nextSpokenPage(long, 1_000);
    expect(first.part).toBe(1);
    expect(first.truncated).toBe(true);
    expect(first.message.length).toBeLessThanOrEqual(320);
    const second = nextSpokenPage(long, 2_000);
    expect(second.part).toBe(2);
    expect(second.message).not.toBe(first.message);
    let last = second;
    while (last.truncated) last = nextSpokenPage(long, 3_000);
    expect(last.part).toBe(last.parts);
    expect(nextSpokenPage(long, 4_000).part).toBe(1);
  });

  it("restarts for a new message or after a pause", () => {
    nextSpokenPage(long, 10_000);
    expect(nextSpokenPage("Autre message.", 11_000)).toMatchObject({ part: 1, truncated: false });
    nextSpokenPage(long, 12_000);
    expect(nextSpokenPage(long, 12_000 + 4 * 60_000).part).toBe(1);
  });
});

describe("speakMarkdownTables", () => {
  it("reads a table row by row with its headers", () => {
    const md =
      "Voici l'état :\n| Session | État |\n|---|---|\n| Montre | en cours |\n| Sonar | fini |\nVoilà.";
    expect(speakMarkdownTables(md)).toBe(
      "Voici l'état :\nTableau de 2 lignes. Première ligne : Session, Montre ; État, en cours. Deuxième ligne : Session, Sonar ; État, fini.\nVoilà.",
    );
  });
});

describe("toReadAloudOutput", () => {
  it("gives every page at once", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Phrase numéro ${i} du compte rendu.`).join(
      " ",
    );
    const out = toReadAloudOutput(long);
    expect(out.pages.length).toBeGreaterThan(2);
    expect(out.pages.join(" ")).toBe(long);
    expect(out.message).toBe(out.pages[0]);
  });
});
