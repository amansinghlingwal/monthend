// Catches mistakes in the card data that the game would swallow without an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARDS } from '../src/data/cards.js';
import { TOTAL_DAYS } from '../src/game/engine.js';

const METERS = ['money', 'sanity', 'cgpa', 'dosti'];
const OPTIONS = CARDS.flatMap((c) => ['left', 'right'].map((side) => ({ where: `${c.id} ${side}`, ...c[side] })));

test('card ids are unique', () => {
  const ids = CARDS.map((c) => c.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test('every option has a label and a crowd line', () => {
  for (const { where, label, crowd } of OPTIONS) assert.ok(label && crowd, where);
});

test('effects only touch the four meters', () => {
  for (const { where, fx, twist } of OPTIONS) {
    for (const effects of [fx, twist?.fx].filter(Boolean)) {
      assert.ok(Object.keys(effects).length > 0, where);
      for (const [meter, change] of Object.entries(effects)) {
        assert.ok(METERS.includes(meter) && Number.isFinite(change), `${where}: ${meter} ${change}`);
      }
    }
  }
});

test('every flag has a follow-up card, and every follow-up card has a flag', () => {
  const set = OPTIONS.flatMap(({ setFlag, twist }) => [setFlag, twist?.setFlag]).filter(Boolean);
  const awaited = CARDS.filter((c) => c.callback).map((c) => c.requiresFlag);
  assert.deepEqual([...new Set(set)].sort(), [...new Set(awaited)].sort());
});

test('windows and follow-up days fit inside the month', () => {
  for (const c of CARDS.filter((card) => !card.penalty)) {
    const [from, to] = c.callback ? [c.day, c.day] : [c.minDay, c.maxDay];
    assert.ok(from >= 1 && from <= to && to <= TOTAL_DAYS, `${c.id}: ${from} to ${to}`);
  }
});

test('every day has two filler cards to fall back on', () => {
  for (let day = 1; day <= TOTAL_DAYS; day++) {
    const fillers = CARDS.filter((c) => c.repeatable && day >= c.minDay && day <= c.maxDay);
    assert.ok(fillers.length >= 2, `day ${day}`);
  }
});
