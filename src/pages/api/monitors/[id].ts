import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { updateMonitorSchema } from '../../../../shared/validation';
import { requireUser } from '../../../lib/auth';
import { json, noContent, readJson, runApi } from '../../../lib/http';
import {
  deleteMonitor,
  getMonitorStats,
  getOwnedMonitor,
  updateMonitor,
} from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';
import { toMonitorDto } from '../../../lib/types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function monitorId(context: Parameters<APIRoute>[0]): string {
  const id = context.params.id;
  if (!id || !UUID_REGEX.test(id)) throw new ApiError('NOT_FOUND', 'Monitor introuvable.');
  return id;
}

export const GET: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const id = monitorId(context);
    const admin = getAdminClient(env);
    const row = await getOwnedMonitor(admin, user.id, id);
    const stats = await getMonitorStats(admin, row.id);
    return json({ ...toMonitorDto(row, env.siteUrl), stats_24h: stats });
  });

export const PATCH: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const id = monitorId(context);
    const input = updateMonitorSchema.parse(await readJson(context.request, 16 * 1024));
    const monitor = await updateMonitor(getAdminClient(env), user.id, id, input, env);
    return json(monitor);
  });

export const DELETE: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const id = monitorId(context);
    await deleteMonitor(getAdminClient(env), user.id, id);
    return noContent();
  });
