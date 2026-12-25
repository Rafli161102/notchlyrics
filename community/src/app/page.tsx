import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="shell">
      <p className="eyebrow">NotchLyrics Community</p>
      <h1>Community-synced lyrics, open by contract.</h1>
      <p className="lede">
        Explore published lyrics, or sign in to contribute timestamped lyrics through the community editor.
      </p>
      <p><Link href="/new">Contribute lyrics</Link></p>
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
