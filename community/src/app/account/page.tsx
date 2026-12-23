import Link from 'next/link';
import { redirect } from 'next/navigation';
import { signOut } from '../login/actions';
import { getAuthUser } from '../../lib/auth-server';
import { loadAccountProfile } from '../../lib/account';
import { getProfileRole, isStaffRole } from '../../lib/staff';

export default async function AccountPage() {
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent('/account')}`);
  const profile = await loadAccountProfile(user);
  const role = await getProfileRole(user.id);
  if (!profile) {
    return <main className="pageShell"><p role="alert">Could not load your account profile. Please try again later.</p></main>;
  }
  return (
    <main className="pageShell">
      <section className="adminCard">
        <p className="eyebrow">NotchLyrics Community</p>
        <h1>Your account</h1>
        <p className="lede">Signed in as {user.email ?? profile.username}.</p>
        <dl className="accountDetails">
          <div><dt>Username</dt><dd>{profile.username}</dd></div>
          <div><dt>Display name</dt><dd>{profile.displayName ?? '—'}</dd></div>
          <div><dt>Role</dt><dd>{role ?? 'member'}</dd></div>
          <div><dt>Sign-in method</dt><dd>{profile.providers.join(', ') || 'email'}</dd></div>
        </dl>
        {isStaffRole(role) && <p><Link href="/admin">Open moderation CMS</Link></p>}
        <form action={signOut}>
          <button className="secondaryButton" type="submit">Sign out</button>
        </form>
      </section>
    </main>
  );
}
