# Checklist d'Exécution & Approbation — Lancement Heartbeat

Date de génération : `2026-12-03`  
Dossier outbox : `marketing/outbox/2026-12-03/` (copié à la racine `marketing/outbox/`)

---

## 0. Alerte critique Pré-Lancement (BLOQUANTE)

- **Production Web** (`https://heartbeat-web-production.up.railway.app/api/health`) : **OK** (`v1.0.0`).
- **Checkout Polar Pro (9 EUR/mois)** (`https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`) : affiche actuellement **`Heartbeat Monitoring is in test mode`** / **`Payments are currently unavailable`**.
- **Action requise avant tout trafic payant :**
  - [ ] Passer l'organisation/checkout Polar en mode **Live** dans le dashboard Polar.
  - [ ] Tester un paiement réel (ou code promo 100%) + vérifier l'activation du plan Pro (9 EUR/mois) et les webhooks.

---

## 1. Product Hunt

- **Assets & guides à valider avant soumission :**
  - [ ] Relire le copywriting et les taglines dans `marketing/product-hunt/LAUNCH_KIT.md`.
  - [ ] Produire et uploader les visuels selon `marketing/product-hunt/VISUALS_BRIEF.md`.
  - [ ] Suivre le déroulé heure par heure dans `marketing/product-hunt/LAUNCH_DAY_PLAYBOOK.md` (lancement à 00:01 PST / 09:01 CET).
- **Liens UTM Product Hunt (`utm-links.md`) :**
  - Web App : `https://heartbeat-web-production.up.railway.app/?utm_source=producthunt&utm_medium=launch&utm_campaign=launch_v1&utm_content=producthunt`
  - Polar Checkout : `https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA?utm_source=producthunt&utm_medium=launch&utm_campaign=launch_v1&utm_content=producthunt`

---

## 2. Reddit (`r/SaaS` & `r/selfhosted`) + Veille Communautaire

- **Posts prêts pour validation manuelle :**
  - [ ] `marketing/reddit/r_saas_post.md` (UTM : `utm_content=r_saas`)
  - [ ] `marketing/reddit/r_selfhosted_post.md` (UTM : `utm_content=r_selfhosted`)
  - [ ] Guide de réponse : `marketing/reddit/COMMENT_PLAYBOOK.md`
- **Horaires recommandés :** Mardi à Jeudi, entre **14h00 et 17h00 CET** (ouverture matinée US East).
- **Règles anti-autopromo :**
  - Privilégier l'angle technique (architecture heartbeat, détection des crons silencieux, retours terrain) plutôt que le pitch commercial.
  - Vérifier les flairs et règles du subreddit juste avant publication ; répondre aux commentaires dans l'heure sans lien checkout forcé.
- **Top discussions identifiées par `community-watch.mjs` (`community-watch.md` / `.json`) :**
  *(Note : Reddit a renvoyé `HTTP 403` sans session lors de la veille auto ; compléter par une recherche manuelle sur `r/SaaS`, `r/selfhosted`, `r/sysadmin`.)*
  - [ ] `[HN]` *Ask HN: What do you use to monitor cron jobs and queue workers?* — `https://news.ycombinator.com/item?id=49067832`
  - [ ] `[HN]` *Show HN: Pingtastic – heartbeat monitoring for cron jobs, plus HTTP/SSL checks* — `https://www.pingtastic.net`
  - [ ] `[HN]` *Doyouok – Agent-free heartbeat monitoring for cron jobs and workflows* — `https://doyouok.com/`
  - [ ] `[HN]` *Show HN: Upronix – Free uptime monitoring and visual status page builder* — `https://upronix.dev`
  - [ ] `[HN]` *Show HN: CalmCanary – Uptime Monitoring Tool* — `https://www.calmcanary.co/`
  - [ ] `[GitHub]` *Offline Job / Cron Task Management* — `https://github.com/tapajosvsenger/cafe-hass/issues/3`
  - [ ] `[GitHub]` *Push the metrics of the revisions cleanup command, for cron jobs* — `https://github.com/opencloud-eu/opencloud/issues/4209`

---

## 3. Dev.to / Articles techniques & Snippets sociaux

- **Articles longs prêts :**
  - [ ] Relire et publier les brouillons de `marketing/outreach/ARTICLES.md` (Dev.to, Hashnode, blog).
- **Snippets formatés et validés dans `outbox/` (`content-snippets.txt` & `.json`) :**
  - [ ] **X (Twitter)** : Tweet 1 Hook/Landing (`258/280` chars) + Tweet 2 Pro 9 EUR/mois (`212/280` chars).
  - [ ] **LinkedIn** : Post de lancement (`696/3000` chars).
  - [ ] **Show HN** : Titre (`77/80` chars) + Corps (`739/2000` chars).
  - [ ] **README & CLI** : Sections quickstart `curl` + liens UTM prêtes à copier.

---

## 4. Cold Outreach (Emails / DMs)

- **Templates prêts :** `marketing/outreach/COLD_OUTREACH_TEMPLATES.md`
- **Liens UTM `outreach` (`utm-links.md`) :**
  - Web App : `https://heartbeat-web-production.up.railway.app/?utm_source=outreach&utm_medium=direct&utm_campaign=launch_v1&utm_content=outreach`
  - Polar Checkout : `https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA?utm_source=outreach&utm_medium=direct&utm_campaign=launch_v1&utm_content=outreach`
- [ ] Personnaliser chaque message avant envoi manuel (contexte repo/stack du destinataire).

---

## 5. Conformité & Sécurité

- **Aucune action externe exécutée :** aucun post Product Hunt/Reddit/HN/X/LinkedIn, aucun commentaire et aucun email/DM n'a été publié ou envoyé automatiquement.
- **Validation humaine requise :** tous les livrables sont prêts en local dans `marketing/outbox/2026-12-03/` (`utm-links.md/.json`, `community-watch.md/.json`, `content-snippets.txt/.json`, `CHECKLIST_EXECUTION_TOM.md`) et attendent le feu vert de Tom (après passage de Polar en mode Live).
