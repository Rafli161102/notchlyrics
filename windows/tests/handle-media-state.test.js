'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extract(startMarker, endMarker, name) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  if (a < 0 || b < 0) throw new Error('extract failed: ' + name);
  return src.slice(a, b);
}

const makeTrackKeySrc = extract('function makeTrackKey(', 'function isProbablyMusicSession', 'makeTrackKey');
const musicSrc = extract('function isProbablyMusicSession(', 'async function handleMediaState', 'isProbablyMusicSession');
const handleSrc = extract('async function handleMediaState(', 'function adjustManualOffset', 'handleMediaState');

let checks = 0;
function check(cond, name) { checks++; assert(cond, name); }

async function runScenario(steps) {
  const events = [];
  const loads = [];

  const scenario = new Function(`
    return (async function runScenario(steps, events, loads) {
      let playback = { title:'',artist:'',album:'',duration:0,baseElapsed:0,updatedAtMs:Date.now(),playing:false,artworkUrl:'' };
      let currentTrackKey=''; let activeLyrics=[]; let preparedLines=[]; let lyricsStatus='idle';
      ${makeTrackKeySrc}
      ${musicSrc}
      function currentElapsed(){
        if(!playback.playing) return Math.max(0, Number(playback.baseElapsed) || 0);
        const dt=Math.max(0,(Date.now()-playback.updatedAtMs)/1000);
        const raw=(Number(playback.baseElapsed)||0)+dt;
        return playback.duration>0 ? Math.min(playback.duration,raw) : raw;
      }
      function emitPlaybackSnapshot(){ events.push({ type:'emit', title:playback.title, currentTrackKey }); }
      function rebuildTrayMenu(){}
      function idleLabel(){ return 'idle'; }
      function logEvent(){}
      async function loadTrackLyrics(info){ loads.push(info); events.push({ type:'load', title:info.title, key:info.trackKey }); }
      ${handleSrc}
      for(const s of steps) await handleMediaState(s);
      return { playback, currentTrackKey, loads };
    });
  `)();

  return scenario(steps, events, loads);
}

(async () => {
  const base = { title: 'Song', artist: 'Artist', album: '', duration: 180, elapsed: 10, playing: true, artworkUrl: '', appId: 'Brave' };

  // paused/resume
  let r = await runScenario([base, { ...base, playing: false, elapsed: 12 }, { ...base, playing: true, elapsed: 12 }]);
  check(r.loads.length === 1, 'paused/resume does not reload track');

  // seek
  r = await runScenario([base, { ...base, elapsed: 80 }]);
  check(r.loads.length === 1, 'seek does not reload track');
  check(Math.abs(r.playback.baseElapsed - 80) < 1.5, 'seek re-anchors elapsed');

  // loop
  r = await runScenario([{ ...base, elapsed: 175 }, { ...base, elapsed: 0 }]);
  check(Math.abs(r.playback.baseElapsed - 0) < 0.5, 'loop reset re-anchors');

  // track change
  r = await runScenario([base, { ...base, title: 'Other', elapsed: 0 }]);
  check(r.loads.length === 2, 'track change reloads');
  check(r.currentTrackKey.includes('other'), 'track key updates');

  // duration recover + update + sticky
  r = await runScenario([base, { ...base, duration: 0 }, { ...base, duration: 185 }]);
  check(r.playback.duration === 185, 'duration recover + update');
  r = await runScenario([base, { ...base, duration: 0 }]);
  check(r.playback.duration === 180, 'duration sticky on zero report');

  // paused secondary doesn't yank current playing
  r = await runScenario([base, { ...base, title: 'Ad', artist: '', duration: 9, playing: false }]);
  check(r.currentTrackKey.includes('song'), 'paused secondary ignored while playing');

  // junk filter
  r = await runScenario([{ title: 'Random tab', artist: '', duration: 0, elapsed: 0, playing: true, appId: 'Brave' }]);
  check(r.loads.length === 0, 'junk browser session filtered');

  console.log(`All handleMediaState tests passed (${checks} checks)`);
})().catch((e) => { console.error(e); process.exit(1); });
