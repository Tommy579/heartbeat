import type { APIRoute } from 'astro';
import { ApiError } from '../../../../shared/errors';
import { requireUser } from '../../../lib/auth';
import { deleteChannel } from '../../../lib/channels';
import { noContent, runApi } from '../../../lib/http';
import { getAdminClient } from '../../../lib/supabase';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DELETE: APIRoute = async (context) =>
  runApi(async () => {
    const { user, env } = await requireUser(context);
    const id = context.params.id;
    if (!id || !UUID_REGEX.test(id)) throw new ApiError('NOT_FOUND', 'Canal introuvable.');
    await deleteChannel(getAdminClient(env), user.id, id);
    return noContent();
  });
