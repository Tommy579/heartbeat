# Heartbeat v1.0.0 — Product Hunt Launch Kit

**Live URL:** https://heartbeat-web-production.up.railway.app  
**Pro Checkout (Polar.sh):** https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA

---

## 1. Nom du produit

**Heartbeat** (v1.0.0)

---

## 2. Propositions de tagline (<= 60 caractères)

1. `HTTP uptime & cron job dead man's switch in one place` *(53 caractères)*
2. `Monitor HTTP endpoints and silent cron jobs without bloat` *(57 caractères)*
3. `Uptime & cron monitoring with Telegram, email & webhooks` *(56 caractères)*

---

## 3. Description courte (<= 260 caractères)

`Heartbeat combines HTTP uptime checks and cron dead man's switch pings in one clean tool. Get anti-flapping protection, SSRF-safe checks, and instant alerts via Telegram, email, or HMAC webhooks. Self-host with Docker or start free.` *(232 caractères)*

---

## 4. Pitch détaillé orienté valeur

### Why Heartbeat?
Most indie hackers, solo devs, and small teams end up juggling two separate tools: one for **HTTP endpoint uptime** and another for **cron jobs, background workers, and bots** that fail silently.

**Heartbeat v1.0.0** unifies both in a single, fast, noise-free monitoring platform—available as a managed SaaS or self-hosted via Docker.

### What makes Heartbeat reliable out of the box
- **Dual monitoring engine:**
  - **HTTP Uptime Checks:** Supports `GET`, `HEAD`, and `POST` with a strict 10s timeout and built-in **SSRF protection** out of the box.
  - **Dead Man's Switch (Heartbeats):** One simple ping URL (`GET/POST /api/ping/:token?status=ok|start|fail`) to track cron jobs, ETL scripts, trading bots, and queue workers—measuring execution lifecycle from `start` to `ok` or `fail`.
- **Smart state machine (`PENDING → UP → LATE → DOWN → RECOVERY`):**
  - Eliminates false positives with a **300s alert cooldown** and automatic **anti-flapping detection** (`>5` state transitions in 24h).
- **Alerts where you actually look:**
  - Instant notifications via **Telegram**, **Resend Email**, and **HMAC-SHA256 signed outbound webhooks** (Pro) for automated remediation or incident pipelines.
- **Fast, predictable architecture:**
  - Powered by **Astro 7 SSR**, **Supabase/Postgres**, and a dedicated **Node >=22 worker** running on a tight **30s evaluation cycle**—deployable anywhere via `docker-compose.yml`.

---

## 5. Premier commentaire authentique du maker (Tom)

> Hey Product Hunt! I'm Tom, the maker behind Heartbeat.
>
> I built Heartbeat because I kept getting burned by the same two blind spots in my own side projects and bots: either an HTTP service went down quietly, or a scheduled script stopped running without throwing an external error. Using one tool for HTTP uptime and another for cron pings felt unnecessary—and enterprise observability stacks were total overkill.
>
> So I focused on getting the fundamentals right for v1.0.0:
> - **Both HTTP (`GET/HEAD/POST`, 10s timeout, SSRF protection) and Dead Man's Switch pings (`/api/ping/:token?status=ok|start|fail`)** in one place.
> - **A strict state machine (`PENDING → UP → LATE → DOWN → RECOVERY`)** with a 300s cooldown and anti-flapping (`>5` flips in 24h) so your phone doesn't buzz endlessly on flaky networks.
> - **Actionable channels:** Telegram, Resend email, and HMAC-SHA256 webhooks on Pro.
> - **Transparent tech & pricing:** Astro 7 SSR, Supabase/Postgres, a Node >=22 worker on a 30s cycle, and a `docker-compose.yml` if you prefer running it on your own server.
>
> You can try the Free tier immediately without a credit card (3 monitors, 300s min interval, 10k checks/month), or upgrade to Pro at €9/month via Polar.sh.
>
> I'd love your feedback on the state transitions, alert ergonomics, and what integrations you'd want next!

---

## 6. FAQ anticipée

### What's included in Free vs. Pro?
- **Free (€0/month, no credit card required):** Up to **3 monitors**, minimum **300s** check interval, **10,000 checks/month**, and **30j/90j** retention.
- **Pro (€9/month via Polar.sh):** Up to **50 monitors**, minimum **30s** check interval, **500,000 checks/month**, **90j/365j** retention, plus **HMAC-SHA256 signed outbound webhooks**.

### Why do you use Polar.sh for billing?
Polar.sh acts as Merchant of Record, handling global VAT/taxes, invoices, and clean checkout (`https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`) so solo developers and teams get compliant receipts immediately without friction.

### Can I self-host Heartbeat with Docker?
Yes. Heartbeat ships with a `docker-compose.yml` running the Astro 7 SSR web app and the Node >=22 worker (30s cycle) backed by Supabase/Postgres. You get full control over your checks and data on your own VPS or homelab.

### How is Heartbeat different from Healthchecks.io and Uptime Kuma?
- **vs. Healthchecks.io:** Healthchecks.io excels at cron pings, while Heartbeat combines **both active HTTP uptime checks (`GET/HEAD/POST` with SSRF protection)** and **dead man's switch pings (`ok|start|fail`)** in one unified state machine with built-in anti-flapping.
- **vs. Uptime Kuma:** Uptime Kuma is great for self-hosted visual dashboards, whereas Heartbeat offers a **ready-to-use managed SaaS (zero-maintenance Free & €9/mo Pro)** alongside Docker self-hosting, strict `PENDING → UP → LATE → DOWN → RECOVERY` lifecycle rules, and **HMAC-SHA256 signed webhooks** built for programmatic automation.

---

## 7. Offre spéciale lancement (Onboarding Bonus)

- **Zero-friction Free Onboarding:** Start directly at `https://heartbeat-web-production.up.railway.app` with **3 monitors free forever (no credit card required)**—setup your first HTTP check or `/api/ping/:token` cron heartbeat in under 60 seconds.
- **Launch Day Concierge Setup (for Pro adopters):** Anyone upgrading to **Heartbeat Pro (€9/month)** via Polar.sh (`https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA`) during launch week can reply in the Product Hunt thread with their stack (cron, Docker, bot, or API) for direct help configuring HMAC webhook verification and anti-flapping thresholds.
