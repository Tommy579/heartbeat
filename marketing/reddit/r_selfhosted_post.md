# [Showoff / Feedback] Heartbeat — Lightweight HTTP & Cron Monitor (Astro 7 SSR + Node Worker + Postgres, Docker Compose ready)

Hey r/selfhosted,

I’ve been building **Heartbeat**, a small self-hostable uptime and cron/heartbeat monitor, and wanted to share the architecture and design choices here for feedback—especially around running it cleanly on a single VPS or homelab node.

## Why another monitor?
Tools like Uptime Kuma or Healthchecks are great, so I didn't want to reinvent everything with a massive footprint. My main goals with Heartbeat were:
1. **Strict separation between the web UI/API and the polling engine** so UI restarts never interrupt check schedules.
2. **Predictable state storage in PostgreSQL** (no embedded file locks if you later want to inspect metrics directly with SQL or plug in Grafana).
3. **Sane defaults against noisy alerts and local network footguns.**

---

## Architecture & Stack

Everything is wired via a standard `docker-compose.yml` running three core pieces:

- **Web / API (`Astro 7 SSR`)**: Handles the dashboard, authentication, monitor configuration, and incoming cron/heartbeat pings. No bloated SPA bundle or heavy microservice mesh.
- **Polling & Alerting Worker (`Node.js`)**: A dedicated background process that pulls due monitors from Postgres, executes HTTP/keyword checks, checks overdue cron heartbeats, and dispatches alerts through an outbox queue so transient webhook/SMTP failures don't silently drop notifications.
- **Database (`PostgreSQL`)**: Stores monitor definitions, check logs, incident state transitions, and the notification outbox.

### Technical details worth mentioning
- **SSRF protection on HTTP checks**: Because users configure arbitrary target URLs, the worker validates DNS resolution and blocks private/link-local/loopback IP ranges (RFC 1918, `127.0.0.0/8`, `169.254.0.0/16`, IPv6 ULA/loopback) before opening outbound sockets, preventing the monitor from being abused to probe internal LAN/metadata endpoints in shared or exposed setups. *(If you specifically monitor internal homelab services on RFC 1918 IPs, you can explicitly adjust/allowlist that in your own self-hosted config.)*
- **Anti-flapping (>5 transitions / 24h)**: If a flaky target bounces `UP -> DOWN -> UP` more than 5 times within a rolling 24-hour window, Heartbeat flags the monitor (`needs_review` / dampened state) rather than spamming your Telegram, Slack, or email every two minutes.

---

## Self-Hosted vs. Managed Cloud (Full Transparency)

I want to be upfront about how this is packaged:

- **Self-Hosted**: You run the full stack yourself with `docker-compose.yml` (Astro 7 SSR + Node worker + Postgres). No telemetry, no artificial feature locks for your own instance, and you control your database and alert targets.
- **Managed Cloud** (if you don't want to maintain a VPS just to monitor your main VPS—the classic "who watches the watchmen" problem): I also host a managed version at **[Heartbeat Cloud](https://heartbeat-web-production.up.railway.app?utm_source=reddit&utm_medium=r_selfhosted)** with:
  - **Free tier**: 0 EUR/month (good for a few personal endpoints/cron jobs)
  - **Pro tier**: 9 EUR/month (higher limits and faster check intervals)

No pressure at all on the hosted option—if you're on r/selfhosted, you probably already have a Docker host ready to spin it up locally.

---

## Looking for feedback
If you give the stack a spin or have thoughts on the architecture, I'd genuinely appreciate critique on:
- The anti-flapping threshold (`>5` state changes in 24h)—does that match how you handle flaky endpoints, or do you prefer strict consecutive-failure counters?
- Handling SSRF protection cleanly when people *do* want to monitor internal WireGuard/Tailscale/LAN hosts in self-hosted mode.

Thanks for reading!
