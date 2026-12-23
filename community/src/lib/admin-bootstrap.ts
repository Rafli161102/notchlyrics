import type { User } from '@supabase/supabase-js';
import {
  isValidEmail,
  isValidUsername,
  normalizeEmail,
  normalizeUsername
} from './auth-validation';
import { getServerSupabaseClient } from './supabase-server';

interface BootstrapAdminSettings {
  email: string;
  username: string;
}

export function matchesBootstrapAdmin(
  user: { email: string | null; emailConfirmedAt: string | null },
  profile: { username: string; deletedAt: string | null },
  settings: BootstrapAdminSettings
): boolean {
  return Boolean(
    user.emailConfirmedAt &&
    user.email &&
    normalizeEmail(user.email) === settings.email &&
    normalizeUsername(profile.username) === settings.username &&
    !profile.deletedAt
  );
}

function getBootstrapAdminSettings(): BootstrapAdminSettings | null {
  const rawEmail = process.env.INITIAL_ADMIN_EMAIL?.trim() ?? '';
  const rawUsername = process.env.INITIAL_ADMIN_USERNAME?.trim() ?? '';
  if (!rawEmail && !rawUsername) return null;
  if (!rawEmail || !rawUsername) {
    throw new Error('Set both INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_USERNAME');
  }

  const email = normalizeEmail(rawEmail);
  const username = normalizeUsername(rawUsername);
  if (!isValidEmail(email) || !isValidUsername(username)) {
    throw new Error('Initial admin email or username is invalid');
  }
  return { email, username };
}

export async function promoteBootstrapAdmin(user: User): Promise<void> {
  const settings = getBootstrapAdminSettings();
  if (!settings) return;
  if (!user.email_confirmed_at || normalizeEmail(user.email ?? '') !== settings.email) return;
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    throw new Error('SUPABASE_SECRET_KEY is required for initial admin promotion');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('username, role, deleted_at')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) throw new Error(`Could not load initial admin profile: ${profileError.message}`);
  if (!profile) throw new Error('Initial admin profile does not exist');
  if (!matchesBootstrapAdmin({
    email: user.email ?? null,
    emailConfirmedAt: user.email_confirmed_at
  }, {
    username: profile.username,
    deletedAt: profile.deleted_at
  }, settings) || profile.role === 'admin') {
    return;
  }

  const { data: updatedProfile, error: updateError } = await supabase
    .from('profiles')
    .update({ role: 'admin' })
    .eq('id', user.id)
    .eq('username', settings.username)
    .is('deleted_at', null)
    .select('id')
    .maybeSingle();
  if (updateError) throw new Error(`Could not promote initial admin: ${updateError.message}`);
  if (!updatedProfile) throw new Error('Initial admin profile changed during promotion');
}
