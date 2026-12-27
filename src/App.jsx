import { useCallback, useEffect, useRef, useState } from 'react';
import { CARD_BY_ID } from './data/cards.js';
import { newGame, swipe } from './game/engine.js';
import { parseSeed, randomSeed } from './game/rng.js';
import { fetchStats, inr, postSwipe } from './lib/api.js';
import SwipeCard from './components/SwipeCard.jsx';
import { Meters, Wallet } from './components/Hud.jsx';
import GameOver from './components/GameOver.jsx';
import { buzz, sfx, unlock } from './lib/sound.js';

function readChallenge() {
  const p = new URLSearchParams(window.location.search);
  const seed = parseSeed(p.get('seed'));
  const beat = Number.parseInt(p.get('beat'), 10);
  const rival = (p.get('name') || '').trim().slice(0, 24) || 'your friend';
  return {
    seed,
    challenge: seed != null && beat >= 1 && beat <= 30 ? { beat, rival } : null,
  };
}

const initial = readChallenge();

export default function App() {
  const [game, setGame] = useState(() => newGame(initial.seed ?? randomSeed()));
  const [challenge, setChallenge] = useState(initial.challenge);
  const [stats, setStats] = useState(null);
  const [lean, setLean] = useState(null);
  const [toast, setToast] = useState(null);
  const [pill, setPill] = useState(null);
  const [twist, setTwist] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [deltas, setDeltas] = useState(null);
  const [hitKey, setHitKey] = useState(0);
  const [flash, setFlash] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const cardRef = useRef(null);
  const timers = useRef({});

  useEffect(() => { fetchStats().then((s) => s && setStats(s)); }, []);
  // Browsers only allow audio after a user gesture: unlock on the first tap anywhere.
  useEffect(() => {
    const go = () => unlock();
    window.addEventListener('pointerdown', go, { once: true, capture: true });
    window.addEventListener('keydown', go, { once: true, capture: true });
    return () => { window.removeEventListener('pointerdown', go, true); window.removeEventListener('keydown', go, true); };
  }, []);

  const later = (key, fn, ms) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(fn, ms);
  };

  const card = game.cardId ? CARD_BY_ID[game.cardId] : null;

  const onSwipe = useCallback((dir) => {
    const c = CARD_BY_ID[game.cardId];
    const opt = c[dir];
    const next = swipe(game, dir);
    // Actual outcome (after any Lucky Twist) — only now do we reveal numbers.
    const fx = next.last?.fx || opt.fx;
    const k = Date.now();
    if (next.last?.twistNote) {
      setTwist({ k, text: next.last.twistNote });
      later('twist', () => setTwist(null), 2600);
      later('sfx-twist', () => sfx.twist(), 180);
    }

    // Sound + haptics for the outcome.
    if (fx.money < 0) {
      sfx.debit(-fx.money);
      if (fx.money <= -700) buzz([30, 40, 30]);
    } else if (fx.money > 0) {
      sfx.credit();
    } else if (dir === 'right') sfx.accept();
    else sfx.reject();
    if (next.cardId === 'notes_group_kick') later('sfx-pen', () => { sfx.penalty(); buzz([60, 50, 60]); }, 420);
    if (next.cardId && CARD_BY_ID[next.cardId].lucky) later('sfx-lucky', () => sfx.twist(), 420);
    if (next.status === 'lost') later('sfx-end', () => { sfx.lose(); buzz([80, 60, 160]); }, 500);
    if (next.status === 'won') later('sfx-end', () => sfx.win(), 500);

    // Money feedback: BrokePay toast, balance drop, shake on big hits.
    if (fx.money) {
      setToast({ k, debit: fx.money < 0, amount: Math.abs(fx.money) });
      later('toast', () => setToast(null), 1300);
      if (fx.money < 0) setHitKey(k);
      if (fx.money <= -700) {
        setFlash(true);
        later('flash', () => setFlash(false), 900);
      }
    }
    setDeltas({ k, sanity: fx.sanity, cgpa: fx.cgpa, dosti: fx.dosti });
    later('deltas', () => setDeltas(null), 1300);

    // Live crowd proof pill (stats from /api/stats, including your own vote).
    const row = stats?.cardStats?.[c.id];
    if (row) {
      const l = row.left_count + (dir === 'left' ? 1 : 0);
      const r = row.right_count + (dir === 'right' ? 1 : 0);
      const mine = dir === 'left' ? l : r;
      const broke = dir === 'left' ? row.left_bankrupt : row.right_bankrupt;
      const pct = Math.round((100 * mine) / Math.max(1, l + r));
      const bpct = Math.round((100 * broke) / Math.max(1, mine));
      // Repeatable cards can hold several of your own votes. Quote a crowd only once someone else has voted.
      const own = (row.own || 0) + 1;
      if (l + r > own) {
        setPill({ k, text: `${pct}% ${opt.crowd} — ${bpct}% of them went broke.` });
        later('pill', () => setPill(null), 1800);
      }
      setStats((s) => ({
        ...s,
        cardStats: { ...s.cardStats, [c.id]: { ...row, left_count: l, right_count: r, own } },
      }));
    }

    postSwipe({ cardId: c.id, direction: dir, wentBankrupt: next.status === 'lost' && next.cause === 'broke' });
    if (next.status === 'lost' && next.cause === 'broke') {
      // Mark this run's earlier choices as "went broke" (outcome only, no extra vote).
      const seen = new Set([`${c.id}:${dir}`]);
      for (const h of next.history) {
        const key = `${h.cardId}:${h.dir}`;
        if (seen.has(key)) continue;
        seen.add(key);
        postSwipe({ cardId: h.cardId, direction: h.dir, wentBankrupt: true, outcomeOnly: true });
      }
    }

    setLean(null);
    setGame(next);
    if (next.status !== 'playing') later('end', () => setShowEnd(true), 1100);
  }, [game, stats]);

  useEffect(() => {
    const onKey = (e) => {
      if (helpOpen) {
        if (e.key === 'Escape') setHelpOpen(false);
        return; // no swiping behind the rules overlay
      }
      if (showEnd || !cardRef.current) return;
      if (e.key === 'ArrowLeft') cardRef.current.fling('left');
      if (e.key === 'ArrowRight') cardRef.current.fling('right');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showEnd, helpOpen]);

  const restart = (sameDeck) => {
    sfx.tap();
    if (!sameDeck) {
      setChallenge(null);
      window.history.replaceState(null, '', '/');
    }
    setGame(newGame(sameDeck ? game.seed : randomSeed()));
    setShowEnd(false);
    setLean(null);
    window.scrollTo(0, 0);
  };

  if (showEnd) return <GameOver game={game} challenge={challenge} onRestart={restart} />;

  const leanFx = card && lean ? card[lean].fx : null;

  return (
    <div className="safe-screen mx-auto flex h-[100dvh] w-full max-w-md flex-col gap-2 overflow-hidden [@media(min-height:700px)]:gap-2.5">
      {toast && (
        <div
          key={toast.k}
          className="toast fixed left-1/2 top-3 z-30 flex w-[min(92vw,360px)] items-center gap-3 rounded-2xl bg-raised px-4 py-3 shadow-2xl"
          style={{ boxShadow: '0 0 0 1px var(--color-line), 0 20px 40px -10px rgba(0,0,0,.8)' }}
          role="status"
        >
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-lime font-display text-sm font-bold text-ink">B</div>
          <div className="min-w-0 leading-tight">
            <div className="text-[11px] uppercase tracking-wider text-muted">BrokePay · now</div>
            <div className="num text-sm font-semibold text-white">
              {toast.debit ? 'Debited' : 'Credited'}{' '}
              <span className={toast.debit ? 'text-coral' : 'text-lime'}>{inr(toast.amount)}</span>
            </div>
          </div>
        </div>
      )}

      {/* One-line objective, always visible (no intro screen). */}
      {/* Full copy from 375px up; phones narrower than that get a shorter tail so nothing is cut off. */}
      <p
        className="objective -mx-1 -mb-0.5 overflow-hidden whitespace-nowrap text-center font-semibold leading-none tracking-tight text-muted"
        aria-label="Survive 30 days on ₹5,000. Keep Cash, Sanity, CGPA & Dosti above 0."
      >
        <span className="font-display font-bold uppercase text-lime">Survive 30 days on ₹5,000</span>
        <span className="mx-1.5 text-line">•</span>
        <span className="hidden min-[375px]:inline">Keep Cash, Sanity, CGPA &amp; Dosti above 0</span>
        <span className="min-[375px]:hidden">Keep all 4 meters above 0</span>
      </p>

      {helpOpen && (
        <div className="fixed inset-0 z-40 bg-ink/70 px-4 backdrop-blur-[2px]" onClick={() => setHelpOpen(false)}>
          <div
            id="rules-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rules-title"
            className="mx-auto mt-28 max-w-sm rounded-2xl bg-raised p-4"
            style={{ boxShadow: '0 0 0 1px var(--color-line), 0 24px 60px -12px rgba(0,0,0,.9)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="rules-title" className="font-display text-sm font-bold uppercase tracking-[0.18em] text-lime">How to survive</h2>
              <button type="button" onClick={() => setHelpOpen(false)} aria-label="Close rules" className="grid h-7 w-7 place-items-center rounded-full text-muted hover:text-white">✕</button>
            </div>
            <ol className="mt-3 space-y-2.5 text-[14px] leading-snug text-white">
              {[
                'Swipe or tap to handle 30 daily college dilemmas.',
                'Every choice shifts your ₹ balance, Sanity, CGPA & Dosti.',
                'Reach Day 30 without hitting zero — or share your Financial Obituary.',
              ].map((rule, i) => (
                <li key={i} className="flex gap-3">
                  <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-lime text-[12px] font-bold text-ink">{i + 1}</span>
                  <span className="pt-0.5">{rule}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[12px] leading-snug text-muted">Swipe right / tap ✓ to accept, swipe left / tap ✕ to reject. CGPA below 5.0 means detention.</p>
          </div>
        </div>
      )}

      {challenge && (
        <div className="rounded-xl bg-amber/10 px-3 py-2 text-center text-[13px] font-semibold text-amber" style={{ boxShadow: '0 0 0 1px rgba(235,175,71,.35)' }}>
          ⚔️ Challenge Mode: Beat {challenge.rival}&apos;s Day {challenge.beat}!
        </div>
      )}

      <div className={flash ? 'shake' : ''}>
        <Wallet money={game.money} day={game.day} hitKey={hitKey} helpOpen={helpOpen} onHelp={() => { sfx.tap(); setHelpOpen((v) => !v); }} />
      </div>
      <Meters sanity={game.sanity} cgpa={game.cgpa} dosti={game.dosti} lean={leanFx} deltas={deltas} />

      <div className="relative min-h-0 flex-1 py-1">
        <div className={`relative h-full ${flash ? 'shake' : ''}`}>
          {card ? (
            <SwipeCard key={`${game.day}-${card.id}`} ref={cardRef} card={card} onLean={setLean} onSwipe={onSwipe} flash={flash} />
          ) : (
            <div className="grid h-full place-items-center rounded-3xl bg-surface text-center" style={{ boxShadow: '0 0 0 1px var(--color-line)' }}>
              <div>
                <div className="text-5xl">{game.status === 'won' ? '🏆' : '💀'}</div>
                <div className="mt-3 font-display text-xl font-bold">{game.status === 'won' ? 'Month survived!' : 'It’s over…'}</div>
              </div>
            </div>
          )}
        </div>
        {twist && (
          <div key={twist.k} className="twist pointer-events-none absolute inset-x-2 top-3 z-20 rounded-2xl bg-lime px-4 py-3 text-ink shadow-2xl" role="status">
            <div className="font-display text-[11px] font-bold uppercase tracking-[0.2em]">🍀 Lucky Twist</div>
            <div className="mt-0.5 text-sm font-semibold leading-snug">{twist.text}</div>
          </div>
        )}
        {/* Crowd-stat banner: invisible, borderless and non-interactive when there is no message. */}
        <div
          key={pill?.k ?? 'empty'}
          aria-live="polite"
          className={`absolute inset-x-2 -bottom-1 z-20 rounded-full px-3 py-2 text-center text-[12.5px] font-medium text-white ${
            pill ? 'pill pointer-events-none bg-ink/95' : 'pointer-events-none opacity-0'
          }`}
          style={pill ? { boxShadow: '0 0 0 1px var(--color-line)' } : undefined}
        >
          {pill && <><span className="text-sky">👥 </span>{pill.text}</>}
        </div>
      </div>

      {/* Action buttons carry the active card's own option labels. */}
      <div className="grid grid-cols-2 gap-2.5 pt-1">
        <button
          disabled={!card}
          onClick={() => cardRef.current?.fling('left')}
          aria-label={card ? `Reject: ${card.left.label}` : 'Reject'}
          className={`press flex min-h-[3.75rem] flex-col items-center justify-center rounded-2xl border-2 px-3 py-1.5 leading-tight text-coral disabled:opacity-40 ${
            lean === 'left' ? 'border-coral bg-coral/15' : 'border-coral/70'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-80" aria-hidden>← Reject</span>
          <span className="mt-0.5 line-clamp-2 text-center text-[14px] font-bold">✕ {card ? card.left.label : 'Reject'}</span>
        </button>
        <button
          disabled={!card}
          onClick={() => cardRef.current?.fling('right')}
          aria-label={card ? `Accept: ${card.right.label}` : 'Accept'}
          className={`press flex min-h-[3.75rem] flex-col items-center justify-center rounded-2xl px-3 py-1.5 leading-tight text-ink disabled:opacity-40 ${
            lean === 'right' ? 'bg-lime shadow-[0_0_0_3px_rgba(181,226,90,0.35)]' : 'bg-lime'
          }`}
        >
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] opacity-70" aria-hidden>Accept →</span>
          <span className="mt-0.5 line-clamp-2 text-center text-[14px] font-bold">{card ? card.right.label : 'Accept'} ✓</span>
        </button>
      </div>
      {game.day === 1 && stats?.totalPlayers ? (
        <div className="num -mt-1 text-center text-[11px] text-muted">
          {stats.totalPlayers.toLocaleString('en-IN')} {stats.totalPlayers === 1 ? 'student' : 'students'} tried surviving this month
        </div>
      ) : null}
    </div>
  );
}
