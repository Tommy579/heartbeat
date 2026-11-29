/** Validation des payloads HTTP (zod) — partagée API / tests. Cf. CONTRACTS §2. */
import { z } from 'zod';

export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
export const INTERVAL_MIN = 30;
export const INTERVAL_MAX = 86_400;
export const GRACE_MAX = 3_600;

export const monitorStates = ['PENDING', 'UP', 'LATE', 'DOWN'] as const;
export const monitorKinds = ['ping', 'http'] as const;
export const httpMethods = ['GET', 'HEAD', 'POST'] as const;

const httpUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), 'URL http(s) attendue')
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL invalide');

export const createMonitorSchema = z
  .object({
    name: z.string().trim().min(1, 'nom requis').max(100, '100 caractères maximum'),
    slug: z.string().trim().regex(SLUG_REGEX, 'slug invalide').optional(),
    kind: z.enum(monitorKinds).default('ping'),
    target_url: httpUrl.nullish(),
    expected_status: z.number().int().min(100).max(599).default(200),
    http_method: z.enum(httpMethods).default('GET'),
    interval_sec: z
      .number()
      .int()
      .min(INTERVAL_MIN, `intervalle minimum absolu ${INTERVAL_MIN} s`)
      .max(INTERVAL_MAX, `intervalle maximum ${INTERVAL_MAX} s`),
    grace_sec: z.number().int().min(0).max(GRACE_MAX).default(60),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'ping' && value.target_url) {
      ctx.addIssue({
        code: 'custom',
        path: ['target_url'],
        message: 'target_url interdit pour un monitor de type ping',
      });
    }
    if (value.kind === 'http' && !value.target_url) {
      ctx.addIssue({
        code: 'custom',
        path: ['target_url'],
        message: 'target_url requis pour un monitor de type http',
      });
    }
  });

export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;

export const updateMonitorSchema = z
  .object({
    name: z.string().trim().min(1, 'nom requis').max(100).optional(),
    slug: z.string().trim().regex(SLUG_REGEX, 'slug invalide').optional(),
    interval_sec: z.number().int().min(INTERVAL_MIN).max(INTERVAL_MAX).optional(),
    grace_sec: z.number().int().min(0).max(GRACE_MAX).optional(),
    expected_status: z.number().int().min(100).max(599).optional(),
    http_method: z.enum(httpMethods).optional(),
    target_url: httpUrl.nullish(),
    paused: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'aucun champ à mettre à jour');

export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;

export const listMonitorsQuerySchema = z.object({
  state: z.enum(monitorStates).optional(),
  paused: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().uuid('cursor invalide').optional(),
});

export const pingStatusSchema = z.enum(['ok', 'start', 'fail']);

export const channelInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('telegram'),
    label: z.string().trim().max(60).optional(),
    chat_id: z.string().trim().min(1, 'chat_id requis').max(64),
  }),
  z.object({
    kind: z.literal('webhook'),
    label: z.string().trim().max(60).optional(),
    url: httpUrl,
    secret: z.string().trim().min(16, 'secret trop court (16 caractères minimum)').max(128).optional(),
  }),
]);

export type ChannelInput = z.infer<typeof channelInputSchema>;

/** Formate les issues zod en objet `champ -> raison` (contract §2.1 details). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const details: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    if (!(path in details)) details[path] = issue.message;
  }
  return details;
}

/** Slug dérivé d'un nom, conforme au regex SQL. */
export function slugify(input: string): string {
  const base = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  if (base.length === 0) return 'monitor';
  if (base.length < 3) return `${base}-monitor`.slice(0, 64).replace(/-+$/g, '');
  return base;
}

export function sniffSlugConflict(message: string | undefined): boolean {
  return typeof message === 'string' && /duplicate key|unique constraint/i.test(message) && /slug/i.test(message);
}
