import type { APIRoute } from 'astro';
import { createMonitorSchema, listMonitorsQuerySchema } from '../../../../shared/validation';
import { requireUser } from '../../../lib/auth';
import { json, readJson, runApi } from '../../../lib/http';
import { createMonitor, listMonitors } from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';

export const GET: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const params = Object.fromEntries(context.url.searchParams.entries());
    const query = listMonitorsQuerySchema.parse(params);

    const result = await listMonitors(getAdminClient(env), user.id, env, {
      ...(query.state ? { state: query.state } : {}),
      ...(query.paused ? { paused: query.paused === 'true' } : {}),
      limit: query.limit,
      ...(query.cursor ? { cursor: query.cursor } : {}),
    });
    return json(result);
  });

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const input = createMonitorSchema.parse(await readJson(context.request, 16 * 1024));
    const admin = getAdminClient(env);

    const monitor = await createMonitor(admin, user.id, input, env);
    return json(monitor, 201);
  });
