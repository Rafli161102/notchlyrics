import { redirect } from 'next/navigation';
import { LyricSubmissionForm } from '../../components/LyricSubmissionForm';
import { getAuthUser } from '../../lib/auth-server';

export default async function NewLyricPage() {
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent('/new')}`);
  return (
    <main className="pageShell">
      <header className="feedWelcome">
        <div>
          <p className="eyebrow">NotchLyrics Community</p>
          <h1>Contribute lyrics</h1>
          <p className="lede">Add a track and submit timestamped lines for community review.</p>
        </div>
      </header>
      <LyricSubmissionForm />
    </main>
  );
}
