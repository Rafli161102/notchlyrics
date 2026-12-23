'use server';

import { redirect } from 'next/navigation';
import { getAuthUser } from '../../lib/auth-server';
import { isLyricUuid } from '../../lib/lyrics-api';
import { getProfileRole, isStaffRole } from '../../lib/staff';
import { getServerSupabaseClient } from '../../lib/supabase-server';

export async function reviewPendingLyric(formData: FormData): Promise<void> {
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent('/admin')}`);
  const role = await getProfileRole(user.id);
  if (!isStaffRole(role)) redirect('/account');

  const lyricId = String(formData.get('lyricId') ?? '');
  const decision = String(formData.get('decision') ?? '');
  const note = String(formData.get('note') ?? '').trim();
  if (
    !isLyricUuid(lyricId) ||
    !['approve', 'reject', 'request_changes'].includes(decision) ||
    !note ||
    note.length > 1000
  ) {
    redirect('/admin?error=invalid');
  }

  const supabase = getServerSupabaseClient();
  if (!supabase) redirect('/admin?error=unavailable');
  const { error } = await supabase.rpc('moderate_pending_lyric', {
    p_lyric_id: lyricId,
    p_decision: decision,
    p_note: note,
    p_actor_id: user.id
  });
  if (error) {
    console.error('Moderation decision failed', { code: error.code, message: error.message });
    redirect('/admin?error=decision_failed');
  }
  redirect(`/admin?done=${encodeURIComponent(decision)}`);
}
