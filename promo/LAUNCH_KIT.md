# Heartbeat — Kit de Lancement & Promotion

- **URL publique de production** : `https://heartbeat-web-production.up.railway.app`
- **Healthcheck** : `https://heartbeat-web-production.up.railway.app/api/health`
- **Statut Railway** :
  - `heartbeat-web` : **Online (`SUCCESS`)** sur `https://heartbeat-web-production.up.railway.app`
  - `heartbeat-worker` : **Online (`SUCCESS`)** (sondes HTTP et alertes cron opérationnelles)
- **Offre** :
  - **Free (0 EUR / mois)** : monitoring cron (dead man's switch) + HTTP checks, 3 monitors, intervalle 5 min, rétention 30 jours, 60 pings/min/token — [Démarrer gratuitement](https://heartbeat-web-production.up.railway.app/signup).
  - **Pro (9 EUR / mois via Polar.sh)** : 50 monitors, intervalle 30 s, webhooks signés HMAC, rétention 90 jours, 120 pings/min/token — [Passer Pro (9 EUR/mois)](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA).

---

## 1. Pré-requis critiques avant lancement public (Blockers — clés externes uniquement)

Les services `heartbeat-web` et `heartbeat-worker` sont tous deux **Online / `SUCCESS`** sur Railway. Il ne reste que les clés externes suivantes à renseigner sur Railway :

1. **Monétisation Polar.sh (Plan Pro 9 EUR/mois — Merchant of Record)** :
   - `POLAR_ACCESS_TOKEN` -> renseigner le token API Polar pour ouvrir des sessions Checkout et le portail client.
   - `POLAR_PRODUCT_ID` / `POLAR_CHECKOUT_LINK` -> produit récurrent `9 EUR/mois` (`https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`).
   - `POLAR_WEBHOOK_SECRET` -> créer un webhook Polar pointant vers `https://heartbeat-web-production.up.railway.app/api/billing/webhook` (événements `subscription.created`, `subscription.updated`, `subscription.active`, `subscription.canceled`, `subscription.revoked`) et renseigner `whsec_...`.
2. **Emails & domaine** :
   - `RESEND_API_KEY` -> configurer Resend pour activer les alertes email.
   - Remplacer les placeholders `tom.cantarel@gmail.com` (`PUBLIC_CONTACT_EMAIL`) et `Heartbeat <alerts@votre-domaine.tld>` (`NOTIFY_FROM_EMAIL`).
   - Mettre à jour `PUBLIC_SITE_URL` dans `.env` local si besoin (déjà surchargé sur Railway).

---

## 2. Positionnement & Messages clés

- **Tagline (FR)** : *Surveillance uptime & cron jobs — sachez immédiatement quand vos tâches silencieuses s'arrêtent.*
- **Tagline (EN)** : *Simple uptime & dead man's switch cron monitoring. Get alerted the second a scheduled job silently fails.*
- **Problème résolu** : Un serveur peut être en ligne pendant qu'un cron de backup, une file de facturation ou un script de sync meurt silencieusement. Heartbeat combine **HTTP uptime checks** et **heartbeat pings (dead man's switch)** dans une interface légère.

---

## 3. Publications prêtes à l'emploi

### A. Show HN (Hacker News)
**Titre** : `Show HN: Heartbeat – Lightweight HTTP uptime and dead-man's-switch cron monitor`

**Texte** :
> Hi HN,
>
> I built Heartbeat (https://heartbeat-web-production.up.railway.app?utm_source=hn&utm_medium=showhn) to solve a recurring annoyance: HTTP checks tell you if your web app is up, but they don't tell you when a nightly backup, webhook worker, or cron job silently stops running.
>
> With Heartbeat you get:
> - **Dead man's switch (cron/heartbeat pings)**: hit a unique URL at the end of your job; get alerted if a ping is missed or late.
> - **HTTP uptime checks**: monitor endpoints with configurable intervals and timeouts.
> - **Instant alerts**: Telegram & webhooks (plus email via Resend).
> - **Stack**: Astro SSR + Node worker + Supabase/Postgres.
>
> Free tier is available with no credit card required (Pro is 9 EUR/mo). Would love feedback on the UX, API ergonomics, and edge cases!

---

### B. Product Hunt
- **Name** : Heartbeat
- **Tagline** : *Uptime & dead man's switch cron monitoring in 30 seconds*
- **First Comment** :
  > Hey Product Hunt! 👋
  >
  > Most uptime tools only ping your homepage. Heartbeat also watches the things that fail silently — cron jobs, backup scripts, queue workers, and scheduled pipelines.
  >
  > Add one `curl` call at the end of your script, and if it doesn't check in on time, Heartbeat alerts you immediately via Telegram, Email, or Webhook.
  >
  > Try it live: https://heartbeat-web-production.up.railway.app?utm_source=producthunt

---

### C. X / Twitter (Thread de lancement)
1/5 🚀 Je lance **Heartbeat** : un outil simple pour surveiller vos sites web **et** vos cron jobs (dead man's switch).
Parce qu'un backup qui s'arrête sans erreur est souvent pire qu'un site down.
👉 https://heartbeat-web-production.up.railway.app?utm_source=twitter

2/5 💡 Comment ça marche pour un cron ?
Ajoutez une ligne à la fin de votre script :
`curl -fsS https://heartbeat-web-production.up.railway.app/api/ping/VOTRE_TOKEN`
Si le ping n'arrive pas dans la fenêtre prévue, vous êtes alerté instantanément.

3/5 🔍 Ce qui est inclus :
- Monitoring HTTP + Heartbeat cron
- Alertes Telegram, Webhook & Email
- Tableau de bord clair avec historique des incidents
- Plan Free gratuit pour démarrer, Pro à 9 EUR/mois

4/5 ⚙️ Construit avec Astro, TypeScript, Postgres/Supabase et un worker dédié.

5/5 🙌 Testez et dites-moi ce que vous en pensez ! Vos retours sur l'onboarding et les canaux d'alerte sont les bienvenus.

---

### D. Reddit (`r/SideProject` / `r/webdev` / `r/selfhosted`)
**Titre** : `I built a lightweight HTTP uptime + dead man's switch cron monitor (Astro + Postgres)`

**Corps** :
> Hey everyone! I wanted a clean, fast tool that handles both **HTTP endpoint checks** and **dead man's switch monitoring** for cron jobs/background workers without enterprise bloat.
>
> Link: https://heartbeat-web-production.up.railway.app?utm_source=reddit
>
> Features:
> - Ping URLs for cron jobs & scheduled scripts (alerts when a job fails to check in)
> - HTTP(S) uptime monitoring with incident tracking
> - Telegram, webhook, and email notifications
> - Free plan (30-day retention) & Pro plan (9 EUR/mo, 90-day retention)
>
> Happy to hear any feedback or feature requests!

---

### E. LinkedIn
> 💡 Saviez-vous que la majorité des pannes de backups ou de scripts automatisés passent inaperçues pendant des jours ?
>
> Pour répondre à ce besoin, j'ai lancé **Heartbeat** : une solution légère de surveillance **uptime HTTP** et **dead man's switch pour cron jobs**.
>
> ✅ Surveillance de vos endpoints web
> ✅ Vérification que vos tâches planifiées (backups, facturation, sync) s'exécutent bien à l'heure
> ✅ Alertes immédiates sur Telegram, Webhook ou Email
>
> À tester gratuitement ici : https://heartbeat-web-production.up.railway.app?utm_source=linkedin
>
> #SaaS #DevOps #Monitoring #BuildInPublic #IndieHacker

---

## 4. Suivi automatisé

Utilisez le script `/home/tom/Documents/projets/heartbeat/promo/monitor_and_promo.sh` pour vérifier :
- La disponibilité HTTP (`/` et `/api/health`) de `https://heartbeat-web-production.up.railway.app`
- La configuration locale de monétisation (`POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_PRODUCT_ID`, `POLAR_CHECKOUT_LINK`, `RESEND_API_KEY`)
- Optionnellement `--notify` pour pousser un rapport synthétique sur Telegram.
