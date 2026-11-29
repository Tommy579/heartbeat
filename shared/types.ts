/** Types de lignes DB partagés (les timestamptz sont normalisés en ISO par les adaptateurs). */

import type { MonitorState } from './state-machine';

export type Timestamp = string | Date;

export interface ProfileRow {
  id: string;
  email: string;
  display_name: string | null;
  plan: 'free' | 'pro';
  max_monitors: number;
  min_interval_sec: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string;
  current_period_end: Timestamp | null;
  timezone: string;
  notify_email: boolean;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MonitorRow {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  kind: 'ping' | 'http';
  ping_token: string | null;
  target_url: string | null;
  expected_status: number;
  http_method: 'GET' | 'HEAD' | 'POST';
  interval_sec: number;
  grace_sec: number;
  state: MonitorState;
  state_changed_at: Timestamp;
  last_ping_at: Timestamp | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  next_due_at: Timestamp | null;
  paused: boolean;
  open_incident_id: string | null;
  consecutive_failures: number;
  last_notified_at: Timestamp | null;
  needs_review: boolean;
  needs_review_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface IncidentRow {
  id: string;
  monitor_id: string;
  user_id: string;
  kind: 'down' | 'late';
  started_at: Timestamp;
  resolved_at: Timestamp | null;
  duration_sec: number | null;
  cause: string | null;
  details: Record<string, unknown>;
  notified_at: Timestamp | null;
  recovery_notified_at: Timestamp | null;
  created_at: Timestamp;
}

export interface PingEventRow {
  id: number;
  monitor_id: string;
  received_at: Timestamp;
  source: 'ping' | 'http_probe';
  status_code: number | null;
  latency_ms: number | null;
  ok: boolean;
  state_after: MonitorState;
  ip: string | null;
  user_agent: string | null;
  meta: Record<string, unknown>;
}

export interface NotificationChannelRow {
  id: string;
  user_id: string;
  kind: 'telegram' | 'webhook';
  label: string | null;
  config: { chat_id?: string; url?: string; secret?: string };
  enabled: boolean;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type NotificationKind = 'down' | 'recovery' | 'digest';
export type NotificationStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';

export interface NotificationRow {
  id: string;
  user_id: string;
  monitor_id: string | null;
  incident_id: string | null;
  channel_id: string | null;
  kind: NotificationKind;
  payload: Record<string, unknown>;
  status: NotificationStatus;
  attempts: number;
  next_attempt_at: Timestamp;
  last_error: string | null;
  sent_at: Timestamp | null;
  claimed_at: Timestamp | null;
  created_at: Timestamp;
}

/** Charge utile interne d'une notification (stockée dans `notifications.payload`). */
export interface NotificationPayload {
  monitor: {
    id: string;
    name: string;
    slug: string;
    state: MonitorState;
    kind: 'ping' | 'http';
    interval_sec: number;
  };
  incident?: {
    id: string;
    started_at: string;
    resolved_at?: string | null;
    duration_sec?: number | null;
    cause?: string | null;
  };
  digest?: boolean;
  incidents_24h?: number;
  at: string;
}
