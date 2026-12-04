# Heartbeat

Heartbeat est un micro-SaaS de surveillance de type dead man's switch conçu pour les tâches planifiées, les bots et les scripts automatisés. Chaque tâche appelle une URL dédiée `POST /api/ping/:token` à la fin de son exécution : tant que ce signal arrive dans la fenêtre attendue, le monitor reste actif. Si le script plante silencieusement, si le serveur s'arrête ou si le planificateur cron cesse de tourner, l'absence de ping ouvre un incident unique et déclenche l'envoi d'une alerte vers Telegram, un webhook HTTP générique ou par e-mail. Le service intègre également des sondes HTTP actives exécutées à intervalle régulier vers des endpoints publics.

Le fichier [`CONTRACTS.md`](./CONTRACTS.md) constitue la source de vérité unique du projet. Il fige le schéma SQL, le contrat des routes HTTP, les règles de transition d'état, les quotas freemium, les invariants testés ainsi que le journal des divergences d'implémentation (`D1` à `D9`). Toute évolution fonctionnelle ou technique doit d'abord être actée dans ce document.

---

## Sommaire

1. [Fonctionnalités clés](#fonctionnalités-clés)
2. [Stack technique](#stack-technique)
3. [Architecture](#architecture)
4. [Machine à états des monitors](#machine-à-états-des-monitors)
5. [Quotas Free et Pro](#quotas-free-et-pro)
6. [Installation locale](#installation-locale)
7. [Déploiement Docker Compose](#déploiement-docker-compose)
8. [Routes API principales](#routes-api-principales)
9. [Exemples d'intégration (curl et Python urllib)](#exemples-dintégration-curl-et-python-urllib)
10. [Vérification des types et tests](#vérification-des-types-et-tests)
11. [Sécurité](#sécurité)
12. [Contrat de référence](#contrat-de-référence)

---

## Fonctionnalités clés

Heartbeat couvre deux modes de surveillance complémentaires au sein d'une interface unique :

- **Surveillance passive par ping (`kind = 'ping'`)** : réception de signaux sur `POST /api/ping/:token` (méthode `GET` également acceptée pour les intégrations limitées), prise en charge du paramètre `?status=ok|start|fail`, corps libre borné à 4 Ko et rotation instantanée du jeton secret.
- **Sondes HTTP actives (`kind = 'http'`)** : requêtes `GET`, `HEAD` ou `POST` émises par le worker avec délai d'expiration configurable (10 s par défaut), suivi d'au plus 3 redirections, mesure de la latence et contrôle du code de statut HTTP attendu.
- **Gestion transactionnelle des incidents** : ouverture d'un seul incident `down` par panne, calcul automatique de la durée (`duration_sec`) par colonne SQL générée à la résolution et émission d'une notification `RECOVERY` au retour du service.
- **File d'envoi persistante (outbox) avec retry et backoff** : stockage des alertes dans la table `notifications`, nouvelles tentatives espacées par un backoff exponentiel plafonné (de 30 s à 1 h avec jitter de 30 %, jusqu'à 5 essais) et récupération automatique des envois bloqués après un arrêt brutal.
- **Canaux d'alerte multi-supports** : bot Telegram accessible sur tous les plans, webhooks HTTP sortants signés en HMAC-SHA256 sur le plan Pro et notifications e-mail optionnelles via Resend.
- **Tableau de bord temps réel et facturation Polar (9 EUR/mois)** : interface SSR alimentée par Supabase Auth et Supabase Realtime (`monitors`, `ping_events`, `incidents`), passage au plan Pro (9 EUR/mois) via [Polar Checkout](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA), portail client et synchronisation idempotente par webhook signé (Standard Webhooks).

> **Essai en ligne :** démarrez gratuitement sur [Heartbeat Cloud (Free — 0 EUR, sans carte bancaire)](https://heartbeat-web-production.up.railway.app/signup) ou passez au [plan Pro à 9 EUR/mois via Polar.sh](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA).

---

## Stack technique

| Composant | Technologie retenue |
|---|---|
| Application web et API | Astro 7 en mode SSR (`@astrojs/node` standalone, port `4321`), TypeScript 5.9, validation Zod 4 |
| Base de données et authentification | Supabase : PostgreSQL, Row Level Security (RLS), Supabase Auth (`@supabase/ssr`), Supabase Realtime |
| Worker d'arrière-plan | Processus autonome Node.js (`>= 22.23.4`) en TypeScript, bundlé par `esbuild`, client SQL direct `pg` |
| Facturation | Polar.sh (Merchant of Record, Pro à 9 EUR/mois), portail client et webhook `POST /api/billing/webhook` vérifié en HMAC-SHA256 (Standard Webhooks) |
| Tests automatisés | Vitest 5 (tests unitaires) et PGlite `@electric-sql/pglite` (tests d'intégration PostgreSQL sur les vraies migrations) |
| Conteneurisation | `Dockerfile` multi-stage (`node:22-alpine`, cibles `web` et `worker`) et `docker-compose.yml` |

---

## Architecture

Le système repose sur deux processus Node distincts qui partagent le code métier pur du dossier `shared/` et s'appuient sur PostgreSQL (Supabase) comme unique état partagé.

```
Clients externes (cron, scripts, bots)       Navigateur utilisateur
          │ POST /api/ping/:token                    │ HTTPS (cookies SSR / JWT)
          ▼                                          ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Application web Astro SSR (Node standalone, port 4321)              │
│  Pages SSR (/dashboard, /login, /signup) + Routes API (/api/*)       │
└────────────────────────┬───────────────────────────┬─────────────────┘
                         │ Clé service_role (RPC)    │ Clé anon + session RLS
                         ▼                           ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Supabase PostgreSQL + Auth + RLS + Realtime                         │
│  Tables : users_profiles, monitors, incidents, ping_events,          │
│           notification_channels, notifications, billing_events       │
└────────────────────────▲───────────────────────────▲─────────────────┘
                         │ Connexion directe pg      │ Flux temps réel
                         │ FOR UPDATE SKIP LOCKED    │
┌────────────────────────┴─────────────────┐ ┌───────┴─────────────────┐
│  Worker autonome Node/TS (cycle 30 s)    │ │  Dashboard navigateur   │
│  Échéances, sondes HTTP, incidents,      │ │  Mise à jour instantanée│
│  outbox d'alertes, rétrogradation, purge │ └─────────────────────────┘
└────────────────────────┬─────────────────┘
                         │ HTTPS sortant (timeout 10 s)
                         ▼
         Telegram Bot API · Webhook HTTP signé · Resend API
```

L'application web Astro traite les requêtes synchrones : affichage du tableau de bord, opérations CRUD sur les monitors et les canaux, ingestion des pings publics via la fonction transactionnelle SQL `record_ping()` et réception des webhooks Polar.

Le worker tourne en boucle toutes les 30 secondes (`WORKER_INTERVAL_MS=30000`) sans exposer de port réseau. Il interroge PostgreSQL via `DATABASE_URL` en verrouillant les lignes traitées avec `FOR UPDATE SKIP LOCKED`, ce qui évite toute condition de course avec un ping entrant simultané ou avec un second réplica du worker. À chaque cycle, il exécute dans l'ordre :

1. La libération des notifications restées à l'état `sending` depuis plus de 10 minutes.
2. La rétrogradation automatique des abonnements `past_due` arrivés après `current_period_end`, avec mise en pause des monitors excédentaires.
3. L'amorçage de `next_due_at = now()` pour les nouveaux monitors `http` encore à l'état `PENDING`.
4. La détection des retards et des pannes sur les monitors actifs (`UP -> LATE` et `LATE -> DOWN`).
5. L'exécution concurrente et bornée des sondes HTTP arrivées à échéance (`WORKER_PROBE_CONCURRENCY`).
6. La mise en file des notifications d'ouverture d'incident (`down`), de rétablissement (`recovery`) ou de résumé (`digest`).
7. L'expédition des notifications dues dans l'outbox avec gestion du retry et du backoff exponentiel.
8. L'exécution périodique de la purge des données anciennes via `purge_old_data()`.

---

## Machine à états des monitors

Chaque monitor suit un cycle déterministe piloté par les pings reçus et par les ticks du worker (`shared/state-machine.ts` et `CONTRACTS.md` §3).

```
             1er ping ok / sonde HTTP conforme
  ┌─────────┐ ────────────────────────────────► ┌────────┐
  │ PENDING │                                   │   UP   │ ◄──────────────────────┐
  └─────────┘                                   └───┬────┘                        │
                                                    │                             │
                         now() >= next_due_at       │                             │ ping ok
                                  + grace_sec       ▼                             │ (retour silencieux)
                                                ┌────────┐                        │
                                                │  LATE  │ ───────────────────────┘
                                                └───┬────┘
                                                    │
                         now() >= next_due_at       │ (ou ping ?status=fail,
                                  + grace_sec       │  ou sonde HTTP en échec)
                                  + LATE_EXTRA_SEC  ▼
  ┌────────┐     ping ok / sonde HTTP conforme  ┌────────┐
  │   UP   │ ◄───────────────────────────────── │  DOWN  │
  └────────┘    Clôture de l'incident ouvert    └────────┘
                + notification RECOVERY
```

Les quatre états possibles se comportent de la manière suivante :

- **`PENDING`** : état initial à la création du monitor (`next_due_at = null`). Tant qu'aucun premier ping n'a été reçu, un monitor `ping` reste indéfiniment en `PENDING` afin d'éviter toute fausse alerte pendant la mise en place du script client. Pour un monitor `http`, le worker initialise `next_due_at = now()` dès le premier tick afin de lancer la première sonde.
- **`UP`** : le dernier signal valide a été reçu dans les délais. À chaque ping `ok`, le serveur enregistre `last_ping_at = now()` et recalcule `next_due_at = now() + interval_sec`.
- **`LATE`** : la date `next_due_at + grace_sec` est dépassée, sans avoir encore franchi le seuil de panne confirmée. Cet état tampon absorbe les légers décalages d'exécution d'un cron sans ouvrir d'incident ni envoyer de notification. Si un ping `ok` arrive pendant cette fenêtre, le monitor repasse directement à `UP` en silence.
- **`DOWN`** : panne confirmée. Un monitor passe à `DOWN` lorsque `now() >= next_due_at + grace_sec + LATE_EXTRA_SEC` avec `LATE_EXTRA_SEC = max(60, grace_sec)`, dès réception d'un ping explicite `?status=fail`, ou sur échec d'une sonde HTTP. Cette transition ouvre un incident de type `down` et met en file une alerte `down`.
- **Retour `DOWN -> UP` et notification `RECOVERY`** : dès qu'un ping `ok` (ou une sonde HTTP conforme) parvient sur un monitor `DOWN`, la transaction clôture l'incident ouvert (`resolved_at = now()`, remise à zéro de `consecutive_failures` et de `open_incident_id`, calcul automatique de `duration_sec`). Le worker émet alors une unique notification `RECOVERY` (`kind = 'recovery'`, tracée via `incidents.recovery_notified_at`) mentionnant la durée totale d'indisponibilité.

Un signal `?status=start` trace le démarrage d'une tâche dans `ping_events` (`meta.phase = 'start'`) sans modifier l'état courant ni l'échéance du monitor. Lorsqu'un monitor est mis en pause (`paused = true`), le worker suspend son évaluation et tout appel sur l'URL de ping renvoie `409 MONITOR_PAUSED` sans enregistrer d'événement.

---

## Quotas Free et Pro

Le modèle freemium distingue deux paliers dont les limites sont vérifiées simultanément dans l'interface, dans la couche API et dans PostgreSQL via la fonction `public.assert_monitor_quota()`.

| Paramètre | Plan Free | Plan Pro |
|---|---|---|
| Nombre maximal de monitors (actifs et en pause) | 3 | 50 |
| Intervalle minimal (`interval_sec`) | 300 s (5 min) | 30 s |
| Intervalle maximal (`interval_sec`) | 86 400 s (24 h) | 86 400 s (24 h) |
| Délai de grâce (`grace_sec`) | 0 à 3 600 s | 0 à 3 600 s |
| Débit autorisé sur `/api/ping/:token` | 60 req / min / token | 120 req / min / token |
| Sondes HTTP mensuelles | 10 000 | 500 000 |
| Rétention du journal `ping_events` | 30 jours | 90 jours |
| Historique des incidents | 90 jours | 365 jours |
| Alertes Telegram et e-mail | Oui | Oui |
| Webhooks HTTP sortants signés | Non | Oui |

Un compte bénéficie effectivement des quotas Pro lorsque `users_profiles.plan = 'pro'` et que `subscription_status` vaut `active`, `trialing`, ou `past_due` tant que `current_period_end` est dans le futur. Lors d'une résiliation ou à l'expiration d'une période impayée, aucun monitor existant n'est supprimé : les trois monitors les plus anciens restent actifs, tandis que les plus récents passent automatiquement à `paused = true` avec `needs_review = true`. Un monitor Pro doté d'un intervalle inférieur à 300 s conserve sa cadence existante mais exige un intervalle d'au moins 300 s lors de toute modification ultérieure en plan Free.

---

## Installation locale

### Prérequis

L'exécution locale requiert **Node.js `>= 22.23.4`** et un projet **Supabase** opérationnel (fournissant l'URL API, les clés `anon` et `service_role`, ainsi que l'URI PostgreSQL directe en mode session sur le port 5432). Polar, Telegram et Resend restent optionnels en développement.

```bash
npm install
cp .env.example .env
```

Dans la console Supabase (`Authentication -> URL Configuration`), déclarez la valeur de `PUBLIC_SITE_URL` ainsi que `${PUBLIC_SITE_URL}/auth/callback` parmi les URL de redirection autorisées.

### Variables d'environnement

La configuration est lue exclusivement à l'exécution (`src/lib/env.ts` pour le serveur Astro, `astro.config.mjs` pour le port HTTP et `worker/src/config.ts` pour le worker). Aucune clé secrète n'est figée lors du build.

#### Application web (`src/lib/env.ts` et `astro.config.mjs`)

| Variable | Requise | Valeur par défaut | Description |
|---|---|---|---|
| `PUBLIC_SUPABASE_URL` | Oui | Aucune | URL publique du projet Supabase |
| `PUBLIC_SUPABASE_ANON_KEY` | Oui | Aucune | Clé publique `anon` Supabase (minimum 20 caractères) |
| `SUPABASE_SERVICE_ROLE_KEY` | Oui | Aucune | Clé secrète `service_role` réservée au serveur (minimum 20 caractères) |
| `PUBLIC_SITE_URL` | Non | `http://localhost:4321` | URL publique servant à construire les `ping_url` et les retours Polar |
| `POLAR_ACCESS_TOKEN` | Facturation | Aucune | Jeton API Polar.sh pour l'ouverture des sessions Checkout et du portail client |
| `POLAR_PRODUCT_ID` | Facturation | Défaut projet | Identifiant produit Polar du plan Pro (9 EUR/mois) |
| `POLAR_CHECKOUT_LINK` | Facturation | Défaut projet | Lien direct de checkout Polar (`https://buy.polar.sh/...`) |
| `POLAR_ORG_SLUG` | Facturation | Aucune | Slug de l'organisation Polar (optionnel) |
| `POLAR_WEBHOOK_SECRET` | Facturation | Aucune | Secret `whsec_...` de vérification Standard Webhooks (`webhook-signature`) |
| `APP_VERSION` | Non | `1.0.0` | Version exposée par `GET /api/health` |
| `NODE_ENV` | Non | `development` | Environnement d'exécution Node (`development` ou `production`) |
| `PORT` | Non | `4321` | Port d'écoute du serveur Astro SSR |

#### Worker et migrations (`worker/src/config.ts` et `scripts/migrate.mjs`)

| Variable | Requise | Valeur par défaut | Description |
|---|---|---|---|
| `DATABASE_URL` | Oui | Aucune | URI PostgreSQL directe vers Supabase (port 5432, mode session) |
| `WORKER_INTERVAL_MS` | Non | `30000` | Période entre deux cycles du worker en ms (plancher `5000`) |
| `WORKER_BATCH_SIZE` | Non | `200` | Nombre maximal de monitors évalués par cycle (borné entre `1` et `500`) |
| `WORKER_PROBE_CONCURRENCY` | Non | `5` | Nombre de sondes HTTP parallèles (borné entre `1` et `20`) |
| `PROBE_TIMEOUT_MS` | Non | `10000` | Délai d'expiration d'une sonde HTTP en ms (borné entre `1000` et `30000`) |
| `NOTIFY_COOLDOWN_SEC` | Non | `300` | Délai minimal en secondes entre deux notifications d'un même monitor |
| `INCIDENT_RETENTION_DAYS` | Non | `180` | Rétention en jours des incidents résolus lors de la purge (`0` désactive) |
| `PURGE_INTERVAL_MS` | Non | `86400000` | Intervalle entre deux purges en ms (plancher `3600000`, soit 1 h) |
| `PUBLIC_SITE_URL` | Non | `http://localhost:4321` | URL de base incluse dans les messages de notification |
| `TELEGRAM_BOT_TOKEN` | Telegram | Aucune | Jeton du bot Telegram créé auprès de `@BotFather` |
| `RESEND_API_KEY` | E-mail | Aucune | Clé API Resend (sans clé, les alertes e-mail passent au statut `skipped`) |
| `NOTIFY_FROM_EMAIL` | E-mail | Aucune | Adresse expéditrice utilisée pour les e-mails Resend |
| `ALLOW_PRIVATE_TARGETS` | Non | `false` | Autorise les sondes HTTP vers des adresses IP privées ou locales |
| `WEBHOOK_ALLOW_PRIVATE` | Non | `false` | Autorise l'envoi de webhooks vers des adresses IP privées ou locales |
| `WORKER_ONCE` | Non | `false` | Exécute un unique cycle puis arrête le processus worker |
| `LOG_LEVEL` | Non | `info` | Niveau de journalisation JSON (`debug`, `info`, `warn`, `error`) |

### Application des migrations Supabase

Le dossier `supabase/migrations/` contient deux fichiers SQL ordonnés :

- `001_initial_schema.sql` : création des tables `users_profiles`, `monitors`, `incidents` et `ping_events`, index partiels, triggers `set_updated_at()` et `handle_new_user()`, fonctions transactionnelles `assert_monitor_quota()` et `record_ping()`, politiques RLS et restrictions de privilèges par colonne.
- `002_notifications_billing.sql` : ajout des tables `billing_events`, `notification_channels` et `notifications`, colonnes de rétrogradation (`needs_review`, `needs_review_reason`) et de suivi (`recovery_notified_at`), fonction `purge_old_data()` et inscription conditionnelle des tables dans la publication `supabase_realtime`.

Le script intégré lit automatiquement `.env`, prend un verrou consultatif PostgreSQL (`pg_advisory_lock`) et enregistre chaque fichier exécuté dans `public.schema_migrations` :

```bash
npm run db:migrate
```

Vous pouvez également appliquer ces migrations avec l'outil officiel Supabase CLI (`supabase db push`) sur un projet lié.

### Scripts npm disponibles (`package.json`)

| Commande | Action exécutée |
|---|---|
| `npm run dev` | Lance le serveur de développement Astro SSR (`astro dev`) sur `http://localhost:4321` |
| `npm run worker:dev` | Démarre le worker en mode développement via `tsx` (`npm run dev --workspace worker`) |
| `npm run build` | Compile l'application Astro SSR puis bundle le worker (`astro build && npm run build:worker`) |
| `npm run build:worker` | Compile uniquement le bundle ESM du worker dans `worker/dist/index.js` |
| `npm run preview` | Prévisualise le build Astro localement (`astro preview`) |
| `npm start` | Démarre le serveur Node de production (`node ./dist/server/entry.mjs`) |
| `npm run worker` | Démarre le worker compilé en production (`npm run start --workspace worker`) |
| `npm run db:migrate` | Applique les migrations SQL en attente (`node scripts/migrate.mjs`) |
| `npm run typecheck` | Vérifie le typage d'Astro, du worker et des tests |
| `npm test` | Exécute toute la suite de tests Vitest en une passe (`vitest run`) |
| `npm run test:watch` | Lance Vitest en mode interactif continu (`vitest`) |
| `npm run test:unit` | Exécute uniquement les tests unitaires (`vitest run tests/unit`) |
| `npm run test:integration` | Exécute uniquement les tests d'intégration PGlite (`vitest run tests/integration`) |

Pour travailler en local après avoir renseigné `.env` et appliqué les migrations, ouvrez deux terminaux : lancez `npm run dev` dans le premier et `npm run worker:dev` dans le second.

---

## Déploiement Docker Compose

Le dépôt fournit un `Dockerfile` multi-stage basé sur `node:22-alpine` produisant deux images minimales exécutées sous l'utilisateur non privilégié `node`, orchestrées par `docker-compose.yml` :

- **`web` (`heartbeat-web:1.0.0`)** : serveur Astro SSR autonome exposant le port `4321:4321`, doté d'une sonde de santé intégrée (`curl -fsS http://127.0.0.1:4321/api/health` toutes les 30 s).
- **`worker` (`heartbeat-worker:1.0.0`)** : processus Node léger n'embarquant que le bundle compilé et le pilote `pg`, démarré une fois le service `web` déclaré sain (`service_healthy`). Par défaut, une seule instance est lancée (`replicas: 1`), mais plusieurs réplicas peuvent coexister sans conflit grâce au verrouillage `FOR UPDATE SKIP LOCKED`.

```bash
cp .env.example .env
# Compléter .env avec les identifiants Supabase, DATABASE_URL et les clés optionnelles
npm run db:migrate
docker compose up -d --build
```

Vérification de l'état des conteneurs et consultation des journaux JSON du worker :

```bash
curl -fsS http://localhost:4321/api/health
docker compose ps
docker compose logs -f worker
```

---

## Routes API principales

Les routes privées exigent une session authentifiée via les cookies Supabase SSR ou l'en-tête `Authorization: Bearer <access_token>`. Toute erreur renvoie une enveloppe JSON normalisée `{ "error": { "code": "...", "message": "...", "details": {} } }`.

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `/api/health` | Public | État du service et version courante (`{ "ok": true, "version": "1.0.0" }`) |
| `GET` | `/api/monitors` | Authentifié | Liste paginée par curseur des monitors (`?state=`, `?paused=`, `?limit=`, `?cursor=`) |
| `POST` | `/api/monitors` | Authentifié | Création d'un monitor `ping` ou `http` après contrôle des quotas du plan |
| `GET` | `/api/monitors/:id` | Authentifié | Détail d'un monitor accompagné des indicateurs `stats_24h` (pings, disponibilité, latence, incidents) |
| `PATCH` | `/api/monitors/:id` | Authentifié | Modification partielle (`name`, `slug`, `interval_sec`, `grace_sec`, `expected_status`, `http_method`, `target_url`, `paused`) |
| `DELETE` | `/api/monitors/:id` | Authentifié | Clôture silencieuse de l'éventuel incident ouvert et suppression en cascade du monitor |
| `POST` | `/api/monitors/:id/ping-url/rotate` | Authentifié | Régénération immédiate du `ping_token` d'un monitor `ping` (invalide l'ancien jeton) |
| `POST` (et `GET`) | `/api/ping/:token` | Public (token) | Réception d'un heartbeat (`?status=ok\|start\|fail`), réponse `{ "ok": true, "monitor_state": "...", "next_due_at": "..." }` |
| `GET` | `/api/channels` | Authentifié | Liste des canaux d'alerte configurés par l'utilisateur |
| `POST` | `/api/channels` | Authentifié | Ajout d'un canal `telegram` (tous plans) ou `webhook` (réservé au plan Pro) |
| `DELETE` | `/api/channels/:id` | Authentifié | Suppression d'un canal de notification appartenant à l'utilisateur |
| `POST` (et `GET`) | `/api/billing/checkout` | Authentifié / Public | Création d'une session ou redirection Polar Checkout vers le plan Pro (9 EUR/mois) |
| `POST` | `/api/billing/portal` | Authentifié | Génération d'un lien vers le portail client Polar.sh |
| `POST` | `/api/billing/webhook` | Public signé | Réception idempotente des événements Polar vérifiés via Standard Webhooks (`webhook-signature`) |

Les principaux codes d'erreur applicatifs retournés sont `UNAUTHORIZED` (`401`), `FORBIDDEN` (`403`), `QUOTA_MONITORS_EXCEEDED` (`403`), `PLAN_REQUIRED` (`403`), `NOT_FOUND` (`404`), `PING_TOKEN_INVALID` (`404`), `SLUG_CONFLICT` (`409`), `MONITOR_PAUSED` (`409`), `PAYLOAD_TOO_LARGE` (`413`), `VALIDATION_ERROR` (`422`), `QUOTA_INTERVAL_TOO_LOW` (`422`), `RATE_LIMITED` (`429`) et `INTERNAL_ERROR` (`500`).

---

## Exemples d'intégration (curl et Python urllib)

### Avec `curl` (ligne de commande et tâches cron)

Envoi d'un ping en fin de script ou depuis une entrée `crontab` :

```bash
# Signal de succès canonique en fin d'exécution
curl -fsS -m 10 --retry 3 -X POST "https://hb.example.com/api/ping/tk_0123456789abcdef0123456789abcdef"

# Enchaînement dans une tâche cron : ping uniquement si le script réussit, sinon signal d'échec immédiat
*/5 * * * * /chemin/vers/sauvegarde.sh && curl -fsS -m 10 -X POST "https://hb.example.com/api/ping/tk_0123456789abcdef0123456789abcdef" > /dev/null || curl -fsS -m 10 -X POST "https://hb.example.com/api/ping/tk_0123456789abcdef0123456789abcdef?status=fail" > /dev/null
```

### Avec Python 3 (`urllib.request`, bibliothèque standard sans dépendance)

Cet exemple utilise uniquement la bibliothèque standard Python afin de pouvoir être intégré dans n'importe quel script ou conteneur minimal sans installer `requests` :

```python
import json
import urllib.error
import urllib.parse
import urllib.request

PING_URL = "https://hb.example.com/api/ping/tk_0123456789abcdef0123456789abcdef"


def send_heartbeat(status: str = "ok", timeout: float = 10.0) -> dict:
    url = f"{PING_URL}?{urllib.parse.urlencode({'status': status})}"
    req = urllib.request.Request(url, data=b"", method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def main() -> None:
    send_heartbeat("start")
    try:
        # Placer ici le traitement métier du script ou du bot
        send_heartbeat("ok")
    except Exception:
        try:
            send_heartbeat("fail")
        except urllib.error.URLError:
            pass
        raise


if __name__ == "__main__":
    main()
```

---

## Vérification des types et tests

Les contrôles statiques couvrent successivement les composants Astro, le code du worker et les fichiers de test :

```bash
npm run typecheck
```

Cette commande exécute exactement `astro check && tsc -p worker/tsconfig.json --noEmit && tsc -p tsconfig.test.json --noEmit`.

Lancement des tests automatisés :

```bash
# Suite complète (tests unitaires + tests d'intégration SQL)
npm test

# Sous-ensembles ciblés
npm run test:unit
npm run test:integration
npm run test:watch
```

Les tests d'intégration démarrent une véritable instance PostgreSQL embarquée en WebAssembly via PGlite, créent les rôles `anon`, `authenticated` et `service_role` ainsi qu'un stub `auth.users` / `auth.uid()`, puis appliquent intégralement `001_initial_schema.sql` et `002_notifications_billing.sql`. Ils valident sans mock de base de données les seuils exacts de transition `PENDING -> UP -> LATE -> DOWN -> UP`, l'unicité d'incident sous accès concurrent, l'émission unique de la notification `RECOVERY`, l'application des quotas Free et Pro, la rétrogradation `past_due`, le retry de l'outbox, l'isolation RLS, la vérification des signatures de webhooks de facturation (Polar) et le blocage SSRF.

---

## Sécurité

- **Row Level Security (RLS) et séparation des privilèges** : la RLS est activée sur l'intégralité des tables publiques (`users_profiles`, `monitors`, `incidents`, `ping_events`, `notification_channels`, `notifications`, `billing_events`). Le rôle `anon` ne dispose d'aucun droit sur ces tables. Pour `authenticated`, les privilèges `UPDATE` sont restreints colonne par colonne (interdisant par exemple de modifier `plan`, `subscription_status`, `state` ou `next_due_at`), et le droit `INSERT` direct sur `monitors` est révoqué afin d'imposer le passage par l'API serveur et le contrôle de quota. Les fonctions `SECURITY DEFINER` (`record_ping`, `assert_monitor_quota`, `purge_old_data`, `handle_new_user`) verrouillent explicitement leur `search_path`. La clé `SUPABASE_SERVICE_ROLE_KEY` reste confinée au serveur.
- **Tokens de ping opaques** : chaque monitor `ping` reçoit un jeton généré aléatoirement sur 128 bits (`tk_` suivi de 32 caractères hexadécimaux). Ce jeton est communiqué uniquement au propriétaire authentifié et peut être révoqué à tout moment via `POST /api/monitors/:id/ping-url/rotate`. Un jeton inexistant, révoqué ou rattaché à un monitor supprimé produit systématiquement la même erreur `404 PING_TOKEN_INVALID` afin d'empêcher toute énumération.
- **Anti-spam des alertes et limitation de débit** : l'index unique partiel `incidents_one_open_down_per_monitor` interdit matériellement l'ouverture simultanée de deux incidents `down` pour un même monitor, même en cas d'exécutions concurrentes. Les colonnes `incidents.notified_at` et `incidents.recovery_notified_at`, doublées de la contrainte `notifications_unique_per_target`, garantissent au maximum une alerte à la tombée et une alerte `RECOVERY` au rétablissement. Aucun message n'est envoyé pour les états `PENDING`, `LATE` ou `paused`. Un délai minimal par monitor (`NOTIFY_COOLDOWN_SEC`, 300 s par défaut) espace les envois rapprochés, et au-delà de 5 incidents ouverts en 24 heures (anti-flapping), les notifications de rétablissement sont regroupées en `digest`. Enfin, `/api/ping/:token` applique une limitation de débit en fenêtre glissante de 60 requêtes/minute en Free et 120 en Pro (en mémoire par processus ; prévoir un stockage partagé de type Redis en cas de déploiement multi-instances du serveur web).
- **Protection anti-SSRF (`shared/ssrf.ts`)** : avant toute sonde HTTP et avant chaque livraison de webhook sortant, le worker valide l'URL cible ainsi que chacune des redirections éventuelles (limitées à 3). Seuls les schémas `http:` et `https:` sont acceptés. Les noms internes (`localhost`, `.local`, `.internal`, `metadata.google.internal`) sont bloqués et la résolution DNS rejette toute adresse IPv4 ou IPv6 privée, loopback, link-local (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), unique locale (`fc00::/7`) ou multicast. Ce garde-fou reste actif par défaut et ne se désactive que pour de l'auto-hébergement sur réseau interne via `ALLOW_PRIVATE_TARGETS=true` ou `WEBHOOK_ALLOW_PRIVATE=true`.
- **Intégrité des webhooks et en-têtes HTTP** : le webhook entrant Polar vérifie la signature HMAC-SHA256 (Standard Webhooks : `webhook-id`, `webhook-timestamp`, `webhook-signature`) avec fenêtre de tolérance de 300 s et comparaison en temps constant (`timingSafeEqual`), puis assure l'idempotence via `billing_events.event_id`. Les webhooks sortants portant un secret partagé signent le corps JSON dans `X-Heartbeat-Signature: t=<timestamp>,v1=<hmac>`. Les réponses d'API appliquent `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` et `Referrer-Policy: no-referrer`.

---

## Contrat de référence

L'ensemble des spécifications détaillées du projet figure dans [`CONTRACTS.md`](./CONTRACTS.md), qui fait foi en tant que source de vérité unique :

- Section 1 : définition SQL complète des tables, contraintes, index, fonctions transactionnelles et politiques RLS.
- Section 2 : spécification des routes HTTP, schémas JSON d'entrée/sortie et matrice des codes d'erreur.
- Section 3 : règles de la machine à états, moteur de décision cron et mécanismes anti-spam.
- Section 4 : barème freemium, calcul du plan effectif et comportement lors des transitions Free / Pro.
- Section 5 : liste des 10 invariants garantis par la suite de tests.
- Journal des divergences (`D1` à `D9`) : décisions d'implémentation documentées (passage au worker Node autonome à cycle 30 s, correction du filtre SQL de la fenêtre `LATE`, maintien de l'accès Pro en `past_due` jusqu'à échéance, révocation de l'`INSERT` client sur `monitors`, amorçage des sondes `http`, tables d'outbox et de facturation idempotente).
