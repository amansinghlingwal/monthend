import express from 'express';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARDS } from './src/data/cards.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DIST = path.join(__dirname, 'dist');

// ---------- SQLite ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'monthend.db'));
db.pragma('journal_mode = WAL');
// Safe with WAL and far cheaper per write (no fsync on every commit) — keeps a write flood from stalling the app.
db.pragma('synchronous = NORMAL');
db.exec(`CREATE TABLE IF NOT EXISTS card_stats (
  card_id TEXT PRIMARY KEY,
  left_count INTEGER DEFAULT 0,
  right_count INTEGER DEFAULT 0,
  left_bankrupt INTEGER DEFAULT 0,
  right_bankrupt INTEGER DEFAULT 0
)`);

// Seed believable crowd numbers (40-150 votes per side) for any card not yet in the table.
const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const seedRow = db.prepare(
  'INSERT OR IGNORE INTO card_stats (card_id, left_count, right_count, left_bankrupt, right_bankrupt) VALUES (?, ?, ?, ?, ?)'
);
db.transaction(() => {
  for (const c of CARDS) {
    const l = rand(40, 150), r = rand(40, 150);
    // Spending choices go broke more often than saving choices.
    const rSpend = (c.right.fx.money || 0) < 0, lSpend = (c.left.fx.money || 0) < 0;
    const lb = Math.round(l * (lSpend ? rand(55, 85) : rand(25, 55)) / 100);
    const rb = Math.round(r * (rSpend ? rand(55, 85) : rand(25, 55)) / 100);
    seedRow.run(c.id, l, r, lb, rb);
  }
})();

const VALID_IDS = new Set(CARDS.map((c) => c.id));
const ENTRY_IDS = CARDS.filter((c) => !c.callback && !c.repeatable).map((c) => c.id);
const selectAll = db.prepare('SELECT * FROM card_stats');
const incVote = {
  left: db.prepare('UPDATE card_stats SET left_count = left_count + 1, left_bankrupt = left_bankrupt + ? WHERE card_id = ?'),
  right: db.prepare('UPDATE card_stats SET right_count = right_count + 1, right_bankrupt = right_bankrupt + ? WHERE card_id = ?'),
};
const incBankruptOnly = {
  left: db.prepare('UPDATE card_stats SET left_bankrupt = MIN(left_count, left_bankrupt + 1) WHERE card_id = ?'),
  right: db.prepare('UPDATE card_stats SET right_bankrupt = MIN(right_count, right_bankrupt + 1) WHERE card_id = ?'),
};

// ---------- Abuse protection (no dependencies) ----------
// Token-bucket rate limiter. Each key gets `capacity` requests, refilled at `perSec`.
// Memory is bounded: idle buckets are swept and the map never exceeds MAX_KEYS.
const MAX_KEYS = 20000;
function rateLimiter({ capacity, perSec, keyFn }) {
  const buckets = new Map();
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, b] of buckets) if (b.t < cutoff) buckets.delete(k);
  }, 60 * 1000).unref();
  return (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value); // evict oldest
      b = { tokens: capacity, t: now };
      buckets.set(key, b);
    }
    b.tokens = Math.min(capacity, b.tokens + ((now - b.t) / 1000) * perSec);
    b.t = now;
    if (b.tokens < 1) {
      res.set('Retry-After', String(Math.ceil((1 - b.tokens) / perSec)));
      return res.status(429).json({ error: 'Too many requests' });
    }
    b.tokens -= 1;
    next();
  };
}
const byIp = (req) => req.ip || 'unknown';
const everyone = () => 'all';

// A full game is ≤30 swipes plus a burst of ≤30 "went broke" updates at the end, so 60 per IP
// with 1/s refill never touches a real player. Bots hit a wall after their first 60 requests.
const swipePerIp = rateLimiter({ capacity: 60, perSec: 1, keyFn: byIp });
// Hard ceiling on total writes no matter how many IPs (or spoofed headers) a botnet uses.
const swipeGlobal = rateLimiter({ capacity: 300, perSec: 60, keyFn: everyone });
// Players fetch stats once per game.
const statsPerIp = rateLimiter({ capacity: 30, perSec: 0.5, keyFn: byIp });

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
// Behind Embarko's proxy: trust only private-network hops, so req.ip is the real client and a
// client-forged X-Forwarded-For can't be used to dodge the per-IP limits.
app.set('trust proxy', 'loopback, linklocal, uniquelocal');

// Basic security headers (Embarko sets its own Content-Security-Policy).
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  });
  next();
});

// One-time diagnostic (no IPs logged): confirms the rate-limit key is the visitor, not Embarko's proxy.
let ipDiag = 0;
const PRIVATE_IP = /^(::ffff:)?(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)|^(::1|f[cd][0-9a-f]{2}:|fe80:)/i;
app.use('/api', (req, _res, next) => {
  if (ipDiag < 3) {
    ipDiag += 1;
    const chain = (req.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const lastHopPrivate = chain.length ? PRIVATE_IP.test(chain[chain.length - 1]) : null;
    console.log(`[rate-limit] forwarded hops=${chain.length}, key is ${PRIVATE_IP.test(req.ip || '') ? 'PRIVATE' : 'public'}, key==original visitor: ${chain.length ? req.ip === chain[0] : 'n/a'}, last hop private: ${lastHopPrivate}`);
  }
  next();
});

app.use('/api', express.json({ limit: '1kb', strict: true }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Stats are cached as a ready-made JSON string for 5 s, so a GET flood costs almost nothing.
let statsCache = { body: '', at: 0 };
function statsBody() {
  if (Date.now() - statsCache.at < 5000) return statsCache.body;
  const cardStats = {};
  let totalPlayers = 0;
  for (const row of selectAll.all()) {
    const { card_id, ...rest } = row;
    cardStats[card_id] = rest;
    // Every player sees one-off story cards at most once, so the busiest one ≈ players.
    if (ENTRY_IDS.includes(card_id)) totalPlayers = Math.max(totalPlayers, row.left_count + row.right_count);
  }
  statsCache = { body: JSON.stringify({ totalPlayers, cardStats }), at: Date.now() };
  return statsCache.body;
}

app.get('/api/stats', statsPerIp, (_req, res) => {
  res.set('Cache-Control', 'public, max-age=15');
  res.type('application/json').send(statsBody());
});

// Body: { cardId, direction: 'left'|'right', wentBankrupt: boolean, outcomeOnly?: boolean }
// outcomeOnly=true marks an already-counted swipe as bankrupt at game end without adding a vote.
app.post('/api/swipe', swipePerIp, swipeGlobal, (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Invalid body' });
  }
  const { cardId, direction, wentBankrupt, outcomeOnly } = body;
  if (typeof cardId !== 'string' || !VALID_IDS.has(cardId) || (direction !== 'left' && direction !== 'right')) {
    return res.status(400).json({ error: 'Invalid cardId or direction' });
  }
  if (outcomeOnly === true) {
    if (wentBankrupt === true) incBankruptOnly[direction].run(cardId);
  } else {
    incVote[direction].run(wentBankrupt === true ? 1 : 0, cardId);
  }
  res.json({ ok: true });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Static frontend (hashed assets cache forever, HTML never).
app.use(express.static(DIST, {
  index: false,
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));
app.get('*', (_req, res) => {
  const index = path.join(DIST, 'index.html');
  if (!fs.existsSync(index)) return res.status(503).send('Frontend not built. Run "npm run build".');
  res.set('Cache-Control', 'no-cache');
  res.sendFile(index);
});

// Never leak stack traces or file paths: malformed JSON, oversized bodies, anything unexpected.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error('Unhandled error:', err.message);
  const code = status >= 400 && status < 600 ? status : 500;
  res.status(code).json({ error: code === 413 ? 'Payload too large' : code < 500 ? 'Bad request' : 'Server error' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`MonthEnd running on http://0.0.0.0:${PORT} (db: ${DATA_DIR})`);
});
// Drop slow-drip ("slowloris") connections quickly instead of holding them for minutes.
server.headersTimeout = 15000;
server.requestTimeout = 20000;
server.keepAliveTimeout = 5000;

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { db.close(); process.exit(0); });
