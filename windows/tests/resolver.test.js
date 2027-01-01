'use strict';

const assert = require('assert');
const {
  detectVariant,
  resolveCandidates,
  raceSources
} = require('../engine/resolver');

async function run() {
  // Variant detection: bracket & suffix only
  assert.strictEqual(detectVariant('Live Forever'), null);
  assert.strictEqual(detectVariant('Track Name (Live)'), 'live');
  assert.strictEqual(detectVariant('Track Name [Acoustic]'), 'acoustic');
  assert.strictEqual(detectVariant('Track Name - Remix'), 'remix');
  assert.strictEqual(detectVariant('Track Name', 'instrumental'), 'instrumental');

  const query = {
    title: 'Sample Song',
    artist: 'Sample Artist',
    durationMs: 200000,
    language: 'en-US'
  };

  // Hard eligibility rejections
  const badLang = { id: '1', source: 'lrclib', title: 'Sample Song', artist: 'Sample Artist', durationMs: 200000, language: 'ja' };
  const badDur = { id: '2', source: 'lrclib', title: 'Sample Song', artist: 'Sample Artist', durationMs: 205000, language: 'en' };
  const badTitle = { id: '3', source: 'lrclib', title: 'Completely Different', artist: 'Sample Artist', durationMs: 200000, language: 'en' };
  const badVar = { id: '4', source: 'lrclib', title: 'Sample Song (Live)', artist: 'Sample Artist', durationMs: 200000, language: 'en' };
  const qLive = { ...query, title: 'Sample Song (Acoustic)' };

  const rejRes = resolveCandidates(qLive, [badLang, badDur, badTitle, badVar]);
  assert.strictEqual(rejRes.selected, null);
  assert.strictEqual(rejRes.rejected.length, 4);
  assert.ok(rejRes.rejected.some((r) => r.reason === 'LANGUAGE_MISMATCH'));
  assert.ok(rejRes.rejected.some((r) => r.reason === 'DURATION_MISMATCH'));
  assert.ok(rejRes.rejected.some((r) => r.reason === 'TITLE_MISMATCH'));
  assert.ok(rejRes.rejected.some((r) => r.reason === 'VARIANT_MISMATCH'));

  // Deterministic ranking: native timing & provenance outrank synthesized/line-only
  const cSynth = { id: 'synth', source: 'lrclib', title: 'Sample Song', artist: 'Sample Artist', durationMs: 200000, language: 'en', timingOrigin: 'synthesized' };
  const cNative = { id: 'native', source: 'community', title: 'Sample Song', artist: 'Sample Artist', durationMs: 200000, language: 'en', timingOrigin: 'native' };
  const cLocal = { id: 'local', source: 'local', title: 'Sample Song', artist: 'Sample Artist', durationMs: 200000, language: 'en', timingOrigin: 'native' };

  const order1 = resolveCandidates(query, [cSynth, cNative, cLocal]);
  const order2 = resolveCandidates(query, [cLocal, cSynth, cNative]);
  assert.strictEqual(order1.selected.candidate.id, 'local');
  assert.strictEqual(order2.selected.candidate.id, 'local');
  assert.deepStrictEqual(
    order1.ranked.map((r) => r.candidate.id),
    order2.ranked.map((r) => r.candidate.id)
  );

  // Synthesized never gets NATIVE_TIMING score reason
  const synthEntry = order1.ranked.find((r) => r.candidate.id === 'synth');
  assert.ok(!synthEntry.reasons.some((r) => r.code === 'NATIVE_TIMING'));
  assert.ok(synthEntry.reasons.some((r) => r.code === 'SYNTHESIZED_TIMING'));

  // Bounded concurrent source race: fast succeeds, slow times out, failing recorded
  const race = await raceSources(
    [
      { name: 'fast', run: async () => ({ id: 'ok' }) },
      { name: 'failing', run: async () => { throw new Error('boom'); } },
      { name: 'slow', run: () => new Promise((r) => setTimeout(() => r({ id: 'late' }), 500)) }
    ],
    { budgetMs: 80 }
  );
  assert.strictEqual(race.results.length, 1);
  assert.strictEqual(race.results[0].source, 'fast');
  assert.strictEqual(race.failed.length, 1);
  assert.strictEqual(race.failed[0].source, 'failing');
  assert.deepStrictEqual(race.timedOut, ['slow']);

  console.log('resolver.test.js: all assertions passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
