import { describe, expect, it } from "vitest";
import { prepareTextForSpeech } from "./speech-text";

describe("prepareTextForSpeech", () => {
  it("reads a table row by row, each value named by its column", () => {
    const md = "| | fr6c (avant) | fr7b |\n|---|---|---|\n| Tours justes | 96 % | **89 %** |\n";
    expect(prepareTextForSpeech(md)).toBe(
      "Tableau.\nTours justes.\nfr6c, avant : quatre-vingt-seize pour cent.\nfr7b : quatre-vingt-neuf pour cent.\nFin du tableau.",
    );
  });

  it("reads a two-column table as « name : value »", () => {
    expect(prepareTextForSpeech("| Élément | Version |\n|---|---|\n| App | 17 h 45 |")).toBe(
      "Tableau.\nApp : dix-sept heures quarante-cinq.\nFin du tableau.",
    );
  });

  it("keeps headings and list items apart, each ending as a sentence", () => {
    const md =
      "## Résumé\n\n- Modifié `read_aloud.ts`\n1. Colab\n\n```ts\nconst x = 1;\n```\nC'est prêt !";
    expect(prepareTextForSpeech(md)).toBe(
      "Résumé.\nModifié read aloud.\nun, Colab.\nBloc de code.\nC'est prêt!",
    );
  });

  it("drops paths, links and git hashes but keeps large numbers, scores and dates", () => {
    const spoken = prepareTextForSpeech(
      "Corrigé `packages/app/src/composer/index.tsx` ([store](file:///a/b.ts#L1)) au commit cf5b2d0f0 : 6236707859 octets, 9/10 le 25/11.",
    );
    expect(spoken).toBe(
      "Corrigé index, store, au commit : six milliards deux cent trente-six millions sept cent sept mille huit cent cinquante-neuf octets, neuf sur dix le vingt-cinq novembre.",
    );
  });

  it("says times in words and parentheses as pauses (essai du 07/12)", () => {
    expect(
      prepareTextForSpeech("Installée sur le téléphone (12 h 27) et la tablette (1 h), v2.1.337."),
    ).toBe(
      "Installée sur le téléphone, douze heures vingt-sept, et la tablette, une heure, version deux point un point trois cent trente-sept.",
    );
  });

  it("writes numbers the French way", () => {
    expect(prepareTextForSpeech("71 %, 80, 81, 200, 4 200 lignes, 0,57 et 21 h.")).toBe(
      "soixante et onze pour cent, quatre-vingts, quatre-vingt-un, deux cents, quatre mille deux cents lignes, zéro virgule cinquante-sept et vingt et une heures.",
    );
  });
});
