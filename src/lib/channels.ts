/** Canaux de notification (Telegram / webhook) — CRUD avec gating Pro. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../../shared/errors';
import { effectivePlan } from '../../shared/plan';
import type { NotificationChannelRow, ProfileRow } from '../../shared/types';
import type { ChannelInput } from '../../shared/validation';
import { dbErrorToApi } from './monitors';
import { toChannelDto, type ChannelDto } from './types';

const MAX_CHANNELS = 10;

export async function listChannels(admin: SupabaseClient, userId: string): Promise<ChannelDto[]> {
  const { data, error } = await admin
    .from('notification_channels')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw dbErrorToApi(error);
  return ((data ?? []) as NotificationChannelRow[]).map(toChannelDto);
}

export async function createChannel(
  admin: SupabaseClient,
  userId: string,
  profile: ProfileRow,
  input: ChannelInput,
): Promise<ChannelDto> {
  if (input.kind === 'webhook' && effectivePlan(profile) !== 'pro') {
    throw new ApiError('PLAN_REQUIRED', 'Les webhooks sortants sont réservés au plan Pro.', {
      feature: 'webhook_channels',
    });
  }

  const { count, error: countError } = await admin
    .from('notification_channels')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (countError) throw dbErrorToApi(countError);
  if ((count ?? 0) >= MAX_CHANNELS) {
    throw new ApiError('QUOTA_MONITORS_EXCEEDED', `Limite de ${MAX_CHANNELS} canaux atteinte.`, {
      max: MAX_CHANNELS,
    });
  }

  const config =
    input.kind === 'telegram'
      ? { chat_id: input.chat_id }
      : { url: input.url, ...(input.secret ? { secret: input.secret } : {}) };

  const { data, error } = await admin
    .from('notification_channels')
    .insert({
      user_id: userId,
      kind: input.kind,
      label: input.label ?? (input.kind === 'telegram' ? 'Telegram' : 'Webhook'),
      config,
      enabled: true,
    })
    .select('*')
    .single();
  if (error) throw dbErrorToApi(error);
  return toChannelDto(data as NotificationChannelRow);
}

export async function deleteChannel(
  admin: SupabaseClient,
  userId: string,
  channelId: string,
): Promise<void> {
  const { data, error } = await admin
    .from('notification_channels')
    .select('id, user_id')
    .eq('id', channelId)
    .maybeSingle();
  if (error) throw dbErrorToApi(error);
  if (!data) throw new ApiError('NOT_FOUND', 'Canal introuvable.');
  if ((data as { user_id: string }).user_id !== userId) throw new ApiError('FORBIDDEN');

  const { error: deleteError } = await admin
    .from('notification_channels')
    .delete()
    .eq('id', channelId)
    .eq('user_id', userId);
  if (deleteError) throw dbErrorToApi(deleteError);
}
