import type { User } from '@supabase/supabase-js';
import { getServerSupabaseClient } from './supabase-server';

export interface AccountProfileData {
  id: string;
  username: string;
  displayName: string | null;
  avatarColor: string | null;
  email: string | null;
  providers: string[];
  createdAt: string | null;
}

interface ProfileRow {
  id: string;
  username: string;
  display_name: string | null;
  avatar_color: string | null;
  created_at: string | null;
}

const PROFILE_COLUMNS = 'id, username, display_name, avatar_color, created_at';

function providersFromUser(user: User): string[] {
  const raw = user.app_metadata?.providers;
  if (Array.isArray(raw)) {
    return raw.filter((value): value is string => typeof value === 'string');
  }
  const single = user.app_metadata?.provider;
  return typeof single === 'string' ? [single] : ['email'];
}

function baseUsernameFromUser(user: User): string {
  const metadataUsername =
    typeof user.user_metadata?.username === 'string'
      ? user.user_metadata.username.toLowerCase()
      : '';
  if (/^[a-z0-9_]{3,30}$/.test(metadataUsername)) return metadataUsername;
  const local = (user.email ?? '').split('@')[0]?.toLowerCase() ?? '';
  const cleaned = local.replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  const base = cleaned.length >= 3 ? cleaned.slice(0, 24) : `user_${user.id.replace(/-/g, '').slice(0, 8)}`;
  return base.padEnd(3, '_').slice(0, 24);
}

function toAccountProfile(row: ProfileRow, user: User): AccountProfileData {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    email: user.email ?? null,
    providers: providersFromUser(user),
    createdAt: row.created_at
  };
}

/**
 * Loads the caller's own profile. If the new-user trigger has not created a
 * profile yet (e.g. legacy account), one is generated with a unique username.
 */
export async function loadAccountProfile(user: User): Promise<AccountProfileData | null> {
  const admin = getServerSupabaseClient();
  if (!admin) return null;
  const { data, error } = await admin
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();
  if (error) return null;
  if (data) return toAccountProfile(data as ProfileRow, user);

  const base = baseUsernameFromUser(user);
  const metadataName =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : typeof user.user_metadata?.name === 'string'
        ? user.user_metadata.name
        : null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = attempt === 0 ? '' : `_${attempt + 1}`;
    const username = `${base.slice(0, 30 - suffix.length)}${suffix}`;
    const { data: inserted, error: insertError } = await admin
      .from('profiles')
      .insert({
        id: user.id,
        username,
        display_name: metadataName ? String(metadataName).slice(0, 60) : null,
        locale: 'en'
      })
      .select(PROFILE_COLUMNS)
      .single();
    if (!insertError && inserted) return toAccountProfile(inserted as ProfileRow, user);
    if (insertError?.code !== '23505') return null;
  }
  return null;
}
