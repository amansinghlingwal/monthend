// Runs the real server.js, each time on a free port with an empty database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CARDS } from '../src/data/cards.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));

async function freePort() {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

async function startServer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monthend-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let child;

  async function start() {
    child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: port, DATA_DIR: dir },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    for (let tries = 0; tries < 200; tries++) {
      if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) return;
      await sleep(50);
    }
    throw new Error('The server did not start within 10 seconds');
  }
  async function stop() {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
  }
  t.after(async () => {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  await start();
  return {
    stats: (headers) => fetch(`${url}/api/stats`, { headers }),
    swipe: (body, headers) => fetch(`${url}/api/swipe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    get: (route) => fetch(url + route),
    restart: async () => { await stop(); await start(); },
  };
}

const VOTE = { cardId: 'rahul_800', direction: 'right', wentBankrupt: false };
const NO_VOTES = { left_count: 0, right_count: 0, left_bankrupt: 0, right_bankrupt: 0 };
// What Embarko's two proxies send for a visitor. Anything the visitor adds themselves ends up on the left.
const from = (ip, faked) => ({ 'X-Forwarded-For': [faked, ip, '10.0.0.1'].filter(Boolean).join(', ') });

// Stats are cached for 5 seconds, so each test reads them once, at the end.
const readStats = async (server) => (await server.stats()).json();

test('a new database starts every card at zero', async (t) => {
  const { totalPlayers, cardStats } = await readStats(await startServer(t));
  assert.equal(totalPlayers, 0);
  assert.deepEqual(cardStats, Object.fromEntries(CARDS.map((c) => [c.id, NO_VOTES])));
});

test('a swipe adds one vote to its side, and marks it if the player went broke', async (t) => {
  const server = await startServer(t);
  await server.swipe(VOTE);
  await server.swipe({ ...VOTE, wentBankrupt: true });
  await server.swipe({ ...VOTE, direction: 'left' });
  const { cardStats } = await readStats(server);
  assert.deepEqual(cardStats.rahul_800, { left_count: 1, right_count: 2, left_bankrupt: 0, right_bankrupt: 1 });
  assert.deepEqual(cardStats.goa_train, NO_VOTES);
});

test('going broke later marks an earlier vote without adding one', async (t) => {
  const server = await startServer(t);
  await server.swipe(VOTE);
  await server.swipe({ ...VOTE, wentBankrupt: true, outcomeOnly: true });
  await server.swipe({ ...VOTE, wentBankrupt: true, outcomeOnly: true }); // one vote can't go broke twice
  await server.swipe({ ...VOTE, direction: 'left', wentBankrupt: true, outcomeOnly: true }); // nobody voted left
  const { cardStats } = await readStats(server);
  assert.deepEqual(cardStats.rahul_800, { left_count: 0, right_count: 1, left_bankrupt: 0, right_bankrupt: 1 });
});

test('players are counted by story cards, because filler cards come up several times a game', async (t) => {
  const server = await startServer(t);
  for (let i = 0; i < 3; i++) await server.swipe({ ...VOTE, cardId: 'biryani_215' });
  await server.swipe({ ...VOTE, cardId: 'pocket_money' });
  assert.equal((await readStats(server)).totalPlayers, 1);
});

test('votes survive a restart', async (t) => {
  const server = await startServer(t);
  await server.swipe(VOTE);
  await server.restart();
  assert.equal((await readStats(server)).cardStats.rahul_800.right_count, 1);
});

test('bad requests are refused without details and change nothing', async (t) => {
  const server = await startServer(t);
  const bad = [
    [400, { ...VOTE, cardId: 'nope' }],
    [400, { ...VOTE, cardId: 'constructor' }],
    [400, { ...VOTE, cardId: 5 }],
    [400, { ...VOTE, direction: 'up' }],
    [400, {}],
    [400, []],
    [400, '{"cardId": oops}'], // Node's own error message would quote this back
    [413, { ...VOTE, padding: 'x'.repeat(2000) }],
  ];
  for (const [status, body] of bad) {
    const r = await server.swipe(body);
    const what = JSON.stringify(body).slice(0, 60);
    assert.equal(r.status, status, what);
    assert.match(await r.text(), /^\{"error":"[\w ]+"\}$/, what);
  }
  const { cardStats } = await readStats(server);
  for (const [id, row] of Object.entries(cardStats)) assert.deepEqual(row, NO_VOTES, id);
});

test('unknown API routes answer 404 and every answer carries the security headers', async (t) => {
  const r = await (await startServer(t)).get('/api/nope');
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'Not found' });
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
});

// ---------- Rate limits ----------
// Sends requests one after another until one is refused, and returns how many got through.
async function countUntilRefused(send) {
  for (let ok = 0; ok < 250; ok++) {
    const r = await send(ok);
    await r.arrayBuffer();
    if (r.status === 429) {
      assert.ok(Number(r.headers.get('retry-after')) >= 1);
      return ok;
    }
    assert.equal(r.status, 200);
  }
  return Infinity;
}

test('one visitor can finish a full game but cannot flood the votes', async (t) => {
  const server = await startServer(t);
  const ok = await countUntilRefused(() => server.swipe(VOTE, from('203.0.113.5')));
  assert.ok(ok >= 60, `a full game is up to 60 requests, but only ${ok} got through`);
  assert.ok(ok < Infinity, 'nothing was refused');
  assert.equal((await server.swipe(VOTE, from('203.0.113.6'))).status, 200, 'other visitors are not affected');
});

test('faking your address does not get around the limit', async (t) => {
  const server = await startServer(t);
  const ok = await countUntilRefused((i) => server.swipe(VOTE, from('203.0.113.5', `198.51.100.${i}`)));
  assert.ok(ok < Infinity, 'nothing was refused');
});

test('stats reads are limited too', async (t) => {
  const server = await startServer(t);
  const ok = await countUntilRefused(() => server.stats(from('203.0.113.5')));
  assert.ok(ok >= 30 && ok < Infinity, `${ok} got through`);
});

test('a crowd of visitors hits the overall limit on votes', async (t) => {
  const server = await startServer(t);
  let refused = false;
  for (let batch = 0; batch < 40 && !refused; batch++) {
    const visitors = Array.from({ length: 50 }, (_, i) => from(`203.0.${batch}.${i}`));
    const answers = await Promise.all(visitors.map((visitor) => server.swipe(VOTE, visitor)));
    await Promise.all(answers.map((r) => r.arrayBuffer()));
    refused = answers.some((r) => r.status === 429);
    if (refused) assert.ok(batch * 50 + 50 > 300, 'refused before 300 votes');
  }
  assert.ok(refused, '2,000 votes got through');
});
