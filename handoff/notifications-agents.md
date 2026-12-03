# Notifications des agents vers Julien

Session homelab (Claude, 10fdb6e), 03/12/2026 03 h 30.

## Où on en est

- 58b13cd27 : icône des notifications Android = nouveau logo (silhouette). Attention : `android/` n'est pas suivi par git ; les 5 `res/drawable-*/notification_icon.png` du Mac ont été remplacées à la main (Gradle ne relance pas le plugin Expo).
- 1e9b00edd : `POST /api/homelab/notify {agentId, title, body}` → notification de plugin `homelab.agent-ping`, renvoie `recipients` (apps abonnées). L'app Android affiche les notifications de plugin en local (le fork n'a pas de push distant) ; un ping d'agent a « Répondre » (réponse envoyée à l'agent). Réponse rapide : repli sur `/api/homelab/send` si la connexion WebSocket manque.
- APK installée sur le Magic V6 le 03/12 à 03 h 24 (vérifié : `lastUpdateTime`). Types et tests de l'app (79) OK ; les tests serveur n'ont pas fini en 5 min, non vérifiés.
- Outil des agents : `~/agents/outils/ping-julien` (ajucode d'abord, Home Assistant si aucune app connectée).

## Ce qui reste

- Le daemon (`paseo.service`) tourne sur l'ancien code : la route renvoie 404 tant qu'il n'est pas recompilé et redémarré. Redémarrer le daemon = accord de Julien.
- Puis tester : `ping-julien "Test" "…"` → notification ajucode, répondre dedans → message dans la session.

## Décisions de Julien

- Réponses aux notifications par ajucode, pas par Home Assistant.
- Automatisation HA « Agent Paseo terminé » désactivée (doublons).

## Pièges

- Les notifications ajucode sont locales : l'app doit tourner (la rouvrir après une installation d'APK).
- Sur Android, s'abonner à `plugin.notification` est sans risque ici seulement parce qu'il n'y a pas de push distant (voir le commentaire dans `session-context.tsx`).
- Sur le Mac, recompiler `@getpaseo/protocol` avant l'APK quand `packages/protocol` change (Metro lit `dist/`).

## En cours / non commité

- Rien.
