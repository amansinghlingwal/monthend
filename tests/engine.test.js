// The rules of a single swipe: what it costs, how you lose and how you win.
// Prices come from the card data, so rebalancing a card doesn't break these.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, CARD_BY_ID } from '../src/data/cards.js';
import {
  CAUSES, DAILY, HERMIT_CASH, HERMIT_TITLE, START, TOTAL_DAYS, archetype, daysSurvived, newGame, swipe,
} from '../src/game/engine.js';

const PENALTY = 'notes_group_kick';

// A running game with whatever card, day and meters the test needs.
const facing = (cardId, changes = {}) => ({ ...newGame(1), cardId, ...changes });
// Answers these cards one after another, whatever the deck would have dealt.
const answer = (game, ...swipes) => swipes.reduce((g, [cardId, dir]) => swipe({ ...g, cardId }, dir), game);
const meters = ({ money, sanity, cgpa, dosti }) => ({ money, sanity, cgpa, dosti });

test('a choice applies its effects and the cost of the day', () => {
  const { fx } = CARD_BY_ID.bday_cafe.right;
  const g = swipe(facing('bday_cafe', { day: 5 }), 'right');
  assert.deepEqual(meters(g), {
    money: START.money + fx.money + DAILY.money,
    sanity: START.sanity + fx.sanity + DAILY.sanity,
    cgpa: START.cgpa,
    dosti: START.dosti + fx.dosti + DAILY.dosti,
  });
  assert.equal(g.day, 6);
});

test('CGPA stays at two decimals', () => {
  const { fx } = CARD_BY_ID.rain_surge.left;
  const g = swipe(facing('rain_surge', { cgpa: 7.2 }), 'left'); // plain floats give 7.1000000000000005
  assert.equal(g.cgpa, Number((7.2 + fx.cgpa).toFixed(2)));
});

test('meters stop at their maximum', () => {
  const g = swipe(facing('pocket_money', { sanity: 99, dosti: 99 }), 'right');
  assert.equal(g.sanity, 100);
  assert.equal(g.dosti, 100);
  assert.equal(swipe(facing('photocopy', { cgpa: 9.95 }), 'right').cgpa, 10);
});

// For each way to lose: a card that drains that meter, and the values on both sides of the line.
const ENDINGS = [
  { cause: 'broke', meter: 'money', cardId: 'biryani_215', dir: 'right', dead: 0, alive: 1 },
  { cause: 'burnout', meter: 'sanity', cardId: 'biryani_215', dir: 'left', dead: 0, alive: 1 },
  { cause: 'detained', meter: 'cgpa', cardId: 'rain_surge', dir: 'left', dead: 4.99, alive: 5 },
  { cause: 'kicked', meter: 'dosti', cardId: 'splitwise_37', dir: 'left', dead: 0, alive: 1 },
];
for (const { cause, meter, cardId, dir, dead, alive } of ENDINGS) {
  test(`ending a day with ${meter} at ${dead} loses, ${alive} does not`, () => {
    const cost = CARD_BY_ID[cardId][dir].fx[meter] + (DAILY[meter] ?? 0);
    const endWith = (left) => swipe(facing(cardId, { [meter]: left - cost }), dir);
    const lost = endWith(dead);
    assert.equal(lost.status, 'lost');
    assert.equal(lost.cause, cause);
    assert.equal(lost.cardId, null);
    assert.ok(CAUSES[cause], 'the end screen needs a text for this');
    assert.equal(endWith(alive).status, 'playing');
  });
}

test('a day counts as survived only if you got through its card', () => {
  const price = -CARD_BY_ID.biryani_215.right.fx.money;
  const brokeOnTheCard = swipe(facing('biryani_215', { day: 8, money: price }), 'right');
  const brokeOvernight = swipe(facing('biryani_215', { day: 8, money: price + 1 }), 'right');
  assert.equal(daysSurvived(brokeOnTheCard), 7);
  assert.equal(daysSurvived(brokeOvernight), 8);
});

test('getting through the last card wins the month', () => {
  const g = swipe(facing('last_chai', { day: TOTAL_DAYS }), 'right');
  assert.equal(g.status, 'won');
  assert.equal(g.cardId, null);
  assert.equal(daysSurvived(g), TOTAL_DAYS);
});

test('the last card can still bankrupt you', () => {
  const price = -CARD_BY_ID.last_chai.right.fx.money;
  const g = swipe(facing('last_chai', { day: TOTAL_DAYS, money: price }), 'right');
  assert.equal(g.status, 'lost');
  assert.equal(g.cause, 'broke');
});

test('swiping after the game is over changes nothing', () => {
  const over = swipe(facing('last_chai', { day: TOTAL_DAYS }), 'right');
  assert.equal(swipe(over, 'left'), over);
});

test('a swipe leaves the previous state alone', () => {
  const before = facing('rahul_800', { day: 3 });
  const copy = structuredClone(before);
  swipe(before, 'right');
  assert.deepEqual(before, copy);
});

test('the history keeps every card, side and day', () => {
  const g = answer(newGame(1), ['pocket_money', 'left'], ['rain_surge', 'right']);
  assert.deepEqual(g.history, [
    { cardId: 'pocket_money', dir: 'left', day: 1 },
    { cardId: 'rain_surge', dir: 'right', day: 2 },
  ]);
});

// ---------- Stingy Streak ----------
test('saying no to three friends in a row deals the penalty card', () => {
  const two = answer(facing('pocket_money', { day: 9 }), ['bday_cafe', 'left'], ['splitwise_37', 'left']);
  assert.notEqual(two.cardId, PENALTY);
  assert.equal(answer(two, ['fest_pass', 'left']).cardId, PENALTY);
});

test('one yes to a friend resets the streak', () => {
  const g = answer(facing('pocket_money', { day: 9 }),
    ['bday_cafe', 'left'], ['splitwise_37', 'left'], ['splitwise_37', 'right'], ['fest_pass', 'left']);
  assert.notEqual(g.cardId, PENALTY);
});

test('cards that are not about friends do not touch the streak', () => {
  const start = facing('pocket_money', { day: 9 });
  const rain = ['rain_surge', 'left'];
  assert.notEqual(answer(start, rain, rain, rain).cardId, PENALTY);
  assert.equal(answer(start, ['bday_cafe', 'left'], ['splitwise_37', 'left'], rain, ['fest_pass', 'left']).cardId, PENALTY);
});

test('the penalty costs the same on both sides, then the streak starts over', () => {
  const g = facing(PENALTY, { day: 12, stingy: 3 });
  const left = swipe(g, 'left');
  assert.deepEqual(meters(left), meters(swipe(g, 'right')));
  assert.ok(left.cgpa < g.cgpa && left.sanity < g.sanity);
  assert.notEqual(left.cardId, PENALTY);
});

// ---------- Follow-up cards ----------
for (const c of CARDS.filter((card) => card.callback)) {
  test(`${c.id} shows up on day ${c.day}, and only if you set it off`, () => {
    const nextCard = (day, flags) => swipe(facing('splitwise_37', { day, flags }), 'right').cardId;
    const setOff = { [c.requiresFlag]: true };
    assert.equal(nextCard(c.day - 1, setOff), c.id);
    assert.notEqual(nextCard(c.day - 2, setOff), c.id);
    assert.notEqual(nextCard(c.day - 1, {}), c.id);
  });
}

test('the penalty goes first, and a waiting follow-up card comes the day after', () => {
  const g = swipe(facing('splitwise_37', { day: 15, stingy: 2, flags: { lent_rahul: true } }), 'left');
  assert.equal(g.cardId, PENALTY);
  assert.equal(swipe(g, 'left').cardId, 'rahul_return');
});

// ---------- Lucky Twist ----------
const SEEDS = Array.from({ length: 4000 }, (_, i) => i + 1);

test('risky choices get lucky as often as the card says', () => {
  const lucky = SEEDS.filter((seed) => swipe(facing('rahul_800', { seed, day: 3 }), 'right').last.twisted);
  const { chance } = CARD_BY_ID.rahul_800.right.twist;
  assert.ok(Math.abs(lucky.length / SEEDS.length - chance) < 0.03, `${lucky.length} of ${SEEDS.length} were lucky`);
});

test('a twist replaces the normal outcome and what it sets off', () => {
  const skipViva = (seed) => swipe(facing('lab_viva', { seed, day: 5 }), 'left');
  const lucky = SEEDS.map(skipViva).find((g) => g.last.twisted);
  const unlucky = SEEDS.map(skipViva).find((g) => !g.last.twisted);
  const { fx, twist } = CARD_BY_ID.lab_viva.left;
  assert.equal(lucky.sanity, START.sanity + twist.fx.sanity);
  assert.deepEqual(lucky.last.fx, twist.fx);
  assert.equal(lucky.last.twistNote, twist.note);
  assert.ok(!lucky.flags.skipped_viva);
  assert.equal(unlucky.sanity, START.sanity + fx.sanity);
  assert.deepEqual(unlucky.last.fx, fx);
  assert.equal(unlucky.last.twistNote, null);
  assert.ok(unlucky.flags.skipped_viva);
});

// ---------- Titles on the end screen ----------
const titleFor = (cause, changes) => archetype({ ...newGame(1), status: 'lost', cause, ...changes });

test('burning out or losing your friends with cash left makes you the Hermit', () => {
  const rich = { money: HERMIT_CASH + 1 };
  assert.equal(titleFor('burnout', rich), HERMIT_TITLE);
  assert.equal(titleFor('kicked', rich), HERMIT_TITLE);
  assert.notEqual(titleFor('burnout', { money: HERMIT_CASH }), HERMIT_TITLE);
  assert.notEqual(titleFor('detained', rich), HERMIT_TITLE);
});

test('the title follows your most common habit, and every habit has one', () => {
  const broke = (tags) => titleFor('broke', { money: 0, tags });
  const biryani = ['biryani_215', 'right'];
  const { tags } = answer(facing('biryani_215'), biryani, ['bday_cafe', 'right'], biryani);
  assert.equal(broke(tags), broke({ food: 1 }));
  assert.notEqual(broke({ food: 1 }), broke({ generous: 1 }));
  const habits = new Set(CARDS.flatMap((c) => [c.left.tag, c.right.tag]).filter(Boolean));
  for (const tag of habits) assert.ok(broke({ [tag]: 1 }), `no title for "${tag}"`);
  assert.ok(broke({}), 'no title for a game without habits');
});
