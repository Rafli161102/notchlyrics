import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAuthUser } from '../../lib/auth-server';
import { loadAccountProfile } from '../../lib/account';
import {
  loadCommunityFeed,
  type CommunityFeedEntry,
  type FeedStatus,
  type RecommendedTrack
} from '../../lib/community-feed';
import { getProfileRole, isStaffRole } from '../../lib/staff';
import { getServerSupabaseClient } from '../../lib/supabase-server';

const STATUS_LABELS: Record<FeedStatus, string> = {
  draft: 'Draft',
  pending: 'In review',
  published: 'Published',
  changes_requested: 'Changes requested',
  rejected: 'Not approved',
  archived: 'Archived'
};

function formatDate(value: string | null): string {
  if (!value) return 'Date unavailable';
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(value));
}

function formatDuration(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  const seconds = Math.floor(value / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function ActivityItem({
  entry,
  showStatus
}: {
  entry: CommunityFeedEntry;
  showStatus: boolean;
}) {
  return (
    <article className="feedActivityItem">
      <span className={`feedActivityIcon feedActivityIcon-${entry.status}`} aria-hidden="true">
        {entry.status === 'published' ? '+' : '-'}
      </span>
      <div className="feedActivityBody">
        <div className="feedActivityTitle">
          <strong>{entry.track.title}</strong>
          {showStatus && (
            <span className={`feedStatus feedStatus-${entry.status}`}>
              {STATUS_LABELS[entry.status]}
            </span>
          )}
        </div>
        <p>{entry.track.artist} · {entry.language} · {entry.kind}</p>
        {entry.revision?.summary && <p className="feedActivitySummary">{entry.revision.summary}</p>}
        <small>
          {entry.contributor} · {formatDate(entry.publishedAt ?? entry.createdAt)}
          {entry.revision && ` · revision ${entry.revision.number}`}
        </small>
      </div>
    </article>
  );
}

function RecommendedTrackCard({ track }: { track: RecommendedTrack }) {
  const duration = formatDuration(track.durationMs);
  const metadata = [track.album, track.languageOriginal, duration].filter(Boolean);
  return (
    <article className="feedRecommendationCard">
      <div>
        <span className="feedRecommendationBadge">Needs lyrics</span>
        <h3>{track.title}</h3>
        <p>{track.artist}</p>
      </div>
      {metadata.length > 0 && <small>{metadata.join(' · ')}</small>}
    </article>
  );
}

export default async function FeedPage() {
  const user = await getAuthUser();
  if (!user) redirect(`/login?next=${encodeURIComponent('/feed')}`);
  if (!getServerSupabaseClient()) {
    return (
      <main className="pageShell feedPageShell">
        <p className="formError" role="alert">The community database is not configured yet.</p>
      </main>
    );
  }

  const [profile, role, feed] = await Promise.all([
    loadAccountProfile(user),
    getProfileRole(user.id),
    loadCommunityFeed()
  ]);
  if (!profile) {
    return (
      <main className="pageShell feedPageShell">
        <p className="formError" role="alert">Could not load your profile. Please try again later.</p>
      </main>
    );
  }
  if (!feed) {
    return (
      <main className="pageShell feedPageShell">
        <p className="formError" role="alert">The community feed is unavailable right now.</p>
      </main>
    );
  }

  const displayName = profile.displayName || profile.username;
  return (
    <main className="pageShell feedPageShell">
      <header className="feedWelcome">
        <div>
          <p className="eyebrow">NotchLyrics Community</p>
          <h1>Welcome back, {displayName}</h1>
          <p className="lede">Catch up on new lyrics and see how your contributions are going.</p>
        </div>
        <div className="feedWelcomeActions">
          <Link className="feedAccountLink" href="/new">Contribute lyrics</Link>
          {isStaffRole(role) && <Link className="feedAdminLink" href="/admin">Open admin dashboard</Link>}
          <Link className="feedAccountLink" href="/account">Your account</Link>
        </div>
      </header>

      <div className="feedDashboard">
        <section className="feedPanel feedRecommendationsPanel" aria-labelledby="feed-recommendations-title">
          <header className="feedPanelHeader">
            <div>
              <h2 id="feed-recommendations-title">Songs looking for lyrics</h2>
              <p>Tracks without published lyrics or an active submission, across all languages.</p>
            </div>
            <span className="feedPanelCount">{feed.recommendedTracks.length}</span>
          </header>
          {feed.recommendedTracks.length ? (
            <div className="feedRecommendationList">
              {feed.recommendedTracks.map((track) => (
                <RecommendedTrackCard key={track.id} track={track} />
              ))}
            </div>
          ) : (
            <p className="feedEmpty">Every available track has lyrics or an active submission.</p>
          )}
        </section>

        <section className="feedPanel" aria-labelledby="feed-recent-title">
          <header className="feedPanelHeader">
            <div>
              <h2 id="feed-recent-title">Recent community activity</h2>
              <p>New lyrics published by the community.</p>
            </div>
            <span className="feedPanelCount">{feed.recentPublished.length}</span>
          </header>
          {feed.recentPublished.length ? (
            <div className="feedActivityList">
              {feed.recentPublished.map((entry) => (
                <ActivityItem key={entry.id} entry={entry} showStatus={false} />
              ))}
            </div>
          ) : (
            <p className="feedEmpty">No lyrics have been published yet. Check back soon.</p>
          )}
        </section>

        <aside className="feedPanel feedPersonalPanel" aria-labelledby="feed-personal-title">
          <header className="feedPanelHeader">
            <div>
              <h2 id="feed-personal-title">Your contributions</h2>
              <p>Recent submissions and their status.</p>
            </div>
          </header>
          {feed.mySubmissions.length ? (
            <div className="feedActivityList">
              {feed.mySubmissions.map((entry) => (
                <ActivityItem key={entry.id} entry={entry} showStatus />
              ))}
            </div>
          ) : (
            <p className="feedEmpty">Your contribution activity will show up here.</p>
          )}
          {isStaffRole(role) && (
            <Link className="feedAdminLink feedAdminLinkMobile" href="/admin">Review the moderation queue</Link>
          )}
        </aside>
      </div>
    </main>
  );
}
