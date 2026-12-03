/** Lecture et validation de la configuration serveur (runtime, jamais build-time). */
import { z } from 'zod';

const envSchema = z.object({
  PUBLIC_SUPABASE_URL: z.url('PUBLIC_SUPABASE_URL invalide'),
  PUBLIC_SUPABASE_ANON_KEY: z.string().min(20, 'PUBLIC_SUPABASE_ANON_KEY trop courte'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20, 'SUPABASE_SERVICE_ROLE_KEY trop courte'),
  PUBLIC_SITE_URL: z.url().default('http://localhost:4321'),
  PUBLIC_CONTACT_EMAIL: z.email().optional(),
  STRIPE_SECRET_KEY: z.string().min(10).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(10).optional(),
  STRIPE_PRICE_ID: z.string().min(3).optional(),
  STRIPE_PAYMENT_LINK: z.url().optional(),
  POLAR_ACCESS_TOKEN: z.string().min(10).optional(),
  POLAR_CHECKOUT_LINK: z.url().optional(),
  POLAR_PRODUCT_ID: z.string().min(3).optional(),
  POLAR_ORG_SLUG: z.string().min(1).optional(),
  POLAR_WEBHOOK_SECRET: z.string().min(10).optional(),
  APP_VERSION: z.string().default('1.0.0'),
  NODE_ENV: z.string().default('development'),
});

export type ServerEnv = z.infer<typeof envSchema> & {
  supabaseUrl: string;
  supabaseAnonKey: string;
  serviceRoleKey: string;
  siteUrl: string;
  contactEmail: string;
  version: string;
};

export interface EnvReadResult {
  env: ServerEnv | null;
  error: string | null;
}

function importMetaEnv(): Record<string, string | undefined> {
  try {
    return import.meta.env as unknown as Record<string, string | undefined>;
  } catch {
    return {};
  }
}

function pick(source: Record<string, string | undefined>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** Lit l'environnement sans jamais lever (les pages affichent un état de config). */
export function readEnv(source: Record<string, string | undefined> = process.env): EnvReadResult {
  const buildTime = importMetaEnv();
  const raw = {
    PUBLIC_SUPABASE_URL: pick(source, 'PUBLIC_SUPABASE_URL') ?? pick(buildTime, 'PUBLIC_SUPABASE_URL'),
    PUBLIC_SUPABASE_ANON_KEY:
      pick(source, 'PUBLIC_SUPABASE_ANON_KEY') ?? pick(buildTime, 'PUBLIC_SUPABASE_ANON_KEY'),
    SUPABASE_SERVICE_ROLE_KEY: pick(source, 'SUPABASE_SERVICE_ROLE_KEY'),
    PUBLIC_SITE_URL: pick(source, 'PUBLIC_SITE_URL') ?? pick(buildTime, 'PUBLIC_SITE_URL'),
    PUBLIC_CONTACT_EMAIL: pick(source, 'PUBLIC_CONTACT_EMAIL') ?? pick(buildTime, 'PUBLIC_CONTACT_EMAIL'),
    STRIPE_SECRET_KEY: pick(source, 'STRIPE_SECRET_KEY'),
    STRIPE_WEBHOOK_SECRET: pick(source, 'STRIPE_WEBHOOK_SECRET'),
    STRIPE_PRICE_ID: pick(source, 'STRIPE_PRICE_ID'),
    STRIPE_PAYMENT_LINK:
      pick(source, 'STRIPE_PAYMENT_LINK') ??
      pick(source, 'PUBLIC_STRIPE_PAYMENT_LINK') ??
      pick(buildTime, 'PUBLIC_STRIPE_PAYMENT_LINK'),
    POLAR_ACCESS_TOKEN: pick(source, 'POLAR_ACCESS_TOKEN'),
    POLAR_CHECKOUT_LINK: pick(source, 'POLAR_CHECKOUT_LINK'),
    POLAR_PRODUCT_ID: pick(source, 'POLAR_PRODUCT_ID'),
    POLAR_ORG_SLUG: pick(source, 'POLAR_ORG_SLUG'),
    POLAR_WEBHOOK_SECRET: pick(source, 'POLAR_WEBHOOK_SECRET'),
    APP_VERSION: pick(source, 'APP_VERSION'),
    NODE_ENV: pick(source, 'NODE_ENV'),
  };

  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    return { env: null, error: `Configuration manquante ou invalide : ${missing}` };
  }
  const data = parsed.data;
  return {
    env: {
      ...data,
      supabaseUrl: data.PUBLIC_SUPABASE_URL.replace(/\/$/, ''),
      supabaseAnonKey: data.PUBLIC_SUPABASE_ANON_KEY,
      serviceRoleKey: data.SUPABASE_SERVICE_ROLE_KEY,
      siteUrl: data.PUBLIC_SITE_URL.replace(/\/$/, ''),
      contactEmail: data.PUBLIC_CONTACT_EMAIL ?? 'contact@heartbeat-app.fr',
      version: data.APP_VERSION,
    },
    error: null,
  };
}

/** Pour les routes API : lève une erreur 500 explicite si la config manque. */
export function requireEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const { env, error } = readEnv(source);
  if (!env) {
    const err = new Error(error ?? 'Configuration serveur invalide');
    err.name = 'ConfigError';
    throw err;
  }
  return env;
}
