import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="shell">
      <p className="eyebrow">NotchLyrics Community</p>
      <h1>Community-synced lyrics, open by contract.</h1>
      <p className="lede">
        Phase 2 foundation: the public lookup API is available at{' '}
        <code>/api/v1/lyrics/lookup</code>. The web editor and moderation tools
        follow in the next milestones.
      </p>
      <ul>
        <li>
          <Link href="/api/v1/health">GET /api/v1/health</Link>
        </li>
        <li>
          <Link href="/api/v1/lyrics/lookup?title=Kimi%20ga%20Hitori&amp;artist=NotchLyrics%20Demo&amp;durationMs=210000">
            Sample lookup (seeded track)
          </Link>
        </li>
      </ul>
    </main>
  );
}
