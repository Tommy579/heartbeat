import type { APIRoute } from 'astro';
import { readEnv } from '../../lib/env';
import { json, runApi } from '../../lib/http';

export const GET: APIRoute = async () =>
  runApi(async () => {
    const { env } = readEnv();
    return json({ ok: true, version: env?.version ?? '1.0.0' });
  });
