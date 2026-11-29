# CONTRACTS.md — Heartbeat (uptime & cron monitoring)

> **Statut : contrat gelé (Phase 0).** Toute implémentation (Phase 1+) doit se conformer à ce document.
> Toute divergence doit être actée ici d'abord. Version : `1.0.0`.

---

## 0. Vue d'ensemble

Heartbeat est un service de monitoring "dead man's switch" + uptime HTTP :

- **Monitors de type `ping`** : le service tiers appelle une URL unique (`POST /api/ping/:token`).
  Tant que les pings arrivent, le monitor est `UP` ; sinon il bascule `LATE` puis `DOWN`.
- **Monitors de type `http`** : un worker cron effectue lui-même une requête HTTP sur l'URL cible
  et en déduit l'état (statut + latence).
- Un `worker` (Cloudflare Worker, cron) évalue périodiquement les échéances et ouvre/ferme les
  incidents. L'anti-spam garantit **un seul incident par panne** et **une seule notification par
  transition d'état**.

Pile technique de référence : Supabase (Postgres + Auth + RLS), Astro (pages), worker Cloudflare
(cron + fetch), Stripe (billing).

Arborescence cible :

```
heartbeat/
├── CONTRACTS.md
├── supabase/migrations/
├── src/pages/
├── src/components/
├── src/layouts/
├── worker/src/
└── tests/
```

---

## 1. Schéma SQL exact

Conventions générales :

- Tous les identifiants sont des `uuid` générés par `gen_random_uuid()`.
- Toutes les dates sont des `timestamptz` **stockés en UTC** (`now()` serveur = source de vérité).
- Aucune suppression physique des `ping_events`/`incidents` par l'utilisateur (rétention via purge
  worker, cf. §1.5).
- `updated_at` maintenu par trigger `set_updated_at()`.

### 1.1 `users_profiles`

Profil applicatif 1-1 avec `auth.users`. Créé automatiquement par trigger à l'inscription.

```sql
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
```

Règles :

- `plan = 'pro'` **effectif** seulement si `subscription_status in ('active','trialing')` ;
  sinon le compte est traité comme `free` par le quota guard (cf. §4.3).
- `max_monitors` / `min_interval_sec` sont les **valeurs effectives** recalculées par le webhook
  billing. Ne jamais faire confiance au seul champ `plan`.

### 1.2 `monitors`

```sql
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
```

Notes d'implémentation :

- `interval_sec` est contraint à `[30, 86400]` **au niveau SQL** ; la contrainte
  freemium (`>= 300`) est appliquée par le **quota guard applicatif** (§4), pas par un CHECK,
  afin de ne pas casser un compte qui passe de Pro (30 s) à Free (300 s) — dans ce cas le monitor
  existant est conservé mais marqué `needs_review` côté UI (cf. §4.4).
- `next_due_at` est recalculé à chaque ping réussi : `last_ping_at + interval_sec`.
  `state='LATE'` quand `now() > next_due_at + grace_sec`.

### 1.3 `incidents`

```sql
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
```

L'index partiel unique `incidents_one_open_down_per_monitor` est la **garantie dure** qu'aucun
doublon d'incident ne peut exister, même en cas de course entre deux invocations du worker.

### 1.4 `ping_events`

Journal append-only des pings entrants et des checks HTTP. Purge automatique (§1.5).

```sql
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
```

### 1.5 Triggers, fonctions et purge

```sql
-- updated_at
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
     and v_profile.subscription_status in ('active','trialing') then 'pro'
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
```

Purge (appelée par le worker cron, tâche quotidienne) :

- `ping_events` > 30 jours (Free) / 90 jours (Pro), via join sur `monitors.user_id`.
- `incidents` résolus > 180 jours — **optionnel**, désactivable par config.

### 1.6 Politiques RLS

RLS activée sur **toutes** les tables publiques. Écriture sur `monitors`/`users_profiles` limitée
au propriétaire ; `ping_events` et `incidents` sont **insérables uniquement par le service role**
(worker / API serveur). Aucune table n'est lisible par `anon`.

```sql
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
revoke update on public.users_profiles from authenticated;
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
revoke update on public.monitors from authenticated;
grant update (name, slug, interval_sec, grace_sec, expected_status, http_method,
              target_url, paused) on public.monitors to authenticated;

-- incidents : lecture seule pour le propriétaire
create policy incidents_select_own on public.incidents
  for select to authenticated using (user_id = auth.uid());

-- ping_events : lecture seule pour le propriétaire du monitor
create policy ping_events_select_own on public.ping_events
  for select to authenticated using (
    exists (select 1 from public.monitors m
            where m.id = ping_events.monitor_id and m.user_id = auth.uid())
  );

revoke all on public.ping_events from anon, authenticated;
grant select on public.ping_events to authenticated;
```

> `anon` n'a **aucun** privilège sur ces tables. L'endpoint `POST /api/ping/:token` tourne en
> service role (clé secrète, jamais exposée au navigateur) et ne lit que le monitor correspondant
> au token. `ping_events` n'est jamais exposé en écriture publique.

---

## 2. Routes HTTP

Base URL : `https://<domaine>`. Format de réponse : JSON UTF-8.
Auth des routes privées : cookie de session Supabase (`sb-access-token`) **ou**
`Authorization: Bearer <jwt>`. Sans auth valide → `401 UNAUTHORIZED`.

### 2.1 Format d'erreur uniforme

```json
{ "error": { "code": "QUOTA_MONITORS_EXCEEDED", "message": "Plan free limité à 3 monitors.", "details": { "max": 3 } } }
```

Codes HTTP utilisés : `200`, `201`, `204`, `400`, `401`, `403`, `404`, `409`, `413`, `422`,
`429`, `500`. Toute réponse `4xx` porte un `error.code` machine-lisible.

| `error.code`                  | HTTP | Cause |
|-------------------------------|------|-------|
| `UNAUTHORIZED`                | 401  | JWT absent/invalide/expiré |
| `FORBIDDEN`                   | 403  | Monitor appartenant à un autre user |
| `NOT_FOUND`                   | 404  | Ressource inexistante |
| `VALIDATION_ERROR`            | 422  | Payload invalide (champ + raison dans `details`) |
| `QUOTA_MONITORS_EXCEEDED`     | 403  | `max_monitors` atteint |
| `QUOTA_INTERVAL_TOO_LOW`      | 422  | `interval_sec < min_interval_sec` du plan |
| `SLUG_CONFLICT`               | 409  | `(user_id, slug)` déjà utilisé |
| `PING_TOKEN_INVALID`          | 404  | Token inconnu, monitor supprimé ou `kind='http'` |
| `MONITOR_PAUSED`              | 409  | Ping reçu sur monitor en pause (accepté en 200 ? non — cf. §2.5) |
| `RATE_LIMITED`                | 429  | Trop de requêtes (cf. §2.6) |
| `INTERNAL_ERROR`              | 500  | Erreur serveur |

### 2.2 `GET /api/monitors` — liste

- **Auth** : requise.
- **Query** : `?state=UP|LATE|DOWN|PENDING`, `?paused=true|false`, `?limit=1..100` (défaut 50),
  `?cursor=<id>` (pagination keyset sur `created_at desc, id desc`).
- **200** :
```json
{
  "data": [
    {
      "id": "8f1c…", "name": "API prod", "slug": "api-prod", "kind": "ping",
      "ping_url": "https://hb.example.com/api/ping/tk_3f9a…",
      "interval_sec": 300, "grace_sec": 60,
      "state": "UP", "state_changed_at": "2025-01-01T10:00:00Z",
      "last_ping_at": "2025-01-01T09:58:12Z", "last_latency_ms": 142,
      "next_due_at": "2025-01-01T10:03:12Z",
      "paused": false, "open_incident_id": null
    }
  ],
  "next_cursor": null
}
```
- **Erreurs** : `401`.
- `ping_url` est renvoyée **uniquement** au propriétaire authentifié, jamais dans une réponse publique.

### 2.3 `POST /api/monitors` — création

- **Auth** : requise.
- **Payload** :
```json
{
  "name": "API prod",              // requis, 1..100
  "slug": "api-prod",              // optionnel, sinon dérivé du name (slugifié)
  "kind": "ping",                  // "ping" | "http", défaut "ping"
  "target_url": null,              // requis si kind="http", interdit si kind="ping"
  "expected_status": 200,          // optionnel, défaut 200
  "http_method": "GET",            // optionnel, défaut GET
  "interval_sec": 300,             // requis, [30..86400] et >= min plan
  "grace_sec": 60                  // optionnel, [0..3600], défaut 60
}
```
- **201** : objet monitor complet + `ping_url` (si `kind='ping'`).
- **Erreurs** : `401`, `422 VALIDATION_ERROR`, `422 QUOTA_INTERVAL_TOO_LOW`,
  `403 QUOTA_MONITORS_EXCEEDED`, `409 SLUG_CONFLICT`.
- **Effets** : `state='PENDING'`, `next_due_at=null` — le premier ping/battement démarre la vie du
  monitor (cf. §3). `ping_token` généré par le serveur (`tk_` + 32 hex), non modifiable par le client.

### 2.4 `GET /api/monitors/:id` — détail

- **Auth** : requise, propriétaire uniquement.
- **200** : objet monitor + `stats_24h` :
```json
{ "…monitor…": "…", "stats_24h": { "pings": 288, "uptime_pct": 99.65, "avg_latency_ms": 138, "incidents": 1 } }
```
- **Erreurs** : `401`, `404 NOT_FOUND`, `403 FORBIDDEN`.

### 2.5 `PATCH /api/monitors/:id` — mise à jour

- **Auth** : requise, propriétaire.
- **Payload** : sous-ensemble de `{name, slug, interval_sec, grace_sec, expected_status,
  http_method, target_url, paused}`. Champs inconnus → `422`.
- **200** : objet monitor à jour.
- **Erreurs** : `401`, `403`, `404`, `422 VALIDATION_ERROR`, `422 QUOTA_INTERVAL_TOO_LOW`,
  `409 SLUG_CONFLICT`.
- **Effets** : `interval_sec` modifié ⇒ `next_due_at` recalculé depuis `last_ping_at` (ou
  immédiatement si le monitor était `LATE`/`DOWN`). `paused=true` ⇒ aucun incident ouvert, évaluation
  cron ignorée ; `paused=false` ⇒ réévaluation au prochain tick.

### 2.6 `DELETE /api/monitors/:id` — suppression

- **Auth** : requise, propriétaire.
- **204** : corps vide.
- **Erreurs** : `401`, `403`, `404`.
- **Effets** : cascade sur `ping_events` et `incidents` (FK `on delete cascade`). Un incident
  ouvert est clôturé avant suppression (aucune notification envoyée).

### 2.7 `POST /api/monitors/:id/ping-url/rotate` — rotation du token

- **Auth** : requise, propriétaire ; `kind='ping'` uniquement.
- **200** : `{ "ping_url": "https://hb.example.com/api/ping/tk_<nouveau>" }`.
- **Erreurs** : `401`, `403`, `404`, `409` si `kind='http'` (code `VALIDATION_ERROR`).
- L'ancien token est immédiatement invalide (`404 PING_TOKEN_INVALID`).

### 2.8 `POST /api/ping/:token` — endpoint public de heartbeat

**Route publique, non authentifiée, sans cookie.** C'est le point d'entrée appelé par les clients
(cron externe, CI, script). Idempotent et bon marché.

- **Path** : `:token` = `ping_token` du monitor (`tk_` + 32 hex).
- **Méthodes** : `GET` et `POST` acceptées (GET pour les services qui ne savent faire que du GET,
  ex. cron-job.org ; le POST est la forme canonique).
- **Body** : libre et ignoré ; `Content-Type` non requis. Taille max : **4 Ko** (au-delà → `413`).
- **Query** : `?status=start|fail|ok` (défaut `ok`). `start` = signal de début de job (n'affecte
  pas l'état, enregistré avec `meta.phase='start'`), `fail` = échec explicite ⇒ transition vers
  `DOWN` immédiate, `ok` = succès ⇒ `UP`.
- **200** :
```json
{ "ok": true, "monitor_state": "UP", "next_due_at": "2025-01-01T10:03:12Z" }
```
- **Erreurs** :
  - `404 PING_TOKEN_INVALID` — token inconnu/supprimé/non `ping` (réponse volontairement identique
    pour ne pas révéler l'existence d'un token).
  - `409 MONITOR_PAUSED` — monitor en pause ; le ping n'est **pas** enregistré, le monitor reste
    inchangé. (Le client peut traiter ce code comme non bloquant.)
  - `413 PAYLOAD_TOO_LARGE`.
  - `429 RATE_LIMITED` — plus de 60 pings/minute pour un même token.
  - `5xx` → réessayer avec backoff ; le ping peut être rejoué sans effet de bord (idempotence de
    l'état : un `ok` sur un monitor `UP` rafraîchit `last_ping_at` et `next_due_at` uniquement).
- **Effets serveur** (service role, transaction unique) :
  1. `select … from monitors where ping_token = :token and kind = 'ping' for update`.
  2. Si `paused` → `409`, rollback.
  3. Insert `ping_events (source='ping', ok, state_after)`.
  4. Mise à jour : `last_ping_at = now()`, `next_due_at = now() + interval_sec`, `state='UP'`
     (ou `DOWN` si `?status=fail`), `consecutive_failures` remis à 0.
  5. Si un incident `down` est ouvert et que l'état repasse `UP` → `resolved_at = now()` (cf. §3.6).
  6. `state_changed_at` mis à jour **uniquement** si l'état change réellement.

### 2.9 `POST /api/billing/webhook` — webhook Stripe

- **Route publique**, mais **signée** : en-tête `Stripe-Signature` vérifié avec
  `STRIPE_WEBHOOK_SECRET` (HMAC SHA-256 + fenêtre de tolérance 300 s). Aucune autre auth.
- **Body** : événement Stripe brut (JSON). Taille max 64 Ko.
- **Événements traités** :
  | Événement | Effet |
  |---|---|
  | `checkout.session.completed` | lie `stripe_customer_id` et `stripe_subscription_id`, statut `active` |
  | `customer.subscription.created` | `plan='pro'`, `subscription_status` = statut Stripe |
  | `customer.subscription.updated` | met à jour statut, `current_period_end`, recalcul des quotas (§4.3) |
  | `customer.subscription.deleted` | `plan='free'`, statut `canceled`, quotas Free |
  | `invoice.payment_failed` | statut `past_due` (accès Pro conservé jusqu'à `current_period_end`) |
  | `invoice.paid` | statut `active`, `current_period_end` rafraîchi |
- **200** : `{ "received": true, "handled": true }` — toujours 200 pour un événement connu déjà
  traité (idempotence via table `billing_events(event_id unique)`, ou par `stripe_event_id` en
  `upsert`). Stripe doit cesser de réessayer.
- **Erreurs** :
  - `400 INVALID_SIGNATURE` — signature absente/incorrecte/expirée.
  - `404` — customer inconnu : **200** quand même (`{ "received": true, "handled": false }`) pour
    éviter une boucle de retry Stripe, mais log d'alerte.
  - `413`, `500` (retry Stripe attendu).
- Aucun accès client (navigateur) à cette route : elle ne fait pas partie du bundle Astro exposé,
  elle est servie par la fonction edge/worker.

### 2.10 Autres routes (rappel de périmètre)

- `POST /api/auth/*` : délégué à Supabase Auth (pas de contrat local).
- `GET /api/health` : `200 { "ok": true, "version": "1.0.0" }` — pas d'auth, pas de données sensibles.

---

## 3. Machine à états

### 3.1 États

| État | Signification | `next_due_at` |
|---|---|---|
| `PENDING` | Monitor créé, jamais encore vu vivant. Aucun incident possible. | `null` |
| `UP` | Dernier signal reçu dans les délais. | `last_ping_at + interval_sec` |
| `LATE` | Échéance + `grace_sec` dépassée, mais aucune transition `DOWN` encore décidée. | inchangé |
| `DOWN` | Panne confirmée : timeout de la fenêtre de grâce dépassé, ou `?status=fail`. | inchangé |

`LATE` est un état **visible mais non notifié** (pas d'incident), servant de zone tampon pour
absorber la gigue (cold start, cron décalé). `DOWN` est le seul état qui ouvre un incident de type
`down`.

### 3.2 Transitions

```
                 ping ok / probe 2xx
        ┌──────────────────────────────────────┐
        │                                      ▼
    ┌────────┐   ping ok / probe 2xx      ┌─────────┐
    │PENDING │ ─────────────────────────► │   UP    │
    └────────┘                            └────┬────┘
                                             │ now() > next_due_at + grace_sec
                                             ▼
                                        ┌─────────┐
                                        │  LATE   │  (aucun incident)
                                        └────┬────┘
                                             │ now() > next_due_at + grace_sec + LATE_EXTRA_SEC
                                             ▼
    ┌────────┐   ping ok / probe 2xx     ┌─────────┐
    │  UP    │ ◄─────────────────────────│  DOWN   │
    └────────┘      (résolution)         └─────────┘
```

Table de transition (source → cible, déclencheur, effets) :

| # | Depuis | Vers | Déclencheur | Effets |
|---|--------|------|-------------|--------|
| T1 | `PENDING` | `UP` | premier ping `ok` ou probe 2xx | `last_ping_at`, `next_due_at` fixés, `state_changed_at = now()`, **aucun** incident |
| T2 | `UP` | `LATE` | `now() > next_due_at + grace_sec` (cron) | `state_changed_at`, pas d'incident, pas de notif |
| T3 | `LATE` | `DOWN` | `now() > next_due_at + grace_sec + LATE_EXTRA_SEC` (cron) | ouverture incident `down` (si aucun ouvert), `consecutive_failures += 1`, notification si anti-spam OK |
| T4 | `UP` | `DOWN` | `now() > next_due_at + grace_sec + LATE_EXTRA_SEC` (cron, si le tick a sauté `LATE`) **ou** ping `?status=fail` | idem T3 |
| T5 | `DOWN` | `UP` | ping `ok` / probe 2xx | résolution de l'incident ouvert (`resolved_at`), `consecutive_failures = 0`, notif de recovery |
| T6 | `LATE` | `UP` | ping `ok` / probe 2xx | simple retour à la normale, **aucune** notif (jamais eu d'incident) |
| T7 | `DOWN` | `DOWN` | nouveau ping `fail` / probe en échec | `ping_events` only, ** aucune** nouvelle notif, incident inchangé |
| T8 | * | * | `paused = true` | évaluation cron suspendue ; état **gelé**, incident ouvert maintenu tel quel, pas de notif |
| T9 | `PENDING` | * | aucun ping + `now() > created_at + max(2*interval_sec, 900s)` | reste `PENDING` (jamais de faux positif sur un monitor jamais configuré) |

Constantes :

- `LATE_EXTRA_SEC = max(60, grace_sec)` — marge entre `LATE` et `DOWN`.
- Fenêtre `LATE` totale = `grace_sec + LATE_EXTRA_SEC`.

### 3.3 Moteur de décision (cron worker)

Pseudo-code de référence, exécuté toutes les minutes :

```
rows = select * from monitors
       where paused = false
         and state in ('UP','LATE')
         and next_due_at is not null
         and next_due_at + grace_sec*interval'1s' + late_extra <= now()
       for update skip locked
       limit 500

for m in rows:
    if m.state == 'UP':
        if now() < m.next_due_at + grace_sec:  continue          # rien à faire
        set_state(m, 'LATE')                                      # T2
    if m.state == 'LATE':
        if now() >= m.next_due_at + grace_sec + late_extra:
            open_incident_if_absent(m, cause='no_ping')            # T3
            set_state(m, 'DOWN')
```

`for update skip locked` garantit qu'un ping concurrent (transaction de §2.8) et un tick du cron ne
se marchent pas dessus : le cron voit toujours un `next_due_at` cohérent.

### 3.4 Évaluation des monitors `http`

Le worker, à `next_due_at`, exécute la requête (`http_method`, `target_url`, timeout 10 s,
`redirect: follow` max 3, pas de cookies) :

- code == `expected_status` (ou dans une éventuelle future liste) ⇒ équivalent ping `ok` (T1/T5/T6).
- code ≠ `expected_status`, timeout, DNS error, TLS error ⇒ enregistre un `ping_events`
  `ok=false`, `latency_ms`, `meta.reason`, puis applique **une seule fois** `T4` (ouverture
  d'incident immédiate, pas de passage par `LATE`).

Un monitor `http` planifie son prochain probe à `now() + interval_sec` après chaque tentative,
qu'elle réussisse ou non, afin de tenir la cadence sans dérive.

### 3.5 Anti-spam (règles non négociables)

1. **Un seul incident `down` ouvert par monitor** — garanti par `incidents_one_open_down_per_monitor`
   (index unique partiel) **et** par `open_incident_id` sur `monitors`. Toute tentative de
   double ouverture est une erreur `unique_violation` rattrapée et ignorée (no-op).
2. **Une seule notification par incident** — `incidents.notified_at is not null` ⇒ ne pas notifier.
   La notification est envoyée **après** le commit de l'ouverture d'incident, via une file
   (`meta.notify_pending` / table `notifications` en Phase 2) : un échec d'envoi ne bloque jamais
   l'état.
3. **Une seule notification de recovery par incident** — émise à la transition `DOWN → UP`
   (T5), une seule fois, avec `duration_sec` calculé. Pas de notif à `LATE → UP` (T6).
4. **Pas de notif pour `PENDING`, `LATE`, `paused`** — jamais.
5. **Cooldown de notification par monitor** : `monitors.last_notified_at` + `NOTIFY_COOLDOWN_SEC`
   (défaut **300 s**) ; toute notification (panne ou recovery) plus rapprochée est reportée, pas
   annulée : l'état prime, la notif suit.
6. **Flapping** : si un monitor alterne `UP`/`DOWN` plus de **5 fois en 24 h**, les notifications de
   recovery sont agrégées en un digest (marqué `digest=true`) ; les ouvertures d'incident restent
   individuelles.
7. **Idempotence** : un même `ping_events` ne peut jamais produire deux transitions ; les transitions
   sont calculées à partir de l'état lu en base, sous verrou de ligne.
8. **Ping en pause** : `409 MONITOR_PAUSED`, aucun événement, aucune notif, état inchangé.

### 3.6 Résolution d'incident

`resolved_at = now()` est posé **dans la même transaction** que la transition `DOWN → UP`, sur
l'incident pointé par `monitors.open_incident_id`, puis `open_incident_id = null`,
`consecutive_failures = 0`. `duration_sec` est calculé par colonne générée (pas de calcul applicatif,
pas de valeur négative possible).

---

## 4. Quotas freemium

### 4.1 Table de référence

| Ressource | **Free** | **Pro** |
|---|---|---|
| Nombre de monitors (actifs + en pause) | **3** | **50** |
| Intervalle minimum | **300 s** (5 min) | **30 s** |
| Intervalle maximum | 86400 s | 86400 s |
| `grace_sec` max | 3600 s | 3600 s |
| Rétention `ping_events` | 30 jours | 90 jours |
| Fréquence d'appel `POST /api/ping/:token` | 60/min/token | 120/min/token |
| Checks `http` par mois | 10 000 | 500 000 |
| Historique d'incidents | 90 jours | 365 jours |
| Alertes e-mail | ✅ | ✅ |
| Canaux additionnels (webhook/Slack) | ❌ | ✅ (Phase 2) |
| Digest anti-flapping | ✅ | ✅ |

### 4.2 Application (3 couches, toutes obligatoires)

1. **UI** (`src/components`) : formulaire de création bloqué (champ `interval_sec` masqué aux
   valeurs < 300 en Free, bouton "Créer" désactivé + CTA upgrade au-delà de 3 monitors). L'UI
   affiche le quota courant : `2 / 3 monitors`.
2. **API** (`POST`/`PATCH /api/monitors`) : appelle
   `select public.assert_monitor_quota(user_id, monitor_id, interval_sec)` **avant** l'écriture ;
   traduit `QUOTA_MONITORS_EXCEEDED` → `403`, `QUOTA_INTERVAL_TOO_LOW` → `422`.
3. **SQL** : `assert_monitor_quota()` (SECURITY DEFINER, cf. §1.5), appelée par l'API ; le worker
   n'écrit jamais de monitor, il ne peut donc pas contourner le quota. Le CHECK SQL sur
   `interval_sec` (`>= 30`) reste le plancher absolu.

### 4.3 Plan effectif

```
plan_effectif = 'pro'  si users_profiles.plan = 'pro'
                 et subscription_status in ('active','trialing')
              = 'free' sinon   (past_due, canceled, unpaid, inactive)
```

`past_due` : accès Pro **maintenu jusqu'à `current_period_end`**, puis bascule Free automatique au
tick cron suivant (`now() > current_period_end and subscription_status = 'past_due'` ⇒ `plan='free'`,
`subscription_status='canceled'`, `max_monitors=3`, `min_interval_sec=300`).

### 4.4 Rétrogradation (Pro → Free)

- Aucun monitor n'est supprimé automatiquement.
- Si le compte dépasse 3 monitors : les monitors **les plus récents au-delà du 3e** sont
  `paused = true` automatiquement (le plus ancien par `created_at` est prioritaire) et marqués
  `needs_review` dans les `details`/flags UI ; les 3 premiers restent évalués normalement.
- Si un monitor existant a `interval_sec < 300` : il est **conservé tel quel** (le CHECK SQL ne le
  refuse pas), mais l'UI affiche `interval_too_low_for_plan` et toute modification ultérieure du
  monitor devra passer à `>= 300`, sous peine de `422 QUOTA_INTERVAL_TOO_LOW`.

### 4.5 Passage Free → Pro

Immédiat à la réception de `customer.subscription.updated` avec statut `active` : `max_monitors`
passe à 50, `min_interval_sec` à 30. Les monitors automatiquement mis en pause lors d'une
rétrogradation ne sont **pas** réactivés automatiquement (choix explicite de l'utilisateur).

### 4.6 Codes d'erreur quota (rappel)

| Code | HTTP | Message type |
|---|---|---|
| `QUOTA_MONITORS_EXCEEDED` | 403 | `Plan free limité à 3 monitors (3/3 utilisés).` |
| `QUOTA_INTERVAL_TOO_LOW` | 422 | `Plan free : intervalle minimum 300 s (reçu 60 s).` |

---

## 5. Invariants vérifiés par les tests (`tests/`)

1. `PENDING` ne produit **jamais** d'incident, même après une longue absence.
2. `UP → LATE → DOWN` respecte exactement `grace_sec + LATE_EXTRA_SEC`.
3. Deux ticks cron concurrents n'ouvrent qu'**un** incident (index unique partiel).
4. Un ping `ok` pendant `DOWN` résout l'incident, remet `consecutive_failures = 0`, émet **une**
   notif de recovery.
5. Un ping `fail` répété ne crée pas de nouvel incident et ne renotifie pas.
6. 4e monitor en Free ⇒ `403 QUOTA_MONITORS_EXCEEDED` ; `interval_sec=60` en Free ⇒
   `422 QUOTA_INTERVAL_TOO_LOW`.
7. `PATCH` d'un monitor d'autrui ⇒ `403` (RLS + contrôle applicatif).
8. `POST /api/ping/:token` sur monitor `paused` ⇒ `409`, aucune ligne `ping_events`.
9. Webhook Stripe rejoué deux fois ⇒ même état final, `200` les deux fois.
10. `ping_events` non insérables avec la clé `anon` (RLS).

---

## Journal des divergences (implémentation v1.0.0)

> Ces écarts ont été actés pendant l’implémentation, conformément à la règle de
> gouvernance du document. Aucun ne change le comportement fonctionnel attendu
> côté client ; ils corrigent des incohérences internes ou précisent des points
> laissés ouverts.

### D1 — Worker Node autonome au lieu de Cloudflare Worker

**Sections :** §0, arborescence.
**Décision :** le worker est un process Node/TypeScript (`worker/`) à cycle de 30 s
(`WORKER_INTERVAL_MS`), avec `pg` et verrous `FOR UPDATE SKIP LOCKED`, conformément
à l’exigence produit. La pile « Cloudflare Worker » citée en §0 est remplacée par
« worker Node autonome » ; le reste du contrat (SQL, HTTP, états) est inchangé.

### D2 — Filtre SQL du tick cron (§3.3)

**Problème :** le pseudo-code sélectionnait les lignes avec
`next_due_at + grace_sec + late_extra <= now()`, puis tentait `UP → LATE` si
`now() >= due + grace`. Une ligne ne pouvait donc jamais être sélectionnée dans la
fenêtre `LATE` : T2 était inatteignable et `LATE` n’existait que théoriquement,
en contradiction avec §3.2 et l’invariant 2 de §5.
**Décision :** la requête sélectionne dès `next_due_at + grace_sec <= now()` ;
`evaluateCronTransition()` applique ensuite T2 (`LATE`) ou T3/T4 (`DOWN`) selon
`grace_sec + LATE_EXTRA_SEC`. Le comportement observable (seuils exacts) est celui
de §3.2/§5 ; seul le filtre d’optimisation est corrigé.

### D3 — `past_due` dans la période et quota guard (§4.3 / §1.5)

**Problème :** `assert_monitor_quota()` fournie en §1.5 ne considérait comme Pro que
`active`/`trialing`, alors que §4.3 impose de maintenir l’accès Pro d’un compte
`past_due` jusqu’à `current_period_end`.
**Décision :** la fonction traite `past_due` avec `current_period_end > now()` comme
Pro (mêmes quotas 50 / 30 s). Le worker conserve la rétrogradation automatique à
l’échéance.

### D4 — Insertion `monitors` réservée au service role

**Sections :** §1.6, §4.2.
**Décision :** le privilège `INSERT` sur `public.monitors` est révoqué pour
`authenticated` (la policy RLS d’insertion est conservée à titre documentaire).
Toutes les créations passent par l’API service role, qui appelle obligatoirement
`assert_monitor_quota()`. Sans cela, un client pouvait insérer directement via
PostgREST et contourner la couche 3 des quotas.

### D5 — Amorçage des monitors `http`

**Sections :** §2.3, §3.4, T9.
**Décision :** la création reste `state='PENDING'`, `next_due_at=null` (contrat).
Au premier tick, le worker initialise `next_due_at = now()` pour les monitors
`http` en `PENDING` non pauses, afin que §3.4 (probe à `next_due_at`) puisse
s’exécuter. Un monitor `ping` reste `PENDING` indéfiniment sans ping (T9).

### D6 — Extensions de schéma (migration 002)

Ajouts nécessaires à l’anti-spam, au billing idempotent et à l’UI :

- `billing_events(event_id pk, event_type, user_id, payload, received_at)` — idempotence Stripe (§2.9) ;
- `notification_channels` — canaux Telegram/webhook par utilisateur ;
- `notifications` — outbox persistante (retry/backoff), statuts `pending/sending/sent/failed/skipped` ;
- `incidents.recovery_notified_at` — garantit une seule notification de recovery (§3.5.3) ;
- `monitors.needs_review`, `needs_review_reason` — marquage de rétrogradation (§4.4) ;
- `purge_old_data()` — purge quotidienne (§1.5) ;
- publication Realtime conditionnelle (no-op si absente).

### D7 — Rate limiting du ping

**Section :** §2.8, §4.1.
**Décision :** limiteur en mémoire par process (fenêtre glissante 60 s), 60 req/min
en Free et 120 en Pro, résolu après lecture du plan du token. Une limite exacte
multi-instances nécessitera un stockage partagé (Redis) en Phase 2 ; le
comportement mono-instance est conforme.

### D8 — Canaux de notification

Le contrat mentionne « canaux additionnels (webhook/Slack) : Pro » (§4.1).
**Décision :** les webhooks sortants sont réservés au plan Pro (refus
`403 PLAN_REQUIRED` côté API) ; Telegram est accessible à tous les plans ; l’e-mail
est activé par défaut (`notify_email`) et dépend de la configuration Resend.

### D9 — Détails d’implémentation non spécifiés

- Probe HTTP : timeout 10 s, 3 redirections max, refus des cibles privées (SSRF)
  sauf `ALLOW_PRIVATE_TARGETS=true`.
- Webhooks sortants : `X-Heartbeat-Signature: t=<unix>,v1=<hmac>` (même schéma que Stripe).
- `LATE_EXTRA_SEC` appliqué uniformément, y compris pour les monitors `http` (qui
  sautent `LATE` sur échec, conformément à §3.4).
- `last_ping_at` d’un monitor `http` n’est mis à jour que sur probe réussi ; les
  échecs alimentent `ping_events`, `last_status_code` et `last_latency_ms`.
