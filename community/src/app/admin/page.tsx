import { redirect } from 'next/navigation';
import { reviewPendingLyric } from './actions';
import { getAuthUser } from '../../lib/auth-server';
import { listPendingLyrics } from '../../lib/moderation';
import { getProfileRole, isStaffRole } from '../../lib/staff';

const ERROR_MESSAGES: Record<string, string> = {
  invalid: 'Choose a decision and enter a review note of up to 1000 characters.',
  unavailable: 'The moderation service is not configured.',
  decision_failed: 'The review could not be saved. Check that the moderation migration has been applied.'
};

export default async function AdminPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; done?: string }>;
}) {
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent('/admin')}`);
  const role = await getProfileRole(user.id);
  if (!isStaffRole(role)) redirect('/account');

  const params = await searchParams;
  const queue = await listPendingLyrics();
  const errorMessage = params.error ? ERROR_MESSAGES[params.error] : null;
  return (
    <main className="pageShell">
      <section className="adminHeading">
        <p className="eyebrow">NotchLyrics Community · {role}</p>
        <h1>Moderation CMS</h1>
        <p className="lede">Review pending lyric submissions. Decisions are recorded in the audit log.</p>
      </section>
      {params.done && <p className="notice" role="status">Review saved: {params.done.replace('_', ' ')}.</p>}
      {errorMessage && <p className="formError" role="alert">{errorMessage}</p>}
      <h2>Pending submissions <span className="countBadge">{queue.length}</span></h2>
      {queue.length === 0 ? (
        <section className="adminCard"><p>The moderation queue is clear.</p></section>
      ) : (
        <div className="submissionList">
          {queue.map((item) => (
            <article className="adminCard submissionCard" key={item.id}>
              <div className="submissionHeader">
                <div>
                  <p className="eyebrow">{item.language} · {item.kind} · revision {item.revision.number}</p>
                  <h2>{item.track.title}</h2>
                  <p className="lede">by {item.track.artist}</p>
                </div>
                <span className="submissionContributor">@{item.contributor}</span>
              </div>
              {item.revision.changeSummary && <p>{item.revision.changeSummary}</p>}
              {item.revision.document ? (
                <details className="lyricPreview">
                  <summary>Preview {item.revision.document.lines.length} lyric lines</summary>
                  <ol>
                    {item.revision.document.lines.map((line, index) => (
                      <li key={`${line.timeMs}-${index}`}>
                        <time>{(line.timeMs / 1000).toFixed(2)}s</time>
                        <span>{line.text || '[instrumental]'}</span>
                      </li>
                    ))}
                  </ol>
                </details>
              ) : (
                <p className="formError" role="alert">Automatic check failed: {item.revision.validationError}</p>
              )}
              <form action={reviewPendingLyric} className="reviewForm">
                <input type="hidden" name="lyricId" value={item.id} />
                <label>
                  Review decision
                  <select name="decision" defaultValue="approve">
                    <option value="approve">Approve and publish</option>
                    <option value="request_changes">Request changes</option>
                    <option value="reject">Reject</option>
                  </select>
                </label>
                <label>
                  Review note (required)
                  <textarea name="note" required maxLength={1000} rows={2} />
                </label>
                <button type="submit" disabled={!item.revision.document}>Save review</button>
              </form>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
