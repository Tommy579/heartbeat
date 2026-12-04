# Calendrier de Lancement — Heartbeat v1.0.0 (J-14 à J+30)

**Cible prod :** `https://heartbeat-web-production.up.railway.app`  
**Checkout Pro (9 EUR/mois) :** `https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`  
**Canaux coordonnés :** Product Hunt, Reddit, Show HN, Dev.to, Outreach direct

---

## 1. Vue d'ensemble & Dépendances inter-canaux

```text
[J-14 à J-7] Préparation Produit, Assets, Polar.sh, Brouillons & Pré-outreach (10 bêta-testeurs)
      │
      ▼ (Dépendance : témoignages/retours bêta + stabilité prod vérifiée à J-3)
[J-6 à J-1] Publication article technique pilier (Dev.to) + Teasing social + Soumission Awesome Lists
      │
      ▼ (Dépendance : lien article Dev.to prêt comme preuve technique dans Show HN / PH)
[J0 — Jour J] Product Hunt (09h01 CET) ──► Show HN (14h30 CET) ──► Reddit r/SideProject & r/selfhosted (16h00 CET)
      │
      ▼ (Dépendance : ne pas saturer les mêmes audiences au même instant ; réutiliser les retours J0)
[J+1 à J+14] Vague Reddit secondaire (r/devops, r/webdev) + 2e article Dev.to + Outreach ciblé (30 prospects)
      │
      ▼
[J+15 à J+30] Bilan métriques Polar/MRR + Relance utilisateurs Free à 3/3 monitors + Itérations produit
```

**Règle critique de dépendance :**
- **Prod + Polar.sh vérifiés avant toute communication** : pas d'envoi vers Product Hunt ou Show HN si le worker (cycle 30s), `/api/health`, Resend/Telegram ou le lien Polar.sh présentent le moindre incident.
- **Dev.to avant Show HN / Reddit** : l'article technique publié à J-2 sert de référence crédible (« deep dive architecture ») dans les commentaires Show HN et Reddit sans paraître promotionnel.
- **Product Hunt avant Show HN le même jour (ou décalé à J+1 si pic ingérable)** : Product Hunt démarre à `00:01 PST` (09h01 heure de Paris) pour capter le classement 24h ; Show HN est posté à `14h30 CET` (matinée côte Est US) pour un pic distinct.

---

## 2. Calendrier Semaine par Semaine (J-14 à J+30)

### Semaine -2 (J-14 à J-8) — Fondations, Conversion & Assets
- **J-14 — Audit conversion & Polar.sh :** Vérifier le tunnel Free (3 monitors, 300s, 10k checks, Email/Telegram) → Pro (9 EUR/mois, 50 monitors, 30s, 500k checks, HMAC webhooks) et tester un checkout complet Polar.sh.
- **J-13 — Déclencheurs in-product :** Vérifier la présence des points de passage vers Pro (plafond 3 monitors, intervalles < 300s, onglet Webhooks HMAC, mention rétention 30j/90j vs 90j/365j).
- **J-12 — README & Repo GitHub :** Mettre à jour le README avec tableau comparatif Free / Pro / Self-hosted, snippet `curl /api/ping/:token`, et architecture (Astro 7 SSR, Supabase RLS/Realtime, Worker Node >=22, Docker).
- **J-11 — Assets visuels :** Capturer 4 screenshots propres (Dashboard Realtime, Machine à états `PENDING→UP→LATE→DOWN→RECOVERY`, Digest anti-flapping, Config Webhook HMAC) + enregistrer 1 vidéo/GIF démo de 45 secondes.
- **J-10 — Rédaction des brouillons :** Préparer les textes finaux pour Product Hunt, Show HN, 4 subreddits et 2 articles Dev.to.
- **J-9 — Outreach pré-lancement (Batch 1 : 10 contacts) :** Contacter 10 indie hackers / devops (X, Indie Hackers, Discord techniques) pour test bêta gratuit et recueil de feedback avant J0.
- **J-8 — Intégration retours bêta :** Corriger les frictions d'onboarding remontées par les premiers testeurs.

### Semaine -1 (J-7 à J-1) — Chauffage Technique & Validation Prod
- **J-7 — Setup tracking & KPIs :** Valider le suivi quotidien via Polar (nouveaux abonnés, commandes, MRR) et les métriques DB (inscrits, monitors actifs, notifications outbox).
- **J-6 — Page Product Hunt (Upcoming / Brouillon) :** Finaliser tagline, galerie, premier commentaire du maker (histoire, stack, offre Free sans CB et Pro 9 EUR/mois).
- **J-5 — Soumissions annuaires & GitHub Lists :** Ouvrir des PR propres sur `awesome-selfhosted` et répertoires micro-SaaS/monitoring gratuits.
- **J-4 — Test de charge léger & sécurité :** Vérifier la protection SSRF sur checks HTTP, le rate limit (60 req/min/token Free, 120 Pro) et la stabilité du worker 30s sous charge simulée.
- **J-3 — Gel de code (Code Freeze) :** Plus aucune feature majeure ; uniquement correctifs critiques. Vérification complète `/api/health`, Resend, Telegram et webhooks Polar.
- **J-2 — Publication Article Dev.to #1 :** *« Pourquoi votre cron silencieux vous coûte cher : combiner dead man's switch, checks HTTP et anti-flapping en TypeScript »* (inclut schéma `PENDING → UP → LATE → DOWN → RECOVERY` et lien discret vers Heartbeat).
- **J-1 — Pré-outreach supporters (Batch 2 : 15 contacts) :** Prévenir les bêta-testeurs et pairs de la mise en ligne du lendemain matin (demande d'avis honnêtes, jamais d'achat de votes).

### Semaine +1 (J0 à J+7) — Lancement Multi-Canaux & Réactivité
- **J0 — Jour J (voir conducteur détaillé ci-dessous) :** Product Hunt + Show HN + `r/SideProject` + `r/selfhosted` + posts X/LinkedIn.
- **J+1 — Suivi & Réponses + Reddit `r/indiehackers` :** Répondre à 100 % des commentaires J0 ; publier un post axé business/tarification sur `r/indiehackers` (pourquoi 9 EUR/mois vs tarification par siège).
- **J+2 — Outreach ciblé (Batch 3 : 15 prospects) :** Contacter des créateurs ayant récemment évoqué une panne de cron, un dépassement Datadog ou un script backup cassé.
- **J+3 — Publication Article Dev.to #2 :** *« Protéger un checker HTTP multi-tenant contre le SSRF et sécuriser ses webhooks sortants en HMAC (`X-Heartbeat-Signature`) »* (attire les profils DevOps/Backend).
- **J+4 — Reddit `r/devops` :** Partager l'article SSRF/anti-flapping sous forme de retour d'ingénierie (sans lien commercial agressif en titre).
- **J+5 — Relance douce utilisateurs Free actifs :** Identifier les comptes avec 3/3 monitors ou > 80 % du quota HTTP mensuel ; envoyer un email personnel court pour recueillir leur avis et présenter Pro.
- **J+6 — Patchs rapides post-lancement :** Déployer les améliorations UX/docs issues des retours J0–J+5.
- **J+7 — Revue Hebdo #1 :** Bilan complet (trafic, activation Free, conversion Pro Polar, MRR, incidents/notifications outbox).

### Semaine +2 (J+8 à J+14) — Consolidation & Outreach
- **J+8 — Reddit `r/webdev` :** Partage d'architecture « Astro 7 SSR + Supabase Realtime + Worker Node 22 en prod sur Railway ».
- **J+10 — Étude de cas / Post transparence :** Publier les vrais chiffres de la semaine 1 sur X, Indie Hackers et Dev.to (visiteurs, inscrits Free, abonnés Pro, bugs résolus).
- **J+12 — Outreach ciblé (Batch 4 : 15 agences / freelances) :** Cibler des freelances/agences gérant plusieurs sites clients (segment idéal pour les 50 monitors à 9 EUR/mois).
- **J+14 — Revue Hebdo #2 :** Analyser quel canal (Show HN vs Reddit vs Dev.to vs PH) génère les comptes les plus actifs et le meilleur taux Free → Pro.

### Semaines +3 & +4 (J+15 à J+30) — Rétention, SEO & Optimisation Conversion
- **J+17 — Publication Article Dev.to #3 (SEO longue traîne) :** *« Monitoring Docker & Crontab en 2 minutes avec curl et Node.js »* (cible requêtes Google `monitor cron job`, `dead man switch docker`).
- **J+20 — Audit des frictions Free → Pro :** Vérifier combien d'utilisateurs Free plafonnent à 3 monitors ou 300s sans convertir ; ajuster le wording des modales d'upgrade si conversion < 3 %.
- **J+24 — Campagne feedback churn / inactifs :** Email texte court (3 lignes) aux inscrits J0–J+7 sans monitor actif pour comprendre le blocage.
- **J+28 — Annonce v1.0.x (Changelog public) :** Regrouper les améliorations du mois dans une release GitHub + post X/Reddit.
- **J+30 — Bilan M1 & Plan M2 :** Évaluer MRR Polar, rétention S4, canaux gagnants, et doubler uniquement sur les 2 canaux les plus rentables.

---

## 3. Conducteur Jour J (J0 — Heure de Paris / CET)

| Heure (CET) | Canal / Action | Dépendance / Condition | Responsable / Détail d'exécution |
|---|---|---|---|
| **08:15** | **Check-list Santé Prod** | Prérequis absolu avant tout post | Vérifier `/api/health`, worker 30s actif, 0 échec outbox Resend/Telegram, test ping `/api/ping/:token` et lien Polar.sh. |
| **09:01** | **Product Hunt — Mise en ligne** | `00:01 PST` exact | Publier le lancement PH, poster immédiatement le 1er commentaire du maker (problème, démo, Free sans CB, Pro 9 EUR/mois). |
| **09:15** | **Notification supporters (Batch 2)** | Après confirmation URL PH active | Envoyer le lien PH aux 15 bêta-testeurs/pairs contactés à J-1 pour premiers retours constructifs. |
| **10:00** | **X / Twitter + LinkedIn** | Lien PH actif | Thread court (4 posts) avec GIF démo 45s : pourquoi l'hybride dead man's switch + HTTP + anti-flapping, lien prod + PH. |
| **14:30** | **Show HN (Hacker News)** | Matinée US East ; article Dev.to #1 prêt en référence | Titre factuel : *« Show HN: Heartbeat – Hybrid dead man's switch and HTTP monitoring (Astro, Supabase, Node) »*. Poster le 1er commentaire technique détaillant la machine à états et le cooldown 300s. |
| **14:30–16:30** | **Veille active Show HN & PH** | Critique pour le classement HN | Répondre en moins de 10 min à chaque question technique (SSRF, RLS, auto-hébergement Docker, limites Free vs Pro). |
| **16:00** | **Reddit `r/selfhosted`** | Après stabilisation des réponses HN | Mettre en avant l'architecture Docker (`docker-compose.yml`), Astro 7, Supabase, et mentionner l'option Cloud Free/Pro en toute transparence. |
| **17:30** | **Reddit `r/SideProject`** | Décalé de `r/selfhosted` pour éviter spam croisé | Focus produit : comment l'anti-flapping (>5 bascules/24h) évite les fausses alertes, lien live sans carte bancaire. |
| **19:00** | **Outreach direct J0 (10 messages)** | S'appuyer sur l'élan du jour | Contacter 10 développeurs/makers ciblés sur X/IH avec un retour personnalisé + invitation à tester le tier Free. |
| **21:30** | **Point métriques & incidents J0** | Fin de journée US afternoon | Vérifier charge serveur Railway, latence worker, outbox notifications, inscriptions Free et premières conversions Polar.sh. |
