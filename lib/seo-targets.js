// The searches we're trying to win, kept in the database since 2026-12-08 so the monthly
// strategy run (lib/seo-strategy.js, server.js "SEO strategy") can add, retire and re-goal them
// without a deploy. One row per search:
//   goal = the average position to reach; page = the page that should rank; by_date = when;
//   from_date = the day the target was set (its starting position is measured around it);
//   watch = no goal, listed only to catch a drop (a venue's bare name);
//   pinned = the rules never retire it (brand, city and pickup searches we chose on purpose);
//   source = who added it: seed (the list below), rules, claude or admin;
//   state = active | retired.
// SEED is the list as of the 2026-12-08 reset and only fills an empty table. Reasoning and the
// numbers: docs/agents/features/court-seo.md.
import { db } from './portal-db.js';

const GV = '/courts/gameville-central-park', AC = '/courts/activate-hoop-arena', DL = '/courts/delta-sports-arena';
const CL = '/courts/cloverleaf-basketball-court-makati', DP = '/courts/gameville-double-play', RG = '/courts/reyes-gym-basketball-court-mandaluyong';
export const SEO_PROJECT_START = '2026-11-11';
const RESET = '2026-12-08';
export const SEO_TARGET_SEED = [
  { query: 'gameville central park basketball court', goal: 3, by: '2027-01-13', group: 'venue', page: GV },
  { query: 'gameville central park reviews', goal: 3, by: '2027-02-10', group: 'venue', page: GV },
  { query: 'gameville central park parking', goal: 4, by: '2027-02-10', group: 'venue', page: GV },
  { query: 'gameville central park photos', goal: 5, by: '2027-03-08', group: 'venue', page: GV, from: RESET },
  { query: 'where is gameville central park', goal: 4, by: '2027-03-08', group: 'venue', page: GV, from: RESET },
  { query: 'activate pioneer', goal: 5, by: '2027-01-13', group: 'venue', page: AC },
  { query: 'activate basketball court', goal: 6, by: '2027-03-08', group: 'venue', page: AC, from: RESET },
  { query: 'delta basketball court', goal: 4, by: '2027-03-08', group: 'venue', page: DL, from: RESET },
  { query: 'delta sports arena makati reviews', goal: 4, by: '2027-03-08', group: 'venue', page: DL, from: RESET },
  { query: 'cloverleaf basketball court', goal: 5, by: '2027-03-08', group: 'venue', page: CL, from: RESET },
  { query: 'gameville pasig basketball court', goal: 3, by: '2027-03-08', group: 'venue', page: DP, from: RESET },
  { query: 'reyes gym mandaluyong rates', goal: 5, by: '2027-03-08', group: 'venue', page: RG, from: RESET },
  { query: 'wknd basketball', goal: 1, by: '2026-12-01', group: 'brand', page: '/', pinned: true },
  { query: 'basketball court mandaluyong', goal: 10, by: '2027-05-10', group: 'general', page: '/courts/mandaluyong', pinned: true },
  { query: 'basketball court makati', goal: 10, by: '2027-05-10', group: 'general', page: '/courts/makati', from: RESET, pinned: true },
  // Pickup by city, owned by /papawis (keyword audit, 2026-11-16). "basketball league
  // mandaluyong" left the list the same day: /join keeps "community", not "league" (Paolo).
  { query: 'papawis basketball', goal: 1, by: '2027-03-15', group: 'pickup', page: '/papawis', from: '2026-11-16', pinned: true },
  { query: 'pickup basketball mandaluyong', goal: 5, by: '2027-03-15', group: 'pickup', page: '/papawis', from: '2026-11-16', pinned: true },
  { query: 'pickup basketball makati', goal: 5, by: '2027-03-15', group: 'pickup', page: '/papawis', from: '2026-11-16', pinned: true },
  // Watch only: the venue's own Facebook, site and booking page own these.
  { query: 'gameville central park', watch: true, group: 'name', page: GV },
  { query: 'gameville central park mandaluyong', watch: true, group: 'name', page: GV },
  { query: 'activate hoop arena', watch: true, group: 'name', page: AC },
  { query: 'activate hoops', watch: true, group: 'name', page: AC },
  { query: 'delta sports arena makati', watch: true, group: 'name', page: DL },
  { query: 'delta arena makati', watch: true, group: 'name', page: DL },
  { query: 'delta sports arena', watch: true, group: 'name', page: DL },
];

db.exec(`
  CREATE TABLE IF NOT EXISTS seo_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, query TEXT NOT NULL UNIQUE, page TEXT NOT NULL,
    goal INTEGER NOT NULL DEFAULT 0, by_date TEXT NOT NULL DEFAULT '', from_date TEXT NOT NULL DEFAULT '',
    grp TEXT NOT NULL DEFAULT '', watch INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'seed', state TEXT NOT NULL DEFAULT 'active', note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT 0, retired_at INTEGER NOT NULL DEFAULT 0
  );
`);
const cleanQuery = q => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
const insert = db.prepare(`INSERT OR IGNORE INTO seo_targets (query, page, goal, by_date, from_date, grp, watch, pinned, source, note, created_at)
  VALUES (@query, @page, @goal, @by, @from, @group, @watch, @pinned, @source, @note, @at)`);
if (!db.prepare('SELECT COUNT(*) AS n FROM seo_targets').get().n) {
  db.transaction(() => {
    for (const t of SEO_TARGET_SEED) insert.run({ query: t.query, page: t.page, goal: t.goal || 0, by: t.by || '', from: t.from || SEO_PROJECT_START, group: t.group || '', watch: t.watch ? 1 : 0, pinned: t.pinned ? 1 : 0, source: 'seed', note: '', at: Date.now() });
  })();
}

// The shape the report and the jobs use (the old in-code list's field names).
const shape = r => ({ id: r.id, query: r.query, page: r.page, goal: r.goal, by: r.by_date, from: r.from_date || SEO_PROJECT_START, group: r.grp,
  watch: !!r.watch, pinned: !!r.pinned, source: r.source, state: r.state, note: r.note, createdAt: r.created_at, retiredAt: r.retired_at });

// Active targets: the ones with a goal first (oldest first), then the watch-only names.
export function getSeoTargets() {
  return db.prepare("SELECT * FROM seo_targets WHERE state = 'active' ORDER BY watch, id").all().map(shape);
}
// Every search that was ever a target, retired ones too (so one isn't added back by the rules).
export function getAllSeoTargets() {
  return db.prepare('SELECT * FROM seo_targets ORDER BY id').all().map(shape);
}
export function getSeoTarget(query) {
  const r = db.prepare('SELECT * FROM seo_targets WHERE query = ?').get(cleanQuery(query));
  return r ? shape(r) : null;
}
// Adds a target, or brings a retired one back with the new goal and a fresh starting day.
// → the target, or null when it is already active.
export function addSeoTarget({ query, page, goal, by, from, group = 'venue', source = 'rules', note = '' }) {
  const q = cleanQuery(query);
  if (!q || !page || !(goal >= 1)) return null;
  const had = db.prepare('SELECT * FROM seo_targets WHERE query = ?').get(q);
  if (had?.state === 'active') return null;
  if (had) {
    db.prepare("UPDATE seo_targets SET state = 'active', page = ?, goal = ?, by_date = ?, from_date = ?, watch = 0, source = ?, note = ?, retired_at = 0 WHERE id = ?")
      .run(page, Math.round(goal), by, from, source, String(note).slice(0, 300), had.id);
  } else {
    insert.run({ query: q, page, goal: Math.round(goal), by, from, group, watch: 0, pinned: 0, source, note: String(note).slice(0, 300), at: Date.now() });
  }
  return getSeoTarget(q);
}
export function retireSeoTarget(query, note = '') {
  return db.prepare("UPDATE seo_targets SET state = 'retired', note = ?, retired_at = ? WHERE query = ? AND state = 'active'")
    .run(String(note).slice(0, 300), Date.now(), cleanQuery(query)).changes > 0;
}
// A new goal and date for an active target. The starting day stays, so the status still
// measures from where the search really began.
export function setSeoTargetGoal(query, { goal, by, note = '' }) {
  return db.prepare("UPDATE seo_targets SET goal = ?, by_date = ?, watch = 0, note = ? WHERE query = ? AND state = 'active'")
    .run(Math.round(goal), by, String(note).slice(0, 300), cleanQuery(query)).changes > 0;
}
