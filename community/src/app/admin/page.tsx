import Link from 'next/link';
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
    <main className="pageShell adminPageShell">
      <div className="adminWorkspace">
        <aside className="adminSidebar" aria-label="Admin navigation">
          <Link className="adminSidebarBrand" href="/admin">
            <span aria-hidden="true" />
            <strong>NotchLyrics</strong>
          </Link>
          <p className="adminSidebarLabel">WORKSPACE</p>
          <nav>
            <a className="adminNavItem isActive" href="#overview" aria-current="page">Overview</a>
            <a className="adminNavItem" href="#review-queue">
              Review queue <span>{queue.length}</span>
            </a>
          </nav>
          <p className="adminSidebarLabel">COMMUNITY</p>
          <nav>
            <Link className="adminNavItem" href="/feed">Community feed</Link>
            <Link className="adminNavItem" href="/account">Your account</Link>
          </nav>
          <div className="adminSidebarFooter">
            <span className="adminRoleMark">{role === 'admin' ? 'A' : 'M'}</span>
            <span><strong>{role}</strong><small>Staff access</small></span>
          </div>
        </aside>

        <div className="adminMain">
          <header className="adminHeading" id="overview">
            <p className="adminBreadcrumb">NotchLyrics Community <span>/</span> Admin</p>
            <div className="adminTitleRow">
              <div>
                <h1>Moderation</h1>
                <p className="lede">Review submissions and keep the lyrics library in good shape.</p>
              </div>
              <span className="adminRoleBadge">{role}</span>
            </div>
          </header>

          {params.done && <p className="notice" role="status">Review saved: {params.done.replace('_', ' ')}.</p>}
          {errorMessage && <p className="formError" role="alert">{errorMessage}</p>}

          <section className="adminStats" aria-label="Moderation overview">
            <article className="adminStatCard">
              <span>Pending submissions</span>
              <strong>{queue.length}</strong>
              <small>Latest pending submissions (up to 50)</small>
            </article>
            <article className="adminStatCard">
              <span>Queue status</span>
              <strong className={queue.length ? 'adminQueueActive' : 'adminQueueClear'}>
                {queue.length ? 'Action needed' : 'All clear'}
              </strong>
              <small>Review decisions are audit logged</small>
            </article>
          </section>

          <section className="adminQueueSection" id="review-queue">
            <header className="adminQueueHeading">
              <div>
                <h2>Review queue</h2>
                <p>Pending lyric submissions ready for a staff decision.</p>
              </div>
              <span className="adminQueueCount">{queue.length} shown</span>
            </header>
            {queue.length === 0 ? (
              <section className="adminCard adminEmptyState">
                <span className="adminEmptyMark" aria-hidden="true">OK</span>
                <h3>The moderation queue is clear</h3>
                <p>New submissions will appear here when they are ready for review.</p>
              </section>
            ) : (
              <div className="submissionList">
                {queue.map((item) => (
                  <article className="adminCard submissionCard" key={item.id}>
                    <div className="submissionHeader">
                      <div>
                        <div className="submissionBadges">
                          <span className="submissionOpenBadge">Open</span>
                          <span>{item.language}</span>
                          <span>{item.kind}</span>
                          <span>Revision {item.revision.number}</span>
                        </div>
                        <h3>{item.track.title}</h3>
                        <p className="submissionTrackArtist">{item.track.artist}</p>
                      </div>
                      <span className="submissionContributor">@{item.contributor}</span>
                    </div>
                    {item.revision.changeSummary && (
                      <p className="submissionSummary">{item.revision.changeSummary}</p>
                    )}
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
                      <p className="formError" role="alert">
                        Automatic check failed: {item.revision.validationError}
                      </p>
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
          </section>
        </div>
      </div>
    </main>
  );
}
