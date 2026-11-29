import type { APIRoute } from 'astro';
import { channelInputSchema } from '../../../../shared/validation';
import { requireUser } from '../../../lib/auth';
import { createChannel, listChannels } from '../../../lib/channels';
import { json, readJson, runApi } from '../../../lib/http';
import { getProfile } from '../../../lib/monitors';
import { getAdminClient } from '../../../lib/supabase';

export const GET: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const channels = await listChannels(getAdminClient(env), user.id);
    return json({ data: channels });
  });

export const POST: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const input = channelInputSchema.parse(await readJson(context.request, 8 * 1024));
    const admin = getAdminClient(env);
    const profile = await getProfile(admin, user.id);
    const channel = await createChannel(admin, user.id, profile, input);
    return json(channel, 201);
  });
