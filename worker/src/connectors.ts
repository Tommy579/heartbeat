/** Connecteurs de notification : Telegram, webhook HTTP signé, e-mail (Resend). */
import type { NotificationPayload } from '../../shared/types';
import {
  buildWebhookPayload,
  renderEmailSubject,
  renderPlainMessage,
  renderTelegramMessage,
} from '../../shared/messages';
import { signWebhookPayload } from '../../shared/stripe';
import {
  BlockedTargetError,
  createPinnedLookup,
  resolvePublicTarget,
  type PinnedLookup,
} from '../../shared/ssrf';
import type { WorkerConfig } from './config';
import type { NotificationJob } from './repo';

export interface DeliveryResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
  retryAfterSec?: number;
}

export interface ConnectorRegistry {
  deliver(job: NotificationJob, now: Date): Promise<DeliveryResult>;
}

const DELIVERY_TIMEOUT_MS = 10_000;

interface MessageContext {
  kind: NotificationJob['kind'];
  payload: NotificationPayload;
  siteUrl: string;
}

function messageContext(job: NotificationJob, siteUrl: string): MessageContext | null {
  const payload = job.payload as unknown as NotificationPayload;
  if (!payload || typeof payload !== 'object' || !payload.monitor?.name) return null;
  return { kind: job.kind, payload, siteUrl };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * `fetch` dont la connexion TCP est épinglée sur les adresses déjà validées
 * (anti DNS-rebinding). `null` si `undici` est indisponible.
 */
async function pinnedFetch(addresses: readonly string[]): Promise<typeof fetch | null> {
  try {
    const undici = (await import('undici')) as unknown as {
      Agent: new (options: unknown) => unknown;
      fetch: typeof fetch;
    };
    const dispatcher = new undici.Agent({
      connect: { lookup: createPinnedLookup(addresses) as PinnedLookup },
    });
    return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      undici.fetch(input, { ...(init ?? {}), dispatcher } as RequestInit)) as typeof fetch;
  } catch {
    return null;
  }
}

export class HttpConnectors implements ConnectorRegistry {
  private readonly injectedFetch: typeof fetch | null;

  constructor(
    private readonly config: WorkerConfig,
    fetchImpl?: typeof fetch,
  ) {
    this.injectedFetch = fetchImpl ?? null;
  }

  async deliver(job: NotificationJob, now: Date): Promise<DeliveryResult> {
    if (job.channel_id !== null && job.channel_enabled === false) {
      return { ok: false, skipped: true, error: 'canal désactivé' };
    }
    if (job.channel_id !== null && job.channel_kind === null) {
      return { ok: false, skipped: true, error: 'canal supprimé' };
    }

    const context = messageContext(job, this.config.siteUrl);
    if (!context) return { ok: false, skipped: true, error: 'payload invalide' };

    if (job.channel_kind === 'telegram') return this.sendTelegram(job, context);
    if (job.channel_kind === 'webhook') return this.sendWebhook(job, context, now);
    return this.sendEmail(job, context);
  }

  private async sendTelegram(job: NotificationJob, context: MessageContext): Promise<DeliveryResult> {
    const token = this.config.telegramBotToken;
    if (!token) return { ok: false, skipped: true, error: 'TELEGRAM_BOT_TOKEN non configuré' };
    const chatId = job.channel_config?.chat_id;
    if (!chatId) return { ok: false, skipped: true, error: 'chat_id manquant' };

    try {
      const response = await (this.injectedFetch ?? fetch)(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: renderTelegramMessage(context),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      const body = (await response.json().catch(() => null)) as
        | { ok?: boolean; description?: string; parameters?: { retry_after?: number } }
        | null;
      if (response.ok && body?.ok) return { ok: true };
      return {
        ok: false,
        error: `telegram_http_${response.status}: ${body?.description ?? 'erreur inconnue'}`,
        ...(body?.parameters?.retry_after ? { retryAfterSec: body.parameters.retry_after } : {}),
      };
    } catch (error) {
      return { ok: false, error: `telegram: ${errorMessage(error)}` };
    }
  }

  private async sendWebhook(job: NotificationJob, context: MessageContext, now: Date): Promise<DeliveryResult> {
    const url = job.channel_config?.url;
    if (!url) return { ok: false, skipped: true, error: 'url manquante' };

    const allowPrivate = this.config.webhookAllowPrivate;
    let pinned: typeof fetch | null = null;
    try {
      const target = await resolvePublicTarget(url, { allowPrivate });
      // Épinglage DNS uniquement avec le `fetch` global : un `fetchImpl` injecté
      // (tests) doit rester maître de sa propre connexion.
      if (!this.injectedFetch) pinned = await pinnedFetch(target.addresses);
    } catch (error) {
      const reason = error instanceof BlockedTargetError ? error.message : 'URL invalide';
      return { ok: false, skipped: true, error: `webhook refusé: ${reason}` };
    }

    const body = JSON.stringify(buildWebhookPayload(context));
    const timestamp = Math.floor(now.getTime() / 1000);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'Heartbeat-Worker/1.0',
      'x-heartbeat-event': job.kind,
      'x-heartbeat-delivery': job.id,
    };
    const secret = job.channel_config?.secret;
    if (secret) headers['x-heartbeat-signature'] = `t=${timestamp},v1=${signWebhookPayload(secret, timestamp, body)}`;

    const fetchImpl = this.injectedFetch ?? pinned ?? fetch;
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body,
        // Une redirection sortante pourrait viser une cible interne : on la refuse.
        redirect: 'manual',
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.status >= 300 && response.status < 400) {
        return { ok: false, skipped: true, error: `webhook redirigé (${response.status}) refusé` };
      }
      if (response.ok) return { ok: true };
      return { ok: false, error: `webhook_http_${response.status}` };
    } catch (error) {
      return { ok: false, error: `webhook: ${errorMessage(error)}` };
    }
  }

  private async sendEmail(job: NotificationJob, context: MessageContext): Promise<DeliveryResult> {
    if (!this.config.resendApiKey || !this.config.notifyFromEmail) {
      return { ok: false, skipped: true, error: 'e-mail non configuré (RESEND_API_KEY)' };
    }
    if (!job.notify_email || !job.email) {
      return { ok: false, skipped: true, error: 'e-mail désactivé par l’utilisateur' };
    }

    try {
      const response = await (this.injectedFetch ?? fetch)('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.resendApiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.notifyFromEmail,
          to: [job.email],
          subject: renderEmailSubject(context),
          text: renderPlainMessage(context),
        }),
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return { ok: true };
      return { ok: false, error: `email_http_${response.status}` };
    } catch (error) {
      return { ok: false, error: `email: ${errorMessage(error)}` };
    }
  }
}
