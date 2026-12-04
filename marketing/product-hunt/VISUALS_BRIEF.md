# Product Hunt Visuals Brief — Heartbeat

Ce document rassemble les spécifications visuelles pour le lancement Product Hunt de **Heartbeat** (Dead Man's Switch & Cron Monitoring pour développeurs et équipes Ops).

---

## 1. Storyboard des 5 captures d'écran annotées (1270×760 px)

### Capture 1 — Dashboard Monitors : Vue d'ensemble temps réel
- **Cadrage** : Plein écran du dashboard principal (`/dashboard`), thème sombre haute lisibilité (contraste élevé, badges de statut sémantiques).
- **Données affichées** : 6 à 8 monitors réalistes (ex. `prod-pg-backup`, `billing-webhook-sync`, `daily-invoice-worker`, `k8s-cert-renewer`, `redis-snapshot`) répartis entre `UP` (vert), `LATE` (ambre) et `DOWN` (rouge), avec latence du dernier ping, fréquence attendue (cron / intervalle) et grâce configurée.
- **Annotations graphiques (callouts)** :
  1. **Haut gauche (Compteurs KPI)** : *« État global en un coup d'œil : UP / LATE / DOWN »*.
  2. **Ligne `prod-pg-backup`** : *« Tolérance de grâce configurable pour éviter les faux positifs »*.
  3. **Colonne Dernier Ping** : *« Horodatage précis à la seconde et détection worker automatique »*.
- **Sous-titre bannière (haut ou bas)** : *« Surveillez vos crons, backups et workers sans agent lourd. »*

### Capture 2 — Dead Man's Switch : Setup curl / ping en 10 secondes
- **Cadrage** : Vue de création/détail d'un monitor avec l'onglet d'intégration rapide ouvert à côté d'un mini-terminal stylisé.
- **Données affichées** : URL de ping unique (`https://heartbeat-web-production.up.railway.app/api/ping/hb_live_9x8k2m...`), snippets copiables (`curl -fsS`, Node.js `fetch`, Python `requests`, crontab), réglage de l'intervalle (ex. `Toutes les 15 min`) et fenêtre de grâce (`2 min`).
- **Annotations graphiques (callouts)** :
  1. **Bloc Crontab / cURL** : *« Ajoutez une seule ligne à la fin de votre script ou tâche cron »*.
  2. **Sélecteur Intervalle & Grâce** : *« Expression cron ou intervalle fixe + délai de grâce »*.
  3. **Badge d'état initial** : *« Passe instantanément de PENDING à UP dès le premier ping »*.
- **Sous-titre bannière** : *« Zéro SDK, zéro configuration serveur : un simple appel HTTP suffit. »*

### Capture 3 — Timeline des incidents : Cycle complet `PENDING → UP → LATE → DOWN → RECOVERY`
- **Cadrage** : Page de détail d'un monitor critique (`nightly-billing-etl`) focalisée sur la frise chronologique et le journal des transitions d'état.
- **Données affichées** : Séquence horodatée lisible illustrant les 5 états :
  - `02:00:00` **PENDING** — Monitor créé, en attente du premier battement.
  - `02:01:04` **UP** — Premier ping reçu (`200 OK`).
  - `02:16:05` **LATE** — Ping attendu manqué, période de grâce active (`+60s`).
  - `02:18:05` **DOWN** — Grâce expirée, incident ouvert automatiquement et notifications expédiées.
  - `02:21:12` **RECOVERY** — Nouveau ping reçu, incident clos et alerte de rétablissement envoyée.
- **Annotations graphiques (callouts)** :
  1. **Transition `LATE → DOWN`** : *« Alerte déclenchée uniquement après expiration du délai de grâce »*.
  2. **Carte Incident** : *« Durée exacte de la panne et historique complet des transitions »*.
  3. **Badge `RECOVERY`** : *« Clôture automatique dès le retour du signal »*.
- **Sous-titre bannière** : *« Comprenez chaque incident de la première seconde de retard jusqu'au retour à la normale. »*

### Capture 4 — Alertes multi-canaux : Telegram, Resend & Webhooks signés HMAC
- **Cadrage** : Écran partagé (split-view) : à gauche les paramètres de notification Heartbeat, à droite des aperçus concrets des alertes reçues (bulle Telegram, e-mail Resend propre, payload JSON Webhook avec header `X-Heartbeat-Signature`).
- **Données affichées** :
  - Message Telegram formaté : `🔴 [DOWN] nightly-billing-etl — Aucun ping depuis 18 min`.
  - E-mail transactionnel Resend avec bouton *« Voir l'incident »*.
  - Extrait Webhook HMAC-SHA256 : header `X-Heartbeat-Signature: sha256=4f8a...` et payload `{ "event": "monitor.down", "monitor": "nightly-billing-etl" }`.
- **Annotations graphiques (callouts)** :
  1. **Bot Telegram** : *« Alertes instantanées sur mobile en moins de 3 secondes »*.
  2. **E-mails Resend** : *« Rapports clairs pour toute l'équipe Ops »*.
  3. **Webhooks HMAC** : *« Signature SHA-256 vérifiable pour déclencher vos propres runbooks »*.
- **Sous-titre bannière** : *« Soyez prévenu là où vous travaillez, avec des webhooks sécurisés par HMAC. »*

### Capture 5 — Page Tarifs transparente : Free vs Pro (Polar, 9 €/mois)
- **Cadrage** : Vue centrée sur la grille tarifaire (`/pricing`) mettant en valeur les deux offres côte à côte, avec badge *« Recommandé »* sur le plan Pro.
- **Données affichées** :
  - **Free (0 €/mois)** : Monitors essentiels pour projets perso, alertes e-mail/Telegram, historique de base.
  - **Pro (9 €/mois via Polar)** : Monitors illimités/étendus, intervalles courts (1 min), webhooks HMAC, rétention étendue et support prioritaire.
  - Bouton checkout propulsé par **Polar** (`Passer au plan Pro — 9 €/mois`).
- **Annotations graphiques (callouts)** :
  1. **Plan Free** : *« Démarrez gratuitement sans carte bancaire »*.
  2. **Plan Pro — 9 €/mois** : *« Tarification simple par espace de travail, sans surprise par siège »*.
  3. **Badge Polar** : *« Facturation et gestion d'abonnement automatisées via Polar »*.
- **Sous-titre bannière** : *« Un tarif juste et prévisible : 0 € pour démarrer, 9 €/mois en Pro. »*

---

## 2. Brief du GIF animé (Boucle parfaite 8 secondes — 1200×675 px, 24 fps)

- **Objectif** : Montrer en une boucle ultra-lisible le principe du Dead Man's Switch : un ping maintient le monitor `UP`, l'absence de ping déclenche `LATE` puis `DOWN` et l'alerte Telegram.
- **Disposition écran** : Split-screen 50/50 propre.
  - **Gauche** : Terminal épuré (police monospace large) + horloge simulée accélérée.
  - **Droite** : Carte du monitor `db-nightly-backup` dans Heartbeat + toast Telegram en superposition en bas à droite à la fin de la séquence.

### Découpage seconde par seconde (0.0s – 8.0s)
- **0.0s – 1.5s | Exécution du ping** :
  - Dans le terminal (gauche), frappe rapide puis exécution de :
    `curl -fsS https://heartbeat-web-production.up.railway.app/api/ping/TOKEN`
  - Réponse immédiate `{"ok":true,"status":"UP"}`.
- **1.5s – 3.0s | Passage instantané en `UP`** :
  - À droite, la carte passe de `PENDING` (gris) à **`UP`** (vert vif) avec une impulsion verte sur l'indicateur et mise à jour `Dernier ping : à l'instant`.
- **3.0s – 4.8s | Simulation du ping manqué (`LATE`)** :
  - Un compteur temps accéléré défile (`+1m`, `+2m` — *"Cron suivant manqué"*).
  - La carte bascule en **`LATE`** (badge ambre) avec barre de progression de la fenêtre de grâce qui se vide.
- **4.8s – 6.8s | Expiration de grâce (`DOWN`) + Alerte Telegram** :
  - La barre de grâce atteint `0s`. La carte passe en **`DOWN`** (rouge) et un incident s'ouvre.
  - Simultanément (5.2s), une notification Telegram glisse dans le coin inférieur droit :
    `🔴 Heartbeat Alert: db-nightly-backup is DOWN (missed expected ping)`.
- **6.8s – 8.0s | Pause de lecture & boucle** :
  - Maintien fixe de l'état `DOWN` + notification visible pendant 1,2s, puis fondu propre vers l'état initial à 0.0s.

---

## 3. Script complet de la vidéo démo (45 secondes)

- **Format** : 1920×1080 (16:9), 60 fps, rythme dynamique, transitions fluides (zooms légers 105 % sur les zones actives), musique lo-fi/tech discrète à -22 dB sous la voix.
- **Ton voix off** : Posé, technique, direct, en français (ou sous-titré EN pour Product Hunt US).

| Timecode | Visuel à l'écran | Voix off |
| :--- | :--- | :--- |
| **00:00 – 00:06** | Écran d'accroche sombre : un log serveur silencieux avec un cron `0 2 * * * pg_dump` qui échoue silencieusement. Transition rapide vers le logo **Heartbeat**. | *« Votre backup de 2h du matin a planté en silence… et personne ne vous a prévenu ? Voici Heartbeat, votre Dead Man's Switch pour crons et workers. »* |
| **00:06 – 00:14** | Vue dashboard Heartbeat : clic sur *« Nouveau Monitor »*, saisie du nom `pg-backup`, intervalle `15 min`, grâce `2 min`. Copie du lien de ping. | *« Créez un monitor en quelques secondes, définissez votre fréquence et votre marge de tolérance pour éliminer les faux positifs. »* |
| **00:14 – 00:22** | Éditeur crontab / terminal : ajout de `&& curl -fsS https://heartbeat-web-production.up.railway.app/api/ping/TOKEN`. Lancement manuel du curl ; sur l'écran Heartbeat à droite, le statut passe immédiatement au vert `UP`. | *« Ajoutez un simple appel curl à la fin de votre script. Pas de SDK lourd : dès le premier battement, votre service passe au vert. »* |
| **00:22 – 00:32** | Timeline d'incident en temps réel : simulation d'un ping manqué. Le badge passe à `LATE` pendant la grâce, puis bascule en `DOWN`. Toast Telegram + e-mail Resend + log Webhook signé HMAC apparaissent à l'écran. | *« Si un job oublie de se signaler, Heartbeat attend la fin de la grâce, passe en DOWN et vous alerte instantanément sur Telegram, par e-mail ou via webhook signé HMAC. »* |
| **00:32 – 00:39** | Nouveau ping reçu : l'incident passe en `RECOVERY` vert et se clôture automatiquement. Zoom arrière sur le dashboard multi-monitors propre et réactif. | *« Dès que le script reprend, l'incident se ferme tout seul et l'équipe est prévenue du retour à la normale. »* |
| **00:39 – 00:45** | Passage sur la page Tarifs (Free à 0 €, Pro à 9 €/mois via Polar), puis écran final avec logo Heartbeat, URL et appel à l'action Product Hunt. | *« Démarrez gratuitement dès aujourd'hui ou passez au plan Pro à neuf euros par mois. Testez Heartbeat et dormez tranquille. »* |
