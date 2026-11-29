-- =====================================================================
-- Heartbeat — migration 002 : billing idempotent, canaux & outbox de
-- notifications, flags de rétrogradation, purge (§1.5, §3.5, §4.4).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Flags de rétrogradation Pro -> Free (§4.4)
-- ---------------------------------------------------------------------
alter table public.monitors
  add column needs_review         boolean not null default false,
  add column needs_review_reason  text;

create index monitors_needs_review_idx on public.monitors (user_id) where needs_review = true;

-- ---------------------------------------------------------------------
-- Suivi de la notification de recovery (§3.5.3)
-- ---------------------------------------------------------------------
alter table public.incidents
  add column recovery_notified_at timestamptz;

-- ---------------------------------------------------------------------
-- Idempotence des webhooks Stripe (§2.9)
-- ---------------------------------------------------------------------
create table public.billing_events (
  event_id    text        primary key,
  event_type  text        not null,
  user_id     uuid        references public.users_profiles(id) on delete set null,
  payload     jsonb       not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);

create index billing_events_user_idx    on public.billing_events (user_id);
create index billing_events_received_idx on public.billing_events (received_at desc);

alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;

-- ---------------------------------------------------------------------
-- Canaux de notification utilisateur (Telegram / webhook)
-- ---------------------------------------------------------------------
create table public.notification_channels (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references public.users_profiles(id) on delete cascade,
  kind        text        not null check (kind in ('telegram','webhook')),
  label       text,
  config      jsonb       not null default '{}'::jsonb,
  enabled     boolean     not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint notification_channels_config_chk check (
    (kind = 'telegram' and coalesce(config->>'chat_id', '') <> '')
    or
    (kind = 'webhook'  and coalesce(config->>'url', '') ~* '^https?://')
  )
);

create index notification_channels_user_idx on public.notification_channels (user_id);

create trigger notification_channels_set_updated_at before update on public.notification_channels
  for each row execute function public.set_updated_at();

alter table public.notification_channels enable row level security;

create policy notification_channels_select_own on public.notification_channels
  for select to authenticated using (user_id = auth.uid());

-- écritures via l'API uniquement (gating du plan Pro pour les webhooks)
revoke all on public.notification_channels from anon, authenticated;
grant select on public.notification_channels to authenticated;

-- ---------------------------------------------------------------------
-- Outbox de notifications : retry / backoff, aucun échec d'envoi ne
-- bloque l'état du monitor (§3.5.2)
-- ---------------------------------------------------------------------
create table public.notifications (
  id             uuid        primary key default gen_random_uuid(),
  user_id        uuid        not null references public.users_profiles(id) on delete cascade,
  monitor_id     uuid        references public.monitors(id) on delete cascade,
  incident_id    uuid        references public.incidents(id) on delete cascade,
  channel_id     uuid        references public.notification_channels(id) on delete set null,
  kind           text        not null check (kind in ('down','recovery','digest')),
  payload        jsonb       not null default '{}'::jsonb,
  status         text        not null default 'pending'
                             check (status in ('pending','sending','sent','failed','skipped')),
  attempts       integer     not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error     text,
  sent_at        timestamptz,
  claimed_at     timestamptz,
  created_at     timestamptz not null default now(),

  constraint notifications_unique_per_target
    unique nulls not distinct (incident_id, channel_id, kind)
);

create index notifications_pending_idx on public.notifications (next_attempt_at)
  where status = 'pending';
create index notifications_monitor_idx on public.notifications (monitor_id, created_at desc);
create index notifications_user_idx    on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

create policy notifications_select_own on public.notifications
  for select to authenticated using (user_id = auth.uid());

revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

-- ---------------------------------------------------------------------
-- Purge quotidienne (§1.5)
-- p_incident_retention_days <= 0 désactive la purge des incidents.
-- ---------------------------------------------------------------------
create or replace function public.purge_old_data(p_incident_retention_days integer default 180)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pings integer := 0;
  v_incidents integer := 0;
  v_notifications integer := 0;
begin
  delete from public.ping_events pe
   using public.monitors m
   join public.users_profiles p on p.id = m.user_id
   where pe.monitor_id = m.id
     and pe.received_at < now() - make_interval(days => case
           when p.plan = 'pro'
            and (p.subscription_status in ('active','trialing')
                 or (p.subscription_status = 'past_due' and p.current_period_end > now()))
           then 90 else 30 end);
  get diagnostics v_pings = row_count;

  if coalesce(p_incident_retention_days, 0) > 0 then
    delete from public.incidents
     where resolved_at is not null
       and resolved_at < now() - make_interval(days => p_incident_retention_days);
    get diagnostics v_incidents = row_count;
  end if;

  delete from public.notifications
   where created_at < now() - interval '90 days'
      or (status in ('sent','skipped') and sent_at < now() - interval '30 days');
  get diagnostics v_notifications = row_count;

  return jsonb_build_object(
    'ping_events_deleted', v_pings,
    'incidents_deleted', v_incidents,
    'notifications_deleted', v_notifications
  );
end $$;

revoke all on function public.purge_old_data(integer) from public, anon, authenticated;
grant execute on function public.purge_old_data(integer) to service_role;

-- Realtime : l'identité complète est nécessaire pour filtrer les UPDATE/DELETE
-- côté Supabase Realtime (payload.new / payload.old complets).
alter table public.monitors    replica identity full;
alter table public.ping_events replica identity full;
alter table public.incidents   replica identity full;

-- ---------------------------------------------------------------------
-- Realtime (dashboard) — no-op si la publication n'existe pas (tests)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.monitors;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.ping_events;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.incidents;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
