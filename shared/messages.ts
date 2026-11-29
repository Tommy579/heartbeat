/** Rendu des messages humains (Telegram / e-mail). */
import type { NotificationKind, NotificationPayload } from './types';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  if (minutes < 60) return secs > 0 ? `${minutes} min ${secs} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) return remMinutes > 0 ? `${hours} h ${remMinutes} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} j ${remHours} h` : `${days} j`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

export interface MessageContext {
  kind: NotificationKind;
  payload: NotificationPayload;
  siteUrl?: string;
}

/** Message texte (e-mail, fallback webhook) — sans HTML. */
export function renderPlainMessage({ kind, payload, siteUrl }: MessageContext): string {
  const name = payload.monitor.name;
  const lines: string[] = [];

  if (kind === 'down') {
    lines.push(`🔴 ${name} est hors ligne`);
    lines.push('');
    lines.push(`Cause : ${payload.incident?.cause ?? 'inconnue'}`);
    if (payload.incident?.started_at) {
      lines.push(`Depuis : ${formatTimestamp(payload.incident.started_at)}`);
    }
    lines.push(`Intervalle : ${formatDuration(payload.monitor.interval_sec)}`);
  } else if (kind === 'recovery') {
    lines.push(`🟢 ${name} est de nouveau en ligne`);
    lines.push('');
    lines.push(`Durée de l'incident : ${formatDuration(payload.incident?.duration_sec ?? null)}`);
    if (payload.incident?.started_at) {
      lines.push(`Début : ${formatTimestamp(payload.incident.started_at)}`);
    }
  } else {
    lines.push(`🟠 ${name} : activité instable`);
    lines.push('');
    lines.push(`${payload.incidents_24h ?? '—'} incidents sur les dernières 24 h.`);
    lines.push('Les alertes de recovery sont regroupées pour éviter le spam.');
  }

  if (siteUrl) {
    lines.push('');
    lines.push(`Tableau de bord : ${siteUrl.replace(/\/$/, '')}/dashboard`);
  }
  return lines.join('\n');
}

/** Message HTML pour Telegram (parse_mode=HTML). */
export function renderTelegramMessage(context: MessageContext): string {
  const text = renderPlainMessage(context);
  const lines = text.split('\n');
  const title = lines.shift() ?? '';
  const body = lines.map((line) => escapeHtml(line)).join('\n');
  return `<b>${escapeHtml(title)}</b>\n${body}`;
}

/** Sujet d'e-mail. */
export function renderEmailSubject({ kind, payload }: MessageContext): string {
  const name = payload.monitor.name;
  if (kind === 'down') return `[Heartbeat] ${name} est hors ligne`;
  if (kind === 'recovery') return `[Heartbeat] ${name} est de nouveau en ligne`;
  return `[Heartbeat] ${name} : activité instable`;
}

export interface WebhookPayload {
  event: NotificationKind;
  sent_at: string;
  monitor: NotificationPayload['monitor'];
  incident?: NotificationPayload['incident'];
  digest?: boolean;
  incidents_24h?: number;
}

export function buildWebhookPayload({ kind, payload }: MessageContext): WebhookPayload {
  return {
    event: kind,
    sent_at: payload.at,
    monitor: payload.monitor,
    ...(payload.incident ? { incident: payload.incident } : {}),
    ...(payload.digest ? { digest: true, incidents_24h: payload.incidents_24h ?? 0 } : {}),
  };
}
