# Rapprochement du fork ajucode avec upstream Paseo

Branche `rapprochement-upstream` (worktree `../paseo-upstream`), 12/12/2026. Ne touche pas `main` tant que Julien n'a pas validé.

## Où on en est

- Base de divergence `e4dc119df` (26/11). Fork : 138 commits d'avance (`88cfd0f1f`). Upstream : 739 commits de plus (`4a6bfb8fe`).
- 299 fichiers modifiés chez nous, 109 modifiés des deux côtés : 69 en conflit, 40 fusionnés sans conflit par git.
- Fusion en un seul `merge` (`8236147d1`) : par tranches, les mêmes gros fichiers (barre latérale, composer, `workspace-screen.tsx`) auraient reconflicté à chaque tranche. La résolution a été faite par groupes de fichiers, détaillés dans `docs/rapprochement/`.
- Corrections après fusion : `7c952a2f6`. Rail mobile : `cd35c746f`.
- Vérifié sur le MacBook Pro (worktree `~/Documents/GitHub/paseo-upstream`, `npm ci`) : `npm run build:server` et `npm run typecheck` (tous les paquets) verts ; vitest ciblé vert : app 15 fichiers / 671 tests, serveur 7 fichiers / 601 tests (agent-manager, opencode, notifications, config, outils), protocole 14, provider Antigravity 34, `chat-outline` 33.

## Bilan par classe

(a) notre changement s'ajoute sans gêne · (b) il remplace ou modifie du code upstream · (c) l'upstream fait déjà l'équivalent.

| classe     | fichiers                 |
| ---------- | ------------------------ |
| (a)        | 63                       |
| (b)        | 39                       |
| (c)        | 6                        |
| (b) et (c) | 1 (`composer/index.tsx`) |

Le détail (notre changement, la résolution, ce qu'il faut vérifier) est dans les notes de groupe :
[serveur](rapprochement/serveur.md), [barre latérale](rapprochement/barre-laterale.md), [composer et messages](rapprochement/composer-messages.md), [espace de travail](rapprochement/espace-de-travail.md), [fusion automatique](rapprochement/auto-fusion.md).

## Décisions de résolution

- **La structure upstream gagne**, nos fonctions sont rebranchées dessus (props, stores et composants renommés upstream).
- **File d'attente des messages** : upstream la gère maintenant côté daemon (`ComposerQueueTrack`, `composer/queue/`). Notre file côté client (`QueueWriter`, `sendQueuedComposerMessagesBatch`, `drainQueuedAgentMessage`, envoi groupé dans l'ordre, `cfd08c5ab`) est abandonnée. Le réglage par défaut `sendBehavior: "queue"` reste. Si on veut encore « couper et envoyer » une bulle en file, il faut le refaire sur `composer/queue/actions.ts`.
- **`config.ts` serveur** : notre injection du MCP Paseo par défaut (`c13325899`) est couverte par `tools.enabled` upstream ; version upstream gardée.
- **`pin_session`** : déclaré dans `BUILTIN_TOOL_METADATA` (`orchestration`, `workspace.write`) et enregistré par `registerTool`, comme les autres outils.
- **Icônes** : les nôtres (AjuCode). Le test upstream des icônes adaptatives attend maintenant `#14110E`.
- **i18n** : clés upstream + nos `sidebar.recentSessions`, `sections.inbox`, `sections.team`. Upstream a retiré `sections.sessions` (page History supprimée).
- **Routes `/inbox` et `/team`** ajoutées à `PROTECTED_ROOT_SCREENS` (`navigation/root-stack.tsx`), sinon elles ne sont plus déclarées.
- **`AdaptiveTextInput`** supprimé upstream : `team-screen.tsx` et `homelab/templates-manager.tsx` utilisent `EditingTextInput` (mêmes props `initialValue`/`resetKey`).
- **lucide** : upstream interdit l'import du barrel (`lucide-react-native` évalue 1 858 icônes au démarrage). Tous nos imports sont passés en `lucide-react-native/icons/<icône>` ; quatre icônes renommées en lucide v1 : `Trash2` → `trash`, `AlertCircle` → `circle-alert`, `MoreHorizontal` → `ellipsis`, `BarChart3` → `chart-column`.
- **Metro inline requires** (nouveau upstream) : un module importé seulement pour son effet de bord ne s'exécute plus. `index.ts` appelle `registerKeepaliveHeadlessTask()` explicitement ; `_layout.tsx` n'a aucun import nu `homelab/*` (vérifié par le groupe espace de travail).

## Rail de navigation des messages envoyés (mobile)

Upstream n'a **pas** de rail sur mobile : `chat-outline/rail.tsx` renvoyait `null`, `chat-rail/index.native.tsx` désactivait le plan, et la liste native n'avait pas de `scrollToMessage`. Implémenté dans `cd35c746f` :

- fine bande tactile (18 pt) au bord droit du fil, un repère par message envoyé, le message en cours de lecture plus marqué ;
- appui long (200 ms) puis glisser : aperçu du message (n/total + deux lignes) et retour haptique à chaque repère ; relâcher : saut au message ;
- un balayage rapide fait échouer le geste : le défilement, les panneaux et le geste retour Android (horizontaux) restent libres ;
- liste des messages : index du daemon (`agent.timeline.list_prompts`) quand l'hôte annonce `features.agentTimelinePromptIndex`, sinon les messages déjà chargés dans le fil (cas du daemon actuel d'EVO, pas encore mis à jour) ;
- suit le réglage existant `chatOutlineEnabled` ;
- logique pure dans `chat-outline/touch-rail.ts`, tests dans `touch-rail.test.ts` et `use-chat-outline.test.tsx`. Le web est inchangé (`rail.web.tsx`).

## Reste à faire

- **Lint** : il reste 9 erreurs sur des règles upstream nouvelles appliquées à notre ancien code : `paseo(no-raw-settings-row)` ×4 (`settings/voice/ondevice-voice-section.tsx`), `paseo(no-raw-text-input)` ×3 (`team-screen.tsx`, `homelab/templates-manager.tsx`), `jsx-max-depth` ×2 (`workspace-screen.tsx`, à cause de notre `WorkspaceNativeSplitRow`). Elles ne bloquent ni le typecheck ni le build.
- **Daemon** : la branche contient aussi le serveur upstream. Le déployer demande de redémarrer le daemon Paseo (:6767), donc l'accord de Julien. En attendant, l'APK tourne contre l'ancien daemon : les fonctions gardées par `server_info.features` (file côté daemon, index des messages) restent inactives.
- Suite complète des tests : à faire tourner en CI (GitHub Actions) plutôt qu'en local.

## Recommandations

**Abandonner** (l'upstream fait l'équivalent) : file d'attente côté client ; `collapsedWorkspaces` et l'en-tête de section repliable maison (upstream a Pinned / Workspaces / Archived avec aperçu) ; footer « + Nouvelle » ; patch `config.ts` ; entrée `history` de la navigation.

**Réécrire en points d'extension** (un fichier à nous dans `homelab/`, appelé par un crochet d'une ligne), par ordre de rentabilité, car ce sont les fichiers qui reconflictent à chaque rapprochement :

1. `_layout.tsx` : un seul `<HomelabAppRuntime />` qui regroupe nos hooks de démarrage (keepalive, notifications locales, widget, synchro des épinglages et étiquettes, stores on-device) et nos hôtes globaux (`HomelabAppControlHost`, `QuickVoicePickerHost`, `ProviderAuthTerminalHost`).
2. Barre latérale : `homelab/sidebar-extensions.tsx` pour `ColabSidebarStatusItem`, `SidebarInboxRow`, `SidebarTeamRow`, `SidebarRecentSessionsSection` ; `SessionModeCard` dans son propre fichier.
3. `workspace-screen.tsx` : sortir `ActiveSessionHeaderMenu` et `WorkspaceNativeSplitRow` (règle aussi le `jsx-max-depth`).
4. Composer : bouton et bandeau de reprompt local hors de `composer/index.tsx` ; dictée en direct derrière un seul hook déjà isolé (`use-live-dictation.ts`).
5. Serveur : `PASEO_ACP_SYSTEM_RULES` et `buildSharedClaudeContext` dans un module dédié du provider Antigravity ; métadonnées de prix des modèles hors de `model-browser.tsx`.

**Ordre de fusion conseillé pour la suite** : rapprocher souvent (une fois par semaine, ou dès qu'upstream touche la barre latérale ou le composer), d'abord le serveur et le protocole, puis l'app ; faire les points d'extension 1 à 3 avant le prochain rapprochement.

## À tester sur le téléphone

1. Rail : dans une longue conversation, appui long au bord droit puis glisser, aperçu, relâcher = saut ; vérifier qu'un défilement rapide près du bord fait défiler, que le geste retour Android et l'ouverture des panneaux marchent toujours.
2. Barre latérale : Dernières sessions, Épinglées (y compris fermées), accès à « Toutes les sessions » (`/inbox`) et « Équipe & GPU » (`/team`) depuis le tiroir mobile.
3. Composer : dictée en direct, Entrée = nouvelle ligne sur le clavier Android, envoi pendant qu'un agent tourne.
4. Messages : bouton Lire (appui court et long), lecteur audio sous une réponse, vignettes d'images et galerie balayable, liens de session.
5. Démarrage à froid : notification permanente « ajucode connecté » présente, notifications des agents écran éteint.
6. Vue partagée native et lecteur plein écran de l'explorateur.
7. Après déploiement du daemon de la branche : une session Antigravity lancée depuis l'app reçoit bien le MCP `paseo` (upstream ajoute un en-tête `Authorization: Bearer` que notre pont HTTP→stdio doit transmettre) et `pin_session` fonctionne.
8. Accès à `/inbox` et `/team` depuis le tiroir mobile : en mise en page compacte, seul le bouton Inbox de l'en-tête y mène.

## Tableau par fichier

| fichier                                                                  | classe  | fusion  | détail                                                           |
| ------------------------------------------------------------------------ | ------- | ------- | ---------------------------------------------------------------- |
| `.gitignore`                                                             | (a)     | conflit | les deux ajouts gardés                                           |
| `packages/app/index.ts`                                                  | (a)     | conflit | démarrage upstream + `registerKeepaliveHeadlessTask()` explicite |
| `packages/app/metro.config.cjs`                                          | (a)     | conflit | inline requires upstream + `METRO_MAX_WORKERS`                   |
| `packages/app/package.json`                                              | (a)     | conflit | versions exactes upstream + `expo-speech` 57.0.3                 |
| `package-lock.json`                                                      | (a)     | conflit | lock upstream + `expo-speech`                                    |
| `packages/app/assets/images/*.png` (4)                                   | (b)     | conflit | icônes AjuCode gardées                                           |
| `packages/app/src/i18n/resources/*.ts` (9)                               | (a)     | conflit | clés upstream + `recentSessions`, `inbox`, `team`                |
| `package.json`                                                           | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/app.config.js`                                             | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/app.config.test.ts`                                        | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/public/index.html`                                         | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/agent-stream/view.tsx`                                 | (a)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/app/_layout.tsx`                                       | (b)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/app/h/[serverId]/agent/[agentId].tsx`                  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/app/h/[serverId]/index.tsx`                            | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/assistant-file-links/extensions.ts`                    | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/attachment-lightbox.test.tsx`               | (a)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/attachment-lightbox.tsx`                    | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/dictation-controls.tsx`                     | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/headers/compact-header.tsx`                 | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/headers/sidebar-menu-toggle.tsx`            | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/highlighted-code-block.tsx`                 | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/left-sidebar.tsx`                           | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/markdown/images.test.tsx`                   | (a)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/markdown/images.ts`                         | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/markdown/renderer.test.ts`                  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/markdown/renderer.tsx`                      | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/markdown/source.ts`                         | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/markdown/styles.ts`                         | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/components/message.tsx`                                | (a)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/model-browser.tsx`                          | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/components/sidebar-workspace-list.tsx`                 | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/sidebar/sidebar-nav-rows.tsx`               | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/sidebar/sidebar-section-header.tsx`         | (c)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/sidebar/sidebar-status-list.tsx`            | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/components/zoomable-viewport/image.tsx`                | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/composer/actions.test.ts`                              | (c)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/composer/actions.ts`                                   | (c)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/composer/index.tsx`                                    | (b)/(c) | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/composer/input/input.tsx`                              | (b)     | conflit | [composer et messages](rapprochement/composer-messages.md)       |
| `packages/app/src/composer/input/state.ts`                               | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/contexts/session-context.tsx`                          | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/file-panels/builtin.tsx`                               | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/file-panels/source/panel.tsx`                          | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/git/workspace-actions.tsx`                             | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/hooks/use-aggregated-agents.ts`                        | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/hooks/use-image-attachment-picker.ts`                  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/hooks/use-settings/storage.test.ts`                    | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/hooks/use-settings/storage.ts`                         | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/navigation/host-runtime-bootstrap.ts`                  | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/notification-open/react/index.tsx`                     | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/panels/agent-panel.tsx`                                | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/panels/agent-tracks.tsx`                               | (b)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/panels/file-panel.tsx`                                 | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/panels/files-panel.tsx`                                | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/provider-selection/provider-selection.ts`              | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/runtime/host-runtime.test.ts`                          | (c)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/runtime/host-runtime.ts`                               | (c)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/new-workspace-screen.tsx`                      | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/new-workspace/form/index.tsx`                  | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/settings/host-page.tsx`                        | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/settings/sidebar/sidebar-nav-section.tsx`      | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/screens/workspace/compact-workspace-header/index.tsx`  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/workspace/explorer-sidebar.tsx`                | (b)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/workspace/explorer-sidebar/frame-props.ts`     | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/workspace/explorer-sidebar/frame.tsx`          | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/workspace/explorer-sidebar/geometry-types.ts`  | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/workspace/explorer-sidebar/geometry.tsx`       | (b)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/workspace/workspace-desktop-tabs-row.tsx`      | (a)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/screens/workspace/workspace-header-project-row.tsx`    | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/screens/workspace/workspace-screen.tsx`                | (b)     | conflit | [espace de travail](rapprochement/espace-de-travail.md)          |
| `packages/app/src/sidebar-nav/model.test.ts`                             | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/sidebar-nav/model.ts`                                  | (b)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/stores/sidebar-collapsed-sections-store/index.ts`      | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/stores/sidebar-collapsed-sections-store/state.test.ts` | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/stores/sidebar-collapsed-sections-store/state.ts`      | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/app/src/styles/theme.test.ts`                                  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/styles/theme.ts`                                       | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/types/agent-directory.ts`                              | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/app/src/utils/host-routes.ts`                                  | (a)     | conflit | [barre latérale](rapprochement/barre-laterale.md)                |
| `packages/cli/src/commands/agent/run.ts`                                 | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/plugin/src/server/acp-internal/connection.ts`                  | (a)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/plugin/src/server/acp.ts`                                      | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/protocol/src/agent-attention-notification.test.ts`             | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/protocol/src/agent-attention-notification.ts`                  | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/protocol/src/paseo-tool-presentation/catalog.ts`               | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/server/src/server/agent/agent-manager.test.ts`                 | (a)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/server/src/server/agent/agent-manager.ts`                      | (b)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/server/src/server/agent/providers/opencode-agent.test.ts`      | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/server/src/server/agent/providers/opencode-agent.ts`           | (b)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/server/src/server/agent/tools/paseo-tools.ts`                  | (b)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/server/src/server/bootstrap.ts`                                | (a)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/server/src/server/config.ts`                                   | (c)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `packages/server/src/server/file-explorer/service.ts`                    | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/server/src/server/websocket-server.notifications.test.ts`      | (a)     | auto    | [fusion auto](rapprochement/auto-fusion.md)                      |
| `packages/server/src/server/websocket-server.ts`                         | (b)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `plugins/antigravity-provider/server/provider.test.ts`                   | (b)     | conflit | [serveur](rapprochement/serveur.md)                              |
| `plugins/antigravity-provider/server/provider.ts`                        | (a)     | conflit | [serveur](rapprochement/serveur.md)                              |
