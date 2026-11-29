# HANDOFF — fork Paseo « ajucode »

Fork homelab de Paseo pour Julien. Lis aussi `CLAUDE.md` (règles du dépôt) et `~/agents/AGENTS.md`.

## Assistant vocal LFM3 + confort de l'app (session « ajucode », 29/11/2026)

**État** (tout poussé sur `main`, APK installé sur le Magic V6 le 29/11 00:45 sauf mention contraire)

- `907f3bea8` : chaque appareil a son id app-control. `paseo-android-pnm-n49` = Magic V6 ; la tablette a un ancien APK et s'annonce `paseo-android` : ne jamais la cibler.
- `990b80df9` : segments audio LFM3 mis en file sans attendre la lecture (14,3 s d'un seul tenant, vérifié).
- `df65410da` : micro libéré à la déconnexion LFM3.
- `1976d4924` + `ee0ec4808` : audio dans les réponses. Un chemin audio (`.wav/.mp3/.ogg/.m4a/.flac`) cité dans une réponse terminée a un mini-lecteur sous la réponse ; toucher le chemin le joue sur place. Panneau audio du côté droit aussi. Validé à l'oreille par Julien.
- `772eb66ba` : git masqué dans le fork (`packages/app/src/homelab/fork-features.ts`, `FORK_GIT_UI_ENABLED = false`). Le panneau de droite ne garde que « Fichiers » (Julien s'en sert pour lire les MD). Les onglets git des layouts enregistrés sont fermés à l'ouverture du workspace.
- `95e8e2bd0` : `paseo run --cwd` respecté quand la CLI est appelée depuis un agent ou un terminal de workspace (avant : l'agent atterrissait dans le workspace de l'appelant). La CLI installée (`~/.local/lib/node_modules/@getpaseo/cli`, 0.17.4, copie empaquetée) a reçu le même patch à la main (sauvegarde `run.js.bak-avant-fix-cwd`) ; il sera écrasé à la prochaine installation de la CLI.
- `2f0dff17e` : plugin Antigravity, contexte injecté sans doublon (comparaison par realpath avec les `GEMINI.md`/`AGENTS.md` qu'agy charge) + `HANDOFF.md` du dépôt + index `~/agents/memoire/MEMORY.md`. **Effectif seulement après redémarrage du daemon 6767**, qui demande l'accord de Julien.

**Décisions de Julien**

- Pas de git dans le fork. Le panneau de droite sert aux fichiers et MD.
- Pour lui faire écouter un son : fichier dans le workspace, chemin cité dans la réponse (pas de téléchargement).
- Modes par fournisseur équivalents (Claude démarre en « Auto »). Proposition en attente : défaut Antigravity = mode natif agy `auto` au lieu de « Full access » (synthétique, `autoAcceptMode.default: true` dans `plugins/antigravity-provider/server/provider.ts`). Le SDK ACP n'a pas d'option « mode natif par défaut » ni de réglage par fournisseur dans `~/.paseo/config.json` : à ajouter si Julien valide.

**Reste à faire**

- Son LFM3 dans l'app : `playPcm16` rééchantillonne 24→16 kHz par interpolation linéaire sans filtre (grain audible) et joue en `USAGE_VOICE_COMMUNICATION` ; le client attend jusqu'à 8 s d'audio avant de jouer (`MAX_BUFFERED_AUDIO_BYTES`), ce qui annule la latence serveur.
- `point_on_screen` : l'app renvoie seulement la cible, rien n'est dessiné.
- **Écran « Nouvelle session » sans jargon workspace** (demandé par Julien le 29/11) : il raisonne en dossiers, pas en workspaces/projets/worktrees. Aujourd'hui `/new` (`packages/app/src/app/new.tsx` → `screens/new-workspace-screen`) s'intitule « Nouvel espace de travail » et propose Isolation (répertoire du projet / nouveau worktree / worktree existant), réf. de départ (branches, PR) et projet (textes `newWorkspace.*` dans `i18n/resources/fr.ts`). Cible : choisir un dossier, le fournisseur/modèle et le message, rien d'autre ; masquer isolation/worktree/branches avec le même interrupteur que git (`fork-features.ts`), et renommer « espace de travail » en « session »/« dossier » dans le fork.

**Tester**

- Skills `~/agents/skills/ajucode-apk-telephone` (APK sur le Mac + install adb) et `test-vocal-sans-parler` (App Control).
- Tests ciblés uniquement (`npx vitest run <fichier>` depuis le package), puis typecheck + lint. Le hook pre-commit fait format/lint/typecheck.
- Ouvrir un fichier sur le téléphone : `navigate` avec `route` `/h/<serverId>/workspace/<workspaceId>?open=file:<chemin base64url>` ; une session : `?open=agent:<agentId>`.

**Pièges**

- Ne jamais redémarrer le daemon 6767 sans Julien. Une commande app-control vers un appareil hors ligne reste en file indéfiniment : la vider avec `GET /api/homelab/app-control/commands/poll?deviceId=…` puis poster un résultat.
- `expo-audio` : `useAudioPlayerStatus` garde l'état de l'ancien lecteur quand la source change ; donner une `key` par URL.
- Les tests du store de layout supposent « Changes » dans l'explorateur par défaut : ne pas modifier le store pour masquer git, le faire côté écran.
