// Plays whole months to check what the deck deals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, CARD_BY_ID } from '../src/data/cards.js';
import { TOTAL_DAYS, newGame, swipe } from '../src/game/engine.js';

const STORIES = CARDS.filter((c) => !c.callback && !c.penalty && !c.repeatable);

// Keeps the weakest meter as healthy as it can, like the sensible bot in scripts/simulate.js.
function careful(g) {
  const card = CARD_BY_ID[g.cardId];
  const weakest = ({ money = 0, sanity = 0, cgpa = 0, dosti = 0 }) =>
    Math.min((g.money + money) / 50, g.sanity + sanity, (g.cgpa + cgpa - 5) * 25, g.dosti + dosti);
  return weakest(card.left.fx) >= weakest(card.right.fx) ? 'left' : 'right';
}
const PLAYERS = {
  careful,
  'always yes': () => 'right',
  'always no': () => 'left',
  mixed: (g) => ((g.seed + g.day) % 2 ? 'right' : 'left'),
};

// Plays one month. `deals` is every card in order, with the flags set at that point.
function play(seed, player) {
  let g = newGame(seed);
  const deals = [];
  while (g.status === 'playing') {
    deals.push({ day: g.day, card: CARD_BY_ID[g.cardId], flags: g.flags });
    g = swipe(g, PLAYERS[player](g));
  }
  return { seed, player, deals, end: g };
}
const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
const MONTHS = Object.keys(PLAYERS).flatMap((player) => SEEDS.map((seed) => play(seed, player)));

// Runs a check on every card of every month and says which one broke it.
function checkDeals(check) {
  for (const { seed, player, deals } of MONTHS) {
    deals.forEach((deal, i) => check(deal, deals.slice(0, i), `seed ${seed}, ${player}, day ${deal.day}: ${deal.card.id}`));
  }
}

test('every month opens with the pocket money card', () => {
  for (const { seed, deals } of MONTHS) assert.equal(deals[0].card.id, 'pocket_money', `seed ${seed}`);
});

test('cards are only dealt inside their window', () => {
  checkDeals(({ day, card }, _earlier, where) => {
    if (!card.callback && !card.penalty) assert.ok(day >= card.minDay && day <= card.maxDay, where);
  });
});

test('story cards and follow-up cards are dealt once at most', () => {
  checkDeals(({ card }, earlier, where) => {
    if (!card.repeatable && !card.penalty) assert.ok(!earlier.some((d) => d.card === card), where);
  });
});

test('the same card never comes up two days in a row', () => {
  checkDeals(({ card }, earlier, where) => assert.notEqual(earlier.at(-1)?.card, card, where));
});

test('filler cards wait until no story card is open', () => {
  checkDeals(({ day, card }, earlier, where) => {
    if (!card.repeatable) return;
    const open = STORIES.filter((s) => day >= s.minDay && day <= s.maxDay && !earlier.some((d) => d.card === s));
    assert.deepEqual(open.map((s) => s.id), [], where);
  });
});

test('a story card is not skipped, unless a penalty or follow-up card takes its last day', () => {
  for (const { seed, player, deals } of MONTHS) {
    for (const story of STORIES) {
      const lastChance = deals.find((d) => d.day === story.maxDay)?.card;
      if (!lastChance || lastChance.penalty || lastChance.callback) continue;
      assert.ok(deals.some((d) => d.card === story), `seed ${seed}, ${player}: ${story.id} never came up`);
    }
  }
});

test('a challenge link deals the same month to everyone', () => {
  for (const { seed, player, end } of MONTHS) assert.deepEqual(play(seed, player).end, end);
});

test('different seeds deal different decks', () => {
  assert.notDeepEqual(newGame(1).order, newGame(2).order);
});

test('the month can be survived, but not by always swiping the same way', () => {
  const wins = (player) => MONTHS.filter((m) => m.player === player && m.end.status === 'won');
  assert.ok(wins('careful').length > 0);
  assert.equal(wins('careful')[0].deals.length, TOTAL_DAYS);
  assert.equal(wins('always yes').length, 0);
  assert.equal(wins('always no').length, 0);
});
