# Fork ajucode : lecture des messages et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

- 07/12 : **service persistant Android & notifications fiables en arrière-plan** (`c379d1c1d`, module Expo local `packages/app/modules/aju-keepalive`) :
  - `AjuKeepaliveService` (`foregroundServiceType="specialUse"`, `START_STICKY`), notification discrète permanente (« ajucode connecté », canal `ajucode_keepalive` importance `MIN`), `PARTIAL_WAKE_LOCK` léger, ticker natif 15 s (`onKeepaliveTick`) + tâche HeadlessJS `AjuKeepaliveTask` pour éviter le gel de `JavaTimerManager`/Choreographer écran éteint.
  - `AjuKeepaliveBootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `QUICKBOOT_POWERON`) + demande d'exemption d'optimisation de batterie (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`).
  - `packages/app/src/homelab/local-agent-notifications.native.ts` : listener démarré de façon idempotente (`ensureLocalAgentNotificationsStarted`) pour fonctionner aussi en HeadlessJS, et identifiant unique par tour (`done:<serverId>:<agentId>:<turnStamp>`) pour éviter le blocage des notifications répétées d'un même agent au tap.
  - Permissions pour sessions avec `paseo.parent-agent-id` : jamais filtrées (`shouldDeliverLocalPermissionNotification`).
- APK `c379d1c1d` compilé sur le Mac (`~/lfm3-colab/apk/paseo-c379d1c1d.apk`, sha256 `eb98904381857a4b87e58c927622ad68fe24e0e6ebaf07cf60498af59597ed3b`), en attente du feu vert de Julien pour installation sur Magic V6 (`PNM_N49`) et tablette Honor (`HEY3_W00`).
- 07/12 : **LFM3 entièrement retiré** de l'app (`4dce34881`, 26 fichiers, ~4200 lignes ; historique dans git, serveur et notes dans `~/Documents/GitHub/lfm3-audio-rust-poc`). Boutons dictée et mode vocal d'origine revenus.
- 07/12 : **bouton « Lire »** (Pocket TTS sur l'appareil, voix Iris) : texte préparé par `packages/app/src/utils/speech-text.ts` (tableaux en phrases, une phrase par titre/puce, unités dites, chemins et hash retirés) ; appui long sur Lire → « Voir le texte envoyé à la voix » (`39508fd45`). Tests : `speech-text.test.ts`.

## Comment tester

- `cd packages/app && nice -n 15 npx vitest run app.config.test.ts src/homelab src/notification-open/model.test.ts src/utils/speech-text.test.ts --maxWorkers=2` ; build APK sur le Mac (skill `ajucode-apk-telephone`).
