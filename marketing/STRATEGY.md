# Stratégie Marketing — Heartbeat v1.0.0

**Produit :** Heartbeat (`https://heartbeat-web-production.up.railway.app`)  
**Modèle :** Micro-SaaS Freemium + Self-hosted (Docker / Astro 7 SSR / Supabase / Worker Node >=22)  
**Tarification :** Free (0 EUR, sans CB) → Pro (9 EUR/mois via [Polar.sh](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA))  
**Budget d'acquisition payante :** 0 EUR (100 % organique, produit, communauté et contenu technique)

---

## 1. Positionnement & Proposition de valeur

### Phrase de positionnement
> **Pour les développeurs solo, DevOps et petites équipes SaaS qui exécutent des crons, workers et APIs critiques**, Heartbeat est l'outil de monitoring hybride qui réunit **dead man's switch (pings passifs)** et **checks HTTP actifs** dans une interface unique, sans bruit d'alerte grâce au cooldown et à l'anti-flapping intégrés.

### Différenciation clé (vs Healthchecks.io, Better Stack, UptimeRobot)
1. **Hybride natif (Pull + Push)** : Un seul outil pour vérifier qu'un endpoint répond (`GET/HEAD/POST`, latence, timeout 10s, protection SSRF) *et* qu'un cron/worker s'est bien terminé (`GET/POST /api/ping/:token?status=ok|start|fail`).
2. **Zéro fatigue d'alerte dès le départ** : Machine à états stricte (`PENDING → UP → LATE → DOWN → RECOVERY`), cooldown de 300s et digest automatique anti-flapping (>5 bascules/24h).
3. **Transparence technique & souveraineté** : Architecture moderne inspectable (Astro 7 SSR, TypeScript, PostgreSQL/Supabase avec RLS & Realtime, Worker Node >=22 cycle 30s, `docker-compose.yml` prêt à l'emploi).
4. **Prix lisible et prévisible** : 9 EUR/mois forfaitaires pour 50 monitors et intervalles de 30s (sans tarification par siège ni surprise à l'usage).

---

## 2. Profils Clients Idéaux (ICP)

### ICP Principal — Indie Hacker / Full-Stack Builder (SaaS / Micro-SaaS)
- **Contexte :** Exploite 1 à 5 projets en prod (Railway, Fly.io, VPS, Coolify, Supabase) avec tâches cron (facturation, synchro, backups, files d'attente) et APIs publiques.
- **Douleur :** Découvre trop tard qu'un cron de backup ou de relance échoue silencieusement, ou subit des faux positifs nocturnes lors de micro-coupures réseau.
- **Déclencheur d'achat (9 EUR/mois) :** A besoin de plus de 3 monitors (prod + staging + workers + webhooks), d'intervalles de 30s pour ses endpoints critiques, ou de webhooks HMAC vers Slack/Discord/PagerDuty/n8n.

### ICP Secondaire — DevOps / SRE en PME ou Agence Web
- **Contexte :** Gère des dizaines de sites clients, pipelines ETL ou scripts nocturnes.
- **Douleur :** Les suites d'observabilité (Datadog, New Relic) sont surdimensionnées ; UptimeRobot ne couvre pas les tâches planifiées silencieuses ; Healthchecks.io ne fait pas de monitoring HTTP actif unifié.
- **Déclencheur d'achat :** Déploie d'abord en self-hosted Docker ou teste le tier Free, puis migre sur Pro (9 EUR/mois) pour éviter la maintenance du worker/Supabase tout en gardant 50 monitors et 365j d'historique d'incidents.

### Anti-ICP (à exclure de la prospection)
- Grands comptes exigeant SOC2 Type II / SLA contractuel 99,99 % / SSO SAML dès le jour 1.
- Utilisateurs cherchant un APM complet (traces distribuées, logs haute volumétrie, RUM).

---

## 3. Tunnel de conversion (Free / Self-hosted → Pro à 9 EUR/mois)

```text
[Découverte Organique] (GitHub / Show HN / Reddit / Dev.to / Product Hunt)
          │
          ▼
[Activation < 2 min]
  ├─ Voie Cloud Free (0 EUR, sans CB) : 3 monitors, 300s min, Email + Telegram
  └─ Voie Self-hosted (Docker Compose) : découverte du code & fiabilité
          │
          ▼
[Moment "Aha!"] : 1er ping curl/cron reçu en Realtime OU 1er check HTTP UP + alerte Telegram/Email testée
          │
          ▼
[Friction Positive / Plafond naturel]
  ├─ Besoin d'un 4e monitor (Free plafonné à 3)
  ├─ Besoin de détection < 5 min (Free 300s vs Pro 30s)
  ├─ Besoin d'automatiser la remédiation (Webhooks sortants HMAC X-Heartbeat-Signature)
  ├─ Volume > 10 000 checks HTTP/mois ou rétention > 30j pings / 90j incidents
  └─ Coût temps/infra du self-hosted > 9 EUR/mois
          │
          ▼
[Checkout Polar.sh] ──► https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA
          │
          ▼
[Rétention Pro] : 50 monitors, 30s, 500k checks/mois, 120 req/min/token, 90j/365j, webhooks HMAC
```

### Leviers de passage Self-hosted → Cloud Pro
- Mettre en avant le **coût d'opportunité** (« Qui surveille le serveur qui héberge votre outil de monitoring ? »).
- Proposer une compatibilité 1:1 des tokens/API (`/api/ping/:token`) pour migrer d'une instance Docker vers le cloud Heartbeat en changeant uniquement l'URL de base.

---

## 4. Déclencheurs de conversion In-Product & README

### Dans l'application Web (`heartbeat-web-production.up.railway.app`)
1. **Jauge de monitors (`3/3 utilisés`)** : À la tentative d'ajout d'un 4e monitor sur Free, modale contextuelle montrant les avantages Pro (50 monitors, intervalles 30s, webhooks HMAC) + lien direct Polar.sh.
2. **Sélecteur d'intervalle (`30s` / `60s`)** : Afficher les intervalles `< 300s` avec badge `Pro` cliquable dans le formulaire de création de monitor (pas cachés, visibles comme valeur ajoutée).
3. **Onglet Webhooks sortants** : État vide pédagogique montrant un exemple de payload JSON + vérification de signature `X-Heartbeat-Signature` (HMAC) et bouton `Passer à Pro — 9 EUR/mois`.
4. **Bandeau quota / rétention** : Alerte douce à 80 % des `10 000 checks HTTP/mois` et mention discrète sur l'historique > 30j pings / > 90j incidents.
5. **Email / Telegram post-incident** : Pied de message discret sur les alertes `RECOVERY` : *« Passez à 30s d'intervalle et aux webhooks HMAC sur Heartbeat Pro (9 EUR/mois) »*.

### Dans le `README.md` et le dépôt GitHub
1. **Tableau comparatif clair dès le haut du README** : `Self-hosted (MIT/Docker)` vs `Cloud Free (0 EUR)` vs `Cloud Pro (9 EUR/mois)` avec bouton/lien direct vers Polar.sh et Railway prod.
2. **Section « Quickstart en 30 secondes »** : Donner le snippet `curl` pour `/api/ping/:token?status=start|ok|fail` pointant vers la démo/Cloud Free sans installer Docker.
3. **Encadré « Production sans maintenance »** : Expliquer que le self-hosting implique de gérer la redondance du worker Node (cycle 30s) et Supabase, tandis que l'offre Cloud Pro coûte moins cher qu'un VPS dédié (9 EUR/mois).

---

## 5. Canaux prioritaires à 0 $ de budget pub

| Priorité | Canal | Objectif principal | Format performant |
|---|---|---|---|
| **1** | **Show HN (Hacker News)** | Trafic développeurs qualifiés, retours techniques, étoiles GitHub | Post sobre, technique : pourquoi combiner dead man's switch + HTTP + anti-flapping, architecture Astro/Supabase/Worker |
| **2** | **Reddit (`r/selfhosted`, `r/SideProject`, `r/devops`, `r/indiehackers`, `r/webdev`)** | Acquisition Free + Self-hosted, discussions architecture | Retours d'expérience (« J'ai construit X parce que Y »), démo GIF, transparent sur limites Free & prix 9 EUR |
| **3** | **GitHub & SEO technique (Awesome lists, README, Releases)** | Flux organique continu long terme | Ajout aux listes `awesome-selfhosted`, `awesome-monitoring`, tags clairs, templates `cron` / GitHub Actions |
| **4** | **Dev.to / Hashnode / Blog technique** | SEO longue traîne + crédibilité | Articles tutoriels : machine à états anti-flapping, protection SSRF sur checks HTTP, monitoring crons Node/Docker |
| **5** | **Product Hunt** | Pic de visibilité, backlinks, crédibilité sociale | Lancement coordonné à J0 avec vidéo démo < 60s et offre claire sans carte bancaire |
| **6** | **Outreach direct ciblé (X/Twitter, GitHub, Indie Hackers)** | Premiers clients payants et interviews utilisateurs | Messages personnalisés à des créateurs ayant parlé de pannes de cron ou de factures Datadog/Better Stack |

---

## 6. KPIs, Métriques & Cibles (Polar, Conversion, MRR)

### Métriques d'Acquisition & Activation (Hebdomadaires)
- **Visiteurs uniques landing (`heartbeat-web-production.up.railway.app`)** : cible 1 500 – 3 000 à 30 jours.
- **Taux d'inscription Free (Visiteur → Compte créé)** : cible **>= 8 %** (facilité par l'absence de CB).
- **Taux d'activation J+1 (Compte → >= 1 monitor actif avec au moins 1 ping ou check)** : cible **>= 45 %**.
- **Taux de rétention S2 (comptes Free ayant au moins 1 monitor actif à J+14)** : cible **>= 30 %**.

### Métriques Business & Polar.sh (Suivi continu via `heartbeat_business_kpis` / `heartbeat_polar_metrics`)
- **Taux de conversion Free → Pro (9 EUR/mois)** : cible **3 % à 6 %** des comptes activés (et **8 % à 12 %** des utilisateurs atteignant 3/3 monitors).
- **MRR (Monthly Recurring Revenue)** :
  - Palier M1 (J+30) : **90 à 180 EUR MRR** (10 à 20 abonnés Pro).
  - Palier M3 (J+90) : **450 EUR MRR** (50 abonnés Pro).
- **Churn mensuel Pro** : cible **< 5 %/mois**.
- **Taux d'échec checkout Polar / `past_due`** : cible **< 3 %** (surveillé via événements Polar/paiement).

### Métriques Produit & Fiabilité (Garantie de confiance)
- **Latence worker & santé `/api/health`** : 0 blocage worker (cycle 30s stable).
- **Taux de livraison des notifications (Email Resend / Telegram / Webhooks HMAC)** : **>= 99,5 %** (outbox sans messages bloqués en `failed`/`sending`).
- **Efficacité anti-flapping** : ratio incidents digestés vs alertes brutes évitées (argument marketing réutilisable en étude de cas).
