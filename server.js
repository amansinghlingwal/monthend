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

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/stats', (_req, res) => {
  const cardStats = {};
  let totalPlayers = 0;
  for (const row of selectAll.all()) {
    const { card_id, ...rest } = row;
    cardStats[card_id] = rest;
    // Every player sees one-off story cards at most once, so the busiest one ≈ players.
    if (ENTRY_IDS.includes(card_id)) totalPlayers = Math.max(totalPlayers, row.left_count + row.right_count);
  }
  res.set('Cache-Control', 'public, max-age=15');
  res.json({ totalPlayers, cardStats });
});

// Body: { cardId, direction: 'left'|'right', wentBankrupt: boolean, outcomeOnly?: boolean }
// outcomeOnly=true marks an already-counted swipe as bankrupt at game end without adding a vote.
app.post('/api/swipe', (req, res) => {
  const { cardId, direction, wentBankrupt, outcomeOnly } = req.body || {};
  if (!VALID_IDS.has(cardId) || (direction !== 'left' && direction !== 'right')) {
    return res.status(400).json({ error: 'Invalid cardId or direction' });
  }
  if (outcomeOnly) {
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

app.listen(PORT, '0.0.0.0', () => {
  console.log(`MonthEnd running on http://0.0.0.0:${PORT} (db: ${DATA_DIR})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { db.close(); process.exit(0); });
