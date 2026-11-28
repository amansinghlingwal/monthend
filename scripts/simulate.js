// Balance check: plays N games with random swipes and a "sensible" bot.
import { newGame, swipe, daysSurvived } from '../src/game/engine.js';
import { CARD_BY_ID } from '../src/data/cards.js';

const N = 20000;
function run(policy) {
  let wins = 0, days = 0;
  const causes = {};
  for (let i = 0; i < N; i++) {
    let s = newGame(i + 1);
    while (s.status === 'playing') s = swipe(s, policy(s));
    if (s.status === 'won') wins++; else causes[s.cause] = (causes[s.cause] || 0) + 1;
    days += daysSurvived(s);
  }
  return { winRate: (100 * wins / N).toFixed(1) + '%', avgDays: (days / N).toFixed(1), causes };
}

const random = () => (Math.random() < 0.5 ? 'left' : 'right');
// Greedy: pick the side that keeps the weakest meter healthiest.
const greedy = (s) => {
  const c = CARD_BY_ID[s.cardId];
  const score = (fx) => {
    const m = (s.money + (fx.money || 0)) / 50, sa = s.sanity + (fx.sanity || 0);
    const cg = (s.cgpa + (fx.cgpa || 0) - 5) * 25, d = s.dosti + (fx.dosti || 0);
    return Math.min(m, sa, cg, d);
  };
  return score(c.left.fx) >= score(c.right.fx) ? 'left' : 'right';
};
console.log('random', run(random));
console.log('greedy', run(greedy));
// Human proxy: sensible most of the time, impulsive sometimes.
const human = (s) => (Math.random() < 0.7 ? greedy(s) : random());
console.log('human (70% sensible)', run(human));
// Mechanic checks: twist frequency, penalty frequency, hermit deaths (human bot).
{
  let twists = 0, twistable = 0, penalties = 0, hermits = 0;
  const M = 5000;
  for (let i = 0; i < M; i++) {
    let s = newGame(i + 7);
    while (s.status === 'playing') {
      const opt = CARD_BY_ID[s.cardId];
      const dir = human(s);
      if (opt[dir].twist) twistable++;
      if (s.cardId === 'notes_group_kick') penalties++;
      s = swipe(s, dir);
      if (s.last?.twisted) twists++;
    }
    if ((s.cause === 'burnout' || s.cause === 'kicked') && s.money > 2500) hermits++;
  }
  console.log({ twistRate: (100 * twists / twistable).toFixed(1) + '%', penaltiesPerGame: (penalties / M).toFixed(2), hermitDeaths: (100 * hermits / M).toFixed(1) + '%' });
}
