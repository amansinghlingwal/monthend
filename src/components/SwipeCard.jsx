import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { buzz, sfx } from '../lib/sound.js';

const THRESHOLD = 90;   // px past which a release commits the swipe
const LEAN_AT = 30;     // px past which meter preview dots appear
const FLICK_V = 0.55;   // px/ms — a quick flick commits even if short

// Bold numbers so a doomscroller reads the price in under a second: ₹ amounts in lime, others in bold white.
const NUM_RE = /(₹[\d,]+|\d[\d:.,]*%?(?:\s?(?:AM|PM))?(?![A-Za-z\d]))/g;
function Emphasize({ text }) {
  return text.split(NUM_RE).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith('₹')
      ? <strong key={i} className="num font-bold text-lime">{part}</strong>
      : <strong key={i} className="num font-bold">{part}</strong>;
  });
}

/**
 * Draggable dilemma card.
 * Drag updates are written straight to the DOM inside requestAnimationFrame (no React re-render per
 * pointer move), so it stays at 60fps on low-end phones. Calls onSwipe(dir) after the fly-out.
 */
const SwipeCard = forwardRef(function SwipeCard({ card, onLean, onSwipe, flash }, ref) {
  const el = useRef(null);
  const acceptEl = useRef(null);
  const rejectEl = useRef(null);
  const drag = useRef(null);      // { x0, y0, x, y, samples: [{x,t}] }
  const raf = useRef(0);
  const busy = useRef(false);
  const leanRef = useRef(null);
  const armed = useRef(null);     // which side is past THRESHOLD (for the tick)

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const setLean = (v) => {
    if (leanRef.current === v) return;
    leanRef.current = v;
    onLean?.(v);
  };

  const paint = (x, y, lifted) => {
    const node = el.current;
    if (!node) return;
    node.style.transform = `translate3d(${x}px, ${y * 0.18}px, 0) rotate(${x / 15}deg) scale(${lifted ? 1.025 : 1})`;
    const a = Math.min(1, Math.max(0, x / THRESHOLD));
    const r = Math.min(1, Math.max(0, -x / THRESHOLD));
    acceptEl.current.style.opacity = a;
    acceptEl.current.style.transform = `rotate(-12deg) scale(${0.7 + 0.3 * a})`;
    rejectEl.current.style.opacity = r;
    rejectEl.current.style.transform = `rotate(12deg) scale(${0.7 + 0.3 * r})`;
  };

  const flyOut = (dir, velocity = 0) => {
    if (busy.current) return;
    busy.current = true;
    cancelAnimationFrame(raf.current);
    setLean(dir);
    sfx.swipe(dir);
    buzz(12);
    const node = el.current;
    const sign = dir === 'right' ? 1 : -1;
    const dist = (window.innerWidth || 400) + 220;
    const dur = Math.round(Math.max(190, Math.min(320, 320 - Math.abs(velocity) * 90)));
    const y = drag.current ? (drag.current.y - drag.current.y0) * 0.18 : 0;
    node.style.transition = `transform ${dur}ms cubic-bezier(.25,.75,.35,1), opacity ${dur}ms ease-in`;
    node.style.transform = `translate3d(${sign * dist}px, ${y + 40}px, 0) rotate(${sign * 30}deg)`;
    node.style.opacity = '0.9';
    acceptEl.current.style.opacity = dir === 'right' ? 1 : 0;
    rejectEl.current.style.opacity = dir === 'left' ? 1 : 0;
    drag.current = null;
    setTimeout(() => onSwipe(dir), dur - 40);
  };
  useImperativeHandle(ref, () => ({ fling: (dir) => flyOut(dir, 0) }));

  const onDown = (e) => {
    if (busy.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const node = el.current;
    node.style.transition = 'none';
    node.style.boxShadow = '0 0 0 1px var(--color-line), 0 30px 60px -18px rgba(0,0,0,.9)';
    drag.current = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, samples: [{ x: e.clientX, t: performance.now() }] };
    node.setPointerCapture?.(e.pointerId);
    paint(0, 0, true);
  };

  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    d.x = e.clientX;
    d.y = e.clientY;
    const now = performance.now();
    d.samples.push({ x: e.clientX, t: now });
    while (d.samples.length > 2 && now - d.samples[0].t > 90) d.samples.shift();
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const cur = drag.current;
      if (!cur) return;
      const dx = cur.x - cur.x0;
      paint(dx, cur.y - cur.y0, true);
      setLean(dx > LEAN_AT ? 'right' : dx < -LEAN_AT ? 'left' : null);
      const side = dx > THRESHOLD ? 'right' : dx < -THRESHOLD ? 'left' : null;
      if (side !== armed.current) {
        armed.current = side;
        if (side) { sfx.tick(); buzz(6); }
      }
    });
  };

  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    const dx = d.x - d.x0;
    // Release velocity over the last ~100ms *including* the moment of release, so a finger that
    // paused before lifting reads as 0 (no accidental flick).
    const now = performance.now();
    const recent = [...d.samples, { x: d.x, t: now }].filter((p) => now - p.t <= 100);
    const first = recent[0];
    const last = recent[recent.length - 1];
    const v = recent.length < 2 ? 0 : (last.x - first.x) / Math.max(16, last.t - first.t); // px/ms
    armed.current = null;
    const node = el.current;
    node.style.boxShadow = '0 0 0 1px var(--color-line)';
    if (Math.abs(dx) > THRESHOLD || (Math.abs(v) > FLICK_V && Math.abs(dx) > LEAN_AT && Math.sign(v) === Math.sign(dx))) {
      flyOut(dx > 0 ? 'right' : 'left', v);
      return;
    }
    // Not far enough: springy snap back with a little overshoot.
    drag.current = null;
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    node.style.transition = 'transform 520ms cubic-bezier(.34,1.56,.64,1)';
    acceptEl.current.style.transition = rejectEl.current.style.transition = 'opacity 180ms, transform 180ms';
    paint(0, 0, false);
    setTimeout(() => {
      if (acceptEl.current) acceptEl.current.style.transition = rejectEl.current.style.transition = 'none';
    }, 200);
    setLean(null);
  };

  return (
    // Outer layer owns the enter animation; inner layer owns drag transforms (they never fight).
    <div className="card-enter h-full w-full">
      <div
        ref={el}
        className={`swipe-card relative h-full w-full select-none rounded-3xl bg-surface p-5 will-change-transform ${flash ? 'flash-coral' : ''}`}
        style={{ touchAction: 'pan-y', boxShadow: '0 0 0 1px var(--color-line)', cursor: 'grab' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="group"
        aria-label={`${card.from}: ${card.text}`}
      >
        {/* Stamps */}
        <div
          ref={acceptEl}
          className="pointer-events-none absolute left-5 top-6 z-10 rounded-lg border-4 border-lime px-3 py-1 font-display text-2xl font-bold tracking-widest text-lime"
          style={{ opacity: 0, transform: 'rotate(-12deg) scale(.7)' }}
        >
          ACCEPT
        </div>
        <div
          ref={rejectEl}
          className="pointer-events-none absolute right-5 top-6 z-10 rounded-lg border-4 border-coral px-3 py-1 font-display text-2xl font-bold tracking-widest text-coral"
          style={{ opacity: 0, transform: 'rotate(12deg) scale(.7)' }}
        >
          REJECT
        </div>

        <div className="flex h-full flex-col">
          <div className="enter-1 flex min-w-0 items-center gap-2">
            <div className="min-w-0 truncate text-xs font-semibold uppercase tracking-wider text-muted">{card.from}</div>
            {card.lucky && (
              <span className="badge-pop shrink-0 rounded-full bg-lime px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">🍀 Lucky twist</span>
            )}
            {card.penalty && (
              <span className="badge-pop shrink-0 rounded-full bg-coral px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">Stingy streak ×3</span>
            )}
          </div>

          {/* Sized from the card's own box (container query units) so text fits a 320×568 phone
              and still fills a 430×932 one. overflow-y-auto is a last-resort safety net. */}
          <div className="card-body min-h-0 flex-1">
            <div className="flex min-h-full flex-col justify-center py-2" style={{ gap: 'clamp(8px, 4cqh, 18px)' }}>
              <div
                className="emoji-pop grid shrink-0 place-items-center rounded-2xl bg-raised"
                style={{ width: 'clamp(36px, 15cqh, 72px)', height: 'clamp(36px, 15cqh, 72px)', fontSize: 'clamp(20px, 8.5cqh, 40px)' }}
                aria-hidden
              >
                {card.emoji}
              </div>
              <p className="enter-2 card-text font-display font-medium leading-snug text-white"><Emphasize text={card.text} /></p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export default SwipeCard;
