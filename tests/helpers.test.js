import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, parseSeed, shuffle } from '../src/game/rng.js';
import { inr } from '../src/lib/api.js';

test('the number generator keeps its sequence, because challenge links depend on it', () => {
  const next = mulberry32(1);
  assert.deepEqual([next(), next(), next()], [0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
});

test('shuffling keeps every item and leaves the original alone', () => {
  const deck = Array.from({ length: 20 }, (_, i) => i);
  const shuffled = shuffle(deck, mulberry32(7));
  assert.notDeepEqual(shuffled, deck);
  assert.deepEqual([...shuffled].sort((a, b) => a - b), deck);
  assert.deepEqual(deck, Array.from({ length: 20 }, (_, i) => i));
});

test('a number in the link is the seed, and no seed means none', () => {
  assert.equal(parseSeed('1234'), 1234);
  assert.equal(parseSeed('-5'), 5);
  assert.equal(parseSeed('7.9'), 7);
  assert.equal(parseSeed(null), null);
  assert.equal(parseSeed(''), null);
});

test('any other text in the link still gives one fixed, usable seed', () => {
  for (const text of ['aman', '🙏', '99999999999', '1e400']) {
    const seed = parseSeed(text);
    assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31, `${text}: ${seed}`);
    assert.equal(parseSeed(text), seed);
  }
  assert.notEqual(parseSeed('aman'), parseSeed('rahul'));
});

test('rupees are written the Indian way', () => {
  assert.equal(inr(5000), '₹5,000');
  assert.equal(inr(123456), '₹1,23,456');
  assert.equal(inr(-224), '-₹224');
});
