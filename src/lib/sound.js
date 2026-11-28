// Tiny synthesized sound engine (Web Audio API). No audio files, no network, ~0 KB of assets.
// Browsers only allow audio after a user gesture, so unlock() runs on the first tap/click.
import { store } from './api.js';

const KEY = 'monthend_muted';
let ctx = null;
let master = null;
let muted = store.get(KEY) === '1';
const listeners = new Set();

function ac() {
  if (muted) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    // Gentle compressor so stacked sounds never clip on phone speakers.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function unlock() { ac(); }

export function isMuted() { return muted; }
export function setMuted(v) {
  muted = v;
  store.set(KEY, v ? '1' : '0');
  if (v && ctx) ctx.suspend().catch(() => {});
  if (!v) ac();
  listeners.forEach((fn) => fn(v));
}
export function onMuteChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Haptic feedback (Android Chrome; iOS ignores it). Silenced together with sound. */
export function buzz(pattern) {
  if (muted) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

function tone({ f, f2, type = 'sine', dur = 0.15, vol = 0.25, at = 0, attack = 0.006 }) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

let noiseBuf = null;
function noise({ dur = 0.2, vol = 0.2, f = 1200, f2 = 400, q = 0.8, at = 0, type = 'bandpass' }) {
  const c = ac();
  if (!c) return;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 0.6, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const filt = c.createBiquadFilter();
  filt.type = type;
  filt.Q.value = q;
  filt.frequency.setValueAtTime(f, t);
  filt.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filt).connect(g).connect(master);
  src.start(t);
  src.stop(t + dur + 0.02);
}

export const sfx = {
  /** Card flying off-screen. */
  swipe(dir) {
    noise({ dur: 0.24, vol: 0.22, f: dir === 'right' ? 900 : 1600, f2: dir === 'right' ? 2600 : 500, q: 0.9 });
  },
  /** Crossing the accept/reject threshold while dragging. */
  tick() { tone({ f: 1800, type: 'triangle', dur: 0.035, vol: 0.08 }); },
  /** Soft confirmation when no money moved. */
  accept() {
    tone({ f: 523, type: 'triangle', dur: 0.12, vol: 0.14, at: 0.05 });
    tone({ f: 784, type: 'triangle', dur: 0.16, vol: 0.14, at: 0.12 });
  },
  reject() {
    tone({ f: 330, f2: 220, type: 'triangle', dur: 0.18, vol: 0.16, at: 0.05 });
  },
  /** BrokePay debit "ding" — heavier with a thud for big expenses. */
  debit(amount) {
    tone({ f: 988, type: 'sine', dur: 0.14, vol: 0.18, at: 0.06 });
    tone({ f: 740, type: 'sine', dur: 0.22, vol: 0.16, at: 0.14 });
    if (amount >= 700) {
      tone({ f: 120, f2: 48, type: 'sine', dur: 0.32, vol: 0.4, at: 0.04 });
      noise({ dur: 0.12, vol: 0.12, f: 400, f2: 120, type: 'lowpass', at: 0.04 });
    }
  },
  /** Money in: coin ka-ching. */
  credit() {
    tone({ f: 1319, type: 'square', dur: 0.08, vol: 0.07, at: 0.05 });
    tone({ f: 1760, type: 'square', dur: 0.22, vol: 0.07, at: 0.12 });
    tone({ f: 2637, type: 'sine', dur: 0.25, vol: 0.06, at: 0.12 });
  },
  /** Lucky Twist sparkle. */
  twist() {
    [784, 988, 1175, 1568].forEach((f, i) => tone({ f, type: 'triangle', dur: 0.22, vol: 0.12, at: i * 0.07 }));
  },
  /** Stingy Streak penalty card arrives. */
  penalty() {
    tone({ f: 110, type: 'sawtooth', dur: 0.38, vol: 0.09 });
    tone({ f: 116, type: 'sawtooth', dur: 0.38, vol: 0.09 });
  },
  /** UI tap (help, mute, restart). */
  tap() { tone({ f: 1200, type: 'sine', dur: 0.04, vol: 0.07 }); },
  /** Game over: sad descending "wah wah wah wahhh". */
  lose() {
    [392, 370, 349, 330].forEach((f, i) =>
      tone({ f, f2: i === 3 ? 262 : undefined, type: 'triangle', dur: i === 3 ? 0.8 : 0.3, vol: 0.18, at: i * 0.32 }));
  },
  /** Survived the month. */
  win() {
    [523, 659, 784, 1047].forEach((f, i) => tone({ f, type: 'triangle', dur: 0.22, vol: 0.16, at: i * 0.1 }));
    tone({ f: 1047, type: 'sine', dur: 0.7, vol: 0.12, at: 0.42 });
    tone({ f: 1319, type: 'sine', dur: 0.7, vol: 0.1, at: 0.42 });
  },
};
