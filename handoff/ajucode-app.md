# Fork ajucode : assistant vocal LFM3 et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Côté serveur vocal : `~/Documents/GitHub/lfm3-audio-rust-poc/handoff/assistant-vocal.md`. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

Tout est poussé sur `main`. APK installé sur le Magic V6 le 29/11 à 00:45 (inclut tout jusqu'à `772eb66ba`).

- `907f3bea8` : un id app-control par appareil. `paseo-android-pnm-n49` = Magic V6 ; la tablette (ancien APK) s'annonce `paseo-android`.
- `990b80df9` : segments audio LFM3 mis en file sans attendre la lecture (14,3 s d'un seul tenant, vérifié sur le téléphone).
- `df65410da` : micro libéré à la déconnexion LFM3.
- `1976d4924` + `ee0ec4808` : audio dans les réponses. Un chemin audio (`.wav/.mp3/.ogg/.m4a/.flac`) cité dans une réponse terminée a un mini-lecteur sous la réponse ; toucher le chemin le joue sur place. Validé à l'oreille par Julien le 29/11.
- `772eb66ba` : git masqué (`packages/app/src/homelab/fork-features.ts`, `FORK_GIT_UI_ENABLED = false`). Le panneau de droite ne garde que « Fichiers » (vérifié par capture sur le téléphone).
- `95e8e2bd0` : `paseo run --cwd` respecté quand la CLI est lancée depuis un agent ou un terminal de workspace (tests `packages/cli/src/commands/agent/run.test.ts`). La CLI installée (`~/.local/lib/node_modules/@getpaseo/cli`, 0.17.4) a reçu le même patch à la main (sauvegarde `run.js.bak-avant-fix-cwd`), écrasé à la prochaine réinstallation. Pas testé en lançant une vraie session.
- `2f0dff17e` : contexte des sessions Antigravity sans doublon (realpath contre les `GEMINI.md`/`AGENTS.md` qu'agy charge) + `HANDOFF.md` du dépôt + index `~/agents/memoire/MEMORY.md`. **Effectif seulement après redémarrage du daemon 6767.** Note : le plugin lit encore `HANDOFF.md` racine, qui n'est plus qu'un sommaire ; à étendre aux fichiers `handoff/*.md` si utile.
- `c13325899` + config : **les sessions reçoivent le MCP `paseo`.** Cause : sans clé `daemon.mcp.injectIntoAgents` dans `~/.paseo/config.json`, `config.ts` lisait `false` (bootstrap, Réglages et onboarding lisent « absent = activé ») ; le daemon ne fixait jamais l'URL MCP. Le 29/11 : `paseo daemon config set daemon.mcp.injectIntoAgents true` + `paseo daemon reload` (sauvegarde `config.json.bak-avant-mcp-inject`), sans redémarrage ; défaut aligné sur « activé » dans le code (effectif au prochain build + redémarrage). Vérifié : nouvelle session Claude = 43 outils `mcp__paseo__*` ; une session déjà chargée les reçoit après `paseo agent reload <id>`. La livraison Claude (`initialize`) marche, y compris en reprise (vérifié via le SDK et le client Claude de Paseo). Antigravity non vérifié : quota agy épuisé (reset ~94 h le 29/11).
- `fd054b8f3` : **mains libres** (demande de Julien le 29/11, push-to-talk retiré du panneau) : à la connexion, micro ouvert en continu (`vad: true`), le serveur détecte les phrases et coupe sa réponse si Julien parle par-dessus (`input.speech_started` → l'app arrête la lecture et jette l'audio de la réponse coupée jusqu'à `input.speech_stopped`). Bouton « Micro ouvert / coupé ». APK installé le 29/11 à 14:40, **à valider à l'oreille**.

## Ce qui reste

- Lecture en 24 kHz (Julien veut comparer avec le 16 kHz) : le module natif `packages/expo-two-way-audio` crée l'AudioTrack à 16 kHz (même session que le micro et l'annulation d'écho) ; il faut une piste de lecture à 24 kHz dans le module natif, puis demander `audio_out_rate: 24000` (ou rien) côté client.

- Sessions déjà ouvertes avant le 29/11 13 h : sans outils `paseo` tant qu'elles ne sont pas rechargées (`paseo agent reload <id>`, coupe un tour en cours) ou que le daemon ne redémarre pas. Vérifier Antigravity quand son quota revient.

- Son LFM3 dans l'app : lecture en flux codée (`3acf3d0f7`, `streamPcm16` du moteur natif, serveur en 16 kHz filtré via `audio_out_rate`) ; **à valider à l'oreille sur le téléphone** (pas de trou entre morceaux, barge-in qui coupe net, micro OK après). Reste la lecture en `USAGE_VOICE_COMMUNICATION` (traitement vocal du téléphone), gardée pour l'annulation d'écho pendant le barge-in.
- Écran « Nouvelle session » sans jargon workspace (demandé le 29/11) : `/new` (`packages/app/src/app/new.tsx` → `screens/new-workspace-screen`) s'intitule « Nouvel espace de travail » et propose Isolation (répertoire / nouveau worktree / worktree existant), réf. de départ (branches, PR) et projet (`newWorkspace.*` dans `i18n/resources/fr.ts`). Cible : dossier + fournisseur/modèle + message ; masquer isolation/worktree/branches avec `fork-features.ts` ; « espace de travail » → « session »/« dossier ». Regarder aussi le réglage de barre latérale « arborescence Projets/Workspaces ».
- `point_on_screen` : l'app renvoie seulement la cible, rien n'est dessiné.

## Décisions de Julien

- Pas de git dans le fork ; le panneau de droite sert aux fichiers et aux MD.
- Pour lui faire écouter un son : fichier dans le workspace, chemin cité dans la réponse.
- Antigravity reste en « Full access » par défaut (29/11) : ne pas changer `autoAcceptMode.default`.
- Daemon 6767 : attendre avant de redémarrer, sauf urgence. `agents.resumeOnStartup` (config daemon, défaut false, non réglé) relancerait les sessions seules : à lui proposer avant le prochain redémarrage.

## Pièges

- Une commande app-control vers un appareil hors ligne reste en file indéfiniment : la vider avec `GET /api/homelab/app-control/commands/poll?deviceId=…` puis poster un résultat.
- `expo-audio` : `useAudioPlayerStatus` garde l'état de l'ancien lecteur quand la source change ; donner une `key` par URL.
- Les tests du store de layout supposent « Changes » dans l'explorateur par défaut : masquer git côté écran, pas dans le store.
- Téléphone en veille et verrouillé : `KEYCODE_WAKEUP` ne suffit pas ; ne pas forcer, remettre `svc power stayon false` (réglage d'origine : stayon 0, screen_off_timeout 600000 le 29/11).

## Comment tester

- Skills `~/agents/skills/ajucode-apk-telephone` (APK sur le Mac + install adb) et `test-vocal-sans-parler` (App Control).
- Tests ciblés : `npx vitest run <fichier>` depuis le package ; puis typecheck + lint (le hook pre-commit refait format/lint/typecheck).
- Ouvrir sur le téléphone : `navigate` avec `route` `/h/<serverId>/workspace/<workspaceId>?open=file:<chemin base64url>` ou `?open=agent:<agentId>`.

## En cours / non commité

Rien.
