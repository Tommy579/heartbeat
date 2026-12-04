# Why your crons, backups, and bots die in silence while your homepage happily returns HTTP 200

**Title:** Why your crons, backups, and bots die silently while your homepage returns HTTP 200 (and how I built a lightweight dead-man's switch to catch it)

---

Every uptime monitor I tried did the same thing: ping `https://myapp.com` every minute, see a `200 OK`, and tell me everything was fine.

Meanwhile, in the background:
- A nightly Postgres backup stopped running for 6 days because a container OOM-killed silently.
- A Python trading/automation worker got stuck in an infinite retry loop with zero HTTP endpoint to fail.
- A billing sync cron silently skipped runs after a minor env var typo.

From the outside, the app looked 100% healthy. Inside, critical background jobs were dead.

That frustration led me to build **Heartbeat** — a dead-man's switch & outbound uptime monitor built specifically around *heartbeats* (your job pings a unique URL on completion; if it's late or misses its grace window, you get alerted immediately).

### The stack & architecture choices

I wanted something boring, predictable, and cheap to operate with zero Redis/Kafka bloat:

- **Frontend / API:** **Astro 7 SSR** — fast, minimal JS shipped, clean API routes for ingesting pings and serving the dashboard.
- **Database & Auth:** **Supabase (Postgres)** — handles auth, monitor definitions, incident state, and the notification outbox in one place.
- **Background Worker:** **Node >=22** running on a **30s polling cycle** using Postgres **`FOR UPDATE SKIP LOCKED`**. Instead of standing up a separate queue broker, Postgres coordinates due checks, late-monitor sweeps, and incident transitions atomically without double-firing.
- **Billing:** **Polar.sh** — handles MoR/VAT cleanly out of the box.
  - **Free (0 EUR/mo):** 3 monitors, 300s interval, 10k checks/mo.
  - **Pro (9 EUR/mo):** 50 monitors, 30s interval, 500k checks/mo, plus **HMAC-signed webhooks** so you can trigger automated recovery scripts or pipe alerts into your own stack securely.

### What actually surprised me building this

1. **Alert fatigue is worse than no alerts.** Dealing with flapping jobs required strict state transitions (`UP -> LATE -> DOWN`) and configurable grace windows before firing an incident.
2. **Postgres `SKIP LOCKED` scales much further than people think.** At this stage, skipping Redis kept deployment and debugging dead simple.

If you run cron jobs, workers, or background bots and want to see how it works, you can check it out here:
👉 [Heartbeat](https://heartbeat-web-production.up.railway.app?utm_source=reddit&utm_medium=r_saas)

**Curious to hear from other founders here:**
1. How do you currently catch silent background job or backup failures before a customer notices?
2. What's the longest a critical cron or worker died on you without anyone realizing it?
