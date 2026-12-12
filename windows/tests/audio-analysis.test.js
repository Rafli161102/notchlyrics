'use strict';
const assert = require('assert');
const a = require('../audio-analysis');

let checks=0;function check(c,n){checks++;assert(c,n);}

function sine(freq,sampleRate,n,amp=0.5,phase=0){const out=new Float32Array(n);for(let i=0;i<n;i++)out[i]=amp*Math.sin(2*Math.PI*freq*i/sampleRate+phase);return out;}

const sr=48000;
const s=sine(440,sr,2048,0.6);
const p=a.detectPitch(s,sr,300,3400);
check(Math.abs(p.pitchHz-440)<15, `440 pitch ${JSON.stringify(p)}`);
check(p.confidence>0.45, `pitch confidence ${p.confidence}`);

let silence=new Float32Array(2048);let z=a.detectPitch(silence,sr);check(z.pitchHz===0&&z.confidence===0,'silence pitch');
let clicks=[];const hop=512;const hopSec=hop/sr;
// 120 BPM clicks = 0.5s period, ~4 seconds
for(let i=0;i<sr*4;i++){ const click = i % Math.round(sr*.5) < 20 ? .8 : 0; clicks.push(click); }
let env=[];let prev=null;let acc=new Float32Array(hop);let fill=0;
// synthetic onset envelope at 120 BPM rather than full FFT test
for(let i=0;i<128;i++){ env.push(i % Math.round(.5 / hopSec) === 0 ? 1 : 0.02); }
const tempo=a.estimateBPM(env,hopSec,60,200);
check(Math.abs(tempo.bpm-120)<8, `BPM ${JSON.stringify(tempo)}`);

const m=a.midSide(Float32Array.from([1,1,1]),Float32Array.from([1,1,1]));check(m.mid[0]===1&&m.side[0]===0,'mid/side');
// centered vocal + anti-phase instruments
let l=new Float32Array(1024),r=new Float32Array(1024);for(let i=0;i<1024;i++){const v=.2*Math.sin(i/10);const inst=.4*Math.sin(i/3);l[i]=v+inst;r[i]=v-inst;}
const ms=a.midSide(l,r);let midP=0,sideP=0;for(let i=0;i<ms.mid.length;i++){midP+=ms.mid[i]**2;sideP+=ms.side[i]**2;}check(midP < sideP*4,'mid/side vocal confidence basic');

const rt=new a.RealtimeAudioAnalysis({sampleRate:sr});
const audio=sine(220,sr,sr,0.4);rt.processStereo(audio,audio);check(rt.state.rms>.1&&rt.state.pitchHz>0,'realtime output');
check(a.renderingReactivity({vocalOnset:.8,vocalIntonation:.8,syllableAttack:.9}).syllableLiftPx>2,'rendering reactivity');

console.log(`Audio analysis tests passed (${checks} checks)`);
