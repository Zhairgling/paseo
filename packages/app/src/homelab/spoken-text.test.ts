import { describe, expect, it } from "vitest";
import {
  lastAgentTurnText,
  maskSecrets,
  nextSpokenPage,
  speakMarkdownTables,
  toMarkdownContent,
  toReadAloudOutput,
  toSessionSummaryText,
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

describe("maskSecrets", () => {
  const MASK = "(secret masqué)";

  it.each([
    ["mot de passe : hunter2!", `mot de passe : ${MASK}`],
    ["password=Sup3rS3cret", `password=${MASK}`],
    ["export API_KEY=abcd1234efgh", `export API_KEY=${MASK}`],
    ["Authorization: Bearer abc.def.ghi123", `Authorization: ${MASK}`],
    ["curl -H 'Authorization: Basic dXNlcjpwYXNz'", `curl -H 'Authorization: ${MASK}'`],
    ["https://julien:motdepasse@example.com/x", `https://${MASK}@example.com/x`],
    ["echo monmdp | sudo -S dnf update", `echo ${MASK} | sudo -S dnf update`],
    ["token ghp_abcdefghijklmnopqrstuvwxyz0123456789", `token ${MASK}`],
    ["clé sk-ant-api03-abcdefghijklmnopqrstuv", `clé ${MASK}`],
    ["sha " + "a1b2c3d4".repeat(8), `sha ${MASK}`],
    ["blob QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0MTIzNDU2Nzg5", `blob ${MASK}`],
  ])("masks %s", (input, expected) => {
    expect(maskSecrets(input)).toBe(expected);
  });

  it("masks a private key block", () => {
    expect(
      maskSecrets("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----"),
    ).toBe(MASK);
  });

  it("leaves normal reading alone", () => {
    const text =
      "Commit 95e8e2bd0 poussé, 14,3 s, port 6767, voir packages/app/src/homelab/spoken-text.ts et https://example.com/a/b, id 5a869a2f-1111.";
    expect(maskSecrets(text)).toBe(text);
  });

  it("is applied before reading, code blocks included", () => {
    const { message } = toSpokenMessage("Voici :\n```\nexport TOKEN=abcdef123456\n```");
    expect(message).not.toContain("abcdef123456");
    expect(toSpokenMessage("Le mot de passe est hunter2x.").message).toContain(MASK);
  });
});

describe("toSessionSummaryText", () => {
  it("keeps a short message as plain text and masks secrets", () => {
    expect(toSessionSummaryText("Le **flash** passe. token: abcdef123456")).toBe(
      "Le flash passe. token: (secret masqué)",
    );
  });

  it("cuts at a sentence end at 600 characters at most", () => {
    const out = toSessionSummaryText("Voici une phrase du compte rendu. ".repeat(40));
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.endsWith("rendu.")).toBe(true);
  });

  it("cuts at a word with an ellipsis when there is no sentence end", () => {
    const out = toSessionSummaryText("mot ".repeat(400));
    expect(out.length).toBeLessThanOrEqual(601);
    expect(out.endsWith("mot…")).toBe(true);
  });
});

describe("toMarkdownContent", () => {
  it("leaves a short file untouched (Markdown kept)", () => {
    expect(toMarkdownContent("# Titre\n- un\n- deux\n")).toBe("# Titre\n- un\n- deux");
  });

  it("cuts at 1800 characters on a sentence or line end and masks secrets", () => {
    const out = toMarkdownContent(
      `Clé API : sk-abcdefghijklmnopqrstuvwxyz\n${"Une ligne de notes. ".repeat(200)}`,
    );
    expect(out.length).toBeLessThanOrEqual(1800);
    expect(out.endsWith("notes.")).toBe(true);
    expect(out).not.toContain("sk-abcdef");
  });
});

describe("lastAgentTurnText", () => {
  it("joins what the agent wrote since the last user message", () => {
    expect(
      lastAgentTurnText([
        { type: "assistant_message", text: "ancien" },
        { type: "user_message", text: "fais ça" },
        { type: "assistant_message", text: "Je regarde." },
        { type: "tool_call" },
        { type: "assistant_message", text: "C'est fait." },
      ]),
    ).toBe("Je regarde.\n\nC'est fait.");
    expect(lastAgentTurnText([{ type: "user_message", text: "hop" }])).toBeNull();
  });
});
