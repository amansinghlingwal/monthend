# MonthEnd — Survive 30 Days on ₹5,000

**Play it here: [monthend.embarko.app](https://monthend.embarko.app)**

| A day in the month | How it usually ends |
|---|---|
| <img src="docs/app-card.png" width="240" alt="Day 4 card: the Goa group wants a ₹1,500 advance, with Reject and Accept buttons below"> | <img src="docs/app-ending.png" width="240" alt="Financial obituary stamped Bankrupt: lasted 8 of 30 days, final balance minus ₹224"> |

Swipe survival game (Reigns-style) for Indian college students. One Node process: Express serves the built Vite/React app from `dist/` plus a tiny SQLite-backed crowd-stats API.

## Run
```
npm install
npm run build
npm start            # http://0.0.0.0:$PORT (default 3000)
```
Dev with hot reload: `npm start` in one terminal, `npm run dev` in another (Vite proxies `/api`).

## Tests
```
npm test
```
Covers the swipe rules, what the deck deals, the card data and the API. GitHub runs it on every push, along with the build.

## Deploy (Embarko)
- Build: `npm install && npm run build` · Start: `npm start` · Node 22 (pinned in `engines`; Tailwind 4 and better-sqlite3 need Node 20+)
- Env: `PORT` (provided by host), `DATA_DIR` → point at the persistent volume (SQLite file `votes.db`, WAL mode).
- No Dockerfile, no websockets, no cron, no external APIs.

## API
- `GET /api/stats` → `{ totalPlayers, cardStats: { [cardId]: { left_count, right_count, left_bankrupt, right_bankrupt } } }`
- `POST /api/swipe` `{ cardId, direction: "left"|"right", wentBankrupt: boolean }` → increments counters.
  Optional `outcomeOnly: true` marks an already-counted choice as bankrupt at game end without adding a vote.

## Challenge links
`/?seed=1234&beat=18&name=Aman` deals the same seeded deck and shows "Beat Aman's Day 18!".

## Anti-min-max mechanics
- **Hidden deltas:** while dragging, pulsing dots appear under the meters that will move. No numbers, no +/- sign. Real deltas show only after the swipe. Only rupee prices are visible up front.
- **Stingy Streak:** rejecting 3 `social` cards in a row deals the unavoidable "Left Out of Exam Notes Group" card (-1.0 CGPA, -20 Sanity on either side).
- **Lucky Twist:** options with a `twist` have a 25% roll (deterministic per seed + card + day, so challenge runs stay fair). Rahul may repay ₹1,000 + samosas; Goa may actually happen; the ₹299 charger may be legit; skipping the viva, hiding the kettle or raw-dogging an exam can pay off.
- **Kanjoos Hermit:** dying of 0% Sanity or 0% Dosti with more than ₹2,500 gives "Certified Kanjoos Hermit — Died Rich & Friendless".

## Balance
`npm run sim` plays 20k games per bot. Current tuning (₹47/day): random ≈ 0.9% wins, human-like bot (70% sensible) ≈ 12.2%, perfect-info greedy ≈ 18%. Day 1 always deals the `pocket_money` starter card. Main knob: `DAILY` in `src/game/engine.js`.

## Security & abuse protection
- **No secrets in the code.** No API keys, no paid third-party APIs. The only env vars are `PORT` and `DATA_DIR` (set by Embarko). The Embarko deploy key lives outside the repo (`~/.embarko/credentials`).
- **Rate limits** (in `server.js`, no dependencies): 60 votes per IP (refills 1/s), 300-vote global burst ceiling (60/s) so even a botnet can't flood the database, 30 stats reads per IP (refills 1 per 2 s). Normal play never hits them.
- **Input validation:** card IDs checked against a fixed list, direction must be `left`/`right`, 1 KB body limit, prepared SQL statements only.
- **No info leaks:** custom error handler returns generic JSON (no stack traces or paths); `x-powered-by` disabled; `nosniff`, `Referrer-Policy`, `Permissions-Policy` headers.
- **Cheap under load:** stats responses cached 5 s; SQLite WAL with `synchronous=NORMAL`; slow-connection timeouts (15 s headers, 20 s request).
