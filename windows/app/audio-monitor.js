'use strict';

// Milestone 5: real-time audio analysis (Windows WASAPI loopback + DSP).
// Spawns native/wasapi-loopback.exe, feeds stereo frames to
// RealtimeAudioAnalysis and publishes a stable state object for snapshots.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function createAudioMonitor({ app, appDir, RealtimeAudioAnalysis, isQuitting, onChange }) {
  const state = {
    available: false, sampleRate: 48000, rms: 0, midPower: 0, sidePower: 0,
    vocalConfidence: 0, pitchHz: 0, pitchConfidence: 0,
    vocalIntonation: 0.5, vocalOnset: 0, syllableAttack: 0,
    bpm: 0, bpmConfidence: 0, error: null
  };
  let audioProc = null;
  let audioRemainder = Buffer.alloc(0);
  let audioAnalysis = null;
  let lastAudioEmitAt = 0;

  function clampAudio(v, min, max) { return Math.max(min, Math.min(max, Number(v) || 0)); }

  function emitAudioSnapshot(force = false) {
    const now = Date.now();
    if (!force && now - lastAudioEmitAt < 75) return;
    lastAudioEmitAt = now;
    onChange();
  }

  function startAudioAnalysis() {
    if (process.platform !== 'win32' || audioProc || isQuitting()) return;
    const exe = app.isPackaged
      ? path.join(process.resourcesPath, 'native', 'wasapi-loopback.exe')
      : path.join(appDir, 'native', 'wasapi-loopback.exe');
    if (!fs.existsSync(exe)) {
      Object.assign(state, { available: false, error: 'wasapi-loopback.exe not found; timestamp sync fallback active' });
      emitAudioSnapshot(true);
      return;
    }

    const sampleRate = Number(state.sampleRate) || 48000;
    audioAnalysis = new RealtimeAudioAnalysis({ sampleRate });
    Object.assign(state, audioAnalysis.setAvailable(false, null));
    audioRemainder = Buffer.alloc(0);

    audioProc = spawn(exe, [], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    let stderrBuffer = '';
    audioProc.stderr.on('data', (chunk) => {
      stderrBuffer += chunk.toString('utf8');
      const lines = stderrBuffer.split(/\r?\n/); stderrBuffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const meta = JSON.parse(line);
          if (meta.sampleRate) {
            state.sampleRate = Number(meta.sampleRate) || state.sampleRate;
            if (audioAnalysis) audioAnalysis.sampleRate = state.sampleRate;
          }
          if (meta.error) state.error = String(meta.error);
        } catch (_) {
          // Non-JSON diagnostics from native helper are ignored; no secrets logged.
        }
      }
    });

    audioProc.stdout.on('data', (chunk) => {
      try {
        const buf = audioRemainder.length ? Buffer.concat([audioRemainder, chunk]) : chunk;
        const completeBytes = Math.floor(buf.length / 8) * 8;
        if (completeBytes <= 0) { audioRemainder = buf; return; }
        const complete = buf.slice(0, completeBytes);
        audioRemainder = buf.slice(completeBytes);
        const frames = completeBytes / 8; // float32 stereo interleaved
        const left = new Float32Array(frames); const right = new Float32Array(frames);
        for (let i = 0; i < frames; i++) {
          left[i] = complete.readFloatLE(i * 8);
          right[i] = complete.readFloatLE(i * 8 + 4);
        }
        if (audioAnalysis) Object.assign(state, audioAnalysis.processStereo(left, right));
        emitAudioSnapshot(false);
      } catch (_) {}
    });

    audioProc.on('error', (err) => {
      Object.assign(state, { available: false, error: String(err && err.message) });
      emitAudioSnapshot(true);
    });

    audioProc.on('exit', () => {
      audioProc = null;
      audioRemainder = Buffer.alloc(0);
      if (audioAnalysis) {
        Object.assign(state, audioAnalysis.setAvailable(false, state.error || 'audio helper exited; timestamp sync fallback active'));
      }
      emitAudioSnapshot(true);
    });

    emitAudioSnapshot(true);
  }

  function stopAudioAnalysis() {
    if (audioProc) {
      try { audioProc.kill(); } catch (_) {}
      audioProc = null;
    }
    audioRemainder = Buffer.alloc(0);
    audioAnalysis = null;
    Object.assign(state, {
      available: false, vocalOnset: 0, syllableAttack: 0,
      pitchHz: 0, pitchConfidence: 0, vocalIntonation: 0.5
    });
    emitAudioSnapshot(true);
  }

  return { state, clampAudio, startAudioAnalysis, stopAudioAnalysis };
}

module.exports = { createAudioMonitor };
