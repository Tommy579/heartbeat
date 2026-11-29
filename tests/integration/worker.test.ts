import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../../worker/src/engine';
import type { ProbeResult } from '../../shared/state-machine';
import {
  countRows,
  createChannel,
  createMonitor,
  createTestDb,
  createUser,
  fixedProbe,
  getMonitor,
  getProfile,
  logger,
  RecordingConnectors,
  resetData,
  setMonitor,
  testConfig,
  type TestDb,
} from '../helpers/db';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

beforeEach(async () => {
  await resetData(t.db);
});

afterAll(async () => {
  await t.close();
});

const BASE = new Date();

function clockAt(date: Date): () => Date {
  return () => date;
}

async function lastIncident(monitorId: string) {
  const { rows } = await t.db.query<{
    id: string;
    resolved_at: Date | null;
    notified_at: Date | null;
    recovery_notified_at: Date | null;
    duration_sec: number | null;
    cause: string | null;
  }>(
    `select id, resolved_at, notified_at, recovery_notified_at, duration_sec, cause
       from public.incidents where monitor_id = $1 order by started_at desc limit 1`,
    [monitorId],
  );
  return rows[0] ?? null;
}

async function notifications() {
  return (
    await t.db.query<{
      id: string;
      kind: string;
      status: string;
      attempts: number;
      payload: Record<string, unknown>;
      channel_id: string | null;
      next_attempt_at: Date;
      last_error: string | null;
    }>('select * from public.notifications order by created_at asc')
  ).rows;
}

describe('moteur worker — évaluation cron', () => {
  it('PENDING ne produit jamais d’incident, même après un an (T9)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    const monitor = await createMonitor(t.db, userId, { state: 'PENDING', nextDueAt: null });
    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(new Date(BASE.getTime() + 365 * 86_400_000)),
    });

    const summary = await engine.runTick();

    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('PENDING');
    expect(updated.next_due_at).toBeNull();
    expect(await countRows(t.db, 'select count(*)::int as n from public.incidents')).toBe(0);
    expect(summary.down).toBe(0);
    expect(connectors.jobs).toHaveLength(0);
  });

  it('respecte exactement grace puis grace + late_extra (UP → LATE → DOWN)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '42' });
    const monitor = await createMonitor(t.db, userId, {
      state: 'UP',
      graceSec: 60,
      nextDueAt: BASE,
      lastPingAt: new Date(BASE.getTime() - 300_000),
    });
    const connectors = new RecordingConnectors();

    const at = (seconds: number) =>
      new Engine({
        repo: t.repo,
        config: testConfig(),
        logger,
        connectors,
        now: clockAt(new Date(BASE.getTime() + seconds * 1000)),
        probe: fixedProbe({ ok: true, statusCode: 200, latencyMs: 1 }),
      });

    await at(59).runTick();
    expect((await getMonitor(t.db, monitor.id)).state).toBe('UP');

    await at(60).runTick();
    expect((await getMonitor(t.db, monitor.id)).state).toBe('LATE');
    expect(await countRows(t.db, 'select count(*)::int as n from public.incidents')).toBe(0);

    await at(119).runTick();
    expect((await getMonitor(t.db, monitor.id)).state).toBe('LATE');

    await at(120).runTick();
    const down = await getMonitor(t.db, monitor.id);
    expect(down.state).toBe('DOWN');
    expect(down.open_incident_id).not.toBeNull();
    expect(down.consecutive_failures).toBe(1);

    const incident = await lastIncident(monitor.id);
    expect(incident?.cause).toBe('no_ping');
    expect(incident?.notified_at).not.toBeNull();
    expect(connectors.jobs).toHaveLength(1);
    expect(connectors.jobs[0]?.kind).toBe('down');
    const stored = await notifications();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.status).toBe('sent');
    expect(stored[0]?.kind).toBe('down');
    expect((stored[0]?.payload as { monitor: { name: string } }).monitor.name).toBe(monitor.name);
  });

  it('ne renotifie pas un incident déjà notifié (T7)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '7' });
    const monitor = await createMonitor(t.db, userId, { state: 'UP', nextDueAt: BASE });
    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(new Date(BASE.getTime() + 120_000)),
    });

    await engine.runTick();
    expect(connectors.jobs).toHaveLength(1);
    await engine.runTick();
    await engine.runTick();
    expect(connectors.jobs).toHaveLength(1);
    expect(await countRows(t.db, 'select count(*)::int as n from public.notifications')).toBe(1);
    expect(await countRows(t.db, 'select count(*)::int as n from public.incidents')).toBe(1);
  });

  it('un monitor en pause est totalement gelé', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    const monitor = await createMonitor(t.db, userId, { state: 'UP', paused: true, nextDueAt: BASE });
    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(new Date(BASE.getTime() + 86_400_000)),
    });
    await engine.runTick();
    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('UP');
    expect(await countRows(t.db, 'select count(*)::int as n from public.incidents where monitor_id = $1', [monitor.id])).toBe(0);
    expect(connectors.jobs).toHaveLength(0);
  });

  it('ne notifie jamais un incident ouvert d’un monitor mis en pause (T8)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '31' });
    const monitor = await createMonitor(t.db, userId, {
      state: 'DOWN',
      paused: true,
      nextDueAt: new Date(BASE.getTime() - 600_000),
    });
    const incident = await t.db.query<{ id: string }>(
      `insert into public.incidents (monitor_id, user_id, kind, cause)
       values ($1,$2,'down','no_ping') returning id`,
      [monitor.id, userId],
    );
    await t.db.query('update public.monitors set open_incident_id = $2 where id = $1', [
      monitor.id,
      incident.rows[0]!.id,
    ]);

    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(BASE),
    });
    await engine.runTick();

    expect(connectors.jobs).toHaveLength(0);
    expect(await countRows(t.db, 'select count(*)::int as n from public.notifications')).toBe(0);
    const row = (
      await t.db.query<{ notified_at: Date | null }>('select notified_at from public.incidents where id = $1', [
        incident.rows[0]!.id,
      ])
    ).rows[0]!;
    expect(row.notified_at).toBeNull();
  });
});

describe('moteur worker — récupération et cooldown', () => {
  it('résout l’incident et notifie la recovery une seule fois, après cooldown', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '9' });
    const due = new Date(Date.now() - 12 * 60_000);
    const downAt = new Date(due.getTime() + 120_000);
    const monitor = await createMonitor(t.db, userId, {
      state: 'UP',
      nextDueAt: due,
      lastPingAt: new Date(due.getTime() - 300_000),
      intervalSec: 300,
    });
    const connectors = new RecordingConnectors();

    const engineAt = (date: Date) =>
      new Engine({
        repo: t.repo,
        config: testConfig(),
        logger,
        connectors,
        now: clockAt(date),
      });

    await engineAt(downAt).runTick();
    expect((await getMonitor(t.db, monitor.id)).state).toBe('DOWN');
    expect(connectors.jobs).toHaveLength(1);

    // Ping ok : résolution immédiate de l'incident dans la transaction SQL.
    await t.db.query(`select public.record_ping($1,'ok',null,'test')`, [monitor.ping_token]);
    const recovered = await getMonitor(t.db, monitor.id);
    expect(recovered.state).toBe('UP');
    expect(recovered.open_incident_id).toBeNull();
    const incident = await lastIncident(monitor.id);
    expect(incident?.resolved_at).not.toBeNull();

    // Cooldown de 300 s : la recovery est reportée, pas annulée.
    await engineAt(new Date(downAt.getTime() + 10_000)).runTick();
    expect(connectors.jobs).toHaveLength(1);

    await engineAt(new Date(downAt.getTime() + 301_000)).runTick();
    expect(connectors.jobs).toHaveLength(2);
    expect(connectors.jobs[1]?.kind).toBe('recovery');
    const recovery = (await notifications()).find((row) => row.kind === 'recovery');
    expect(recovery?.status).toBe('sent');
    expect((recovery?.payload as { incident: { duration_sec: number } }).incident.duration_sec).toBeGreaterThanOrEqual(0);

    await engineAt(new Date(downAt.getTime() + 302_000)).runTick();
    expect(connectors.jobs).toHaveLength(2);
  });

  it('agrège les recoveries en digest en cas de flapping (> 5 incidents / 24 h)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    const monitor = await createMonitor(t.db, userId, { state: 'UP' });
    await createChannel(t.db, userId, 'telegram', { chat_id: '11' });

    for (let index = 0; index < 6; index += 1) {
      const startMinutes = 60 * (index + 1);
      await t.db.query(
        `insert into public.incidents
           (monitor_id, user_id, kind, started_at, resolved_at, cause, notified_at)
         values ($1, $2, 'down', now() - make_interval(mins => $3), now() - make_interval(mins => $3 - 5),
                 'no_ping', now() - make_interval(mins => $3))`,
        [monitor.id, userId, startMinutes],
      );
    }

    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(new Date()),
    });

    await engine.runTick();

    const stored = await notifications();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.kind).toBe('digest');
    const payload = stored[0]?.payload as { digest: boolean; incidents_24h: number };
    expect(payload.digest).toBe(true);
    expect(payload.incidents_24h).toBe(6);
    expect(connectors.jobs).toHaveLength(1);
    expect(connectors.jobs[0]?.kind).toBe('digest');

    await engine.runTick();
    expect(await countRows(t.db, 'select count(*)::int as n from public.notifications')).toBe(1);
  });
});

describe('moteur worker — probes HTTP', () => {
  it('programme et exécute le premier probe, puis passe UP', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    const monitor = await createMonitor(t.db, userId, {
      kind: 'http',
      state: 'PENDING',
      nextDueAt: null,
      targetUrl: 'https://example.com/health',
      intervalSec: 300,
    });
    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(BASE),
      probe: fixedProbe({ ok: true, statusCode: 200, latencyMs: 142 }),
    });

    const summary = await engine.runTick();
    expect(summary.probes).toBe(1);

    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('UP');
    expect(updated.last_status_code).toBe(200);
    expect(updated.last_latency_ms).toBe(142);
    expect(updated.last_ping_at).not.toBeNull();
    const due = new Date(updated.next_due_at as string).getTime();
    expect(due).toBeGreaterThanOrEqual(BASE.getTime() + 299_000);

    const event = (
      await t.db.query<{ source: string; ok: boolean; status_code: number; latency_ms: number }>(
        'select source, ok, status_code, latency_ms from public.ping_events where monitor_id = $1',
        [monitor.id],
      )
    ).rows[0]!;
    expect(event).toMatchObject({ source: 'http_probe', ok: true, status_code: 200, latency_ms: 142 });
    expect(connectors.jobs).toHaveLength(0);
  });

  it('ouvre un incident immédiat sur probe en échec (pas de LATE)', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '13' });
    const monitor = await createMonitor(t.db, userId, {
      kind: 'http',
      state: 'UP',
      nextDueAt: BASE,
      targetUrl: 'https://example.com/down',
      expectedStatus: 200,
    });
    const connectors = new RecordingConnectors();
    const failed: ProbeResult = { ok: false, statusCode: 503, latencyMs: 88, reason: 'bad_status:503' };
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(BASE),
      probe: fixedProbe(failed),
    });

    await engine.runTick();

    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('DOWN');
    expect(updated.last_status_code).toBe(503);
    const incident = await lastIncident(monitor.id);
    expect(incident?.cause).toBe('bad_status:503');
    expect(incident?.notified_at).not.toBeNull();
    expect(connectors.jobs).toHaveLength(1);

    const event = (
      await t.db.query<{ ok: boolean; state_after: string; meta: Record<string, unknown> }>(
        'select ok, state_after, meta from public.ping_events where monitor_id = $1',
        [monitor.id],
      )
    ).rows[0]!;
    expect(event.ok).toBe(false);
    expect(event.state_after).toBe('DOWN');
    expect(event.meta.reason).toBe('bad_status:503');
  });
});

describe('moteur worker — rétrogradation et outbox', () => {
  it('rétrograde un past_due expiré et met en pause les monitors au-delà du 3e', async () => {
    const userId = await createUser(t.db, {
      plan: 'pro',
      status: 'past_due',
      currentPeriodEnd: new Date(BASE.getTime() - 86_400_000),
      notifyEmail: false,
    });
    const monitors = [];
    for (let index = 0; index < 4; index += 1) {
      const monitor = await createMonitor(t.db, userId, { name: `M${index}`, intervalSec: 30 });
      await t.db.query('update public.monitors set created_at = $2 where id = $1', [
        monitor.id,
        new Date(BASE.getTime() - (4 - index) * 3_600_000),
      ]);
      monitors.push(monitor);
    }

    const connectors = new RecordingConnectors();
    const engine = new Engine({
      repo: t.repo,
      config: testConfig(),
      logger,
      connectors,
      now: clockAt(BASE),
    });

    await engine.runTick();

    const profile = await getProfile(t.db, userId);
    expect(profile.plan).toBe('free');
    expect(profile.subscription_status).toBe('canceled');
    expect(profile.max_monitors).toBe(3);
    expect(profile.min_interval_sec).toBe(300);

    const states = await Promise.all(monitors.map((monitor) => getMonitor(t.db, monitor.id)));
    expect(states.slice(0, 3).every((monitor) => monitor.paused === false)).toBe(true);
    expect(states[3]?.paused).toBe(true);
    expect(states[3]?.needs_review).toBe(true);
    expect(states[3]?.needs_review_reason).toBe('plan_downgrade');
  });

  it('retente avec backoff puis abandonne après 5 échecs', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    await createChannel(t.db, userId, 'telegram', { chat_id: '21' });
    const monitor = await createMonitor(t.db, userId, { state: 'UP', nextDueAt: BASE });
    const connectors = new RecordingConnectors({ ok: false, error: 'telegram indisponible' });

    const engineAt = (date: Date) =>
      new Engine({
        repo: t.repo,
        config: testConfig(),
        logger,
        connectors,
        now: clockAt(date),
        random: () => 0,
      });

    const t0 = new Date(BASE.getTime() + 120_000);
    await engineAt(t0).runTick();
    let rows = await notifications();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('pending');
    expect(rows[0]?.attempts).toBe(1);
    expect(new Date(rows[0]!.next_attempt_at).getTime()).toBe(t0.getTime() + 60_000);

    await engineAt(new Date(t0.getTime() + 30_000)).runTick();
    expect((await notifications())[0]?.attempts).toBe(1);

    await engineAt(new Date(t0.getTime() + 61_000)).runTick();
    expect((await notifications())[0]?.attempts).toBe(2);

    await engineAt(new Date(t0.getTime() + 182_000)).runTick();
    expect((await notifications())[0]?.attempts).toBe(3);

    await engineAt(new Date(t0.getTime() + 423_000)).runTick();
    expect((await notifications())[0]?.attempts).toBe(4);

    await engineAt(new Date(t0.getTime() + 904_000)).runTick();
    rows = await notifications();
    expect(rows[0]?.attempts).toBe(5);
    expect(rows[0]?.status).toBe('failed');
    expect(rows[0]?.last_error).toContain('telegram');
    expect(connectors.jobs).toHaveLength(5);

    const stillDown = await getMonitor(t.db, monitor.id);
    expect(stillDown.state).toBe('DOWN');
  });

  it('libère les notifications bloquées en « sending »', async () => {
    const userId = await createUser(t.db, { notifyEmail: false });
    const monitor = await createMonitor(t.db, userId);
    const incident = await t.db.query<{ id: string }>(
      `insert into public.incidents (monitor_id, user_id, kind, cause) values ($1,$2,'down','no_ping') returning id`,
      [monitor.id, userId],
    );
    await t.db.query(
      `insert into public.notifications (user_id, monitor_id, incident_id, kind, payload, status, claimed_at)
       values ($1,$2,$3,'down','{}'::jsonb,'sending', now() - interval '20 minutes')`,
      [userId, monitor.id, incident.rows[0]!.id],
    );
    const now = new Date();
    const reset = await t.repo.resetStaleSending(now, 10 * 60_000);
    expect(reset).toBe(1);
    const row = (await t.db.query<{ status: string; claimed_at: Date | null }>(
      'select status, claimed_at from public.notifications',
    )).rows[0]!;
    expect(row.status).toBe('pending');
    expect(row.claimed_at).toBeNull();

    // un monitor neuf ne doit pas affecter l'état des autres tests
    await setMonitor(t.db, monitor.id, { paused: true });
  });
});
