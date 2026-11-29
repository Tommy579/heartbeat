/** DTO exposés par l'API (camel/snake du contrat) et helpers de conversion. */
import type { MonitorRow, ProfileRow, NotificationChannelRow } from '../../shared/types';
import type { Plan } from '../../shared/plan';
import { effectivePlan } from '../../shared/plan';

export interface MonitorDto {
  id: string;
  name: string;
  slug: string;
  kind: 'ping' | 'http';
  ping_url: string | null;
  target_url: string | null;
  expected_status: number;
  http_method: string;
  interval_sec: number;
  grace_sec: number;
  state: string;
  state_changed_at: string | null;
  last_ping_at: string | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  next_due_at: string | null;
  paused: boolean;
  open_incident_id: string | null;
  consecutive_failures: number;
  needs_review: boolean;
  needs_review_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function pingUrl(token: string | null, siteUrl: string): string | null {
  if (!token) return null;
  return `${siteUrl.replace(/\/$/, '')}/api/ping/${token}`;
}

export function toMonitorDto(row: MonitorRow, siteUrl: string): MonitorDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    kind: row.kind,
    ping_url: row.kind === 'ping' ? pingUrl(row.ping_token, siteUrl) : null,
    target_url: row.target_url,
    expected_status: row.expected_status,
    http_method: row.http_method,
    interval_sec: row.interval_sec,
    grace_sec: row.grace_sec,
    state: row.state,
    state_changed_at: toIso(row.state_changed_at),
    last_ping_at: toIso(row.last_ping_at),
    last_status_code: row.last_status_code,
    last_latency_ms: row.last_latency_ms,
    next_due_at: toIso(row.next_due_at),
    paused: row.paused,
    open_incident_id: row.open_incident_id,
    consecutive_failures: row.consecutive_failures,
    needs_review: row.needs_review,
    needs_review_reason: row.needs_review_reason,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export interface MonitorStats {
  pings: number;
  uptime_pct: number | null;
  avg_latency_ms: number | null;
  incidents: number;
}

export interface ProfileDto {
  id: string;
  email: string;
  display_name: string | null;
  plan: Plan;
  stored_plan: string;
  subscription_status: string;
  current_period_end: string | null;
  max_monitors: number;
  min_interval_sec: number;
  timezone: string;
  notify_email: boolean;
}

export function toProfileDto(row: ProfileRow): ProfileDto {
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    plan: effectivePlan(row),
    stored_plan: row.plan,
    subscription_status: row.subscription_status,
    current_period_end: toIso(row.current_period_end),
    max_monitors: row.max_monitors,
    min_interval_sec: row.min_interval_sec,
    timezone: row.timezone,
    notify_email: row.notify_email,
  };
}

export interface ChannelDto {
  id: string;
  kind: 'telegram' | 'webhook';
  label: string | null;
  chat_id: string | null;
  url: string | null;
  has_secret: boolean;
  enabled: boolean;
  created_at: string | null;
}

export function toChannelDto(row: NotificationChannelRow): ChannelDto {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    chat_id: row.kind === 'telegram' ? (row.config.chat_id ?? null) : null,
    url: row.kind === 'webhook' ? (row.config.url ?? null) : null,
    has_secret: Boolean(row.config.secret),
    enabled: row.enabled,
    created_at: toIso(row.created_at),
  };
}
