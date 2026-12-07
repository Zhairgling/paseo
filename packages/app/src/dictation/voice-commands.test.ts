import { describe, expect, it } from "vitest";
import { applyVoiceCommands } from "./voice-commands";

describe("applyVoiceCommands", () => {
  it("handles real measured Qwen3-ASR outputs with spoken commands", () => {
    expect(applyVoiceCommands("Premier paragraphe. Nouveau paragraphe. Deuxième paragraphe.")).toBe(
      "Premier paragraphe.\n\nDeuxième paragraphe.",
    );

    expect(
      applyVoiceCommands(
        "Bonjour. Je suis en train de tester la dictée vocale en direct sur mon téléphone. Point à la ligne. Est-ce que la latence.",
      ),
    ).toBe(
      "Bonjour. Je suis en train de tester la dictée vocale en direct sur mon téléphone.\nEst-ce que la latence.",
    );

    expect(
      applyVoiceCommands(
        "Voici la liste deux points premier élément point virgule deuxième élément point",
      ),
    ).toBe("Voici la liste : premier élément ; deuxième élément.");
  });

  it("handles all supported punctuation and newline commands without duplicates", () => {
    expect(applyVoiceCommands("Bonjour virgule comment ça va point d'interrogation")).toBe(
      "Bonjour, comment ça va ?",
    );
    expect(applyVoiceCommands("C'est génial ! Point d'exclamation")).toBe("C'est génial !");
    expect(applyVoiceCommands("Voilà. Point.")).toBe("Voilà.");
    expect(applyVoiceCommands("Première ligne nouvelle ligne ligne deux point")).toBe(
      "Première ligne\nLigne deux.",
    );
    expect(applyVoiceCommands("Première ligne à la ligne deuxième ligne")).toBe(
      "Première ligne\nDeuxième ligne",
    );
  });

  it("preserves normal French expressions containing command words", () => {
    expect(applyVoiceCommands("Il faut faire le point sur ce dossier avant ce soir.")).toBe(
      "Il faut faire le point sur ce dossier avant ce soir.",
    );
    expect(applyVoiceCommands("C'est un point important à vérifier dans le code.")).toBe(
      "C'est un point important à vérifier dans le code.",
    );
    expect(applyVoiceCommands("Il y a deux points de vue différents sur la question.")).toBe(
      "Il y a deux points de vue différents sur la question.",
    );
    expect(applyVoiceCommands("Regarde à la ligne 42 du fichier principal.")).toBe(
      "Regarde à la ligne 42 du fichier principal.",
    );
    expect(applyVoiceCommands("De mon point de vue, ça fonctionne très bien.")).toBe(
      "De mon point de vue, ça fonctionne très bien.",
    );
    expect(applyVoiceCommands("J'ajoute une nouvelle ligne dans le fichier.")).toBe(
      "J'ajoute une nouvelle ligne dans le fichier.",
    );
  });

  it("capitalizes after sentence punctuation and newlines", () => {
    expect(applyVoiceCommands("salut point comment vas-tu point à la ligne tout va bien")).toBe(
      "Salut. Comment vas-tu.\nTout va bien",
    );
  });
});
