/** Formatage français des dates/durées (SSR). */

export function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date) + ' UTC';
}

export function formatRelative(value: string | Date | null | undefined, now: Date = new Date()): string {
  const date = toDate(value);
  if (!date) return '—';
  const deltaSec = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(deltaSec);
  const suffix = deltaSec >= 0 ? 'dans' : 'il y a';

  if (abs < 10) return deltaSec >= 0 ? 'maintenant' : 'à l’instant';
  if (abs < 60) return `${suffix} ${abs} s`;
  if (abs < 3600) return `${suffix} ${Math.round(abs / 60)} min`;
  if (abs < 86_400) return `${suffix} ${Math.round(abs / 3600)} h`;
  return `${suffix} ${Math.round(abs / 86_400)} j`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  if (total < 86_400) return `${Math.floor(total / 3600)} h ${Math.floor((total % 3600) / 60)} min`;
  return `${Math.floor(total / 86_400)} j ${Math.floor((total % 86_400) / 3600)} h`;
}

export function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

export const STATE_LABELS: Record<string, string> = {
  PENDING: 'En attente',
  UP: 'En ligne',
  LATE: 'En retard',
  DOWN: 'Hors ligne',
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

export function stateTone(state: string, paused = false): 'ok' | 'warn' | 'down' | 'idle' {
  if (paused) return 'idle';
  if (state === 'UP') return 'ok';
  if (state === 'LATE') return 'warn';
  if (state === 'DOWN') return 'down';
  return 'idle';
}
