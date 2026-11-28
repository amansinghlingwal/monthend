import { CARDS, CARD_BY_ID } from '../data/cards.js';
import { mulberry32, shuffle } from './rng.js';

export const TOTAL_DAYS = 30;
export const START = { money: 5000, sanity: 65, cgpa: 7.2, dosti: 60 };
// Cost of just existing each day: mess extras, recharge, photocopies, auto.
export const DAILY = { money: -47, sanity: 0, dosti: 0 };
const REPEAT_COOLDOWN = 3;
export const STINGY_LIMIT = 3;
export const HERMIT_CASH = 2500;

export const CAUSES = {
  broke: 'BrokePay balance hit ₹0',
  burnout: 'Total burnout — went back home',
  detained: 'Year back / detained',
  kicked: 'Group chat kicked you out',
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;

// Deterministic per (seed, card, day) so a challenge link gets the same luck on the same choice.
function twistRoll(seed, cardId, day) {
  let h = 2166136261 ^ day;
  for (const ch of cardId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return mulberry32((seed ^ h) >>> 0)();
}

export function newGame(seed) {
  const rng = mulberry32(seed);
  const order = shuffle(CARDS.filter((c) => !c.callback && !c.penalty).map((c) => c.id), rng);
  const state = {
    seed, order, day: 1, ...START,
    flags: {}, used: {}, lastSeen: {}, tags: {}, stingy: 0, last: null,
    history: [], status: 'playing', cause: null, cardId: null,
  };
  state.cardId = pickCard(state);
  return state;
}

function pickCard(s) {
  const d = s.day;
  // 0. Stingy Streak penalty is unavoidable and jumps the queue.
  if (s.stingy >= STINGY_LIMIT) return 'notes_group_kick';
  // 1. Chained callbacks fire on (or after) their day once their flag is set.
  const cb = CARDS.find((c) => c.callback && !s.used[c.id] && s.flags[c.requiresFlag] && d >= c.day);
  if (cb) return cb.id;

  const inWindow = (c) => d >= c.minDay && d <= c.maxDay;
  const cards = s.order.map((id) => CARD_BY_ID[id]);
  const fresh = cards.filter((c) => !s.used[c.id] && inWindow(c));
  // 2. Last-chance cards first so every windowed story gets dealt.
  const urgent = fresh.find((c) => c.maxDay === d);
  if (urgent) return urgent.id;
  // 3. Next fresh card in the seeded order (prefer story cards over filler).
  const story = fresh.find((c) => !c.repeatable);
  if (story) return story.id;
  if (fresh.length) return fresh[0].id;
  // 4. Filler: repeatable cards off cooldown, else least-recently seen.
  const reps = cards.filter((c) => c.repeatable && inWindow(c));
  const ready = reps.find((c) => d - (s.lastSeen[c.id] ?? -99) >= REPEAT_COOLDOWN);
  if (ready) return ready.id;
  return reps.sort((a, b) => (s.lastSeen[a.id] ?? -99) - (s.lastSeen[b.id] ?? -99))[0].id;
}

function deathCause(s) {
  if (s.money <= 0) return 'broke';
  if (s.sanity <= 0) return 'burnout';
  if (s.cgpa < 5) return 'detained';
  if (s.dosti <= 0) return 'kicked';
  return null;
}

function applyFx(s, fx) {
  if (fx.money) s.money += fx.money;
  if (fx.sanity) s.sanity = clamp(s.sanity + fx.sanity, 0, 100);
  if (fx.cgpa) s.cgpa = round2(clamp(s.cgpa + fx.cgpa, 0, 10));
  if (fx.dosti) s.dosti = clamp(s.dosti + fx.dosti, 0, 100);
}

/** Returns the next state. dir: 'left' | 'right'. Pure (does not mutate input). */
export function swipe(state, dir) {
  if (state.status !== 'playing') return state;
  const card = CARD_BY_ID[state.cardId];
  const opt = card[dir];
  // Lucky Twist: risky options sometimes break the other way.
  const twisted = !!opt.twist && twistRoll(state.seed, card.id, state.day) < opt.twist.chance;
  const fx = twisted && opt.twist.fx ? opt.twist.fx : opt.fx;
  const setFlag = twisted && 'setFlag' in opt.twist ? opt.twist.setFlag : opt.setFlag;
  const s = {
    ...state,
    flags: { ...state.flags }, used: { ...state.used },
    lastSeen: { ...state.lastSeen }, tags: { ...state.tags },
    history: [...state.history, { cardId: card.id, dir, day: state.day }],
  };
  applyFx(s, fx);
  if (setFlag) s.flags[setFlag] = true;
  // Stingy Streak: consecutive rejections of social cards. Any social "yes" resets it.
  if (card.penalty) s.stingy = 0;
  else if (card.social) s.stingy = dir === 'left' ? (s.stingy || 0) + 1 : 0;
  // What actually happened, revealed to the player only after the swipe.
  s.last = { cardId: card.id, dir, fx, twistNote: twisted ? opt.twist.note || null : null, twisted };
  if (opt.tag) s.tags[opt.tag] = (s.tags[opt.tag] || 0) + 1;
  s.used[card.id] = (s.used[card.id] || 0) + 1;
  s.lastSeen[card.id] = s.day;

  let cause = deathCause(s);
  if (!cause) {
    s.day += 1;
    if (s.day > TOTAL_DAYS) {
      s.status = 'won';
      s.cardId = null;
      return s;
    }
    applyFx(s, DAILY);
    cause = deathCause(s);
  }
  if (cause) {
    s.status = 'lost';
    s.cause = cause;
    s.cardId = null;
    return s;
  }
  s.cardId = pickCard(s);
  return s;
}

/** Days actually survived (for obituary + challenge link). */
export function daysSurvived(s) {
  if (s.status === 'won') return TOTAL_DAYS;
  return Math.max(0, Math.min(TOTAL_DAYS, s.day - (s.status === 'lost' ? 1 : 0)));
}

const ARCHETYPES = {
  generous: 'Generous Bank of Hostel',
  food: 'Late-Night Biryani Victim',
  study: 'CGPA Martyr',
  fomo: 'FOMO Fest Fanatic',
  impulse: 'Flash-Sale Casualty',
  miser: 'Professional Kanjoos',
};

export const HERMIT_TITLE = 'Certified Kanjoos Hermit — Died Rich & Friendless';

export function archetype(s) {
  // Over-calculated: died of 0% Sanity / 0% Dosti while sitting on cash.
  if ((s.cause === 'burnout' || s.cause === 'kicked') && s.money > HERMIT_CASH) return HERMIT_TITLE;
  if (s.status === 'won') return s.money >= 1000 ? 'Month-End Legend' : 'Survived on Vibes & Parle-G';
  if (s.cause === 'detained') return 'CGPA Martyr';
  if (s.cause === 'kicked') return 'Professional Kanjoos';
  if (s.cause === 'burnout' && (s.tags.miser || 0) >= 3) return 'Maggi-Powered Zombie';
  const top = Object.entries(s.tags).sort((a, b) => b[1] - a[1])[0];
  return top ? ARCHETYPES[top[0]] : 'Unbothered Backbencher';
}
