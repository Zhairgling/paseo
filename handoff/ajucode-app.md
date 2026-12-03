# Fork ajucode : assistant vocal LFM3 et confort de l'app

Session : « ajucode (reprise 54a367c1) », Claude. Côté serveur vocal : `~/Documents/GitHub/lfm3-audio-rust-poc/handoff/assistant-vocal.md`. Lis aussi `CLAUDE.md` (règles du dépôt).

## Où on en est

- 04/12 : `list_sessions` vocal ne liste plus les 139 sessions : règle de pertinence `voice-session-relevance.ts` (attend Julien, en cours, épinglée, ou activité < 24 h ; titres jetables BOSS/Revue/Audit/test exclus sauf épinglés), max 6, `count_total`/`hidden`, états lisibles. `switch_session` garde tout l'annuaire (fermées comprises). Tests vitest OK, APK non reconstruit.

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

- **Outils vocaux LFM3 corrigés (29/11, pas encore dans l'APK)** : résolution du nom dit en UNE session (`homelab/voice-session-resolver.ts`, tests à côté : titre puis dossier, casse/accents, alias de transcription « à ji code », « club exetera », « lia »…, id ou préfixe d'id, épinglée d'abord à nom égal, sinon `{ok:false, error, candidates}` sans rien faire). Les sessions viennent du store de l'app, tous hôtes et dossiers (`voice-session-directory.ts`).
  - `send` avec session : `sendAgentMessage` du client daemon vers CET agent seul (`steer` si tour en cours), plus `/api/homelab/send`.
  - `switch_session` : ouvre l'agent (`navigateToAgent`, onglet) via `openAgent` du contrôle de navigation ; `navigate {agentId, serverId}` marche aussi par App Control.
  - `read_markdown` : envoie `cwd` + `file` (chemin absolu coupé, relatif ancré sur le dossier de la session affichée).
  - `interrupt_session` : session nommée ou « l'agent / cette session » → `cancelAgent` ; sans session : coupe la parole si l'assistant parlait (barge-in ou lecture), sinon arrête l'agent affiché s'il tourne.
  - `list_sessions` lit le store de l'app (tous dossiers, épinglées d'abord), `/team` en secours seulement.
  - La session affichée (`activeAgentId` du snapshot) n'était jamais remplie : l'écran workspace focalisé la rapporte maintenant (`use-report-displayed-agent.ts`).
- `6d3463860` (29/11, pas encore dans l'APK) : **bouton Assistant dans le compositeur** (`FORK_VOICE_ASSISTANT_IN_COMPOSER` dans `fork-features.ts`). Il remplace le micro de dictée et le bouton « Mode vocal » ; appui = connecte LFM3 (URL de `getLfm3WsUrl`, réglable dans Équipe) ou affiche/masque la carte ; **appui long = ancienne dictée**. Carte assistant au-dessus du champ (`homelab/lfm3-assistant-card.tsx`) dans toutes les conversations tant que l'assistant est connecté : état, dernière réponse (3 lignes), dernier outil en clair (`lfm3-voice-summary.ts` + test), micro, arrêter de parler, raccrocher, repliable (état ouvert/replié global, survit au changement de conversation). La pastille flottante est cachée sur `/workspace/`, `/agent/`, `/new` et Équipe. Le mode vocal temps réel amont n'est plus accessible que par son raccourci clavier.
- Daemon : `/api/homelab/send` respecte `agentId` (un seul agent, préfixe unique, 409 si ambigu, 404 sinon ; `homelab-send-target.ts` + test). **Effectif au prochain redémarrage du daemon 6767.**

## Ce qui reste

- **APK à reconstruire et tester** pour le bouton Assistant : appui = connexion + carte ; appui long = dictée ; carte qui reste en changeant de conversation (`switch_session`) ; pastille absente en conversation ; boutons micro / stop / raccrocher ; carte repliée = une ligne.
- **APK à reconstruire et installer** pour les outils vocaux ci-dessus, puis tester sans parler (skill `test-vocal-sans-parler`) : `send` « montre », nom ambigu « écho », `switch_session`, `interrupt_session`.
- **Confirmation orale + secrets masqués (03/12, pas encore dans l'APK)** : `send` vers une session AUTRE que celle affichée et `interrupt_session` qui arrête un agent renvoient d'abord `{ok:false, needs_confirmation:true, summary:"Envoyer « … » à la session X ?", instruction}` sans agir. Mécanisme (`homelab/voice-confirmation.ts`) : en mode VAD le client ne voit pas les mots de Julien, donc l'action part seulement si le MÊME outil est rappelé avec les MÊMES arguments (même session résolue, même texte) dans les 20 s ET dans un tour utilisateur postérieur (compteur `userTurn`, incrémenté à chaque `input.speech_started`/texte/PTT) ; un rappel dans le même tour (retry du modèle), d'autres arguments, « non », le silence ou 20 s annulent. `draft`, `submit_draft` et `send` vers la session affichée restent sans confirmation. `toSpokenMessage`/`toSpokenPlain` passent par `maskSecrets` (`spoken-text.ts`) : mots de passe, jetons, clés API, en-têtes Authorization, URL avec identifiants, `echo pw | sudo -S`, clés privées, longues chaînes hex/base64 → « (secret masqué) ». À valider à l'oreille et APK à reconstruire. **Côté modèle (lfm3-audio-rust-poc, non modifié)** : le schéma `lfm3-tools` et le LoRA devraient connaître ce flux : sur `needs_confirmation`, lire `summary` à voix haute puis attendre ; si Julien dit oui/vas-y/confirme, rappeler le même outil avec les mêmes arguments ; sinon ne rien appeler. Il faut des exemples d'entraînement (confirme, refuse, silence, bruit ambiant).
- `read_aloud` et le contexte LFM3 lisent `lastAssistantMsg` / `recentContextMessages` du bridge, que rien ne remplit en production (seuls les tests appellent `updateLastAssistantMessage`) : `read_aloud` répond « Aucun message » ; à brancher sur la timeline de l'agent affiché.
- `summarize_session` passe encore par `/api/homelab/team`.
- Vue `/api/homelab/team` (non modifiée) : dossier par défaut `miBand8` (`DEFAULT_REPO_DIR`), 3 sessions idle au plus, timeline OpenCode seulement. Le vocal ne s'en sert plus que en secours ; l'écran Équipe, si.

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

- 03/12 : contexte d'écran envoyé à LFM3 plafonné (agent ~200 car., Julien ~120, 2 lignes, total 600, coupe en fin de phrase ; ordres de grandeur d'entraînement : médiane 166, max 255) ; `switch_session` ne trouvait pas « Satellite » car les sessions closed étaient exclues de l'annuaire (maintenant incluses, l'ouverte gagne à égalité). À valider sur le téléphone (APK non rebuild).

## Comment tester

- Skills `~/agents/skills/ajucode-apk-telephone` (APK sur le Mac + install adb) et `test-vocal-sans-parler` (App Control).
- Tests ciblés : `npx vitest run <fichier>` depuis le package ; puis typecheck + lint (le hook pre-commit refait format/lint/typecheck).
- Ouvrir sur le téléphone : `navigate` avec `route` `/h/<serverId>/workspace/<workspaceId>?open=file:<chemin base64url>` ou `?open=agent:<agentId>`.

## En cours / non commité

Rien.
