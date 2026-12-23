import type { User } from '@supabase/supabase-js';
import { getServerSupabaseClient } from './supabase-server';

export type CommunityRole = 'member' | 'trusted' | 'moderator' | 'admin';

interface ProfileRoleRow {
  role: CommunityRole;
  banned_until: string | null;
  deleted_at: string | null;
}

export interface StaffIdentity {
  user: User;
  role: 'moderator' | 'admin';
}

export async function getProfileRole(userId: string): Promise<CommunityRole | null> {
  const supabase = getServerSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('role, banned_until, deleted_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load account role: ${error.message}`);
  const profile = data as ProfileRoleRow | null;
  if (!profile || profile.deleted_at) return null;
  if (profile.banned_until && Date.parse(profile.banned_until) > Date.now()) return null;
  return profile.role;
}

export function isStaffRole(role: CommunityRole | null): role is StaffIdentity['role'] {
  return role === 'moderator' || role === 'admin';
}
