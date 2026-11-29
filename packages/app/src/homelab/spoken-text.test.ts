import { describe, expect, it } from "vitest";
import { toSpokenMessage } from "./spoken-text";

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
