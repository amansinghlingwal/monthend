import { useEffect, useRef, useState } from 'react';
import { inr } from '../lib/api.js';
import { TOTAL_DAYS } from '../game/engine.js';
import { isMuted, onMuteChange, setMuted, sfx } from '../lib/sound.js';

function MuteButton() {
  const [muted, setM] = useState(isMuted);
  useEffect(() => onMuteChange(setM), []);
  return (
    <button
      type="button"
      onClick={() => { const v = !muted; setMuted(v); if (!v) sfx.tap(); }}
      aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
      aria-pressed={!muted}
      className="press -my-1 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-raised text-[13px] text-muted hover:text-white"
      style={{ boxShadow: '0 0 0 1px var(--color-line)' }}
    >
      <span aria-hidden>{muted ? '🔇' : '🔊'}</span>
    </button>
  );
}

function useAnimatedNumber(value, ms = 650) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, b = value;
    if (a === b) return;
    const t0 = performance.now();
    let raf;
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const v = a + (b - a) * e;
      setShown(v);
      from.current = v;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/**
 * Lean preview dot: shows THAT a meter will move, never by how much or which way.
 * Size hints at a big vs small hit; colour is neutral on purpose.
 */
function Dot({ v, big }) {
  const s = big ? 9 : 5;
  return (
    <span className="flex h-3 items-center justify-center" aria-hidden>
      {v ? <span className="preview-dot block rounded-full bg-white" style={{ width: s, height: s }} /> : null}
    </span>
  );
}

export function Wallet({ money, day, hitKey, helpOpen, onHelp }) {
  const shown = useAnimatedNumber(money);
  // Bump the balance whenever money moves (debit or credit).
  const prev = useRef(money);
  const [bumpKey, setBumpKey] = useState(0);
  useEffect(() => {
    if (prev.current !== money) setBumpKey((k) => k + 1);
    prev.current = money;
  }, [money]);
  const pct = Math.min(1, (day - 1) / TOTAL_DAYS);
  return (
    <header className="relative rounded-2xl bg-surface px-3 py-2.5 min-[360px]:px-4 min-[360px]:py-3" style={{ boxShadow: '0 0 0 1px var(--color-line)' }}>
      <button
        type="button"
        onClick={onHelp}
        aria-label="How to play"
        aria-expanded={helpOpen}
        aria-controls="rules-overlay"
        className={`press absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold transition-colors ${
          helpOpen ? 'bg-lime text-ink' : 'bg-raised text-muted hover:text-white'
        }`}
        style={{ boxShadow: '0 0 0 1px var(--color-line)' }}
      >
        ?
      </button>
      <div className="flex items-center justify-between gap-2 pr-6">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-lime font-display text-sm font-bold text-ink">B</div>
          <div className="min-w-0 leading-tight">
            <div className="whitespace-nowrap text-[13px] font-semibold text-white">BrokePay <span className="text-lime">UPI</span></div>
            <div className="whitespace-nowrap text-[9px] uppercase tracking-wide text-muted min-[360px]:text-[10px] min-[360px]:tracking-wider">Available balance</div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div key={`${hitKey}-${bumpKey}`} style={{ fontSize: 'clamp(1.4rem, 7.2vw, 1.85rem)' }} className={`num font-display font-bold leading-none text-lime ${bumpKey ? 'bump' : ''} ${hitKey ? 'balance-hit' : ''}`}>
            {inr(shown)}
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-3 min-[360px]:mt-3">
        <div className="num shrink-0 text-xs font-semibold text-white">
          Day {Math.min(day, TOTAL_DAYS)} <span className="text-muted">/ {TOTAL_DAYS}</span>
        </div>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
          <div className="day-fill h-full rounded-full bg-lime" style={{ width: `${pct * 100}%` }} />
        </div>
        <MuteButton />
      </div>
    </header>
  );
}

function Meter({ icon, label, value, max, display, color, low, lean, big, delta }) {
  return (
    <div
      className={`relative min-w-0 flex-1 rounded-2xl bg-surface px-2 pb-1 pt-2 min-[360px]:px-3 min-[360px]:pt-2.5 ${delta ? 'meter-glow' : ''}`}
      style={{ boxShadow: '0 0 0 1px var(--color-line)', '--glow': delta ? (delta.v > 0 ? 'var(--color-lime)' : 'var(--color-coral)') : undefined }}
    >
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate text-[10px] font-semibold uppercase text-muted min-[360px]:text-[11px] min-[360px]:tracking-wide" title={`${icon} ${label}`}>
          {label}
        </span>
        <span className={`num shrink-0 text-[13px] font-bold min-[360px]:text-sm ${low ? 'low-pulse' : ''}`} style={{ color: low ? 'var(--color-coral)' : color }}>
          {display}
        </span>
      </div>
      <div className="relative mt-1.5 h-2 overflow-hidden min-[360px]:mt-2 rounded-full bg-raised">
        <div
          className="meter-fill h-full rounded-full"
          style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%`, background: low ? 'var(--color-coral)' : color }}
        />
      </div>
      <Dot v={lean} big={big} />
      {delta ? (
        <span
          key={delta.k}
          className="delta num absolute -top-2 right-2 rounded-md bg-ink px-1.5 text-[11px] font-bold"
          style={{ color: delta.v > 0 ? 'var(--color-lime)' : 'var(--color-coral)' }}
        >
          {delta.v > 0 ? '+' : ''}{delta.text}
        </span>
      ) : null}
    </div>
  );
}

export function Meters({ sanity, cgpa, dosti, lean, deltas }) {
  const d = (key, fmt) => (deltas?.[key] ? { k: deltas.k, v: deltas[key], text: fmt(deltas[key]) } : null);
  return (
    <div className="flex gap-1.5 min-[360px]:gap-2">
      <Meter icon="🧠" label="Sanity" value={sanity} max={100} display={`${sanity}%`} color="#E8EBF1"
        low={sanity <= 20} lean={lean?.sanity} big={Math.abs(lean?.sanity || 0) >= 10} delta={d('sanity', (v) => v)} />
      <Meter icon="📘" label="CGPA" value={cgpa - 4} max={6} display={cgpa.toFixed(1)} color="var(--color-sky)"
        low={cgpa < 5.6} lean={lean?.cgpa} big={Math.abs(lean?.cgpa || 0) >= 0.3} delta={d('cgpa', (v) => v.toFixed(2))} />
      <Meter icon="🤝" label="Dosti" value={dosti} max={100} display={`${dosti}%`} color="var(--color-amber)"
        low={dosti <= 20} lean={lean?.dosti} big={Math.abs(lean?.dosti || 0) >= 10} delta={d('dosti', (v) => v)} />
    </div>
  );
}
