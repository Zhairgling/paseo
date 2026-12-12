# Consigne commune : résolution des conflits fork ajucode ↔ upstream Paseo

Dépôt : `/home/julienc/Documents/GitHub/paseo-upstream` (worktree, branche `rapprochement-upstream`). Travaille UNIQUEMENT avec des chemins absolus dans ce dossier.
Une fusion `git merge upstream/main` est EN COURS dans ce worktree (base de divergence `e4dc119df`, notre tête `88cfd0f1f` = HEAD, upstream = `upstream/main`).
D'autres agents résolvent d'autres fichiers EN MÊME TEMPS dans ce même worktree.

## Interdits absolus

- AUCUNE commande git qui écrit : pas de `git add`, `commit`, `checkout`, `restore`, `stash`, `merge`, `reset`, `rm`, `mv`. Lecture seule autorisée : `git diff`, `git show`, `git log`, `git grep`, `git merge-base`.
- Ne touche QUE les fichiers de ta liste (plus ta note). Ne modifie pas `packages/app/src/homelab/*` ni les modules `aju-*` (`packages/app/modules/aju-*`).
- Pas de `npm install`/`npm ci`, pas de typecheck ni de tests (il n'y a pas de node_modules ici ; la vérification se fera sur le Mac par le coordinateur). Pas de compilation.
- Ne redémarre rien, ne touche pas au daemon Paseo.

## Méthode par fichier

1. Comprends NOTRE changement : `git diff e4dc119df 88cfd0f1f -- <fichier>` et le message des commits (`git log --format='%h %s' e4dc119df..88cfd0f1f -- <fichier>`).
2. Comprends le changement UPSTREAM : `git diff e4dc119df upstream/main -- <fichier>` (+ `git log --oneline e4dc119df..upstream/main -- <fichier>`).
3. Résous les blocs `<<<<<<< HEAD … ======= … >>>>>>> upstream/main` : **la structure et les API upstream gagnent**, on réapplique NOTRE fonctionnalité par-dessus (au besoin en l'adaptant aux nouveaux noms/props/stores upstream). Si l'upstream fait déjà l'équivalent de notre patch, garde l'upstream et note-le. Vérifie aussi les parties fusionnées automatiquement du fichier : un import ou une prop qui n'existe plus upstream doit être adapté. Si un symbole qu'on utilise a été renommé/déplacé upstream, cherche-le (`git grep -n <nom> upstream/main -- packages/`).
4. Aucun marqueur `<<<<<<<`, `=======`, `>>>>>>>` ne doit rester (`grep -n '^<<<<<<<\|^=======$\|^>>>>>>>' fichier`).
5. Respecte les règles de code du dépôt (AGENTS.md : pas de DOM sans `isWeb`, pas de `useUnistyles()`, etc.).

## Livrable

Écris ta note `docs/rapprochement/<ton-groupe>.md` (en français, sobre) : un tableau, une ligne par fichier :
`| fichier | classe | notre changement (1 phrase) | résolution choisie | à vérifier |`
avec classe = (a) notre changement s'ajoute sans gêne, (b) il remplace/modifie du code upstream (conflit réel), (c) l'upstream fait déjà l'équivalent (notre patch devient inutile).
Puis une courte liste « Recommandations » : ce qu'on peut abandonner, ce qu'il faudrait réécrire en point d'extension (fichier à nous dans `homelab/` appelé depuis un petit crochet), et les risques de régression à tester sur le téléphone.

Quand tout ton lot est sans marqueur et la note écrite, ta réponse finale = liste des fichiers résolus + points douteux. Ne fais rien d'autre.
