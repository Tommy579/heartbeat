import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MonitorRow } from '../../shared/types';
import { countRows, createMonitor, createTestDb, createUser, getMonitor, getProfile, resetData, type TestDb } from '../helpers/db';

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

describe('migrations Supabase', () => {
  it('applique les deux migrations et crée les tables/triggers attendus', async () => {
    const tables = await t.db.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public'
        order by table_name`,
    );
    const names = tables.rows.map((row) => row.table_name);
    for (const table of [
      'users_profiles',
      'monitors',
      'incidents',
      'ping_events',
      'billing_events',
      'notification_channels',
      'notifications',
    ]) {
      expect(names).toContain(table);
    }

    const triggers = await t.db.query<{ tgname: string }>(
      `select tgname from pg_trigger where not tgisinternal order by tgname`,
    );
    const triggerNames = triggers.rows.map((row) => row.tgname);
    expect(triggerNames).toContain('on_auth_user_created');
    expect(triggerNames).toContain('monitors_set_updated_at');
    expect(triggerNames).toContain('users_profiles_set_updated_at');

    const policies = await t.db.query<{ n: number }>(
      `select count(*)::int as n from pg_policies where schemaname = 'public'`,
    );
    expect(policies.rows[0]?.n).toBeGreaterThanOrEqual(10);
  });

  it('crée automatiquement un profil à l’inscription', async () => {
    const userId = await createUser(t.db, { email: 'new.user@example.com' });
    const profile = await getProfile(t.db, userId);
    expect(profile.email).toBe('new.user@example.com');
    expect(profile.display_name).toBe('new.user');
    expect(profile.plan).toBe('free');
    expect(profile.max_monitors).toBe(3);
    expect(profile.min_interval_sec).toBe(300);
  });

  it('maintient updated_at via trigger', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await t.db.query(`update public.monitors set created_at = now() - interval '1 day', updated_at = now() - interval '1 day' where id = $1`, [monitor.id]);
    await t.db.query(`update public.monitors set name = 'Renommé' where id = $1`, [monitor.id]);
    const updated = await getMonitor(t.db, monitor.id);
    const updatedAt = new Date(updated.updated_at as string).getTime();
    expect(updatedAt).toBeGreaterThan(Date.now() - 5_000);
  });
});

describe('contraintes d’intégrité', () => {
  it('interdit deux incidents down ouverts pour un monitor', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await t.db.query(
      `insert into public.incidents (monitor_id, user_id, kind, cause) values ($1,$2,'down','no_ping')`,
      [monitor.id, userId],
    );
    await expect(
      t.db.query(`insert into public.incidents (monitor_id, user_id, kind, cause) values ($1,$2,'down','no_ping')`, [
        monitor.id,
        userId,
      ]),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it('autorise un nouvel incident après résolution', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await t.db.query(
      `insert into public.incidents (monitor_id, user_id, kind, started_at, resolved_at, cause)
       values ($1,$2,'down', now() - interval '2 hours', now() - interval '1 hour', 'no_ping')`,
      [monitor.id, userId],
    );
    await t.db.query(
      `insert into public.incidents (monitor_id, user_id, kind, cause) values ($1,$2,'down','no_ping')`,
      [monitor.id, userId],
    );
    const count = await countRows(t.db, `select count(*)::int as n from public.incidents where monitor_id = $1`, [
      monitor.id,
    ]);
    expect(count).toBe(2);
  });

  it('impose la cohérence kind/payload', async () => {
    const userId = await createUser(t.db);
    await expect(
      t.db.query(
        `insert into public.monitors (user_id, name, slug, kind, ping_token, target_url, interval_sec)
         values ($1,'Bad','bad-monitor-1','ping','tk_${'a'.repeat(32)}','https://example.com',300)`,
        [userId],
      ),
    ).rejects.toThrow(/monitors_kind_payload_chk/);

    await expect(
      t.db.query(
        `insert into public.monitors (user_id, name, slug, kind, interval_sec)
         values ($1,'Bad','bad-monitor-2','http',300)`,
        [userId],
      ),
    ).rejects.toThrow(/monitors_kind_payload_chk/);
  });

  it('borne interval_sec au niveau SQL [30, 86400]', async () => {
    const userId = await createUser(t.db);
    await expect(
      t.db.query(
        `insert into public.monitors (user_id, name, slug, kind, ping_token, interval_sec)
         values ($1,'Bad','bad-monitor-3','ping','tk_${'b'.repeat(32)}',29)`,
        [userId],
      ),
    ).rejects.toThrow(/interval_sec/);
  });

  it('dédoublonne les événements Stripe par event_id', async () => {
    await t.db.query(
      `insert into public.billing_events (event_id, event_type) values ('evt_replay_1','invoice.paid')`,
    );
    await expect(
      t.db.query(
        `insert into public.billing_events (event_id, event_type) values ('evt_replay_1','invoice.paid')`,
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
    const count = await countRows(
      t.db,
      `select count(*)::int as n from public.billing_events where event_id = 'evt_replay_1'`,
    );
    expect(count).toBe(1);
  });

  it('dédoublonne les notifications par incident/canal/kind', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    const incident = await t.db.query<{ id: string }>(
      `insert into public.incidents (monitor_id, user_id, kind, cause) values ($1,$2,'down','no_ping') returning id`,
      [monitor.id, userId],
    );
    const incidentId = incident.rows[0]!.id;
    const insert = () =>
      t.db.query(
        `insert into public.notifications (user_id, monitor_id, incident_id, channel_id, kind, payload)
         values ($1,$2,$3,null,'down','{}'::jsonb)`,
        [userId, monitor.id, incidentId],
      );
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key|unique/i);
  });
});

describe('quotas SQL (assert_monitor_quota)', () => {
  async function quotaError(userId: string, monitorId: string | null, intervalSec: number | null): Promise<string> {
    try {
      await t.db.query('select public.assert_monitor_quota($1,$2,$3)', [userId, monitorId, intervalSec]);
      return 'OK';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  it('limite un compte Free à 3 monitors', async () => {
    const userId = await createUser(t.db);
    for (let i = 0; i < 3; i += 1) await createMonitor(t.db, userId, { name: `M${i}`, intervalSec: 300 });
    const message = await quotaError(userId, null, 300);
    expect(message).toContain('QUOTA_MONITORS_EXCEEDED');
    const existing = (await t.db.query<MonitorRow>('select * from public.monitors where user_id = $1 limit 1', [userId]))
      .rows[0]!;
    expect(await quotaError(userId, existing.id, 300)).toBe('OK');
  });

  it('impose 300 s minimum en Free et 30 s en Pro', async () => {
    const freeUser = await createUser(t.db);
    expect(await quotaError(freeUser, null, 60)).toContain('QUOTA_INTERVAL_TOO_LOW');
    expect(await quotaError(freeUser, null, 300)).toBe('OK');

    const proUser = await createUser(t.db, { plan: 'pro', status: 'active' });
    expect(await quotaError(proUser, null, 60)).toBe('OK');
    expect(await quotaError(proUser, null, 30)).toBe('OK');
  });

  it('traite past_due dans la période comme Pro, puis Free', async () => {
    const inPeriod = await createUser(t.db, {
      plan: 'pro',
      status: 'past_due',
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    });
    expect(await quotaError(inPeriod, null, 30)).toBe('OK');

    const expired = await createUser(t.db, {
      plan: 'pro',
      status: 'past_due',
      currentPeriodEnd: new Date(Date.now() - 86_400_000),
    });
    expect(await quotaError(expired, null, 30)).toContain('QUOTA_INTERVAL_TOO_LOW');
  });

  it('refuse un profil inexistant', async () => {
    expect(await quotaError('11111111-1111-1111-1111-111111111111', null, 300)).toContain('PROFILE_NOT_FOUND');
  });
});

describe('record_ping — transaction atomique', () => {
  async function ping(token: string, status: 'ok' | 'fail' | 'start' = 'ok', ua = 'curl/8') {
    const result = await t.db.query<{ r: Record<string, unknown> }>(
      `select public.record_ping($1,$2,null,$3) as r`,
      [token, status, ua],
    );
    return result.rows[0]!.r as {
      ok: boolean;
      monitor_state: string;
      next_due_at: string | Date | null;
    };
  }

  it('PENDING -> UP repousse next_due_at de interval_sec', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId, { intervalSec: 300 });
    const before = Date.now();
    const result = await ping(monitor.ping_token!);
    expect(result.ok).toBe(true);
    expect(result.monitor_state).toBe('UP');

    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('UP');
    expect(updated.last_ping_at).not.toBeNull();
    const due = new Date(updated.next_due_at as string).getTime();
    expect(due).toBeGreaterThanOrEqual(before + 299_000);
    expect(due).toBeLessThanOrEqual(Date.now() + 301_000);

    const events = await countRows(t.db, `select count(*)::int as n from public.ping_events where monitor_id = $1`, [
      monitor.id,
    ]);
    expect(events).toBe(1);
  });

  it('reste UP et rafraîchit l’échéance sur des pings ok répétés', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await ping(monitor.ping_token!, 'ok');
    const first = await getMonitor(t.db, monitor.id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await ping(monitor.ping_token!, 'ok');
    const second = await getMonitor(t.db, monitor.id);
    expect(second.state).toBe('UP');
    expect(new Date(second.next_due_at as string).getTime()).toBeGreaterThanOrEqual(
      new Date(first.next_due_at as string).getTime(),
    );
    const incidents = await countRows(t.db, `select count(*)::int as n from public.incidents where monitor_id = $1`, [
      monitor.id,
    ]);
    expect(incidents).toBe(0);
  });

  it('fail ouvre un incident immédiat, sans doublon au second fail', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await ping(monitor.ping_token!, 'ok');

    const first = await ping(monitor.ping_token!, 'fail');
    expect(first.monitor_state).toBe('DOWN');
    let updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('DOWN');
    expect(updated.consecutive_failures).toBe(1);
    expect(updated.open_incident_id).not.toBeNull();

    const incidents = await t.db.query<{ id: string; cause: string; resolved_at: string | null; notified_at: string | null }>(
      'select id, cause, resolved_at, notified_at from public.incidents where monitor_id = $1',
      [monitor.id],
    );
    expect(incidents.rows).toHaveLength(1);
    expect(incidents.rows[0]!.cause).toBe('ping_fail');
    expect(incidents.rows[0]!.resolved_at).toBeNull();
    expect(incidents.rows[0]!.notified_at).toBeNull();

    await ping(monitor.ping_token!, 'fail');
    updated = await getMonitor(t.db, monitor.id);
    expect(updated.consecutive_failures).toBe(2);
    const after = await countRows(t.db, `select count(*)::int as n from public.incidents where monitor_id = $1`, [
      monitor.id,
    ]);
    expect(after).toBe(1);
  });

  it('ok pendant DOWN résout l’incident et remet les compteurs à zéro', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await ping(monitor.ping_token!, 'ok');
    await ping(monitor.ping_token!, 'fail');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await ping(monitor.ping_token!, 'ok');

    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('UP');
    expect(updated.open_incident_id).toBeNull();
    expect(updated.consecutive_failures).toBe(0);

    const incident = (
      await t.db.query<{ resolved_at: string | null; duration_sec: number | null }>(
        'select resolved_at, duration_sec from public.incidents where monitor_id = $1',
        [monitor.id],
      )
    ).rows[0]!;
    expect(incident.resolved_at).not.toBeNull();
    expect(incident.duration_sec).toBeGreaterThanOrEqual(0);
  });

  it('?status=start n’affecte pas l’état mais journalise l’événement', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId, { state: 'UP', nextDueAt: new Date(Date.now() + 300_000) });
    const result = await ping(monitor.ping_token!, 'start');
    expect(result.monitor_state).toBe('UP');
    const updated = await getMonitor(t.db, monitor.id);
    expect(updated.state).toBe('UP');
    const event = (
      await t.db.query<{ meta: Record<string, unknown>; ok: boolean }>(
        'select meta, ok from public.ping_events where monitor_id = $1',
        [monitor.id],
      )
    ).rows[0]!;
    expect(event.meta.phase).toBe('start');
    expect(event.ok).toBe(true);
  });

  it('refuse un monitor en pause sans journaliser', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId, { paused: true });
    await expect(ping(monitor.ping_token!)).rejects.toThrow('MONITOR_PAUSED');
    const events = await countRows(t.db, `select count(*)::int as n from public.ping_events where monitor_id = $1`, [
      monitor.id,
    ]);
    expect(events).toBe(0);
  });

  it('refuse un token inconnu et un statut invalide', async () => {
    await expect(ping(`tk_${'f'.repeat(32)}`)).rejects.toThrow('PING_TOKEN_INVALID');
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await expect(
      t.db.query(`select public.record_ping($1,'invalid',null,null)`, [monitor.ping_token]),
    ).rejects.toThrow('VALIDATION_ERROR');
  });
});

describe('purge et privilèges', () => {
  it('purge les ping_events selon la rétention du plan', async () => {
    const freeUser = await createUser(t.db);
    const proUser = await createUser(t.db, { plan: 'pro', status: 'active' });
    const freeMonitor = await createMonitor(t.db, freeUser);
    const proMonitor = await createMonitor(t.db, proUser);

    const insertEvent = (monitor: MonitorRow, daysAgo: number) =>
      t.db.query(
        `insert into public.ping_events (monitor_id, received_at, ok, state_after)
         values ($1, now() - make_interval(days => $2), true, 'UP')`,
        [monitor.id, daysAgo],
      );

    await insertEvent(freeMonitor, 31);
    await insertEvent(freeMonitor, 1);
    await insertEvent(proMonitor, 60);
    await insertEvent(proMonitor, 95);

    const purged = await t.db.query<{ result: Record<string, number> }>('select public.purge_old_data(180) as result');
    expect(purged.rows[0]!.result.ping_events_deleted).toBe(2);

    expect(await countRows(t.db, `select count(*)::int as n from public.ping_events where monitor_id = $1`, [freeMonitor.id])).toBe(1);
    expect(await countRows(t.db, `select count(*)::int as n from public.ping_events where monitor_id = $1`, [proMonitor.id])).toBe(1);
  });

  it('purge optionnelle des incidents résolus > 180 j', async () => {
    const userId = await createUser(t.db);
    const monitor = await createMonitor(t.db, userId);
    await t.db.query(
      `insert into public.incidents (monitor_id, user_id, kind, started_at, resolved_at)
       values ($1,$2,'down', now() - interval '200 days', now() - interval '199 days')`,
      [monitor.id, userId],
    );
    const purged = await t.db.query<{ result: Record<string, number> }>('select public.purge_old_data(180) as result');
    expect(purged.rows[0]!.result.incidents_deleted).toBe(1);
  });

  it('applique les privilèges RLS attendus', async () => {
    const checks = await t.db.query<{
      auth_ping_insert: boolean;
      auth_ping_select: boolean;
      anon_monitors_select: boolean;
      auth_monitors_insert: boolean;
      auth_monitors_select: boolean;
      auth_plan_update: boolean;
      auth_name_update: boolean;
    }>(`select
      has_table_privilege('authenticated','public.ping_events','INSERT') as auth_ping_insert,
      has_table_privilege('authenticated','public.ping_events','SELECT') as auth_ping_select,
      has_table_privilege('anon','public.monitors','SELECT') as anon_monitors_select,
      has_table_privilege('authenticated','public.monitors','INSERT') as auth_monitors_insert,
      has_table_privilege('authenticated','public.monitors','SELECT') as auth_monitors_select,
      has_column_privilege('authenticated','public.users_profiles','plan','UPDATE') as auth_plan_update,
      has_column_privilege('authenticated','public.users_profiles','display_name','UPDATE') as auth_name_update`);

    expect(checks.rows[0]).toEqual({
      auth_ping_insert: false,
      auth_ping_select: true,
      anon_monitors_select: false,
      auth_monitors_insert: false,
      auth_monitors_select: true,
      auth_plan_update: false,
      auth_name_update: true,
    });
  });

  it('verrouille billing_events et notifications en écriture client', async () => {
    const privileges = await t.db.query<{ billing_insert: boolean; notif_insert: boolean; channels_insert: boolean }>(`
      select
        has_table_privilege('authenticated','public.billing_events','INSERT') as billing_insert,
        has_table_privilege('authenticated','public.notifications','INSERT') as notif_insert,
        has_table_privilege('authenticated','public.notification_channels','INSERT') as channels_insert
    `);
    expect(privileges.rows[0]).toEqual({
      billing_insert: false,
      notif_insert: false,
      channels_insert: false,
    });
  });
});
