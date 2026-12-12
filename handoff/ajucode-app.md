# Fork ajucode : lecture des messages et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

- 12/12 : **rapprochement avec upstream** dans la branche `rapprochement-upstream` (worktree `../paseo-upstream`, poussée sur origin ; `main` intacte en attendant Julien). Fusion de `upstream/main` 4a6bfb8fe (739 commits) en un merge (`8236147d1`), corrections (`7c952a2f6`), **rail de navigation des messages sur mobile** (`cd35c746f`). Typecheck complet, build serveur et tests ciblés verts sur le MacBook Pro. Rapport : `docs/rapprochement-upstream.md` (+ notes par groupe dans `docs/rapprochement/`). APK : `~/lfm3-colab/apk/paseo-rapprochement.apk` (voir la fin du rapport pour ce qu'il faut tester).

- 12/12 : serveur de lecture = **MacBook Pro** (`http://100.109.119.56:18994`, l'Air voyage et est hors ligne) ; après un échec de connexion le serveur est ignoré 60 s (`9ff053610`). APK construit (`~/lfm3-colab/apk/paseo-latest.apk`, empreinte 6a5e41cc…) mais **pas encore installé** : téléphone et tablette hors du Wi-Fi maison (adb LAN impossible). Les APK installés visent encore l'Air.
- 07/12 18:46 : **« Lire » sur le pool Pocket du MacBook Air (`7b499e676`), installé sur la tablette (`HEY3_W00`) uniquement** :
  - `OnDeviceSpeechEngine.kt` (`speak`) envoie `POST http://100.94.219.79:18994/tts` avec `{"text","voice":"iris","priority":"lecture"}` (ne prend pas la place d'Iris dans le pool ; `"voice":"iris"` résout côté serveur vers `--voice iris_voice.safetensors`), PCM s16le 24 kHz mono en flux, connexion max 1,5 s, lecture immédiate dès les premiers octets, vitesse via `AudioTrack.playbackParams` (`ttsSpeed`), 1 requête HTTP à la fois par appareil.
  - Annulation immédiate à l'arrêt, au changement de lecture ou au lancement de la dictée (`stopReadAloud()` dans `use-live-dictation.ts` et `use-dictation.ts`) : fermeture de `activeAirInput` + `conn.disconnect()` (ce qui coupe la synthèse côté serveur), vérifié via `speech.stop` (m2 coupé en plein flux, m3/m4 jamais lancés).
  - Repli automatique sur Pocket TTS local si le Air est injoignable (`air_url=http://10.255.255.1:18994` → `SocketTimeoutException` 1,5 s, 1er son à `4 280 ms`) ou échoue en cours de lecture (au morceau non encore joué, sans répéter).
  - Mesures tablette (`HEY3_W00`, 555 car. / 7 phrases → 4 morceaux, vitesse 1,15, 2 passes espacées de 25 s) :
    - **Passe 1** : 1er son à **803 ms** (`premier_octet_ms=748`), **0 ms de blanc** entre tous les morceaux (m2 reçu 630 ms avant fin m1, m3 2 461 ms avant fin m2, m4 4 548 ms avant fin m3).
    - **Passe 2** : 1er son à **527 ms** (`premier_octet_ms=464`), **0 ms de blanc** entre tous les morceaux (m2 reçu 1 035 ms avant fin m1, m3 3 007 ms avant fin m2, m4 4 907 ms avant fin m3).
  - Tests : `packages/app/src/utils/read-aloud.test.ts` (3/3 verts).

- 07/12 12:53 : installé sur les deux (`ce16fe7e0`) : nombres/heures/dates/versions en toutes lettres (`utils/french-numbers.ts`), parenthèses = pauses (retour de Julien : heures mal lues).

- 07/12 après-midi : voix d'Iris finalisée par irisv2 mise dans l'app (`b61c8f94f` : `assets/voices/iris.wav` = `fast_equi16_t112_ref.wav`, 16,5 s ; le moteur sherpa du téléphone clone à partir de cet audio, pas du `.safetensors`) + « … # \_ » et virgule finale retirés avant Pocket. APK `~/lfm3-colab/apk/paseo-b61c8f94f.apk` installé le 07/12 à 12 h 28 sur les deux (service actif sur les deux), voix à juger par Julien (modèle et réglages du téléphone différents d'irisv2 : temp 0,45 ; référence peut-être tronquée à ~10 s par sherpa).

- 07/12 12:05 : APK `c379d1c1d` **installé** (Magic V6 et tablette), exemption batterie + appops passés en adb, service `AjuKeepaliveService` vérifié actif sur les deux (tablette : seulement après force-stop + relance, le redémarrage automatique après mise à jour n'a pas pris). Reste à vérifier : notification reçue écran éteint, ouverture au toucher, connexion de la tablette (verrouillée à l'installation), consommation de batterie (relevé au départ : PNM-N49: ACpowered:false USBpowered:false Wirelesspowered:false level:71 ; HEY3-W00: ACpowered:false USBpowered:false Wirelesspowered:false level:35), réglage Honor « Lancement d'applications » à faire à la main. Claude Code mis à jour 2.1.332 → 2.1.337.

- 07/12 : **service persistant Android & notifications fiables en arrière-plan** (`c379d1c1d`, module Expo local `packages/app/modules/aju-keepalive`) :
  - `AjuKeepaliveService` (`foregroundServiceType="specialUse"`, `START_STICKY`), notification discrète permanente (« ajucode connecté », canal `ajucode_keepalive` importance `MIN`), `PARTIAL_WAKE_LOCK` léger, ticker natif 15 s (`onKeepaliveTick`) + tâche HeadlessJS `AjuKeepaliveTask` pour éviter le gel de `JavaTimerManager`/Choreographer écran éteint.
- 08/12 : attente avant le son = tampon AudioTrack de 4 s sans seuil de départ (`969cd8bac` : 150 ms + ligne `premier_son_ms` dans le journal). Installé sur la tablette, **pas encore mesuré** (verrouillée) ni installé sur le téléphone. Attention : les commandes app-control en file ne périment jamais (les vider par `commands/poll?deviceId=…`).
- 07/12 soir : `7b499e676` (lecture par le MacBook Air) installé aussi sur le Magic V6 (empreinte APK vérifiée, service actif ; lecture non mesurée sur le téléphone, appli injoignable par le pont à ce moment).
  - `AjuKeepaliveBootReceiver` (`BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `QUICKBOOT_POWERON`) + demande d'exemption d'optimisation de batterie (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`).
  - `packages/app/src/homelab/local-agent-notifications.native.ts` : listener démarré de façon idempotente (`ensureLocalAgentNotificationsStarted`) pour fonctionner aussi en HeadlessJS, et identifiant unique par tour (`done:<serverId>:<agentId>:<turnStamp>`) pour éviter le blocage des notifications répétées d'un même agent au tap.
  - Permissions pour sessions avec `paseo.parent-agent-id` : jamais filtrées (`shouldDeliverLocalPermissionNotification`).
- APK `c379d1c1d` compilé sur le Mac (`~/lfm3-colab/apk/paseo-c379d1c1d.apk`, sha256 `eb98904381857a4b87e58c927622ad68fe24e0e6ebaf07cf60498af59597ed3b`), en attente du feu vert de Julien pour installation sur Magic V6 (`PNM_N49`) et tablette Honor (`HEY3_W00`).
- 07/12 : **LFM3 entièrement retiré** de l'app (`4dce34881`, 26 fichiers, ~4200 lignes ; historique dans git, serveur et notes dans `~/Documents/GitHub/lfm3-audio-rust-poc`). Boutons dictée et mode vocal d'origine revenus.
- 07/12 : **préparation vocale unifiée avec `irisv2` (`crates/iris-texte`)** :
  - Petit crate JNI `packages/app/modules/aju-ondevice-speech/rust` (`libiris_texte_jni.so`, `aarch64-linux-android` via `cargo-ndk`) + `IrisTexteBridge.kt` + méthode synchrone `prepareSpeechText` sur `AjuOnDeviceSpeech`.
  - `scripts/build-texte.sh` reconstruit le `.so` depuis `irisv2` (branche `main`) avant le build Gradle sur le Mac ; aucun binaire commité.
  - `utils/speech-text.ts`, `utils/french-numbers.ts` et `speech-text.test.ts` supprimés ; `utils/read-aloud.ts` appelle `prepareSpeechText` sur Android (repli léger hors Android), et « Voir le texte envoyé à la voix » (`quick-voice-picker-modal.tsx`) affiche le résultat réel du natif. `OnDeviceSpeechCatalog.normalizeTextForPocketFr` reste idempotent sur la sortie préparée.
- 07/12 18 h : lenteur de « Lire » = tablette (Snapdragon 7 Gen 3) qui synthétise moins vite que le temps réel (synthèse/son 1,2-1,3 ; premier son 2,7-2,9 s ; téléphone 0,55 et 1,3 s). Cœurs (2/3/6), pas (1/2), bloc et premier morceau testés : rien ne gagne nettement. Voix préparée à l'ouverture (téléphone 1,2 s, tablette 3,9 s). Pocket d'EVO : premier son 0,35 s : proposé à Julien pour la tablette. Réglages d'essai : `tts-reglages.txt`, temps : `tts-temps.log` (Android/data/sh.paseo/files).
- 07/12 soir : APK de 17 h 20 (mots de dictée + lecture corrigée) installé sur le Magic V6 et la tablette.
- 07/12 17:20 : **vocabulaire dictée Qwen3-ASR + lecture `iris-texte` (`1c89d3fc3` + `irisv2/texte-trous@ab54746`)** :
  - `qwen-asr-client.ts` : `DEFAULT_DICTATION_VOCABULARY` (30 termes propres de Julien) envoyé en message `system`, avec détection d'écho (`isVocabularyEcho`) et retranscription sans contexte sur audio bruité/inintelligible ; champ éditable « Mots à reconnaître » dans les réglages voix (`ondevice-voice-section.tsx`, persisté dans `ondevice-speech-store.ts`).
  - APK compilé sur le Mac (`IRISV2_BRANCH=texte-trous`) dans `~/lfm3-colab/apk/paseo-latest.apk` (sha256 `271ef1eace9633f114df1c0ce13853b3ae3e8aa7a762b3aba16c280d08cb8332`), non installé.
- 07/12 15:33 : `e406cc9c4` **installé** sur Magic V6 et tablette (dictée en direct + texte lu partagé avec irisv2), service actif sur les deux. À essayer par Julien : micro, toucher le texte pendant l'écoute, commandes autour des pauses. Permission micro pas encore accordée sur le téléphone (demandée au premier appui).
- 07/12 : **dictée vocale en direct dans le composer (`Qwen3-ASR` sur la Blade)** :
  - Client direct `http://100.67.68.24:18991` (`packages/app/src/dictation/qwen-asr-client.ts`) sans passer par le daemon Paseo, avec encodage WAV 16 kHz mono, nettoyage `language French<asr_text>` et rejet des hallucinations CJK.
  - Segmentation sur les pauses + garde silence (`audio-segmenter.ts`), file à 1 requête en vol max avec numéro de génération (`live-dictation-session.ts`), gestion de zone d'écriture/curseur/sélection (`composer-dictation-zone.ts`) et commandes vocales françaises (`voice-commands.ts` : `point`, `virgule`, `à la ligne`, `nouvelle ligne`, `point d'interrogation`, `point d'exclamation`, `deux points`, `point virgule`, `nouveau paragraphe` sans casser les emplois normaux).
  - Hook `packages/app/src/hooks/use-live-dictation.ts` + intégration `packages/app/src/composer/input/input.tsx` sans recouvrement ni ouverture du clavier : micro rouge avec niveau sonore, fige immédiate sur toucher/sélection/frappe clavier/changement de conversation/arrière-plan/interruption/TTS Lire (`registerBeforeReadAloudListener` dans `read-aloud.ts`), finalisation avant envoi unique, repli Parakeet si déjà téléchargé et Blade injoignable.

## Ce qui reste

- Rapprochement : validation de Julien sur l'APK `paseo-rapprochement.apk`, puis fusion dans `main` ; déployer le daemon de la branche (redémarrage de :6767, accord de Julien) ; 9 erreurs de lint (règles upstream nouvelles sur notre ancien code, liste dans le rapport) ; points d'extension `homelab/` recommandés dans le rapport.

## Pièges

- Le jeton GitHub d'EVO n'a pas le droit `workflow` : une branche qui touche `.github/workflows/` (toute fusion upstream) se pousse par le Mac (`git push mac:Documents/GitHub/paseo <branche>` puis `ssh mac 'cd ~/Documents/GitHub/paseo && git push git@github.com:Zhairgling/paseo.git <branche>'`).
- Pas de node_modules dans les worktrees d'EVO : le hook lefthook échoue ; commiter avec `LEFTHOOK=0` et vérifier (typecheck, lint, format, vitest) dans `~/Documents/GitHub/paseo-upstream` sur le Mac.
- Upstream active les inline requires de Metro : un `import "…"` fait seulement pour son effet de bord ne s'exécute plus ; appeler explicitement depuis `index.ts` ou `_layout.tsx`.
- Upstream interdit l'import du barrel `lucide-react-native` : une icône = `lucide-react-native/icons/<nom>` (lucide v1 : `trash`, `circle-alert`, `ellipsis`, `chart-column`).
- Build APK d'une branche avec un `android/` régénéré (`expo prebuild --clean`) : recopier `android/app/debug.keystore` du dépôt principal du Mac pour garder la signature, et `npm rebuild react-native-enriched-markdown` après `npm ci` (grammaires tree-sitter).

## Comment tester

- `npm --prefix packages/app run typecheck`, `npm run lint -- packages/app/src/dictation/qwen-asr-client.ts packages/app/src/dictation/voice-commands.ts packages/app/src/dictation/audio-segmenter.ts packages/app/src/dictation/composer-dictation-zone.ts packages/app/src/dictation/live-dictation-session.ts packages/app/src/hooks/use-live-dictation.ts packages/app/src/utils/read-aloud.ts packages/app/src/composer/input/input.tsx`, et `nice -n 15 npx vitest run src/dictation src/composer/input/state.test.ts src/composer/input/labels.test.ts --bail=1` ; build `.so` + APK sur le Mac (skill `ajucode-apk-telephone`).
