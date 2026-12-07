# Fork ajucode : lecture des messages et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

- 07/12 : **LFM3 entièrement retiré** de l'app (`4dce34881`, 26 fichiers, ~4200 lignes ; historique dans git, serveur et notes dans `~/Documents/GitHub/lfm3-audio-rust-poc`). Boutons dictée et mode vocal d'origine revenus.
- 07/12 : **bouton « Lire »** (Pocket TTS sur l'appareil, voix Iris) : texte préparé par `packages/app/src/utils/speech-text.ts` (tableaux en phrases, une phrase par titre/puce, unités dites, chemins et hash retirés) ; appui long sur Lire → « Voir le texte envoyé à la voix » (`39508fd45`). Tests : `speech-text.test.ts`.
- APK `4dce34881` compilé (`~/lfm3-colab/apk/`), à installer quand Julien le dit (tablette HEY3_W00, Magic V6).

## Comment tester

- `cd packages/app && nice -n 15 npx vitest run src/homelab src/utils/speech-text.test.ts --maxWorkers=2` ; build APK sur le Mac (skill `ajucode-apk-telephone`).
