# Technical Articles (Dev.to / Hashnode Ready)

---

## Article 1

```yaml
---
title: "Why Your Cron Jobs Fail Silently (and How to Catch Them with a 1-Line Dead Man's Switch)"
published: false
description: "Why standard HTTP uptime monitors miss broken cron jobs, backups, and queue workers—and how a lightweight dead man's switch + state machine catches silent failures."
tags: devops, linux, monitoring, reliability
---
```

Most teams discover a broken cron job the same way: three weeks after the fact, when someone asks why the database backup from Tuesday is missing—or why invoices stopped generating after a routine dependency bump.

Traditional uptime monitoring checks whether your web server responds with `200 OK`. It tells you nothing about the background jobs that keep your business alive: nightly `pg_dump` runs, payment reconciliation scripts, SSL certificate renewals, queue consumers, or ETL syncs.

Here is why cron jobs fail silently, why exit-code alerting isn't enough, and how a 1-line **Dead Man's Switch** fixes it.

---

### Why Cron Jobs Fail Silently

Even when you think you're watching your scheduled tasks, four failure modes routinely slip through the cracks:

1. **The job never started at all.** The container restarted, `crond` crashed, a Kubernetes CronJob hit `concurrencyPolicy: Forbid` because yesterday's run hung, or someone merged a typo in the crontab expression. An error handler *inside* your script never executes if the script isn't launched.
2. **Stuck and overlapping runs.** A script hangs on a locked table or an unresponsive third-party API. It doesn't exit non-zero—it just sits there until OOM killer strikes hours later.
3. **Swallowed errors in piped shell commands.** In bash, `pg_dump mydb | gzip > backup.sql.gz` exits `0` even if `pg_dump` failed, unless `set -o pipefail` is active.
4. **Silent email / log blackholes.** Standard cron tries to mail `stdout`/`stderr` to local `sendmail`—which isn't configured on modern minimal containers—so failures vanish into `/dev/null`.

To catch *all* of these, you have to invert the monitoring model.

---

### Inverting the Model: The Dead Man's Switch

Instead of waiting for your script to scream *"I crashed!"*, you expect your script to check in on a predictable schedule: **"I'm alive and I finished cleanly."**

If the monitor does *not* hear from your job within its expected window (plus a grace period), the monitor triggers an alert.

A single `curl` call at the end of your job covers the happy path, and adding `start` / `fail` signals gives you full visibility into execution duration and hard crashes:

```bash
# Minimal 1-line check-in (runs only if your command exits 0)
0 3 * * * /usr/local/bin/backup.sh && curl -fsS --max-time 10 https://heartbeat-web-production.up.railway.app/api/ping/YOUR_TOKEN?status=ok >/dev/null
```

Want to catch hung jobs and immediate failures too? Wrap your script with `start`, `ok`, and `fail` pings:

```bash
#!/usr/bin/env bash
set -euo pipefail

PING_URL="https://heartbeat-web-production.up.railway.app/api/ping/YOUR_TOKEN"

# 1. Notify that the job started (starts duration timer)
curl -fsS --max-time 5 "${PING_URL}?status=start" >/dev/null || true

# 2. Report failure automatically on any non-zero exit
trap 'curl -fsS --max-time 5 "${PING_URL}?status=fail" >/dev/null || true' ERR

# --- Your actual work ---
pg_dump "$DATABASE_URL" | gzip > /backups/db-$(date +%F).sql.gz
aws s3 cp /backups/db-$(date +%F).sql.gz s3://my-backups/

# 3. Notify clean completion
curl -fsS --max-time 5 "${PING_URL}?status=ok" >/dev/null
```

Notice the `|| true` on the `start` ping: your monitoring should never be the reason your backup aborts if a transient DNS glitch occurs. Meanwhile, `-fsS` (`--fail --silent --show-error`) ensures curl stays quiet on success while surfacing real HTTP errors in logs.

---

### Behind the Scenes: Designing a No-Noise State Machine

A naive dead man's switch pages you the second a job is 10 seconds late. In production, that guarantees alert fatigue. Networks jitter, backups grow by 15% over a month, and garbage collection pauses happen.

A clean monitor needs a strict, explicit state machine:

```text
  [monitor created]
         │
         ▼
      PENDING ──(first ?status=ok)──▶ UP
                                       │
             (interval elapsed)        │
         ┌─────────────────────────────┘
         ▼
       LATE ──(grace window elapsed, or ?status=fail)──▶ DOWN
         │                                                 │
         └──────────────(?status=ok)───────────────────────┴──▶ RECOVERY ──▶ UP
```

Let's break down each state:

- **`PENDING`**: You just created the monitor, and the job hasn't run yet. You shouldn't receive a false "DOWN" alert while waiting for tonight's 03:00 UTC schedule.
- **`UP`**: Last check-in arrived on time with `status=ok` (or a `start` ping is within its expected runtime).
- **`LATE`**: The expected interval elapsed, and we are inside the **grace period** (for example, `interval = 24h`, `grace = 15m`). No pager goes off yet—maybe the backup just took 4 minutes longer than usual.
- **`DOWN`**: Either the grace window expired without an `ok` ping, *or* the script explicitly called `?status=fail`. Now an incident is opened and notifications dispatch (Slack, Discord, email, or signed webhook).
- **`RECOVERY`**: The next `ok` ping closes the open incident, calculates total downtime duration, sends a single recovery notification, and transitions the monitor back to `UP`.

Separating `LATE` from `DOWN` is the difference between an alert system your team trusts and one everyone mutes in Slack.

---

### Common Pitfalls When Integrating Heartbeats

1. **Forgetting `set -o pipefail` in Bash.** Without it, a failing command upstream of a pipe returns `0` and still fires `?status=ok`.
2. **Hardcoding tokens in Git.** Store `HEARTBEAT_PING_URL` in environment variables or secrets managers alongside `DATABASE_URL`.
3. **Not monitoring the monitor's timezone.** Cron schedules in containers often default to UTC while developers think in local time. Set grace windows generously enough to survive minor clock drift and DST transitions if your host cron uses local time.
4. **Ignoring `status=start`.** Sending `start` lets you detect jobs that hang forever *and* gives you historical execution duration so you notice when a 30-second job creeps up to 14 minutes.

---

### Try It in 30 Seconds

If you don't want to maintain your own heartbeat scheduler, state machine, and notification outbox, we built **Heartbeat** specifically for this workflow—combining HTTP endpoint checks and 1-line cron/worker heartbeats in one clean dashboard.

- **Free tier:** Start monitoring your critical cron jobs and endpoints right away with zero credit card required at `https://heartbeat-web-production.up.railway.app`.
- **Pro plan (9 EUR/month):** Higher check frequency (30-second intervals), longer retention, custom webhooks, and priority alerting — upgrade anytime via [Heartbeat Pro](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA).

Add one `curl` line to your crontab tonight—your future self debugging a missing backup will thank you.

---

## Article 2

```yaml
---
title: "Building a 30-Second Uptime & Cron Worker on Postgres Without Redis"
published: false
description: "How to build a reliable 30-second uptime prober and dead man's switch worker using only PostgreSQL (FOR UPDATE SKIP LOCKED), SSRF defenses, and HMAC-SHA256 webhooks."
tags: postgres, architecture, security, nodejs
---
```

When engineers design a background job worker—especially one running uptime probes and cron heartbeats every 30 seconds—the knee-jerk architecture diagram almost always includes Redis, BullMQ, or RabbitMQ.

That extra broker comes with real operational tax: another stateful service to monitor, Redis eviction policy gotchas, out-of-sync state between your primary database and your queue, and dual-write bugs when a monitor is paused or deleted.

For **Heartbeat**, we run a 30-second uptime and dead man's switch worker directly on **PostgreSQL**—with zero Redis, horizontal worker safety, strict SSRF protection, and cryptographically signed webhooks.

Here is how the architecture works and the exact SQL and security primitives that make it rock solid.

---

### 1. Why Skip Redis? Single Source of Truth

An uptime/heartbeat platform already stores its core state in Postgres:

- `monitors` (URLs, expected intervals, grace periods, `next_check_at`, status)
- `incidents` (open/resolved outages)
- `notification_outbox` (Slack, Discord, email, and webhook deliveries)

When your queue lives inside the same Postgres database as your domain state, **scheduling, locking, state transitions, and incident creation happen in a single ACID transaction**. There is no cache invalidation lag when a user pauses a monitor, and no orphaned Redis keys after a crash.

---

### 2. Concurrent Scheduling with `FOR UPDATE SKIP LOCKED`

The magic primitive that turns Postgres into a lock-free distributed work queue is `FOR UPDATE SKIP LOCKED`.

Suppose you run two or three worker replicas for high availability. Each worker wakes up every few seconds (or ticks on a 30-second cadence) and claims a batch of due monitors without blocking other workers or double-probing the same target:

```sql
WITH due_monitors AS (
  SELECT id
  FROM monitors
  WHERE paused = false
    AND monitor_type = 'http'
    AND next_check_at <= NOW()
  ORDER BY next_check_at ASC
  LIMIT 50
  FOR UPDATE SKIP LOCKED
)
UPDATE monitors m
SET
  next_check_at = NOW() + make_interval(secs => m.interval_seconds),
  last_claimed_at = NOW()
FROM due_monitors d
WHERE m.id = d.id
RETURNING m.*;
```

Why this pattern works so well:

- **Zero duplicate work:** If Worker A locks 50 rows, Worker B immediately skips those locked rows (`SKIP LOCKED`) and grabs the next 50 due monitors instead of waiting on a table or row lock.
- **Short lock duration:** Notice we claim the rows and immediately advance `next_check_at` inside a fast transaction—*before* performing any slow outbound HTTP network I/O. Never hold a database transaction open while waiting on an external HTTP request with a 10-second timeout!
- **Crash resilience:** Because `next_check_at` is pushed forward on claim, even if a worker pod gets `SIGKILL` mid-probe, the monitor automatically becomes due again on the next cycle without manual intervention.

For **cron / dead man's switch** monitors, the same worker runs a lightweight sweep checking `last_ping_at + interval_seconds + grace_seconds < NOW()` using the exact same `SKIP LOCKED` pattern to transition `UP -> LATE -> DOWN` and enqueue outbox notifications atomically.

---

### 3. Transactional Outbox for Notifications

Never fire webhooks inline inside your probe loop without persistence. If Discord rate-limits you or a customer's webhook endpoint times out, you don't want to stall the 30-second probing loop or lose the alert.

Instead, when a monitor transitions `UP -> DOWN` or `DOWN -> RECOVERY`, insert a row into `notification_outbox` **in the same transaction** that creates or closes the `incident`:

```sql
BEGIN;

INSERT INTO incidents (monitor_id, started_at, reason)
VALUES ($1, NOW(), 'HTTP 502 Bad Gateway');

UPDATE monitors
SET status = 'DOWN'
WHERE id = $1;

INSERT INTO notification_outbox (incident_id, channel_id, payload, status, next_attempt_at)
VALUES ($1, $2, $3::jsonb, 'pending', NOW());

COMMIT;
```

A separate outbox dispatcher loop claims `pending` rows via `FOR UPDATE SKIP LOCKED`, dispatches them with exponential backoff (`30s`, `2m`, `10m`), and marks permanent failures clearly after max retries.

---

### 4. Protecting the Prober Against SSRF

Running an uptime monitor means accepting arbitrary URLs from users and fetching them from your infrastructure. Without strict **Server-Side Request Forgery (SSRF)** controls, an attacker can submit `http://169.254.169.254/latest/meta-data/` or `http://127.0.0.1:5432` and use your prober to scan cloud metadata endpoints or internal services.

Validating the string `"localhost"` is nowhere near enough—attackers bypass naive checks with decimal IPs (`2130706433`), IPv6 mapped addresses (`[::ffff:127.0.0.1]`), HTTP redirects (`302` to `169.254.169.254`), or **DNS rebinding** (where a domain resolves to a public IP during validation and `10.0.0.1` milliseconds later during fetch).

A production-grade SSRF guard must enforce four layers:

1. **Scheme & port allowlist:** Only `http://` and `https://`. Reject `file://`, `gopher://`, and unexpected control characters.
2. **Pre-connect DNS resolution + IP range filtering:** Resolve the hostname manually and reject *every* returned A/AAAA record that falls inside loopback (`127.0.0.0/8`, `::1`), private RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), or unspecified/multicast ranges.
3. **Pin the resolved IP at the socket layer:** Connect directly to the validated IP (while preserving the `Host` header and TLS SNI `servername`) so DNS rebinding cannot swap the IP between validation and `connect()`.
4. **Disable automatic redirects (or re-validate every hop):** Never follow a `3xx` blindly—validate the `Location` target through the exact same DNS + IP filter on every hop, capped at e.g. 3 redirects.

In Node.js/TypeScript, passing a custom `lookup` function into `http.Agent` / `https.Agent` (or `undici` dispatcher) gives you clean socket-level pinning:

```ts
import net from 'node:net';
import dns from 'node:dns/promises';

function isBlockedIp(ip: string): boolean {
  // Normalize IPv4-mapped IPv6 like ::ffff:127.0.0.1
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata & link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  // Block IPv6 loopback, unique local (fc00::/7), link-local (fe80::/10)
  const lower = normalized.toLowerCase();
  return (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  );
}

export async function safeResolve(hostname: string): Promise<string> {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (records.length === 0) throw new Error('DNS resolution returned no records');

  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error(`SSRF blocked target IP: ${rec.address}`);
    }
  }
  return records[0].address;
}
```

---

### 5. Signing Outbound Webhooks with HMAC-SHA256

When your worker triggers a webhook on a customer's API (to auto-restart a service or log an incident), the receiver needs to verify two things:

1. **Authenticity:** The payload actually came from your worker.
2. **Freshness:** An attacker isn't replaying an old captured payload hours later.

We sign every outbound webhook request with **HMAC-SHA256** using a per-endpoint signing secret and include a timestamp in the `X-Heartbeat-Signature` header:

```ts
import crypto from 'node:crypto';

export function buildWebhookSignatureHeader(
  rawBody: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000)
): string {
  const signedPayload = `${timestamp}.${rawBody}`;
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(signedPayload, 'utf8')
    .digest('hex');

  return `t=${timestamp},v1=${hmac}`;
}
```

On the receiving server, verification takes ~10 lines and uses `crypto.timingSafeEqual` to prevent timing side-channel attacks:

```ts
import crypto from 'node:crypto';

export function verifyHeartbeatWebhook(
  rawBody: string,
  header: string | undefined,
  secret: string,
  toleranceSeconds = 300
): boolean {
  if (!header) return false;

  const parts = Object.fromEntries(
    header.split(',').map((kv) => kv.split('=') as [string, string])
  );
  const timestamp = Number(parts.t);
  const signature = parts.v1;

  if (!timestamp || !signature) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSeconds) {
    return false; // Reject stale / replayed requests
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) return false;

  return crypto.timingSafeEqual(sigBuf, expBuf);
}
```

Always sign the **exact raw request bytes** before `JSON.parse()`—re-serializing JSON can alter whitespace or key ordering and break signature checks.

---

### Wrapping Up

Postgres gives you far more mileage than most teams give it credit for. By pairing `FOR UPDATE SKIP LOCKED` with a transactional outbox, socket-pinned SSRF checks, and `X-Heartbeat-Signature` HMAC-SHA256 headers, you get a resilient 30-second prober and cron monitor with half the moving parts.

If you'd rather focus on shipping your product instead of maintaining probers, incident state machines, and webhook retries yourself, check out **Heartbeat**:

- **Live platform:** `https://heartbeat-web-production.up.railway.app`
- **Heartbeat Pro (9 EUR/month):** 30-second check intervals, full cron dead man's switch monitoring, signed webhooks, and extended history — [Upgrade to Heartbeat Pro](https://buy.polar.sh/polar_cl_q0ROrdiRXtGVMy5D7YMltlLsXdny3pc0Kx5wO1U1MdA).
