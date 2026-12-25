'use client';

import { useState, type FormEvent } from 'react';

interface EditorLine {
  timeMs: string;
  text: string;
}

export function LyricSubmissionForm() {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [durationMs, setDurationMs] = useState('');
  const [language, setLanguage] = useState('ja');
  const [summary, setSummary] = useState('');
  const [lines, setLines] = useState<EditorLine[]>([{ timeMs: '0', text: '' }]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  function updateLine(index: number, patch: Partial<EditorLine>) {
    setLines((current) => current.map((line, i) => i === index ? { ...line, ...patch } : line));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    const normalized = lines
      .map((line) => ({ timeMs: Number(line.timeMs), text: line.text.trim() }))
      .filter((line) => line.text.length > 0)
      .sort((a, b) => a.timeMs - b.timeMs);
    if (!normalized.length || normalized.some((line, index) =>
      !Number.isSafeInteger(line.timeMs) || line.timeMs < 0 ||
      (index > 0 && line.timeMs <= normalized[index - 1].timeMs))) {
      setMessage('Add lyric lines with unique, increasing timestamps in milliseconds.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/v1/lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          track: { title, artist, album, durationMs: durationMs ? Number(durationMs) : 0 },
          language,
          kind: 'original',
          changeSummary: summary,
          submit: true,
          document: {
            schemaVersion: 1,
            language,
            lines: normalized.map((line) => ({ timeMs: line.timeMs, text: line.text }))
          }
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(result?.error?.message || 'The submission could not be saved.');
      } else {
        setMessage(result.status === 'published'
          ? 'Published. Thank you for contributing.'
          : 'Submitted for moderation. You can follow its status from your dashboard.');
        setLines([{ timeMs: '0', text: '' }]);
      }
    } catch {
      setMessage('Network error. Your draft has not been submitted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="feedPanel" onSubmit={submit}>
      <div className="formField">
        <label htmlFor="lyric-title">Track title</label>
        <input id="lyric-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className="formField">
        <label htmlFor="lyric-artist">Artist</label>
        <input id="lyric-artist" required maxLength={200} value={artist} onChange={(event) => setArtist(event.target.value)} />
      </div>
      <div className="formField">
        <label htmlFor="lyric-album">Album (optional)</label>
        <input id="lyric-album" maxLength={200} value={album} onChange={(event) => setAlbum(event.target.value)} />
      </div>
      <div className="formField">
        <label htmlFor="lyric-duration">Track duration (milliseconds)</label>
        <input id="lyric-duration" inputMode="numeric" value={durationMs} onChange={(event) => setDurationMs(event.target.value)} placeholder="210000" />
      </div>
      <div className="formField">
        <label htmlFor="lyric-language">Lyrics language (BCP-47)</label>
        <input id="lyric-language" required value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="ja" />
      </div>
      <div className="formField">
        <label htmlFor="lyric-summary">Contribution note (optional)</label>
        <input id="lyric-summary" maxLength={500} value={summary} onChange={(event) => setSummary(event.target.value)} />
      </div>

      <section aria-labelledby="lyric-lines-title">
        <h2 id="lyric-lines-title">Timed lines</h2>
        <p>Use integer milliseconds. Lines are submitted in ascending timestamp order.</p>
        {lines.map((line, index) => (
          <div className="lyricEditorRow" key={index}>
            <label>
              <span>Start (ms)</span>
              <input inputMode="numeric" required value={line.timeMs} onChange={(event) => updateLine(index, { timeMs: event.target.value })} />
            </label>
            <label>
              <span>Lyric text</span>
              <input required value={line.text} onChange={(event) => updateLine(index, { text: event.target.value })} />
            </label>
            <button type="button" onClick={() => setLines((current) => current.length > 1 ? current.filter((_, i) => i !== index) : current)}>Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => setLines((current) => [...current, { timeMs: String((Number(current[current.length - 1]?.timeMs) || 0) + 3000), text: '' }])}>
          Add line
        </button>
      </section>
      {message && <p role="status" aria-live="polite">{message}</p>}
      <button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button>
    </form>
  );
}
