'use strict';

// Realtime Windows-loopback DSP. All analysis is transient in memory; no audio
// samples are written to disk or logs. Falls back cleanly when capture/DSP
// data is unavailable.
//
// Features inspired by macOS-style vocal auto-sync, implemented honestly on
// Windows WASAPI: mid/side energy, centered-vocal confidence, pitch + pitch
// confidence, spectral flux onset, onset pulse, syllable attack scoring,
// pitch/intonation proxy, BPM estimation, rendering reactivity. No claim of
// perfect vocal isolation or guaranteed lyric-to-vocal offset correction.

function clamp(v, min, max) { return Math.min(max, Math.max(min, Number(v) || 0)); }
function dbToLinear(v) { return Math.pow(10, Number(v || 0) / 20); } // exported helper

function hann(n, i) { return 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)); }

function fft(re, im) {
  const n = re.length;
  // bit reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wlenRe = Math.cos(ang); const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1; let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j]; const uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe; im[i + j + len / 2] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe; wRe = nextWRe;
      }
    }
  }
}

function spectrumMagnitudes(samples, sampleRate = 48000) {
  const n = samples.length;
  const re = new Float64Array(n); const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (samples[i] || 0) * hann(n, i);
  fft(re, im);
  const half = n / 2;
  const mags = new Float64Array(half);
  for (let i = 0; i < half; i++) mags[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]) / n;
  return { mags, binHz: sampleRate / n };
}

function positiveSpectralFlux(mags, prevMags, loHz = 0, hiHz = Number.MAX_SAFE_INTEGER, binHz = 1) {
  let flux = 0; let total = 0;
  const lo = Math.max(1, Math.floor(loHz / binHz));
  const hi = Math.min(mags.length - 1, Math.ceil(hiHz / binHz));
  for (let i = lo; i <= hi; i++) {
    const prev = prevMags ? (prevMags[i] || 0) : 0;
    flux += Math.max(0, (mags[i] || 0) - prev);
    total += mags[i] || 0;
  }
  return { flux, total };
}

function bandEnergy(mags, loHz, hiHz, binHz) {
  let energy = 0;
  const lo = Math.max(1, Math.floor(loHz / binHz));
  const hi = Math.min(mags.length - 1, Math.ceil(hiHz / binHz));
  for (let i = lo; i <= hi; i++) energy += (mags[i] || 0) * (mags[i] || 0);
  return energy;
}

function rms(samples) {
  if (!samples || !samples.length) return 0;
  let sum = 0; for (let i = 0; i < samples.length; i++) sum += (samples[i] || 0) * (samples[i] || 0);
  return Math.sqrt(sum / samples.length);
}

function detectPitch(samples, sampleRate = 48000, minHz = 300, maxHz = 3400) {
  if (!samples || samples.length < 256 || sampleRate <= 0) return { pitchHz: 0, confidence: 0 };
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const centered = samples.map((v) => v - mean);
  const energy = centered.reduce((a, v) => a + v * v, 0);
  if (energy < 1e-8) return { pitchHz: 0, confidence: 0 };

  const minLag = Math.max(1, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / minHz));
  if (maxLag <= minLag) return { pitchHz: 0, confidence: 0 };

  let bestLag = -1; let bestScore = -1;
  // Autocorrelation pitch. Normalize by per-shift energy; require sustained periodicity.
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0; let denA = 0; let denB = 0;
    for (let i = 0; i < n - lag; i++) {
      const a = centered[i]; const b = centered[i + lag];
      num += a * b; denA += a * a; denB += b * b;
    }
    const den = Math.sqrt(denA * denB) + 1e-12;
    const score = num / den;
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }

  // Find local peaks near best and prefer shorter periods for octave-down errors.
  if (bestLag <= 0 || bestScore < 0.25) return { pitchHz: 0, confidence: clamp(bestScore, 0, 1) };
  let refinedLag = bestLag;
  // Check half period if it has nearly as strong periodicity (common octave error).
  const halfLag = Math.round(bestLag / 2);
  if (halfLag >= minLag) {
    let num = 0; let denA = 0; let denB = 0;
    for (let i = 0; i < n - halfLag; i++) { const a=centered[i]; const b=centered[i+halfLag]; num+=a*b; denA+=a*a; denB+=b*b; }
    const halfScore = num / (Math.sqrt(denA*denB)+1e-12);
    if (halfScore > bestScore * 0.9) refinedLag = halfLag;
  }
  const pitchHz = sampleRate / refinedLag;
  return { pitchHz: clamp(pitchHz, minHz, maxHz), confidence: clamp(bestScore, 0, 1) };
}

function midSide(left, right) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  const mid = new Float32Array(n); const side = new Float32Array(n);
  for (let i = 0; i < n; i++) { mid[i] = ((left[i] || 0) + (right[i] || 0)) * 0.5; side[i] = ((left[i] || 0) - (right[i] || 0)) * 0.5; }
  return { mid, side };
}

function estimateBPM(onsetEnvelope, hopSeconds = 512 / 48000, minBPM = 60, maxBPM = 200) {
  if (!onsetEnvelope || onsetEnvelope.length < 16) return { bpm: 0, confidence: 0 };
  const n = onsetEnvelope.length;
  const mean = onsetEnvelope.reduce((a, b) => a + b, 0) / n;
  const x = onsetEnvelope.map((v) => Math.max(0, v - mean));
  const total = x.reduce((a, v) => a + v * v, 0);
  if (total < 1e-9) return { bpm: 0, confidence: 0 };

  const minLag = Math.max(1, Math.floor((60 / maxBPM) / hopSeconds));
  const maxLag = Math.min(n - 2, Math.ceil((60 / minBPM) / hopSeconds));
  if (maxLag <= minLag) return { bpm: 0, confidence: 0 };
  let bestLag = -1; let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0; let denA = 0; let denB = 0;
    for (let i = lag; i < n; i++) { const a=x[i]; const b=x[i-lag]; num += a*b; denA += a*a; denB += b*b; }
    const score = num / (Math.sqrt(denA*denB)+1e-12);
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  if (bestLag <= 0 || bestScore < 0.15) return { bpm: 0, confidence: clamp(bestScore,0,1) };
  let bpm = 60 / (bestLag * hopSeconds);
  // Fold tempo into requested range if we found a half/double period.
  while (bpm < minBPM && bpm * 2 <= maxBPM) bpm *= 2;
  while (bpm > maxBPM && bpm / 2 >= minBPM) bpm /= 2;
  return { bpm: clamp(bpm,minBPM,maxBPM), confidence: clamp(bestScore,0,1) };
}

class RealtimeAudioAnalysis {
  constructor({ sampleRate = 48000, frameSize = 1024, hopSize = 512, vocalMinHz = 300, vocalMaxHz = 3400 } = {}) {
    this.sampleRate = sampleRate;
    this.frameSize = frameSize;
    this.hopSize = hopSize;
    this.vocalMinHz = vocalMinHz;
    this.vocalMaxHz = vocalMaxHz;
    this.midHop = new Float32Array(hopSize); this.sideHop = new Float32Array(hopSize);
    this.hopFill = 0;
    this.frame = [];
    this.sideFrame = [];
    this.prevMags = null;
    this.onsetEnvelope = [];
    this.onsetPulse = 0;
    this.onsetBaseline = 0.0001;
    this.state = {
      available: false, sampleRate, rms: 0, midPower: 0, sidePower: 0,
      vocalConfidence: 0, pitchHz: 0, pitchConfidence: 0,
      vocalIntonation: 0.5, vocalOnset: 0, syllableAttack: 0,
      bpm: 0, bpmConfidence: 0, error: null
    };
  }

  setAvailable(available, error = null) { this.state.available = Boolean(available); this.state.error = error || null; return this.state; }

  processStereo(left, right) {
    const n = Math.min(left?.length || 0, right?.length || 0);
    if (!n) return this.state;
    const { mid, side } = midSide(left, right);
    for (let i = 0; i < n; i++) {
      this.midHop[this.hopFill] = mid[i]; this.sideHop[this.hopFill] = side[i];
      this.frame.push(mid[i]); if (this.frame.length > this.frameSize) this.frame.shift();
      this.sideFrame.push(side[i]); if (this.sideFrame.length > this.frameSize) this.sideFrame.shift();
      this.hopFill++;
      if (this.hopFill === this.hopSize) { this.hopFill = 0; this.processHop(); }
    }
    return this.state;
  }

  processMono(samples) { const s = samples || []; return this.processStereo(s, s); }

  processHop() {
    const hopMid = Array.from(this.midHop); const hopSide = Array.from(this.sideHop);
    const hopRms = rms(hopMid);
    let midPower=0; let sidePower=0; for (let i=0;i<this.hopSize;i++){midPower += hopMid[i]*hopMid[i]; sidePower += hopSide[i]*hopSide[i];}
    midPower /= this.hopSize; sidePower /= this.hopSize;
    const vocalConfidence = clamp(midPower / (midPower + sidePower + 1e-9), 0, 1);

    if (this.frame.length < this.frameSize) return this.state;
    const padded = this.frame.slice(-this.frameSize);
    const { mags, binHz } = spectrumMagnitudes(padded, this.sampleRate);
    const fluxData = positiveSpectralFlux(mags, this.prevMags, this.vocalMinHz, this.vocalMaxHz, binHz);
    this.prevMags = mags;
    const vocalEnergy = bandEnergy(mags,this.vocalMinHz,this.vocalMaxHz,binHz);
    const totalEnergy = bandEnergy(mags,80,Math.min(8000,this.sampleRate/2),binHz)+1e-12;
    const vocalBandRatio = clamp(vocalEnergy / totalEnergy,0,1);
    const flux = fluxData.flux / Math.max(1, (this.vocalMaxHz - this.vocalMinHz) / binHz / 8);
    // adaptive onset + syllable attack
    const onsetRaw = flux;
    this.onsetBaseline = this.onsetBaseline * 0.96 + onsetRaw * 0.04 + 1e-7;
    const threshold = this.onsetBaseline * 1.55 + 1e-6;
    const attack = clamp((onsetRaw - threshold) / (threshold * 3 + 1e-9),0,1);
    this.onsetPulse = Math.max(this.onsetPulse * 0.78, attack);
    this.onsetEnvelope.push(onsetRaw); if (this.onsetEnvelope.length > 900) this.onsetEnvelope.shift(); // ~8s

    const pitch = detectPitch(padded, this.sampleRate, this.vocalMinHz, this.vocalMaxHz);
    const pitchConfidence = clamp(pitch.confidence,0,1);
    const pitchHz = pitch.pitchHz || 0;
    // `vocalIntonation` is a rendering proxy: pitch height + spectral brightness
    // + centered vocal confidence. It is not a proof of actual singing.
    const pitchNormalized = pitchConfidence > 0.35 && pitchHz > 0
      ? clamp((Math.log2(pitchHz / 120) / 3) + 0.5,0,1)
      : 0.5;
    const intonation = clamp(0.35 * pitchNormalized + 0.25 * vocalBandRatio + 0.2 * vocalConfidence + 0.2 * this.onsetPulse,0,1);
    const tempo = estimateBPM(this.onsetEnvelope, this.hopSize / this.sampleRate);

    this.state = {
      ...this.state,
      available: true,
      sampleRate: this.sampleRate,
      rms: hopRms,
      midPower,
      sidePower,
      vocalConfidence,
      pitchHz,
      pitchConfidence,
      vocalIntonation: intonation,
      vocalOnset: clamp(this.onsetPulse,0,1),
      syllableAttack: clamp(0.55 * this.onsetPulse + 0.45 * attack,0,1),
      bpm: tempo.bpm,
      bpmConfidence: tempo.confidence,
      timestamp: Date.now()
    };
    return this.state;
  }
}

function renderingReactivity(state = {}) {
  const intonation = clamp(state.vocalIntonation ?? 0.5,0,1);
  const onset = clamp(state.vocalOnset ?? 0,0,1);
  const attack = clamp(state.syllableAttack ?? onset,0,1);
  return {
    syllableLiftPx: clamp(1.4 + onset * 1.8 + attack * 0.8,1.4,3.8),
    syllableScale: clamp(1.04 + onset * 0.07 + (intonation - 0.5) * 0.04,1.0,1.14),
    vocalGlow: clamp(0.35 + onset * 0.45 + intonation * 0.25,0.25,1.0),
    pitchScale: clamp(1 + (intonation - 0.5) * 0.22,0.9,1.12)
  };
}

module.exports = {
  clamp, dbToLinear, hann, fft, spectrumMagnitudes, positiveSpectralFlux, bandEnergy, rms,
  detectPitch, midSide, estimateBPM, RealtimeAudioAnalysis, renderingReactivity
};
