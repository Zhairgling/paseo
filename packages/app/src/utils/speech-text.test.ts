import { describe, expect, it } from "vitest";
import { prepareTextForSpeech } from "./speech-text";

describe("prepareTextForSpeech", () => {
  it("reads a table row by row, each value named by its column", () => {
    const md = "| | fr6c (avant) | fr7b |\n|---|---|---|\n| Tours justes | 96 % | **89 %** |\n";
    expect(prepareTextForSpeech(md)).toBe(
      "Tableau.\nTours justes.\nfr6c (avant) : 96 pour cent.\nfr7b : 89 pour cent.\nFin du tableau.",
    );
  });

  it("reads a two-column table as « name : value »", () => {
    expect(prepareTextForSpeech("| Élément | Version |\n|---|---|\n| App | 17 h 45 |")).toBe(
      "Tableau.\nApp : 17 heures 45.\nFin du tableau.",
    );
  });

  it("keeps headings and list items apart, each ending as a sentence", () => {
    const md =
      "## Résumé\n\n- Modifié `read_aloud.ts`\n1. Colab\n\n```ts\nconst x = 1;\n```\nC'est prêt !";
    expect(prepareTextForSpeech(md)).toBe(
      "Résumé.\nModifié read aloud.\n1, Colab.\nBloc de code.\nC'est prêt!",
    );
  });

  it("drops paths, links and git hashes but keeps large numbers, scores and dates", () => {
    const spoken = prepareTextForSpeech(
      "Corrigé `packages/app/src/composer/index.tsx` ([store](file:///a/b.ts#L1)) au commit cf5b2d0f0 : 6236707859 octets, 9/10 le 25/11.",
    );
    expect(spoken).toBe("Corrigé index (store) au commit : 6236707859 octets, 9 sur 10 le 25/11.");
  });
});
