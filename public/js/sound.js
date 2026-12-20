// Synthesized sounds (Web Audio, no files).
let ctx = null; let muted = localStorage.getItem('sc-muted') === '1';
const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

function noiseBuffer(c, dur) {
  const b = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  return b;
}
// Wooden "thock": filtered noise click + short low body.
function knock(t, { freq = 1800, q = 1.2, gain = 0.55, body = 190, bodyGain = 0.35, dur = 0.07 } = {}) {
  const c = ac(); const out = c.createGain(); out.gain.value = 1; out.connect(c.destination);
  const n = c.createBufferSource(); n.buffer = noiseBuffer(c, dur);
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(f).connect(g).connect(out); n.start(t);
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(body, t); o.frequency.exponentialRampToValueAtTime(body * 0.6, t + 0.08);
  const og = c.createGain(); og.gain.setValueAtTime(bodyGain, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(og).connect(out); o.start(t); o.stop(t + 0.1);
}
function tone(t, freq, dur, { type = 'sine', gain = 0.15, attack = 0.005 } = {}) {
  const c = ac(); const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}

// ---- piece sounds: struck wood, rendered once into a buffer and replayed with slight variation.
// A hit is a filtered noise tick plus damped resonant modes [Hz, level, decay s].
function strike(data, rate, at, modes, [tickLevel, tickDecay], level = 1) {
  const start = Math.floor(at * rate); let low = 0, lower = 0;
  for (let i = start; i < data.length; i++) {
    const t = (i - start) / rate;
    const warp = t + 0.00035 * (1 - Math.exp(-t / 0.005)); // pitch falls about 7% as the impact settles
    let v = 0;
    for (const [f, a, d] of modes) v += a * Math.exp(-t / d) * Math.sin(2 * Math.PI * f * warp);
    low += (Math.random() * 2 - 1 - low) * 0.55; lower += (low - lower) * 0.12; // noise band, roughly 1-6 kHz
    data[i] += level * (v + (low - lower) * tickLevel * Math.exp(-t / tickDecay)) * Math.min(1, t / 0.0004);
  }
}
const bar = (f, d) => [[f, 1, d], [f * 3.93, 0.28, d * 0.35], [f * 9.2, 0.1, d * 0.15]]; // struck wooden bar
const PLACE = [[410, 1, 0.03], [640, 0.5, 0.022], [1180, 0.35, 0.014], [2350, 0.18, 0.008], [165, 0.45, 0.045]];
const CLACK = [[720, 1, 0.022], [1450, 0.6, 0.014], [2900, 0.4, 0.008], [4300, 0.2, 0.005], [260, 0.5, 0.035]];
const THUD = [[300, 1, 0.045], [520, 0.5, 0.03], [150, 0.7, 0.06], [980, 0.25, 0.016]];
const WOOD = { // hits: [start s, modes, [tick level, tick decay s], level]
  move: { dur: 0.24, peak: 0.7, hits: [[0, PLACE, [0.5, 0.0025]]] },
  // A piece knocks the other off its square, then lands.
  capture: { dur: 0.34, peak: 0.95, hits: [[0, CLACK, [0.9, 0.003]], [0.045, THUD, [0.4, 0.004], 0.8]] },
  check: { dur: 0.6, peak: 0.9, hits: [[0, CLACK, [0.7, 0.003]], [0, bar(988, 0.11), [0.15, 0.002], 0.4], [0.085, bar(1319, 0.17), [0.1, 0.002], 0.36]] },
};
const rendered = {};
function wood(t, name, gain = 1, pitch = 1) {
  const c = ac();
  if (!rendered[name]) {
    const { dur, peak, hits } = WOOD[name], rate = c.sampleRate;
    const buffer = c.createBuffer(1, Math.ceil(rate * dur), rate), data = buffer.getChannelData(0);
    for (const [at, modes, tick, level] of hits) strike(data, rate, at, modes, tick, level);
    // Two early reflections give the knock a table under it.
    const dry = data.slice(), near = Math.floor(0.011 * rate), far = Math.floor(0.023 * rate);
    let top = 0;
    for (let i = 0; i < data.length; i++) { data[i] += 0.16 * (dry[i - near] || 0) + 0.09 * (dry[i - far] || 0); top = Math.max(top, Math.abs(data[i])); }
    for (let i = 0; i < data.length; i++) data[i] *= peak / top * Math.min(1, (data.length - i) / (0.01 * rate));
    rendered[name] = buffer;
  }
  const source = c.createBufferSource(); source.buffer = rendered[name];
  source.playbackRate.value = pitch * (0.97 + Math.random() * 0.06);
  const g = c.createGain(); g.gain.value = gain * (0.92 + Math.random() * 0.16);
  source.connect(g).connect(c.destination); source.start(t);
}
const SOUNDS = {
  move: (t) => wood(t, 'move'),
  capture: (t) => wood(t, 'capture'),
  castle: (t) => { wood(t, 'move'); wood(t + 0.11, 'move', 0.8, 0.88); },
  check: (t) => wood(t, 'check'),
  promote: (t) => { wood(t, 'move'); [523, 659, 784, 1047].forEach((f, i) => tone(t + 0.04 + i * 0.05, f, 0.22, { type: 'triangle', gain: 0.08 })); },
  premove: (t) => tone(t, 1400, 0.05, { type: 'sine', gain: 0.05 }),
  notify: (t) => { tone(t, 660, 0.12, { gain: 0.08 }); tone(t + 0.1, 990, 0.18, { gain: 0.07 }); },
  // Corrupted, bit-crushed buzz for hallucinated moves.
  illegal: (t) => {
    const c = ac(); const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(110, t);
    o.frequency.setValueAtTime(87, t + 0.05); o.frequency.setValueAtTime(140, t + 0.09); o.frequency.setValueAtTime(65, t + 0.13);
    const sh = c.createWaveShaper(); const curve = new Float32Array(256); for (let i = 0; i < 256; i++) curve[i] = Math.round(((i / 128) - 1) * 4) / 4; sh.curve = curve;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1200;
    const g = c.createGain(); g.gain.setValueAtTime(0.13, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(sh).connect(f).connect(g).connect(c.destination); o.start(t); o.stop(t + 0.25);
    knock(t, { freq: 700, gain: 0.5, body: 90, bodyGain: 0.5, dur: 0.12 });
  },
  void: (t) => { tone(t, 220, 0.18, { type: 'sawtooth', gain: 0.05 }); tone(t + 0.05, 160, 0.25, { type: 'sawtooth', gain: 0.05 }); },
  end: (t) => { [392, 494, 587].forEach((f) => tone(t, f, 0.7, { type: 'triangle', gain: 0.07, attack: 0.02 })); tone(t + 0.18, 784, 0.8, { type: 'sine', gain: 0.06, attack: 0.02 }); },
  start: (t) => { tone(t, 587, 0.12, { type: 'triangle', gain: 0.07 }); tone(t + 0.09, 880, 0.2, { type: 'triangle', gain: 0.07 }); },
};

// ---- coin-flip showdown
function noise(t, dur, { type = 'bandpass', freq = 1000, q = 1, gain = 0.3, sweepTo = null, attack = 0.005 } = {}) {
  const c = ac(); const n = c.createBufferSource(); const len = Math.floor(c.sampleRate * dur); const b = c.createBuffer(1, len, c.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; n.buffer = b;
  const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur); f.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(c.destination); n.start(t); n.stop(t + dur + 0.02);
}
function sweep(t, f0, f1, dur, { type = 'sine', gain = 0.2 } = {}) {
  const c = ac(); const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}
// Metallic ring: inharmonic partials like a struck coin.
function ting(t, base = 2400, gain = 0.07, dur = 0.9) { [1, 2.76, 5.4, 8.93].forEach((m, i) => tone(t, base * m, dur / (1 + i * 0.6), { type: 'sine', gain: gain / (1 + i), attack: 0.002 })); }
Object.assign(SOUNDS, {
  summon: (t) => {
    noise(t,.36,{freq:280,sweepTo:3900,q:1.6,gain:.21,attack:.24});
    [196,294,392,587].forEach((f,i)=>tone(t+i*.068,f,.31,{type:'triangle',gain:.072,attack:.028}));
    sweep(t+.32,168,48,.44,{gain:.33});
    knock(t+.34,{freq:1250,gain:.26,body:96,bodyGain:.25,dur:.13});
    [784,1175,1568].forEach((f,i)=>ting(t+.34+i*.062,f,.045,.85));
  },
  whoosh: (t) => noise(t, 0.45, { freq: 400, sweepTo: 2600, q: 0.8, gain: 0.25, attack: 0.18 }),
  coinTing: (t) => ting(t, 2300, 0.06, 1.1),
  coinFlick: (t) => { knock(t, { freq: 3800, gain: 0.5, body: 600, bodyGain: 0.08, dur: 0.04 }); ting(t + 0.01, 2900, 0.06, 0.5); },
  coinSpin: (t) => { for (let i = 0; i < 14; i++) { const k = i / 14; ting(t + 0.06 + Math.pow(k, 1.6) * 1.3, 2600 + 900 * Math.sin(i), 0.018 + 0.02 * (1 - Math.abs(k - 0.4)), 0.12); } noise(t, 1.4, { freq: 1800, sweepTo: 700, q: 2, gain: 0.04, attack: 0.3 }); },
  coinLand: (t) => { knock(t, { freq: 3000, gain: 0.6, body: 320, bodyGain: 0.2, dur: 0.05 }); ting(t, 2200, 0.08, 1.2); knock(t + 0.09, { freq: 3400, gain: 0.2, bodyGain: 0.05, dur: 0.03 }); ting(t + 0.09, 2350, 0.03, 0.6); },
  reveal: (t) => { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(t + i * 0.06, f, 0.5, { type: 'triangle', gain: 0.07 })); tone(t + 0.3, 1568, 0.9, { gain: 0.05, attack: 0.02 }); },
  doom: (t) => { sweep(t, 110, 52, 1.4, { type: 'sawtooth', gain: 0.09 }); sweep(t, 116, 55, 1.4, { type: 'sawtooth', gain: 0.07 }); tone(t, 41, 1.6, { type: 'sine', gain: 0.25, attack: 0.05 }); noise(t, 1.2, { type: 'lowpass', freq: 300, gain: 0.12, attack: 0.1 }); },
  slam: (t) => { sweep(t, 140, 32, 0.6, { gain: 0.6 }); noise(t, 0.5, { type: 'lowpass', freq: 900, sweepTo: 120, gain: 0.55, attack: 0.002 }); knock(t, { freq: 600, gain: 0.9, body: 70, bodyGain: 0.8, dur: 0.15 }); },
  shatter: (t) => { noise(t, 0.9, { type: 'highpass', freq: 3000, gain: 0.22, attack: 0.002 }); for (let i = 0; i < 26; i++) { const dt = Math.pow(Math.random(), 1.8) * 1.1; knock(t + dt, { freq: 1500 + Math.random() * 3500, gain: 0.05 + Math.random() * 0.18 * (1 - dt), body: 300 + Math.random() * 500, bodyGain: 0.03, dur: 0.03 + Math.random() * 0.04 }); } },
  victory: (t) => { [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.4]].forEach(([f, d]) => { tone(t + d, f, 0.6, { type: 'triangle', gain: 0.09, attack: 0.01 }); tone(t + d, f * 2, 0.4, { gain: 0.03 }); }); [523, 659, 784].forEach((f) => tone(t + 0.4, f, 1.3, { type: 'sawtooth', gain: 0.02, attack: 0.08 })); },
  leap: (t) => { noise(t, 0.55, { freq: 2400, sweepTo: 300, q: 0.9, gain: 0.25, attack: 0.05 }); sweep(t, 300, 900, 0.3, { type: 'triangle', gain: 0.05 }); },
  counter: (t) => { knock(t, { freq: 900, gain: 1, body: 80, bodyGain: 0.9, dur: 0.14 }); sweep(t, 160, 40, 0.5, { gain: 0.5 }); noise(t + 0.02, 0.3, { type: 'bandpass', freq: 2200, q: 0.7, gain: 0.25 }); sweep(t + 0.08, 900, 120, 0.5, { type: 'square', gain: 0.04 }); },
});
export function play(name) {
  if (muted || !SOUNDS[name]) return;
  try { const c = ac(); if (c.state === 'suspended') c.resume(); SOUNDS[name](c.currentTime + 0.005); } catch {}
}
export const isMuted = () => muted;
export function setMuted(v) { muted = v; localStorage.setItem('sc-muted', v ? '1' : '0'); }
