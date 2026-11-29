-- =====================================================================
-- Heartbeat — migration initiale (CONTRACTS.md §1)
-- Supabase / PostgreSQL 15+
-- =====================================================================

-- gen_random_uuid() est natif depuis PostgreSQL 13 (aucune extension requise).

-- ---------------------------------------------------------------------
-- 1.1 users_profiles
-- ---------------------------------------------------------------------
create table public.users_profiles (
  id                uuid        primary key references auth.users(id) on delete cascade,
  email             text        not null,
  display_name      text,
  plan              text        not null default 'free'
                                check (plan in ('free','pro')),
  -- quotas dérivés du plan, dupliqués pour lecture rapide (cf. §4)
  max_monitors      integer     not null default 3  check (max_monitors  > 0),
  min_interval_sec  integer     not null default 300 check (min_interval_sec > 0),
  -- billing
  stripe_customer_id      text unique,
  stripe_subscription_id  text unique,
  subscription_status     text        not null default 'inactive'
                                check (subscription_status in (
                                  'inactive','trialing','active',
                                  'past_due','canceled','unpaid')),
  current_period_end      timestamptz,
  -- divers
  timezone          text        not null default 'UTC',
  notify_email      boolean     not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index users_profiles_stripe_customer_idx     on public.users_profiles (stripe_customer_id);
create index users_profiles_stripe_subscription_idx on public.users_profiles (stripe_subscription_id);

-- ---------------------------------------------------------------------
-- 1.2 monitors
-- ---------------------------------------------------------------------
create table public.monitors (
  id                  uuid        primary key default gen_random_uuid(),
  user_id             uuid        not null references public.users_profiles(id) on delete cascade,
  name                text        not null check (char_length(trim(name)) between 1 and 100),
  slug                text        not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  kind                text        not null default 'ping'
                                  check (kind in ('ping','http')),
  -- `ping` : token secret appelé par le client. `http` : url cible.
  ping_token          text        unique,           -- null si kind='http'
  target_url          text,                          -- null si kind='ping'
  expected_status     integer     not null default 200 check (expected_status between 100 and 599),
  http_method         text        not null default 'GET' check (http_method in ('GET','HEAD','POST')),
  -- cadence
  interval_sec        integer     not null check (interval_sec between 30 and 86400),
  grace_sec           integer     not null default 60 check (grace_sec between 0 and 3600),
  -- état courant (dénormalisé, source de vérité pour les listings)
  state               text        not null default 'PENDING'
                                  check (state in ('PENDING','UP','LATE','DOWN')),
  state_changed_at    timestamptz not null default now(),
  last_ping_at        timestamptz,
  last_status_code    integer,
  last_latency_ms     integer     check (last_latency_ms is null or last_latency_ms >= 0),
  next_due_at         timestamptz,                   -- null tant que state='PENDING'
  -- cycle de vie
  paused              boolean     not null default false,
  -- anti-spam / notification
  open_incident_id    uuid,                          -- FK ajoutée après création de incidents
  consecutive_failures integer    not null default 0 check (consecutive_failures >= 0),
  last_notified_at    timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint monitors_kind_payload_chk check (
    (kind = 'ping' and ping_token is not null and target_url is null)
    or
    (kind = 'http' and ping_token is null and target_url is not null)
  ),
  constraint monitors_target_url_chk check (
    target_url is null or target_url ~* '^https?://'
  ),
  unique (user_id, slug)
);

create index monitors_user_idx            on public.monitors (user_id);
create index monitors_due_idx             on public.monitors (next_due_at)
  where paused = false and state <> 'PENDING'::text;      -- balayage cron
create index monitors_state_idx           on public.monitors (state);
create index monitors_ping_token_idx      on public.monitors (ping_token);  -- déjà unique
create index monitors_open_incident_idx   on public.monitors (open_incident_id);

-- ---------------------------------------------------------------------
-- 1.3 incidents
-- ---------------------------------------------------------------------
create table public.incidents (
  id              uuid        primary key default gen_random_uuid(),
  monitor_id      uuid        not null references public.monitors(id) on delete cascade,
  user_id         uuid        not null references public.users_profiles(id) on delete cascade,
  -- `down` : panne ; `late` : simple retard résolu, conservé pour l'historique
  kind            text        not null default 'down' check (kind in ('down','late')),
  started_at      timestamptz not null default now(),
  resolved_at     timestamptz,
  duration_sec    integer     generated always as (
                    case when resolved_at is null then null
                         else greatest(0, extract(epoch from (resolved_at - started_at))::int)
                    end) stored,
  cause           text,                    -- ex: 'timeout', 'bad_status:503', 'no_ping'
  details         jsonb       not null default '{}'::jsonb,
  notified_at     timestamptz,             -- anti-spam : non-null => déjà notifié
  created_at      timestamptz not null default now(),

  constraint incidents_resolved_after_start_chk check (
    resolved_at is null or resolved_at >= started_at
  )
);

create index incidents_monitor_started_idx on public.incidents (monitor_id, started_at desc);
create index incidents_user_started_idx    on public.incidents (user_id, started_at desc);
-- un seul incident "down" ouvert par monitor : coeur de l'anti-spam
create unique index incidents_one_open_down_per_monitor
  on public.incidents (monitor_id)
  where resolved_at is null and kind = 'down';

alter table public.monitors
  add constraint monitors_open_incident_fk
  foreign key (open_incident_id) references public.incidents(id) on delete set null;

-- ---------------------------------------------------------------------
-- 1.4 ping_events
-- ---------------------------------------------------------------------
create table public.ping_events (
  id            bigint      generated always as identity primary key,
  monitor_id    uuid        not null references public.monitors(id) on delete cascade,
  received_at   timestamptz not null default now(),
  source        text        not null default 'ping' check (source in ('ping','http_probe')),
  status_code   integer     check (status_code is null or status_code between 100 and 599),
  latency_ms    integer     check (latency_ms is null or latency_ms >= 0),
  ok            boolean     not null,
  state_after   text        not null check (state_after in ('PENDING','UP','LATE','DOWN')),
  ip            inet,
  user_agent    text,
  meta          jsonb       not null default '{}'::jsonb
);

create index ping_events_monitor_received_idx on public.ping_events (monitor_id, received_at desc);
create index ping_events_received_idx         on public.ping_events (received_at);

-- ---------------------------------------------------------------------
-- 1.5 Triggers, fonctions et purge
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger users_profiles_set_updated_at before update on public.users_profiles
  for each row execute function public.set_updated_at();
create trigger monitors_set_updated_at before update on public.monitors
  for each row execute function public.set_updated_at();

-- profil auto à l'inscription
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.users_profiles (id, email, display_name)
  values (new.id, new.email, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- quota guard serveur (cf. §4.2) : appelé par l'API avant insert/update de monitors
create or replace function public.assert_monitor_quota(
  p_user_id uuid, p_monitor_id uuid default null, p_interval_sec integer default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_profile public.users_profiles;
  v_effective_plan text;
  v_max integer;
  v_min_interval integer;
  v_count integer;
begin
  select * into v_profile from public.users_profiles where id = p_user_id;
  if not found then raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002'; end if;

  v_effective_plan := case
    when v_profile.plan = 'pro'
     and (
       v_profile.subscription_status in ('active','trialing')
       or (v_profile.subscription_status = 'past_due'
           and v_profile.current_period_end is not null
           and v_profile.current_period_end > now())
     ) then 'pro'
    else 'free' end;

  v_max := case v_effective_plan when 'pro' then 50 else 3 end;
  v_min_interval := case v_effective_plan when 'pro' then 30 else 300 end;

  -- limite de nombre (hors monitor en cours de mise à jour)
  select count(*) into v_count
  from public.monitors m
  where m.user_id = p_user_id and (p_monitor_id is null or m.id <> p_monitor_id);

  if v_count >= v_max then
    raise exception 'QUOTA_MONITORS_EXCEEDED' using errcode = 'P0001',
      detail = format('plan=%s max=%s', v_effective_plan, v_max);
  end if;

  if p_interval_sec is not null and p_interval_sec < v_min_interval then
    raise exception 'QUOTA_INTERVAL_TOO_LOW' using errcode = 'P0001',
      detail = format('plan=%s min_interval_sec=%s', v_effective_plan, v_min_interval);
  end if;
end $$;

grant execute on function public.assert_monitor_quota(uuid, uuid, integer)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1.5 bis record_ping — transaction atomique de l'endpoint public (§2.8)
-- ---------------------------------------------------------------------
create or replace function public.record_ping(
  p_token      text,
  p_status     text default 'ok',
  p_ip         inet default null,
  p_user_agent text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m              public.monitors%rowtype;
  v_status       text := coalesce(p_status, 'ok');
  v_ok           boolean;
  v_new_state    text;
  v_changed      boolean;
  v_incident_id  uuid;
  v_state        text;
  v_next_due     timestamptz;
begin
  if v_status not in ('ok', 'fail', 'start') then
    raise exception 'VALIDATION_ERROR' using errcode = 'P0001', detail = 'status';
  end if;

  -- verrou de ligne : sérialise ping client / tick cron
  select * into m
    from public.monitors
   where ping_token = p_token and kind = 'ping'
   for update;

  if not found then
    raise exception 'PING_TOKEN_INVALID' using errcode = 'P0002';
  end if;

  if m.paused then
    raise exception 'MONITOR_PAUSED' using errcode = 'P0001';
  end if;

  -- signal de début de job : aucun effet sur l'état (§2.8)
  if v_status = 'start' then
    insert into public.ping_events
      (monitor_id, source, ok, state_after, ip, user_agent, meta)
    values
      (m.id, 'ping', true, m.state, p_ip, left(p_user_agent, 512),
       jsonb_build_object('phase', 'start'));
    return jsonb_build_object(
      'ok', true,
      'monitor_state', m.state,
      'next_due_at', m.next_due_at
    );
  end if;

  v_ok        := (v_status = 'ok');
  v_new_state := case when v_ok then 'UP' else 'DOWN' end;

  insert into public.ping_events
    (monitor_id, source, ok, state_after, ip, user_agent, meta)
  values
    (m.id, 'ping', v_ok, v_new_state, p_ip, left(p_user_agent, 512),
     jsonb_build_object('phase', v_status, 'status', v_status));

  if v_ok then
    -- T1 / T5 / T6 : retour UP, échéance repoussée
    update public.monitors
       set state               = 'UP',
           state_changed_at    = case when state <> 'UP' then now() else state_changed_at end,
           last_ping_at        = now(),
           next_due_at         = now() + make_interval(secs => interval_sec),
           consecutive_failures = 0
     where id = m.id
     returning state, next_due_at into v_state, v_next_due;

    -- résolution de l'incident ouvert (T5), dans la même transaction
    if m.open_incident_id is not null then
      update public.incidents
         set resolved_at = now()
       where id = m.open_incident_id and resolved_at is null;
      update public.monitors
         set open_incident_id = null
       where id = m.id;
    end if;
  else
    -- T4 / T7 : DOWN immédiat
    update public.monitors
       set state               = 'DOWN',
           state_changed_at    = case when state <> 'DOWN' then now() else state_changed_at end,
           last_ping_at        = now(),
           next_due_at         = now() + make_interval(secs => interval_sec),
           consecutive_failures = consecutive_failures + 1
     where id = m.id
     returning state, next_due_at into v_state, v_next_due;

    -- ouverture d'incident si aucun n'est ouvert (garanti par l'index unique partiel)
    if m.open_incident_id is null then
      insert into public.incidents (monitor_id, user_id, kind, started_at, cause, details)
      values (
        m.id, m.user_id, 'down', now(), 'ping_fail',
        jsonb_build_object('phase', 'fail', 'consecutive_failures', m.consecutive_failures + 1)
      )
      on conflict do nothing
      returning id into v_incident_id;

      if v_incident_id is null then
        select id into v_incident_id
          from public.incidents
         where monitor_id = m.id and resolved_at is null and kind = 'down'
         limit 1;
      end if;

      if v_incident_id is not null then
        update public.monitors
           set open_incident_id = v_incident_id
         where id = m.id;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'monitor_state', v_state,
    'next_due_at', v_next_due
  );
end $$;

revoke all on function public.record_ping(text, text, inet, text) from public, anon, authenticated;
grant execute on function public.record_ping(text, text, inet, text) to service_role;

-- ---------------------------------------------------------------------
-- 1.6 Politiques RLS
-- ---------------------------------------------------------------------
alter table public.users_profiles enable row level security;
alter table public.monitors       enable row level security;
alter table public.incidents      enable row level security;
alter table public.ping_events    enable row level security;

-- users_profiles : lecture/écriture de son propre profil, jamais de changement de plan/billing
create policy users_profiles_select_own on public.users_profiles
  for select to authenticated using (id = auth.uid());

create policy users_profiles_update_own on public.users_profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- colonnes billing/plan non modifiables par le client (defense in depth)
revoke all on public.users_profiles from anon, authenticated;
grant select on public.users_profiles to authenticated;
grant update (display_name, timezone, notify_email) on public.users_profiles to authenticated;

-- monitors : CRUD complet du propriétaire
create policy monitors_select_own on public.monitors
  for select to authenticated using (user_id = auth.uid());
create policy monitors_insert_own on public.monitors
  for insert to authenticated with check (user_id = auth.uid());
create policy monitors_update_own on public.monitors
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy monitors_delete_own on public.monitors
  for delete to authenticated using (user_id = auth.uid());

-- une modification client ne peut pas toucher state/next_due_at : gérée par API service role
revoke all on public.monitors from anon, authenticated;
grant select, delete on public.monitors to authenticated;
grant update (name, slug, interval_sec, grace_sec, expected_status, http_method,
              target_url, paused) on public.monitors to authenticated;

-- incidents : lecture seule pour le propriétaire
create policy incidents_select_own on public.incidents
  for select to authenticated using (user_id = auth.uid());
revoke all on public.incidents from anon, authenticated;
grant select on public.incidents to authenticated;

-- ping_events : lecture seule pour le propriétaire du monitor
create policy ping_events_select_own on public.ping_events
  for select to authenticated using (
    exists (select 1 from public.monitors m
            where m.id = ping_events.monitor_id and m.user_id = auth.uid())
  );

revoke all on public.ping_events from anon, authenticated;
grant select on public.ping_events to authenticated;

-- Insertion monitor : l'API passe par le service role (quota guard obligatoire §4.2).
revoke insert on public.monitors from anon, authenticated;
