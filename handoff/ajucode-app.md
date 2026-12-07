# Fork ajucode : lecture des messages et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

- 07/12 12:53 : installé sur les deux (`ce16fe7e0`) : nombres/heures/dates/versions en toutes lettres (`utils/french-numbers.ts`), parenthèses = pauses (retour de Julien : heures mal lues).

- 07/12 après-midi : voix d'Iris finalisée par irisv2 mise dans l'app (`b61c8f94f` : `assets/voices/iris.wav` = `fast_equi16_t112_ref.wav`, 16,5 s ; le moteur sherpa du téléphone clone à partir de cet audio, pas du `.safetensors`) + « … # \_ » et virgule finale retirés avant Pocket. APK `~/lfm3-colab/apk/paseo-b61c8f94f.apk` installé le 07/12 à 12 h 28 sur les deux (service actif sur les deux), voix à juger par Julien (modèle et réglages du téléphone différents d'irisv2 : temp 0,45 ; référence peut-être tronquée à ~10 s par sherpa).

- 07/12 12:05 : APK `c379d1c1d` **installé** (Magic V6 et tablette), exemption batterie + appops passés en adb, service `AjuKeepaliveService` vérifié actif sur les deux (tablette : seulement après force-stop + relance, le redémarrage automatique après mise à jour n'a pas pris). Reste à vérifier : notification reçue écran éteint, ouverture au toucher, connexion de la tablette (verrouillée à l'installation), consommation de batterie (relevé au départ : PNM-N49: ACpowered:false USBpowered:false Wirelesspowered:false level:71 ; HEY3-W00: ACpowered:false USBpowered:false Wirelesspowered:false level:35), réglage Honor « Lancement d'applications » à faire à la main. Claude Code mis à jour 2.1.332 → 2.1.337.

- 07/12 : **service persistant Android & notifications fiables en arrière-plan** (`c379d1c1d`, module Expo local `packages/app/modules/aju-keepalive`) :
  - `AjuKeepaliveService` (`foregroundServiceType="specialUse"`, `START_STICKY`), notification discrète permanente (« ajucode connecté », canal `ajucode_keepalive` importance `MIN`), `PARTIAL_WAKE_LOCK` léger, ticker natif 15 s (`onKeepaliveTick`) + tâche HeadlessJS `AjuKeepaliveTask` pour éviter le gel de `JavaTimerManager`/Choreographer écran éteint.
  - `AjuKeepaliveBootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `QUICKBOOT_POWERON`) + demande d'exemption d'optimisation de batterie (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`).
  - `packages/app/src/homelab/local-agent-notifications.native.ts` : listener démarré de façon idempotente (`ensureLocalAgentNotificationsStarted`) pour fonctionner aussi en HeadlessJS, et identifiant unique par tour (`done:<serverId>:<agentId>:<turnStamp>`) pour éviter le blocage des notifications répétées d'un même agent au tap.
  - Permissions pour sessions avec `paseo.parent-agent-id` : jamais filtrées (`shouldDeliverLocalPermissionNotification`).
- APK `c379d1c1d` compilé sur le Mac (`~/lfm3-colab/apk/paseo-c379d1c1d.apk`, sha256 `eb98904381857a4b87e58c927622ad68fe24e0e6ebaf07cf60498af59597ed3b`), en attente du feu vert de Julien pour installation sur Magic V6 (`PNM_N49`) et tablette Honor (`HEY3_W00`).
- 07/12 : **LFM3 entièrement retiré** de l'app (`4dce34881`, 26 fichiers, ~4200 lignes ; historique dans git, serveur et notes dans `~/Documents/GitHub/lfm3-audio-rust-poc`). Boutons dictée et mode vocal d'origine revenus.
- 07/12 : **préparation vocale unifiée avec `irisv2` (`crates/iris-texte`)** :
  - Petit crate JNI `packages/app/modules/aju-ondevice-speech/rust` (`libiris_texte_jni.so`, `aarch64-linux-android` via `cargo-ndk`) + `IrisTexteBridge.kt` + méthode synchrone `prepareSpeechText` sur `AjuOnDeviceSpeech`.
  - `scripts/build-texte.sh` reconstruit le `.so` depuis `irisv2` (branche `texte-partage` par défaut en attendant la fusion dans `main`) avant le build Gradle sur le Mac ; aucun binaire commité.
  - `utils/speech-text.ts`, `utils/french-numbers.ts` et `speech-text.test.ts` supprimés ; `utils/read-aloud.ts` appelle `prepareSpeechText` sur Android (repli léger hors Android), et « Voir le texte envoyé à la voix » (`quick-voice-picker-modal.tsx`) affiche le résultat réel du natif. `OnDeviceSpeechCatalog.normalizeTextForPocketFr` reste idempotent sur la sortie préparée.

## Comment tester

- `npm --prefix packages/app run typecheck`, `npm run lint -- packages/app/src/utils/read-aloud.ts packages/app/src/components/quick-voice-picker-modal.tsx packages/app/modules/aju-ondevice-speech/index.ts`, et `nice -n 15 npx vitest run app.config.test.ts src/homelab src/notification-open/model.test.ts --maxWorkers=2` ; build `.so` + APK sur le Mac (skill `ajucode-apk-telephone`).
