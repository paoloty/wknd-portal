import path from 'path';
import { fileURLToPath } from 'url';
import { randomBytes } from 'crypto';
import Database from 'better-sqlite3';
import { isPapawisSignupOpenNow, manilaTodayStr } from '../views/utils.js';
import { RATING_COOLDOWN_MS } from './peer-ratings.js';
import { slugify } from './slugs.js';
import { leaderMinGames, qualifiesPerGame } from './qualification.js';
import { cleanLogDetails } from './log-details.js';
import { seasonOnDate, isPapawisCategory } from './papawis-season.js';
import { parseSeasonFormat } from './series-format.js';
import { allocate } from './money-allocate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const db = new Database(path.join(__dirname, '..', 'data', 'portal.db'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -32000');

// A stat row counts as a game played unless the player is also marked DNP for that game
// AND the line is empty — an export can carry both (see scripts/fix-dnp-with-stat-row.js),
// and counting it inflates games_played (GP, MVP games ratio, Iron Man, attendance rules).
// A DNP mark next to real stats is the mark that's wrong, so those stats still count.
// importGameResults applies the same rule to new imports. Every query that counts games or
// averages per game uses it (also lib/game-detail.js, lib/potg-video.js).
const DNP_STAT_COLS = ['pts', 'ast', 'reb', 'stl', 'blk', 'turnover', 'pf', 'fg2m', 'fg3m', 'fg4m',
  'fg2m_miss', 'fg3m_miss', 'fg4m_miss', 'ftm', 'ft_miss'];
export const playedSql = (a = 'gps') => `NOT EXISTS (
    SELECT 1 FROM game_dnp dnp WHERE dnp.game_id = ${a}.game_id AND dnp.player_id = ${a}.player_id
      AND ${DNP_STAT_COLS.map(c => `COALESCE(${a}.${c}, 0) = 0`).join(' AND ')})`;

db.exec(`
  CREATE TABLE IF NOT EXISTS leader_shares (
    id                 TEXT PRIMARY KEY,
    season             TEXT NOT NULL,
    category_id        TEXT NOT NULL,
    mode               TEXT NOT NULL,
    player_id          TEXT NOT NULL,
    player_name        TEXT NOT NULL,
    team_id            TEXT NOT NULL,
    team_name          TEXT NOT NULL,
    team_color         TEXT NOT NULL,
    stat_label         TEXT NOT NULL,
    stat_title         TEXT NOT NULL,
    stat_value         REAL NOT NULL,
    stat_fmt           TEXT NOT NULL,
    top10_json         TEXT NOT NULL DEFAULT '[]',
    player_picture_url TEXT NOT NULL DEFAULT '',
    created_at         INTEGER NOT NULL,
    UNIQUE(season, category_id, mode, player_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS compare_cache (
    pair_key      TEXT PRIMARY KEY,
    stats_key     TEXT NOT NULL,
    writeup       TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    view_count    INTEGER NOT NULL DEFAULT 0,
    last_viewed_at INTEGER
  )
`);
const _cmpCols = db.prepare('PRAGMA table_info(compare_cache)').all().map(c => c.name);
if (!_cmpCols.includes('view_count'))     db.exec(`ALTER TABLE compare_cache ADD COLUMN view_count     INTEGER NOT NULL DEFAULT 0`);
if (!_cmpCols.includes('last_viewed_at')) db.exec(`ALTER TABLE compare_cache ADD COLUMN last_viewed_at INTEGER`);
if (!_cmpCols.includes('model'))          db.exec(`ALTER TABLE compare_cache ADD COLUMN model TEXT`);

// Migrate existing tables that predate these columns
const cols = db.prepare('PRAGMA table_info(leader_shares)').all().map(c => c.name);
if (!cols.includes('top10_json'))         db.exec(`ALTER TABLE leader_shares ADD COLUMN top10_json TEXT NOT NULL DEFAULT '[]'`);
if (!cols.includes('player_picture_url')) db.exec(`ALTER TABLE leader_shares ADD COLUMN player_picture_url TEXT NOT NULL DEFAULT ''`);
// The card exactly as the page showed it when shared (views/leaders.js cardSnapshot) — the
// share images are drawn from it. '' on shares made before it existed.
if (!cols.includes('card_json'))          db.exec(`ALTER TABLE leader_shares ADD COLUMN card_json TEXT NOT NULL DEFAULT ''`);

// Migrate player_ratings: add usage/usage_ovr columns (replacing athleticism)
const ratingCols = db.prepare('PRAGMA table_info(player_ratings)').all().map(c => c.name);
if (!ratingCols.includes('usage'))     db.exec(`ALTER TABLE player_ratings ADD COLUMN usage     INTEGER`);
if (!ratingCols.includes('usage_ovr')) db.exec(`ALTER TABLE player_ratings ADD COLUMN usage_ovr INTEGER`);

db.exec(`
  CREATE TABLE IF NOT EXISTS player_financials (
    player_id         TEXT PRIMARY KEY,
    current_balance   REAL NOT NULL DEFAULT 0,
    total_paid        REAL NOT NULL DEFAULT 0,
    total_outstanding REAL NOT NULL DEFAULT 0,
    updated_at        INTEGER NOT NULL DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS transaction_ledger (
    id             TEXT PRIMARY KEY,
    player_id      TEXT NOT NULL,
    amount         REAL NOT NULL,
    type           TEXT NOT NULL DEFAULT 'payment',
    payment_method TEXT NOT NULL DEFAULT '',
    date           TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'pending',
    notes          TEXT NOT NULL DEFAULT '',
    reference_no   TEXT NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL
  )
`);
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN reference_no TEXT NOT NULL DEFAULT ''`); } catch(e) {}
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN season     TEXT NOT NULL DEFAULT ''`); } catch(e) {}
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN category   TEXT NOT NULL DEFAULT ''`); } catch(e) {}
// Base64 data URL of a player-submitted proof-of-payment screenshot — same
// buffer-to-base64-column pattern already used for player photos.
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN screenshot_url TEXT NOT NULL DEFAULT ''`); } catch(e) {}
// Why and by whom a row was voided (a confirmed payment needs a reason: money plan phase 1).
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN void_reason TEXT NOT NULL DEFAULT ''`); } catch(e) {}
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN voided_by   TEXT NOT NULL DEFAULT ''`); } catch(e) {}
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN voided_at   INTEGER`); } catch(e) {}
// Payments applied to charges (money plan phase 4, lib/money-allocate.js). target: charge ids a
// payment was made for (comma-separated; a player's ticks on Settle balance). ledger_allocations:
// which confirmed payment paid how much of which confirmed charge, rebuilt per player on every
// money change (reallocatePlayer) and for everyone at startup. Derived, never edited by hand.
try { db.exec(`ALTER TABLE transaction_ledger ADD COLUMN target TEXT NOT NULL DEFAULT ''`); } catch(e) {}
db.exec(`
  CREATE TABLE IF NOT EXISTS ledger_allocations (
    payment_id TEXT NOT NULL, charge_id TEXT NOT NULL, player_id TEXT NOT NULL, amount REAL NOT NULL,
    PRIMARY KEY (payment_id, charge_id)
  );
  CREATE INDEX IF NOT EXISTS idx_ledger_alloc_player ON ledger_allocations (player_id);
  CREATE INDEX IF NOT EXISTS idx_ledger_alloc_charge ON ledger_allocations (charge_id);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS season_quotas (
    season     TEXT PRIMARY KEY,
    amount     REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS site_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  )
`);

const stmtGetSetting = db.prepare('SELECT value FROM site_settings WHERE key=?');
const stmtSetSetting = db.prepare('INSERT OR REPLACE INTO site_settings (key,value,updated_at) VALUES (?,?,?)');

export function getSetting(key, defaultValue = null)   { return stmtGetSetting.get(key)?.value ?? defaultValue; }
export function setSetting(key, value)                 { stmtSetSetting.run(key, String(value), Date.now()); }
// Empties every setting whose key matches a LIKE pattern (e.g. a game's cached AI writeups once
// its box score is replaced, so they're written again from the new stats). Returns the count.
const stmtClearSettingsLike = db.prepare("UPDATE site_settings SET value = '', updated_at = ? WHERE key LIKE ? AND value != ''");
export function clearSettingsLike(pattern)             { return stmtClearSettingsLike.run(Date.now(), pattern).changes; }

db.exec(`
  CREATE TABLE IF NOT EXISTS season_signups (
    id          TEXT    PRIMARY KEY,
    reg_id      TEXT    NOT NULL,
    season      TEXT    NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'waitlisted',
    has_balance INTEGER NOT NULL DEFAULT 0,
    balance_amt REAL    NOT NULL DEFAULT 0,
    notes       TEXT    NOT NULL DEFAULT '',
    jersey_top  TEXT    NOT NULL DEFAULT '',
    jersey_shorts TEXT  NOT NULL DEFAULT '',
    quota_ack   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    UNIQUE(reg_id, season)
  )
`);
{
  const _ssCols = db.prepare('PRAGMA table_info(season_signups)').all().map(c => c.name);
  if (!_ssCols.includes('jersey_top'))    db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_top    TEXT NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('jersey_shorts')) db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_shorts TEXT NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('quota_ack'))     db.exec(`ALTER TABLE season_signups ADD COLUMN quota_ack    INTEGER NOT NULL DEFAULT 0`);
  // 'stick' | 'reshuffle' | '' — only asked of returning players (see playerPlayedSeason()).
  if (!_ssCols.includes('team_pref'))     db.exec(`ALTER TABLE season_signups ADD COLUMN team_pref    TEXT NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('pockets'))         db.exec(`ALTER TABLE season_signups ADD COLUMN pockets         INTEGER NOT NULL DEFAULT 0`);
  // 'yes' | 'no' | '' — league-wide reshuffle poll, asked of every registrant (unlike team_pref above).
  if (!_ssCols.includes('reshuffle_vote'))  db.exec(`ALTER TABLE season_signups ADD COLUMN reshuffle_vote  TEXT NOT NULL DEFAULT ''`);
  // 'full' | 'installment' | ''
  if (!_ssCols.includes('payment_plan'))    db.exec(`ALTER TABLE season_signups ADD COLUMN payment_plan    TEXT NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('comments'))        db.exec(`ALTER TABLE season_signups ADD COLUMN comments        TEXT NOT NULL DEFAULT ''`);
  // Set only when the resubmitted emergency contact / birthday differs from what's already on
  // file in registrations — left at 0/'' otherwise. Flag for a future admin review panel.
  if (!_ssCols.includes('contact_changed_at'))  db.exec(`ALTER TABLE season_signups ADD COLUMN contact_changed_at  INTEGER NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('contact_change_note')) db.exec(`ALTER TABLE season_signups ADD COLUMN contact_change_note TEXT NOT NULL DEFAULT ''`);
  // Group 08 (Waiver Reconfirmation) — set every time this season's signup includes a
  // checked reconfirmation, regardless of whether the registrant already had a full
  // /register waiver on file or this submission is what backfilled one for them.
  if (!_ssCols.includes('waiver_reconfirmed_at')) db.exec(`ALTER TABLE season_signups ADD COLUMN waiver_reconfirmed_at INTEGER NOT NULL DEFAULT 0`);
  // Group 00 (Liveness Check) — set at final submission if the registrant used the "skip"
  // escape hatch instead of capturing a photo (no camera access, hardware issue, etc.).
  // The actual capture, when one exists, lives in liveness_captures — this column is only
  // the "did they explicitly decline" signal for admin, purely discretionary like every
  // other flag in this flow, never a hard gate on submission.
  if (!_ssCols.includes('liveness_skipped_at')) db.exec(`ALTER TABLE season_signups ADD COLUMN liveness_skipped_at INTEGER NOT NULL DEFAULT 0`);
  // Head-collected jersey number for a signup with no live player_id yet — see /my-team.
  // Distinct from registrations.jersey_pref (a loose self-reported preference asked once at
  // initial registration, never checked against teammates); this one is scoped to the team
  // and validated for uniqueness at the time a head enters it.
  if (!_ssCols.includes('jersey_number'))   db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_number TEXT NOT NULL DEFAULT ''`);
  // Admin-triggered "please fill in your jersey details" flow (see /jersey-request) — a
  // second path to the same jersey_number/jersey_top/jersey_shorts/pockets columns above,
  // this time filled in by the player themselves via a tokenized emailed link rather than
  // their head. jersey_name is new here (not asked at season-signup): the name printed on
  // the jersey, which may differ from their registered name.
  if (!_ssCols.includes('jersey_name'))              db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_name              TEXT    NOT NULL DEFAULT ''`);
  // Free-text, only meaningful once shorts are actually selected (e.g. "run long, prefer
  // one size down") — optional even then, never validated or required.
  if (!_ssCols.includes('jersey_shorts_notes'))      db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_shorts_notes      TEXT    NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('jersey_request_token'))     db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_request_token     TEXT    NOT NULL DEFAULT ''`);
  if (!_ssCols.includes('jersey_request_token_exp')) db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_request_token_exp INTEGER NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('jersey_requested_at'))      db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_requested_at      INTEGER NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('jersey_submitted_at'))      db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_submitted_at      INTEGER NOT NULL DEFAULT 0`);
  // Start Season review screen (/admin/season/teams/review) — per-player charge overrides
  // an admin sets before actually charging anyone. Excluding top/shorts only skips billing
  // for that item this cycle; jersey_top/jersey_shorts themselves are untouched, so the size
  // stays on file. extra_charge_amount can be negative (a discount) or positive (an add-on);
  // extra_charge_label is what shows next to it both on the review screen and in the
  // confirmation email.
  if (!_ssCols.includes('jersey_top_excluded'))      db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_top_excluded      INTEGER NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('jersey_shorts_excluded'))   db.exec(`ALTER TABLE season_signups ADD COLUMN jersey_shorts_excluded   INTEGER NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('extra_charge_amount'))      db.exec(`ALTER TABLE season_signups ADD COLUMN extra_charge_amount      REAL    NOT NULL DEFAULT 0`);
  if (!_ssCols.includes('extra_charge_label'))       db.exec(`ALTER TABLE season_signups ADD COLUMN extra_charge_label       TEXT    NOT NULL DEFAULT ''`);
  // Season 5 sign-up (lib/season-signup.js). payment_plan becomes 'full' | 'dp1' | 'dp2'.
  // plans: the "anything planned" answers as JSON { away: [...], when: { key: ['2027-02'] } }.
  // pay_dates: the plan's payments, written and locked at confirmation (JSON [{ due, amount, what }]).
  for (const [col, def] of [
    ['expectations_agreed_at', 'INTEGER NOT NULL DEFAULT 0'], ['expectations_version', "TEXT NOT NULL DEFAULT ''"],
    ['games_miss', "TEXT NOT NULL DEFAULT ''"], ['plans', "TEXT NOT NULL DEFAULT ''"], ['away_note', "TEXT NOT NULL DEFAULT ''"],
    ['pay_dates', "TEXT NOT NULL DEFAULT ''"], ['confirmed_at', 'INTEGER NOT NULL DEFAULT 0'], ['updated_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['jersey_cut', "TEXT NOT NULL DEFAULT ''"], ['payment_overdue_at', 'INTEGER NOT NULL DEFAULT 0'],
    // The Game Face contest: the pose this sign-up was given, and whether they entered.
    ['contest_pose', "TEXT NOT NULL DEFAULT ''"], ['contest_opt_in', 'INTEGER NOT NULL DEFAULT 0'],
    // An admin's call on the entry ('' waiting | 'approved' | 'hidden'), its feed post, and
    // which photo was approved (the capture's captured_at: a retake needs approving again).
    ['contest_status', "TEXT NOT NULL DEFAULT ''"], ['contest_post_id', "TEXT NOT NULL DEFAULT ''"], ['contest_photo_at', 'INTEGER NOT NULL DEFAULT 0'],
    // 'member' | 'reserve' (docs/agents/features/team-reserve-spec.md): a reserve is confirmed and
    // on a team, but pays no season fee, isn't one of the 48 and plays only when a member is out.
    ['role', "TEXT NOT NULL DEFAULT 'member'"],
    // Jersey reconfirm (2026-12-17, docs/agents/features/jersey-reconfirm.md): when an admin first
    // asked (jersey_requested_at is the latest ask), how many times since, and the last change to
    // the jersey details and who made it ('player' | 'admin:<name>' | 'head:<name>').
    ['jersey_first_asked_at', 'INTEGER NOT NULL DEFAULT 0'], ['jersey_remind_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['jersey_updated_at', 'INTEGER NOT NULL DEFAULT 0'], ['jersey_updated_by', "TEXT NOT NULL DEFAULT ''"],
    // 1 when the form made them pay in full (paid late last season, or owed ₱100+ when they sent
    // it): no pay-in-full free Papawis run for them. Saved at send; Season 5 backfilled once.
    ['pay_first', 'INTEGER NOT NULL DEFAULT 0'],
    // Shorts after the jersey lock (2026-12-18, docs/agents/features/jersey-reconfirm.md § Shorts):
    // shorts_number 1 = their jersey number on the leg; shorts_submitted_at = they answered (a size,
    // or none when jersey_shorts is ''); the shorts' own charge; when they were asked and reminded.
    ['shorts_number', 'INTEGER NOT NULL DEFAULT 1'], ['shorts_submitted_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['shorts_updated_at', 'INTEGER NOT NULL DEFAULT 0'], ['shorts_updated_by', "TEXT NOT NULL DEFAULT ''"],
    ['shorts_charge_tx_id', "TEXT NOT NULL DEFAULT ''"], ['shorts_asked_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['shorts_first_asked_at', 'INTEGER NOT NULL DEFAULT 0'], ['shorts_remind_count', 'INTEGER NOT NULL DEFAULT 0'],
  ]) if (!_ssCols.includes(col)) db.exec(`ALTER TABLE season_signups ADD COLUMN ${col} ${def}`);
}

// ── Liveness Check (season-signup Group 00) ─────────────────────────────────────
// Admin-reference-only photo capture, explicitly NOT identity verification — no automated
// matching against players.picture_url, purely a side-by-side glance for whoever reviews
// the waitlist (see the admin comparison view). Retention: most-recent-only per
// registration, enforced by UNIQUE(reg_id) + an upsert — a new capture silently replaces
// whatever was there before rather than accumulating history, per the confirmed default.
// "Nothing goes out" is enforced by never exposing photo_data through any public route —
// only an admin-authed byte-serving endpoint reads it (see server.js).
db.exec(`
  CREATE TABLE IF NOT EXISTS liveness_captures (
    id          TEXT PRIMARY KEY,
    reg_id      TEXT NOT NULL,
    player_id   TEXT NOT NULL DEFAULT '',
    season      TEXT NOT NULL,
    photo_data  TEXT NOT NULL,
    via         TEXT NOT NULL DEFAULT 'inline',
    consent_at  INTEGER NOT NULL,
    captured_at INTEGER NOT NULL,
    UNIQUE(reg_id)
  )
`);
// The playful "grab something and hold it up" line shown during capture (see
// LIVENESS_PROMPTS in server.js) — purely for context when admin reviews the photo later,
// never validated against what's actually in the picture.
if (!db.prepare('PRAGMA table_info(liveness_captures)').all().some(c => c.name === 'prompt')) {
  db.exec(`ALTER TABLE liveness_captures ADD COLUMN prompt TEXT NOT NULL DEFAULT ''`);
}
// Season 5 sign-up: one photo per registration per season (the game face is taken every
// season, so last season's photo no longer counts), the last two seasons kept. Moved from
// UNIQUE(reg_id) with a copy, keeping every row's id.
if (/UNIQUE\(reg_id\)/.test(db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'liveness_captures'`).get()?.sql || '')) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE liveness_captures_new (
        id TEXT PRIMARY KEY, reg_id TEXT NOT NULL, player_id TEXT NOT NULL DEFAULT '', season TEXT NOT NULL,
        photo_data TEXT NOT NULL, via TEXT NOT NULL DEFAULT 'inline', consent_at INTEGER NOT NULL, captured_at INTEGER NOT NULL,
        prompt TEXT NOT NULL DEFAULT '', UNIQUE(reg_id, season)
      );
      INSERT OR IGNORE INTO liveness_captures_new (id, reg_id, player_id, season, photo_data, via, consent_at, captured_at, prompt)
        SELECT id, reg_id, player_id, season, photo_data, via, consent_at, captured_at, prompt FROM liveness_captures;
      DROP TABLE liveness_captures;
      ALTER TABLE liveness_captures_new RENAME TO liveness_captures;
    `);
  })();
}
const stmtUpsertLivenessCapture = db.prepare(`
  INSERT INTO liveness_captures (id, reg_id, player_id, season, photo_data, via, prompt, consent_at, captured_at)
  VALUES (@id, @regId, @playerId, @season, @photoData, @via, @prompt, @consentAt, @capturedAt)
  ON CONFLICT(reg_id, season) DO UPDATE SET
    player_id = excluded.player_id, photo_data = excluded.photo_data,
    via = excluded.via, prompt = excluded.prompt, consent_at = excluded.consent_at, captured_at = excluded.captured_at
`);
// Older than the two newest seasons with a photo, per registration.
const stmtPruneLivenessCaptures = db.prepare(`
  DELETE FROM liveness_captures WHERE reg_id = ? AND season NOT IN
    (SELECT season FROM liveness_captures WHERE reg_id = ? ORDER BY CAST(season AS INTEGER) DESC LIMIT 2)
`);
export function upsertLivenessCapture({ regId, playerId = '', season, photoData, via = 'inline', prompt = '' }) {
  const id = `lv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  stmtUpsertLivenessCapture.run({ id, regId, playerId, season: String(season), photoData, via, prompt, consentAt: now, capturedAt: now });
  stmtPruneLivenessCaptures.run(regId, regId);
  return getLivenessCapture(regId, season);
}
// The newest photo of any season (activation only asks once).
const stmtLivenessCaptureByRegId = db.prepare('SELECT * FROM liveness_captures WHERE reg_id = ? ORDER BY captured_at DESC LIMIT 1');
export function getLivenessCaptureByRegId(regId) { return stmtLivenessCaptureByRegId.get(regId) || null; }
// This season's photo: what the season sign-up needs.
const stmtLivenessCapture = db.prepare('SELECT * FROM liveness_captures WHERE reg_id = ? AND season = ?');
export function getLivenessCapture(regId, season) { return stmtLivenessCapture.get(regId, String(season)) || null; }
const stmtLivenessCaptureById = db.prepare('SELECT * FROM liveness_captures WHERE id = ?');
export function getLivenessCaptureById(id) { return stmtLivenessCaptureById.get(id) || null; }
const stmtAllLivenessCaptures = db.prepare('SELECT * FROM liveness_captures ORDER BY captured_at DESC');
export function getAllLivenessCaptures() { return stmtAllLivenessCaptures.all(); }
const stmtDeleteLivenessCapture = db.prepare('DELETE FROM liveness_captures WHERE id = ?');
export function deleteLivenessCapture(id) { stmtDeleteLivenessCapture.run(id); }

db.exec(`
  CREATE TABLE IF NOT EXISTS season_teams (
    id         TEXT PRIMARY KEY,
    season     TEXT NOT NULL,
    name       TEXT NOT NULL,
    color      TEXT NOT NULL DEFAULT '#f59332',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS season_roster (
    id         TEXT PRIMARY KEY,
    season     TEXT NOT NULL,
    team_id    TEXT NOT NULL,
    signup_id  TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    UNIQUE(signup_id, season)
  )
`);

const stmtInsertSeasonSignup = db.prepare(`
  INSERT OR IGNORE INTO season_signups
    (id, reg_id, season, status, has_balance, balance_amt, notes,
     jersey_top, jersey_shorts, quota_ack, team_pref,
     pockets, reshuffle_vote, payment_plan, comments, contact_changed_at, contact_change_note,
     waiver_reconfirmed_at, liveness_skipped_at, created_at)
  VALUES (?, ?, ?, 'waitlisted', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
// has_balance/balance_amt are overridden below with a live join against player_financials
// instead of trusting season_signups' own has_balance/balance_amt columns — those are only
// ever written once, at signup submission (see insertSeasonSignup's INSERT OR IGNORE), and
// never updated again. Left stale, they'd keep showing an old balance warning forever even
// after the player pays it off. The stored columns still exist (harmless dead weight) since
// nothing else depends on removing them; these queries just no longer read them.
const stmtGetSeasonSignup         = db.prepare(`
  SELECT ss.*, r.full_name, r.email, r.phone, r.player_id,
         p.first_name AS player_first_name, p.last_name AS player_last_name,
         t.id AS prev_team_id, t.name AS prev_team_name, t.color AS prev_team_color,
         COALESCE(pf.current_balance, 0) AS balance_amt,
         CASE WHEN COALESCE(pf.current_balance, 0) > 0 THEN 1 ELSE 0 END AS has_balance
  FROM season_signups ss
  JOIN registrations r ON ss.reg_id = r.id
  LEFT JOIN players p ON p.id = r.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN (SELECT player_id, SUM(CASE WHEN type = 'charge' THEN amount ELSE -amount END) AS current_balance FROM transaction_ledger WHERE status = 'confirmed' GROUP BY player_id) pf ON pf.player_id = r.player_id
  WHERE ss.reg_id = ? AND ss.season = ?
`);
const stmtGetSeasonSignupById     = db.prepare('SELECT * FROM season_signups WHERE id = ?');
const stmtGetSeasonSignups        = db.prepare(`
  SELECT ss.*, r.full_name, r.email, r.phone, r.player_id,
         p.first_name AS player_first_name, p.last_name AS player_last_name,
         t.id AS prev_team_id, t.name AS prev_team_name, t.color AS prev_team_color,
         COALESCE(pf.current_balance, 0) AS balance_amt,
         CASE WHEN COALESCE(pf.current_balance, 0) > 0 THEN 1 ELSE 0 END AS has_balance
  FROM season_signups ss
  JOIN registrations r ON ss.reg_id = r.id
  LEFT JOIN players p ON p.id = r.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN (SELECT player_id, SUM(CASE WHEN type = 'charge' THEN amount ELSE -amount END) AS current_balance FROM transaction_ledger WHERE status = 'confirmed' GROUP BY player_id) pf ON pf.player_id = r.player_id
  WHERE ss.season = ?
  ORDER BY ss.created_at ASC
`);
// Did this player actually play in the given season? Used to decide whether to show the
// "stick with your team or reshuffle" poll on the signup form.
const stmtPlayerPlayedSeason = db.prepare(
  'SELECT 1 FROM player_totals WHERE player_id = ? AND season = ? AND games_played > 0 LIMIT 1'
);
const stmtPlayerLastTeam = db.prepare(
  'SELECT t.id, t.name, t.color FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = ?'
);
export function playerPlayedSeason(playerId, season) {
  if (!playerId) return false;
  return !!stmtPlayerPlayedSeason.get(playerId, Number(season));
}
export function getPlayerCurrentTeam(playerId) {
  if (!playerId) return null;
  return stmtPlayerLastTeam.get(playerId) || null;
}
const stmtUpdateSeasonSignupStatus = db.prepare('UPDATE season_signups SET status = ?, notes = ? WHERE id = ?');
const stmtCountSeasonSignups       = db.prepare(`SELECT COUNT(*) AS n FROM season_signups WHERE season = ? AND status != 'rejected'`);
// Members only: reserves are on top of the 48.
const stmtCountConfirmedSeasonSignups = db.prepare(`SELECT COUNT(*) AS n FROM season_signups WHERE season = ? AND status = 'confirmed' AND role != 'reserve'`);
const stmtSetSignupRole = db.prepare('UPDATE season_signups SET role = ? WHERE id = ?');
export function setSignupRole(id, role) { stmtSetSignupRole.run(role === 'reserve' ? 'reserve' : 'member', id); }
export function setSignupPayFirst(id, on) { db.prepare('UPDATE season_signups SET pay_first = ? WHERE id = ?').run(on ? 1 : 0, id); }
// A season's sign-up rows as stored (balance_amt as it was at send, not the live balance).
export function getSeasonSignupsRaw(season) { return db.prepare('SELECT * FROM season_signups WHERE season = ?').all(String(season)); }
// Player ids of a season's confirmed reserves.
const stmtSeasonReserveIds = db.prepare(`
  SELECT DISTINCT r.player_id FROM season_signups ss JOIN registrations r ON r.id = ss.reg_id
  WHERE ss.season = ? AND ss.status = 'confirmed' AND ss.role = 'reserve' AND r.player_id IS NOT NULL AND r.player_id != ''
`);
export function getSeasonReservePlayerIds(season) { return new Set(stmtSeasonReserveIds.all(String(season)).map(r => r.player_id)); }

// Players actually rostered for a season — confirmed signup, not waitlisted/withdrawn/rejected.
// Used to scope the ledger overview to "who's here this season" instead of every player
// who has ever existed in the system (past-season players who didn't re-register).
const stmtGetConfirmedSeasonPlayerIds = db.prepare(`
  SELECT DISTINCT r.player_id
  FROM season_signups ss
  JOIN registrations r ON r.id = ss.reg_id
  WHERE ss.season = ? AND ss.status = 'confirmed' AND r.player_id IS NOT NULL AND r.player_id != ''
`);
export function getConfirmedSeasonPlayerIds(season) {
  return new Set(stmtGetConfirmedSeasonPlayerIds.all(String(season)).map(r => r.player_id));
}

const stmtGetSeasonTeams    = db.prepare('SELECT * FROM season_teams WHERE season = ? ORDER BY sort_order ASC, created_at ASC');
const stmtUpsertSeasonTeam  = db.prepare(`
  INSERT INTO season_teams (id, season, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, sort_order=excluded.sort_order
`);
const stmtDeleteSeasonTeam  = db.prepare('DELETE FROM season_teams WHERE id = ?');
const stmtClearSeasonTeams  = db.prepare('DELETE FROM season_teams WHERE season = ?');

const stmtGetSeasonRoster   = db.prepare(`
  SELECT sr.*, ss.id AS signup_pk, ss.status, ss.role, ss.reg_id, ss.jersey_top, ss.jersey_shorts, ss.jersey_number, ss.jersey_name, ss.pockets,
         ss.jersey_shorts_notes, ss.jersey_requested_at, ss.jersey_submitted_at, ss.jersey_cut, ss.jersey_first_asked_at,
         ss.jersey_remind_count, ss.jersey_updated_at, ss.jersey_updated_by, ss.confirmed_at, ss.charge_tx_ids,
         ss.shorts_number, ss.shorts_submitted_at, ss.shorts_updated_at, ss.shorts_updated_by, ss.shorts_charge_tx_id,
         ss.shorts_asked_at, ss.shorts_first_asked_at, ss.shorts_remind_count, r.full_name, r.email, r.positions, r.height, r.player_id
  FROM season_roster sr
  JOIN season_signups ss ON ss.id = sr.signup_id
  JOIN registrations r ON r.id = ss.reg_id
  WHERE sr.season = ?
  ORDER BY sr.team_id, sr.sort_order ASC
`);
const stmtSetSeasonSignupJerseyNumber = db.prepare('UPDATE season_signups SET jersey_number = ?, jersey_updated_at = ?, jersey_updated_by = ? WHERE id = ?');
export function setSeasonSignupJerseyNumber(signupId, number, by = '') { stmtSetSeasonSignupJerseyNumber.run(String(number), Date.now(), String(by), signupId); }

// An admin asking for jersey details (the app's call to action and the site banner show from
// then on). The first ask is kept; each later one counts as a reminder.
export function markJerseyAsked(signupId) {
  db.prepare(`UPDATE season_signups SET jersey_requested_at = @now,
      jersey_remind_count = CASE WHEN jersey_first_asked_at > 0 THEN jersey_remind_count + 1 ELSE 0 END,
      jersey_first_asked_at = CASE WHEN jersey_first_asked_at > 0 THEN jersey_first_asked_at ELSE @now END
    WHERE id = @id`).run({ now: Date.now(), id: signupId });
}
// The player's confirmed jersey (or an admin's fix for them). Shorts columns are left alone
// while shorts are off, so sizes from the sign-up stay on file for when they come back.
// by: 'player' | 'admin:<name>'.
export function saveJerseyConfirmation(signupId, { number, name, top, cut, shorts, pockets, shortsNotes, shortsOn = false, by = 'player' }) {
  const now = Date.now();
  db.prepare(`UPDATE season_signups SET jersey_number = @number, jersey_name = @name, jersey_top = @top, jersey_cut = @cut,
      ${shortsOn ? 'jersey_shorts = @shorts, pockets = @pockets, jersey_shorts_notes = @notes,' : ''}
      jersey_submitted_at = @now, jersey_updated_at = @now, jersey_updated_by = @by WHERE id = @id`)
    .run({ number: String(number), name: String(name), top, cut: cut === 'nba' ? 'nba' : '', ...(shortsOn ? { shorts: shorts || '', pockets: pockets ? 1 : 0, notes: shorts ? String(shortsNotes || '') : '' } : {}), now, by: String(by), id: signupId });
}
// Shorts (2026-12-18): the player's answer, or an admin's for them. shorts '' = no shorts.
// by: 'player' | 'admin:<name>'.
export function saveShortsConfirmation(signupId, { shorts = '', pockets = false, number = true, note = '', by = 'player' }) {
  const now = Date.now();
  db.prepare(`UPDATE season_signups SET jersey_shorts = @shorts, pockets = @pockets, shorts_number = @number, jersey_shorts_notes = @note,
      shorts_submitted_at = @now, shorts_updated_at = @now, shorts_updated_by = @by WHERE id = @id`)
    .run({ shorts: String(shorts || ''), pockets: shorts && pockets ? 1 : 0, number: number ? 1 : 0, note: shorts ? String(note || '').trim().slice(0, 200) : '', now, by: String(by), id: signupId });
}
export function setShortsChargeId(signupId, txId) {
  db.prepare('UPDATE season_signups SET shorts_charge_tx_id = ? WHERE id = ?').run(String(txId || ''), signupId);
}
// An admin asking for shorts: the first ask is kept, later ones count as reminders.
export function markShortsAsked(signupId) {
  db.prepare(`UPDATE season_signups SET shorts_asked_at = @now,
      shorts_remind_count = CASE WHEN shorts_first_asked_at > 0 THEN shorts_remind_count + 1 ELSE 0 END,
      shorts_first_asked_at = CASE WHEN shorts_first_asked_at > 0 THEN shorts_first_asked_at ELSE @now END
    WHERE id = @id`).run({ now: Date.now(), id: signupId });
}
// The emailed link's token, renewed without touching the jersey's own ask.
export function renewJerseyToken(signupId, token, expMs) {
  db.prepare('UPDATE season_signups SET jersey_request_token = ?, jersey_request_token_exp = ? WHERE id = ?').run(token, expMs, signupId);
}
// How much has been paid toward one charge (ledger_allocations).
export function chargePaidSoFar(chargeId) {
  if (!chargeId) return 0;
  return db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM ledger_allocations WHERE charge_id = ?').get(String(chargeId)).n;
}
// After a size or cut change: the sign-up's charges (the old jersey charge swapped for the new
// one) and the payment dates with the first payment moved by the difference.
export function setSignupChargesAndDates(signupId, chargeIds, payDates) {
  db.prepare('UPDATE season_signups SET charge_tx_ids = ?, pay_dates = ? WHERE id = ?').run(JSON.stringify(chargeIds), JSON.stringify(payDates), signupId);
}

// ── Jersey-request flow (admin-triggered player self-service) ──────────────────────
const stmtSetJerseyRequestToken = db.prepare(`
  UPDATE season_signups SET jersey_request_token = ?, jersey_request_token_exp = ?, jersey_requested_at = ? WHERE id = ?
`);
export function setJerseyRequestToken(signupId, token, expMs) {
  stmtSetJerseyRequestToken.run(token, expMs, Date.now(), signupId);
}
const stmtGetSeasonSignupByJerseyToken = db.prepare(`
  SELECT ss.*, r.full_name, r.email FROM season_signups ss
  JOIN registrations r ON r.id = ss.reg_id
  WHERE ss.jersey_request_token = ? AND ss.jersey_request_token_exp > ?
`);
export function getSeasonSignupByJerseyToken(token) {
  return stmtGetSeasonSignupByJerseyToken.get(token, Date.now()) || null;
}
const stmtSubmitJerseyDetails = db.prepare(`
  UPDATE season_signups
  SET jersey_number = ?, jersey_top = ?, jersey_shorts = ?, pockets = ?, jersey_name = ?, jersey_shorts_notes = ?, jersey_submitted_at = ?
  WHERE id = ?
`);
export function submitJerseyDetails(signupId, { number = '', top = '', shorts = '', pockets = false, jerseyName = '', shortsNotes = '' } = {}) {
  // Notes only ever mean anything alongside an actual shorts size — dropped otherwise so a
  // note doesn't linger and mislead once someone switches back to "None".
  stmtSubmitJerseyDetails.run(String(number), top, shorts, pockets ? 1 : 0, jerseyName, shorts ? shortsNotes : '', Date.now(), signupId);
}
const stmtSetShorts = db.prepare(`
  UPDATE season_signups SET jersey_shorts = ?, pockets = ?, jersey_shorts_notes = ?, jersey_submitted_at = ? WHERE id = ?
`);
// Admin-only quick toggle — the player-facing size picker defaults to "None" and players
// kept missing it or picking it by mistake, so this lets admin add or remove shorts in one
// click without reopening the full jersey-details edit (which also demands name/number).
// Touches only the shorts-related columns; jersey_number/top/name are left exactly as-is.
export function setSeasonSignupShorts(signupId, { shorts = '', pockets = false, shortsNotes = '' } = {}) {
  stmtSetShorts.run(shorts, pockets ? 1 : 0, shorts ? shortsNotes : '', Date.now(), signupId);
}
const stmtSetChargeAdjustments = db.prepare(`
  UPDATE season_signups
  SET jersey_top_excluded = ?, jersey_shorts_excluded = ?, extra_charge_amount = ?, extra_charge_label = ?
  WHERE id = ?
`);
export function setSeasonSignupChargeAdjustments(signupId, { topExcluded = false, shortsExcluded = false, extraAmount = 0, extraLabel = '' } = {}) {
  stmtSetChargeAdjustments.run(topExcluded ? 1 : 0, shortsExcluded ? 1 : 0, Number(extraAmount) || 0, extraAmount ? extraLabel : '', signupId);
}
const stmtSetRosterSlot     = db.prepare(`
  INSERT INTO season_roster (id, season, team_id, signup_id, sort_order)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(signup_id, season) DO UPDATE SET team_id=excluded.team_id
`);
const stmtClearSeasonRoster = db.prepare('DELETE FROM season_roster WHERE season = ?');
const stmtDeleteRosterSlot  = db.prepare('DELETE FROM season_roster WHERE signup_id = ?');
// A player who's no longer confirmed for this season (withdrew, got rejected) shouldn't
// keep occupying a team slot they were dragged into while still confirmed — called
// wherever a signup's status moves away from 'confirmed'.
export function removeFromSeasonRoster(signupId) { stmtDeleteRosterSlot.run(signupId); }

const stmtGetSignupsWithStats = db.prepare(`
  SELECT ss.*, r.full_name, r.email, r.player_id, r.positions, r.height,
         p.first_name AS player_first_name, p.last_name AS player_last_name,
         COALESCE(pr.overall_ovr, pr.overall)   AS rating,
         COALESCE(pr.scoring_ovr, pr.scoring)   AS off_rating,
         COALESCE(pr.defense_ovr, pr.defense)   AS def_rating,
         sr.team_id AS assigned_team_id,
         p.picture_url,
         pt0.name AS prev_team_name,
         COALESCE((SELECT SUM(pt.games_played) FROM player_totals pt WHERE pt.player_id = r.player_id), 0) AS career_games
  FROM season_signups ss
  JOIN registrations r ON ss.reg_id = r.id
  LEFT JOIN player_ratings pr ON pr.player_id = r.player_id
    AND pr.season = (SELECT MAX(pr2.season) FROM player_ratings pr2 WHERE pr2.player_id = r.player_id)
  LEFT JOIN season_roster sr ON sr.signup_id = ss.id AND sr.season = ss.season
  LEFT JOIN players p ON p.id = r.player_id
  LEFT JOIN teams pt0 ON pt0.id = p.team_id
  WHERE ss.season = ?
  ORDER BY ss.status ASC, ss.created_at ASC
`);

export function insertSeasonSignup(
  regId, season, hasBalance, balanceAmt, jerseyTop = '', jerseyShorts = '', quotaAck = 0, teamPref = '',
  {
    pockets = 0, reshuffleVote = '', paymentPlan = '', comments = '',
    contactChangedAt = 0, contactChangeNote = '', waiverReconfirmedAt = 0, livenessSkippedAt = 0,
  } = {}
) {
  const id = `ss_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertSeasonSignup.run(
    id, regId, String(season), hasBalance ? 1 : 0, balanceAmt ?? 0,
    jerseyTop, jerseyShorts, quotaAck ? 1 : 0, teamPref,
    pockets ? 1 : 0, reshuffleVote, paymentPlan, comments, contactChangedAt || 0, contactChangeNote,
    waiverReconfirmedAt || 0, livenessSkippedAt || 0, Date.now()
  );
  return stmtGetSeasonSignup.get(regId, String(season));
}
export function getSeasonSignup(regId, season)           { return stmtGetSeasonSignup.get(regId, String(season)); }
export function getSeasonSignupById(id)                  { return stmtGetSeasonSignupById.get(id); }
export function getSeasonSignups(season)                 { return stmtGetSeasonSignups.all(String(season)); }
export function updateSeasonSignupStatus(id, status, notes = '') { stmtUpdateSeasonSignupStatus.run(status, notes, id); }

// Super-admin override for a signup's Stick/Shuffle answer — for correcting a registrant's
// own poll response after the fact (e.g. they meant the other option, or a raw-SQL fix like
// this needed a proper UI instead).
const stmtUpdateSignupTeamPref = db.prepare('UPDATE season_signups SET team_pref = ? WHERE id = ?');
export function updateSignupTeamPref(id, teamPref) { stmtUpdateSignupTeamPref.run(teamPref, id); }
export function countSeasonSignups(season)               { return stmtCountSeasonSignups.get(String(season))?.n ?? 0; }
export function countConfirmedSeasonSignups(season)      { return stmtCountConfirmedSeasonSignups.get(String(season))?.n ?? 0; }

// Admin-only withdrawal, not self-service (a confirmed player contacts admin directly to
// drop out — matches Papawis's cancellation flow in spirit, but that one's player-triggered
// and this one deliberately isn't). Atomic: flips the signup to 'withdrawn' and, in the same
// transaction, promotes the earliest still-waitlisted signup for that season into the freed
// spot — same FIFO-by-signed-up-time pattern as cancelPapawisSignup's auto-promote, just
// season-scoped instead of game-scoped. Does NOT touch transaction_ledger — if the season's
// bulk charge (`/admin/season/teams/start`) already fired for this player, any refund/credit
// is a manual admin call in the Ledger, same "no automated reconciliation" stance already
// taken everywhere else in this codebase (see the withdraw route's confirm-dialog copy).
const stmtEarliestWaitlistedSeasonSignup = db.prepare(`
  SELECT * FROM season_signups WHERE season = ? AND status = 'waitlisted' ORDER BY created_at ASC LIMIT 1
`);
export const withdrawSeasonSignup = db.transaction((signupId) => {
  const signup = stmtGetSeasonSignupById.get(signupId);
  if (!signup || signup.status !== 'confirmed') return { error: 'not_confirmed' };
  stmtUpdateSeasonSignupStatus.run('withdrawn', signup.notes, signupId);
  stmtDeleteRosterSlot.run(signupId);
  const next = stmtEarliestWaitlistedSeasonSignup.get(signup.season);
  let promoted = null;
  if (next) {
    stmtUpdateSeasonSignupStatus.run('confirmed', next.notes, next.id);
    promoted = next;
  }
  return { ok: true, promoted };
});

// Mindset & Team Fit / Self-Assessment (season-signup Groups 03–04) — one row per
// (player, season), saved to the player's profile rather than the season_signups row
// so admin can see history across seasons. Admin-only, never surfaced to the player.
db.exec(`
  CREATE TABLE IF NOT EXISTS player_assessments (
    id                 TEXT    PRIMARY KEY,
    player_id          TEXT    NOT NULL,
    reg_id             TEXT    NOT NULL,
    season             TEXT    NOT NULL,
    q1_why_playing     TEXT    NOT NULL DEFAULT '',
    q2_losing_badly    TEXT    NOT NULL DEFAULT '',
    q3_bad_ref_call    TEXT    NOT NULL DEFAULT '',
    q4_heated_teammate INTEGER NOT NULL DEFAULT 0,
    q5_feedback_style  TEXT    NOT NULL DEFAULT '',
    q6_benched_comfort INTEGER NOT NULL DEFAULT 0,
    q7_work_on         TEXT    NOT NULL DEFAULT '',
    self_scoring       TEXT    NOT NULL DEFAULT '',
    self_defense       TEXT    NOT NULL DEFAULT '',
    self_overall       TEXT    NOT NULL DEFAULT '',
    admin_tag          TEXT    NOT NULL DEFAULT '',
    admin_note         TEXT    NOT NULL DEFAULT '',
    created_at         INTEGER NOT NULL,
    UNIQUE(player_id, season)
  )
`);
{
  // q8/q9 added 2026-08-03, after q1-q7 already had live rows — ALTER TABLE rather than
  // editing the CREATE TABLE string above, which only reaches fresh databases. Numbered
  // q8/q9 (next available) rather than renumbered into their visual form position (after
  // q4, after q5) to avoid renaming columns that already have data in them.
  const _paCols = db.prepare('PRAGMA table_info(player_assessments)').all().map(c => c.name);
  if (!_paCols.includes('q8_disagreement_style'))    db.exec(`ALTER TABLE player_assessments ADD COLUMN q8_disagreement_style    TEXT NOT NULL DEFAULT ''`);
  if (!_paCols.includes('q9_reaction_to_criticism')) db.exec(`ALTER TABLE player_assessments ADD COLUMN q9_reaction_to_criticism TEXT NOT NULL DEFAULT ''`);
  // Season 5 "Your role" questions (lib/season-signup.js ROLE_QS). q1–q6 and q8 are no longer
  // asked; their columns stay for history. updated_at: edited after sending (in place).
  for (const col of ['role_playoffs', 'role_bench', 'role_chat', 'role_coach']) {
    if (!_paCols.includes(col)) db.exec(`ALTER TABLE player_assessments ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
  }
  if (!_paCols.includes('updated_at')) db.exec(`ALTER TABLE player_assessments ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0`);
}
// One assessment per registration per season, not per player: UNIQUE(player_id, season) let a
// second unlinked registrant ('' player id) lose their answers. Copied over keeping every id
// (assessment_admin_reviews points at them).
if (/UNIQUE\(player_id, season\)/.test(db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'player_assessments'`).get()?.sql || '')) {
  const cols = db.prepare('PRAGMA table_info(player_assessments)').all().map(c => c.name).join(', ');
  const sql = db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'player_assessments'`).get().sql
    .replace(/CREATE TABLE (IF NOT EXISTS )?player_assessments/, 'CREATE TABLE player_assessments_new')
    .replace('UNIQUE(player_id, season)', 'UNIQUE(reg_id, season)');
  db.transaction(() => {
    db.exec(sql);
    db.exec(`INSERT OR IGNORE INTO player_assessments_new (${cols}) SELECT ${cols} FROM player_assessments ORDER BY created_at`);
    db.exec('DROP TABLE player_assessments');
    db.exec('ALTER TABLE player_assessments_new RENAME TO player_assessments');
  })();
}

const stmtInsertPlayerAssessment = db.prepare(`
  INSERT OR IGNORE INTO player_assessments
    (id, player_id, reg_id, season, q1_why_playing, q2_losing_badly, q3_bad_ref_call, q4_heated_teammate,
     q5_feedback_style, q6_benched_comfort, q7_work_on, q8_disagreement_style, q9_reaction_to_criticism,
     self_scoring, self_defense, self_overall, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtGetPlayerAssessment      = db.prepare('SELECT * FROM player_assessments WHERE player_id = ? AND season = ?');
const stmtGetPlayerAssessmentById  = db.prepare('SELECT * FROM player_assessments WHERE id = ?');
const stmtGetAssessmentHistory     = db.prepare('SELECT * FROM player_assessments WHERE player_id = ? ORDER BY season DESC');

export function insertPlayerAssessment(playerId, regId, season, a = {}) {
  const id = `pa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertPlayerAssessment.run(
    id, playerId || '', regId, String(season),
    a.q1WhyPlaying || '', a.q2LosingBadly || '', a.q3BadRefCall || '', Number(a.q4HeatedTeammate) || 0,
    a.q5FeedbackStyle || '', Number(a.q6BenchedComfort) || 0, a.q7WorkOn || '',
    a.q8DisagreementStyle || '', a.q9ReactionToCriticism || '',
    a.selfScoring || '', a.selfDefense || '', a.selfOverall || '', Date.now()
  );
  return stmtGetPlayerAssessmentById.get(id);
}
const stmtGetAssessmentsBySeason   = db.prepare('SELECT * FROM player_assessments WHERE season = ?');
export function getPlayerAssessment(playerId, season)     { return stmtGetPlayerAssessment.get(playerId, String(season)); }
export function getPlayerAssessmentById(id)                { return stmtGetPlayerAssessmentById.get(id); }
export function getPlayerAssessmentHistory(playerId)        { return stmtGetAssessmentHistory.all(playerId); }
export function getAssessmentsBySeason(season)               { return stmtGetAssessmentsBySeason.all(String(season)); }

// ── Season 5 sign-up (lib/season-signup.js, views/season-signup-flow.js) ──────────
// Drafts: everything typed so far, one row per (registration, season). Admins never see
// them; the real rows are written only on Send (saveSeasonSignupFromDraft).
db.exec(`
  CREATE TABLE IF NOT EXISTS season_signup_drafts (
    reg_id     TEXT NOT NULL,
    season     TEXT NOT NULL,
    body_json  TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (reg_id, season)
  );
  CREATE TABLE IF NOT EXISTS season_volunteers (
    reg_id     TEXT NOT NULL,
    season     TEXT NOT NULL,
    roles      TEXT NOT NULL DEFAULT '[]',
    note       TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (reg_id, season)
  );
  -- "Who do you click with?" on the Sent screen: up to 3, for team building only.
  CREATE TABLE IF NOT EXISTS season_click_with (
    season     TEXT NOT NULL,
    reg_id     TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (season, reg_id, player_id)
  );
`);
const parseJsonOr = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
export function getSignupDraft(regId, season) {
  const r = db.prepare('SELECT body_json, updated_at FROM season_signup_drafts WHERE reg_id = ? AND season = ?').get(regId, String(season));
  return r ? { ...parseJsonOr(r.body_json, {}), _updated: r.updated_at } : null;
}
export function saveSignupDraft(regId, season, body) {
  const { _updated, ...clean } = body || {};
  db.prepare(`INSERT INTO season_signup_drafts (reg_id, season, body_json, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(reg_id, season) DO UPDATE SET body_json = excluded.body_json, updated_at = excluded.updated_at`)
    .run(regId, String(season), JSON.stringify(clean), Date.now());
}
export function deleteSignupDraft(regId, season) {
  db.prepare('DELETE FROM season_signup_drafts WHERE reg_id = ? AND season = ?').run(regId, String(season));
}

// How many sign-ups (sent or still drafts) were given each contest pose this season, for
// handing out the next one evenly. → { poseKey: n }
export function contestPoseCounts(season) {
  const out = {};
  for (const r of db.prepare(`
    SELECT pose, COUNT(*) AS n FROM (
      SELECT contest_pose AS pose FROM season_signups WHERE season = ? AND contest_pose != ''
      UNION ALL
      SELECT json_extract(d.body_json, '$.pose') AS pose FROM season_signup_drafts d
       WHERE d.season = ? AND json_extract(d.body_json, '$.pose') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM season_signups s WHERE s.reg_id = d.reg_id AND s.season = d.season)
    ) GROUP BY pose`).all(String(season), String(season))) out[r.pose] = r.n;
  return out;
}

// ── The Game Face contest (Season 5 sign-up, Step 6) ──────────────────────────
// Entries are sign-ups that ticked "Enter the contest", with this season's photo. One vote per
// pose per member (voter = registration id), changeable until voting closes.
db.exec(`CREATE TABLE IF NOT EXISTS game_face_votes (
  season     TEXT NOT NULL,
  pose       TEXT NOT NULL,
  voter_id   TEXT NOT NULL,
  signup_id  TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (season, pose, voter_id)
)`);
export function getContestEntries(season) {
  return db.prepare(`
    SELECT s.id, s.reg_id, s.season, s.contest_pose AS pose, s.contest_status AS status, s.contest_post_id AS post_id,
           s.contest_photo_at AS photo_at, s.created_at, r.full_name, COALESCE(r.player_id, '') AS player_id,
           c.captured_at, c.via
      FROM season_signups s JOIN registrations r ON r.id = s.reg_id
      LEFT JOIN liveness_captures c ON c.reg_id = s.reg_id AND c.season = s.season
     WHERE s.season = ? AND s.contest_opt_in = 1 AND s.contest_pose != '' AND s.status != 'withdrawn'
       AND c.captured_at IS NOT NULL AND c.via != 'activation'  -- sent without a game face: no entry until it's in
     ORDER BY s.created_at`).all(String(season));
}
export function setContestEntry(signupId, { status, postId, photoAt }) {
  db.prepare('UPDATE season_signups SET contest_status = ?, contest_post_id = ?, contest_photo_at = ? WHERE id = ?').run(String(status), String(postId || ''), Number(photoAt) || 0, signupId);
}
export function castGameFaceVote(season, pose, voterId, signupId) {
  db.prepare(`INSERT INTO game_face_votes (season, pose, voter_id, signup_id, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(season, pose, voter_id) DO UPDATE SET signup_id = excluded.signup_id, created_at = excluded.created_at`)
    .run(String(season), pose, voterId, signupId, Date.now());
}
export function deleteGameFaceVote(season, pose, voterId) {
  db.prepare('DELETE FROM game_face_votes WHERE season = ? AND pose = ? AND voter_id = ?').run(String(season), pose, voterId);
}
export function getGameFaceVotes(season) { return db.prepare('SELECT * FROM game_face_votes WHERE season = ?').all(String(season)); }
export function getMyGameFaceVotes(season, voterId) {
  return Object.fromEntries(db.prepare('SELECT pose, signup_id FROM game_face_votes WHERE season = ? AND voter_id = ?').all(String(season), voterId).map(r => [r.pose, r.signup_id]));
}

const stmtUpsertAssessmentV2 = db.prepare(`
  INSERT INTO player_assessments
    (id, player_id, reg_id, season, q7_work_on, role_playoffs, role_bench, role_chat, role_coach,
     self_scoring, self_defense, self_overall, created_at, updated_at)
  VALUES (@id, @playerId, @regId, @season, @workOn, @rolePlayoffs, @roleBench, @roleChat, @roleCoach,
     @selfScoring, @selfDefense, @selfOverall, @now, 0)
  ON CONFLICT(reg_id, season) DO UPDATE SET
    player_id = excluded.player_id, q7_work_on = excluded.q7_work_on,
    role_playoffs = excluded.role_playoffs, role_bench = excluded.role_bench, role_chat = excluded.role_chat, role_coach = excluded.role_coach,
    self_scoring = excluded.self_scoring, self_defense = excluded.self_defense, self_overall = excluded.self_overall,
    updated_at = @now
`);

// Send (first time or an edit before close): the sign-up row, the assessment, the "rather
// not" names and the volunteer answers, all at once. An edit updates in place and never
// touches status, confirmation or payment columns. → the season_signups row
export const saveSeasonSignupFromDraft = db.transaction(({ regId, playerId = '', season, d, hasBalance = false, balanceAmt = 0, payFirst = false, teamPref = '', contactChangeNote = '', pose = '' }) => {
  season = String(season);
  const now = Date.now();
  const existing = stmtGetSeasonSignupById.get(db.prepare('SELECT id FROM season_signups WHERE reg_id = ? AND season = ?').get(regId, season)?.id || '');
  const fields = {
    jersey_top: d.jersey_top || '', jersey_shorts: d.jersey_shorts || '', pockets: d.jersey_shorts && d.pockets ? 1 : 0, jersey_cut: d.jersey_cut || 'regular',
    quota_ack: 1, team_pref: teamPref, payment_plan: d.payment_plan || '', comments: d.comments || '',
    games_miss: d.games_miss || '', plans: JSON.stringify({ away: d.away || [], when: d.away_when || {} }), away_note: d.away_note || '',
    expectations_agreed_at: now, expectations_version: d.expectations_version || '',
    contact_changed_at: contactChangeNote ? now : 0, contact_change_note: contactChangeNote,
    waiver_reconfirmed_at: now, contest_pose: pose, contest_opt_in: d.contest === '1' ? 1 : 0,
    pay_first: payFirst ? 1 : 0,
  };
  if (existing) {
    // An edit keeps the first agreement time and any contact change already flagged.
    delete fields.expectations_agreed_at;
    if (!contactChangeNote) { delete fields.contact_changed_at; delete fields.contact_change_note; }
    const set = Object.keys(fields).map(k => `${k} = @${k}`).join(', ');
    db.prepare(`UPDATE season_signups SET ${set}, updated_at = @now WHERE id = @id`).run({ ...fields, now, id: existing.id });
  } else {
    const id = `ss_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const all = { id, reg_id: regId, season, status: 'waitlisted', has_balance: hasBalance ? 1 : 0, balance_amt: balanceAmt || 0, notes: '', created_at: now, ...fields };
    const cols = Object.keys(all);
    db.prepare(`INSERT INTO season_signups (${cols.join(', ')}) VALUES (${cols.map(c => `@${c}`).join(', ')})`).run(all);
  }
  stmtUpsertAssessmentV2.run({
    id: `pa_${now}_${Math.random().toString(36).slice(2, 8)}`, playerId, regId, season, now,
    workOn: d.work_on || '', rolePlayoffs: d.role_playoffs || '', roleBench: d.role_bench || '', roleChat: d.role_chat || '', roleCoach: d.role_coach || '',
    selfScoring: d.self_scoring || '', selfDefense: d.self_defense || '', selfOverall: d.self_overall || '',
  });
  db.prepare('DELETE FROM season_nominations WHERE season = ? AND nominator_reg_id = ?').run(season, regId);
  const nom = db.prepare('INSERT OR IGNORE INTO season_nominations (season, nominator_reg_id, nominee_player_id, created_at) VALUES (?, ?, ?, ?)');
  for (const pid of d.avoid || []) nom.run(season, regId, pid, now);
  if ((d.vol || []).length || d.vol_note) {
    db.prepare(`INSERT INTO season_volunteers (reg_id, season, roles, note, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(reg_id, season) DO UPDATE SET roles = excluded.roles, note = excluded.note, updated_at = excluded.updated_at`)
      .run(regId, season, JSON.stringify(d.vol || []), d.vol_note || '', now);
  } else db.prepare('DELETE FROM season_volunteers WHERE reg_id = ? AND season = ?').run(regId, season);
  db.prepare('DELETE FROM season_signup_drafts WHERE reg_id = ? AND season = ?').run(regId, season);
  return stmtGetSeasonSignup.get(regId, season);
});

// A player's Papawis in a window (the sign-up popup's line for anyone with no league games):
// runs counted as Candidates counts them (confirmed, own slot, completed). → { runs, last: 'YYYY-MM-DD' | '' }
export function getPlayerPapawisSummary(playerId, sinceDay) {
  const r = db.prepare(`SELECT COUNT(*) AS n, MAX(g.date) AS last FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE s.player_id = ? AND s.status = 'confirmed' AND COALESCE(s.guest_name, '') = '' AND g.status = 'completed' AND g.date >= ?`).get(playerId, sinceDay);
  return { runs: r?.n || 0, last: r?.last || '' };
}

// When a player last got a notification of this type (the Season page's "asked for the game face").
export function getLastNotificationAt(playerId, type) {
  return db.prepare('SELECT MAX(created_at) AS t FROM notifications WHERE player_id = ? AND type = ?').get(playerId, type)?.t || 0;
}

// A sent sign-up turned back into a draft, for "Edit my sign-up".
export function draftFromSignup(regId, season) {
  season = String(season);
  const s = db.prepare('SELECT * FROM season_signups WHERE reg_id = ? AND season = ?').get(regId, season);
  if (!s) return null;
  const a = db.prepare('SELECT * FROM player_assessments WHERE reg_id = ? AND season = ?').get(regId, season) || {};
  const v = db.prepare('SELECT * FROM season_volunteers WHERE reg_id = ? AND season = ?').get(regId, season);
  const p = parseJsonOr(s.plans, {}) || {};
  const avoid = db.prepare('SELECT nominee_player_id FROM season_nominations WHERE season = ? AND nominator_reg_id = ?').all(season, regId).map(r => r.nominee_player_id);
  return {
    agree: s.expectations_agreed_at ? '1' : '', expectations_version: s.expectations_version,
    games_miss: s.games_miss, away: p.away || [], away_when: p.when || {}, away_note: s.away_note, payment_plan: s.payment_plan,
    role_playoffs: a.role_playoffs || '', role_bench: a.role_bench || '', role_chat: a.role_chat || '', role_coach: a.role_coach || '',
    work_on: a.q7_work_on || '', self_scoring: a.self_scoring || '', self_defense: a.self_defense || '', self_overall: a.self_overall || '',
    vol: v ? parseJsonOr(v.roles, []) : [], vol_note: v?.note || '', team_pref: s.team_pref,
    avoid, avoid_any: avoid.length ? 'yes' : 'no',
    jersey_top: s.jersey_top, jersey_cut: s.jersey_cut || 'regular', jersey_shorts: s.jersey_shorts, pockets: s.pockets ? '1' : '',
    comments: s.comments, waiver_agree: '', contest: s.contest_opt_in ? '1' : '', pose: s.contest_pose, editing: '1',
  };
}

export function getSeasonVolunteers(season) {
  return db.prepare(`
    SELECT v.*, r.full_name, r.player_id FROM season_volunteers v JOIN registrations r ON r.id = v.reg_id
    WHERE v.season = ? ORDER BY r.full_name`).all(String(season)).map(r => ({ ...r, roles: parseJsonOr(r.roles, []) }));
}

export function getClickWith(season, regId) {
  return db.prepare('SELECT player_id FROM season_click_with WHERE season = ? AND reg_id = ? ORDER BY created_at').all(String(season), regId).map(r => r.player_id);
}
export const saveClickWith = db.transaction((season, regId, playerIds) => {
  db.prepare('DELETE FROM season_click_with WHERE season = ? AND reg_id = ?').run(String(season), regId);
  const ins = db.prepare('INSERT OR IGNORE INTO season_click_with (season, reg_id, player_id, created_at) VALUES (?, ?, ?, ?)');
  playerIds.forEach((pid, i) => ins.run(String(season), regId, pid, Date.now() + i));
});
export function getSeasonClickWith(season) {
  return db.prepare('SELECT * FROM season_click_with WHERE season = ? ORDER BY created_at').all(String(season));
}

// Everyone a player has shared a court with (the "rather not" list): league games of one
// season they both played in, not under review (teammate or opponent, from the box scores),
// and Papawis runs since sinceDay where both were confirmed and the run was completed.
// → [{ id, name, teammate, opponent, papawis }] (counts)
export function sharedCourtPlayers(playerId, { leagueSeason, sinceDay = '' } = {}) {
  if (!playerId) return [];
  const out = {};
  const row = id => (out[id] ??= { id, teammate: 0, opponent: 0, papawis: 0 });
  if (leagueSeason) {
    for (const r of db.prepare(`
      SELECT o.player_id AS id, SUM(o.team_id = me.team_id) AS mates, SUM(o.team_id != me.team_id) AS opps
      FROM game_player_stats me
      JOIN games g ON g.id = me.game_id AND g.season = ? AND COALESCE(g.under_review, 0) = 0
      JOIN game_player_stats o ON o.game_id = me.game_id AND o.player_id != me.player_id
      WHERE me.player_id = ? GROUP BY o.player_id`).all(Number(leagueSeason), playerId)) {
      row(r.id).teammate = r.mates; row(r.id).opponent = r.opps;
    }
  }
  for (const r of db.prepare(`
    SELECT o.player_id AS id, COUNT(DISTINCT g.id) AS n
    FROM papawis_signups me
    JOIN papawis_games g ON g.id = me.game_id AND g.status = 'completed' AND g.date >= ?
    JOIN papawis_signups o ON o.game_id = me.game_id AND o.player_id != me.player_id AND o.status = 'confirmed' AND COALESCE(o.guest_name, '') = ''
    WHERE me.player_id = ? AND me.status = 'confirmed' AND COALESCE(me.guest_name, '') = ''
    GROUP BY o.player_id`).all(sinceDay, playerId)) row(r.id).papawis = r.n;
  const names = db.prepare(`SELECT id, name, first_name, last_name, team_id FROM players WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(Object.keys(out)));
  return names.map(p => ({ ...out[p.id], name: p.name, first_name: p.first_name, last_name: p.last_name, team_id: p.team_id }));
}

// Each admin leaves their own tag/note/vote on a player's assessment — one row per
// (assessment, reviewer), replacing the single shared admin_tag/admin_note above (which stays
// in the schema only as the source for the one-time legacy backfill below; nothing writes to
// it anymore). reviewer_reg_id is never null: an individual player-admin uses their own
// reg id, and the shared super-admin login collapses to the fixed 'super' sentinel — SQLite's
// UNIQUE index treats NULL as distinct every time, which would silently defeat the "second
// person on the shared login overwrites the first" upsert behavior a real value gives us.
db.exec(`
  CREATE TABLE IF NOT EXISTS assessment_admin_reviews (
    id             TEXT    PRIMARY KEY,
    assessment_id  TEXT    NOT NULL,
    reviewer_reg_id TEXT   NOT NULL,
    reviewer_name  TEXT    NOT NULL DEFAULT '',
    tag            TEXT    NOT NULL DEFAULT '',
    note           TEXT    NOT NULL DEFAULT '',
    vote           TEXT    NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    UNIQUE(assessment_id, reviewer_reg_id)
  )
`);

const stmtUpsertAssessmentReview = db.prepare(`
  INSERT INTO assessment_admin_reviews (id, assessment_id, reviewer_reg_id, reviewer_name, tag, note, vote, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(assessment_id, reviewer_reg_id) DO UPDATE SET
    reviewer_name = excluded.reviewer_name, tag = excluded.tag, note = excluded.note,
    vote = excluded.vote, updated_at = excluded.updated_at
`);
const stmtGetAssessmentReviews = db.prepare('SELECT * FROM assessment_admin_reviews WHERE assessment_id = ? ORDER BY created_at ASC');
const stmtGetAssessmentReviewsBySeason = db.prepare(`
  SELECT r.* FROM assessment_admin_reviews r
  JOIN player_assessments a ON a.id = r.assessment_id
  WHERE a.season = ?
`);

export function upsertAssessmentReview(assessmentId, reviewerRegId, reviewerName, tag, note, vote) {
  const existing = db.prepare('SELECT id, created_at FROM assessment_admin_reviews WHERE assessment_id = ? AND reviewer_reg_id = ?').get(assessmentId, reviewerRegId);
  const now = Date.now();
  const id = existing?.id || `ar_${now}_${Math.random().toString(36).slice(2, 8)}`;
  stmtUpsertAssessmentReview.run(id, assessmentId, reviewerRegId, reviewerName, tag, note, vote, existing?.created_at ?? now, now);
}
export function getAssessmentReviews(assessmentId)           { return stmtGetAssessmentReviews.all(assessmentId); }
export function getAssessmentReviewsBySeason(season)          { return stmtGetAssessmentReviewsBySeason.all(String(season)); }

const stmtDeleteAssessmentReview = db.prepare('DELETE FROM assessment_admin_reviews WHERE id = ?');
export function deleteAssessmentReview(id) { stmtDeleteAssessmentReview.run(id); }

// One-time backfill of the old single shared tag/note into the new per-admin table, run at
// startup — deterministic 'legacy_<assessment.id>' id + INSERT OR IGNORE makes re-running on
// every boot a no-op once it's done. Only backfills assessments that actually had a tag/note
// entered; a never-reviewed assessment gets no legacy row (correctly shows 0 reviews).
{
  const stmtLegacyBackfill = db.prepare(`
    INSERT OR IGNORE INTO assessment_admin_reviews (id, assessment_id, reviewer_reg_id, reviewer_name, tag, note, vote, created_at, updated_at)
    SELECT 'legacy_' || id, id, 'legacy', 'Admin (legacy)', admin_tag, admin_note, '', created_at, created_at
    FROM player_assessments WHERE admin_tag != '' OR admin_note != ''
  `);
  stmtLegacyBackfill.run();
}

const stmtLatestPlayerRating = db.prepare(`
  SELECT COALESCE(overall_ovr, overall) AS overall, COALESCE(scoring_ovr, scoring) AS scoring, COALESCE(defense_ovr, defense) AS defense
  FROM player_ratings WHERE player_id = ? AND season = (SELECT MAX(season) FROM player_ratings WHERE player_id = ?)
`);
export function getLatestPlayerRating(playerId) { return stmtLatestPlayerRating.get(playerId, playerId) || null; }

export function getSeasonTeams(season)                   { return stmtGetSeasonTeams.all(String(season)); }
export function upsertSeasonTeam(id, season, name, color, sortOrder) {
  stmtUpsertSeasonTeam.run(id, String(season), name, color, sortOrder, Date.now());
}
// Removing a team sends its players back to the pool: their roster rows go in the same
// transaction (left behind, they pointed at a team that no longer exists and the players
// vanished from the builder).
const stmtDeleteRosterByTeam = db.prepare('DELETE FROM season_roster WHERE team_id = ?');
const stmtGetSeasonTeamById  = db.prepare('SELECT * FROM season_teams WHERE id = ?');
export function deleteSeasonTeam(id) {
  db.transaction(() => { stmtDeleteRosterByTeam.run(id); stmtDeleteSeasonTeam.run(id); })();
}
export function getSeasonTeamById(id)                    { return stmtGetSeasonTeamById.get(id) || null; }
export function clearSeasonTeams(season)                 { stmtClearSeasonTeams.run(String(season)); }

export function getSeasonRoster(season)                  { return stmtGetSeasonRoster.all(String(season)); }
// Plain (team, id) rows with no join: the sandbox pool can be players rather than sign-ups,
// so its ids don't always match a season_signups row (getSeasonRoster joins on one).
const stmtGetSeasonRosterRows = db.prepare('SELECT team_id, signup_id, sort_order FROM season_roster WHERE season = ? ORDER BY team_id, sort_order ASC');
export function getSeasonRosterRows(season)              { return stmtGetSeasonRosterRows.all(String(season)); }

// The most recent season that actually has a drafted roster on file — a data-driven
// fallback for anything that wants "the season currently being previewed/played" without
// depending on signup_target_season staying in sync with it (that setting's lifecycle is
// admin-driven and can lag behind or get cleared independently of the roster data itself).
const stmtLatestRosterSeason = db.prepare(`SELECT season FROM season_roster ORDER BY CAST(season AS INTEGER) DESC LIMIT 1`);
export function getLatestRosterSeason()                   { return stmtLatestRosterSeason.get()?.season ?? ''; }
export function saveSeasonRoster(season, assignments) {
  // assignments: [{ signup_id, team_id }], each team's players in board order. sort_order is
  // the 1-based place on the team (1–5 = the starting 5 on the team builder); 0 = no order
  // set yet (rosters saved before 2026-11-30, auto-placed stayers), shown by OVR.
  db.transaction(() => {
    stmtClearSeasonRoster.run(String(season));
    const place = {};
    for (const { signup_id, team_id } of assignments) {
      if (!team_id) continue;
      const id = `sr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      place[team_id] = (place[team_id] || 0) + 1;
      stmtSetRosterSlot.run(id, String(season), team_id, signup_id, place[team_id]);
    }
  })();
}
export function clearSeasonRoster(season)                { stmtClearSeasonRoster.run(String(season)); }
// Adds players to teams without touching anyone else's place (the team builder's auto-placing
// of returning "stay" players).
export function addSeasonRosterSlots(season, assignments) {
  db.transaction(() => {
    for (const { signup_id, team_id } of assignments) {
      if (!team_id) continue;
      stmtSetRosterSlot.run(`sr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, String(season), team_id, signup_id, 0);
    }
  })();
}
// The sign-up season a saved sandbox split was built from ('' when its rows are player ids
// or there is no saved split), so the sandbox reopens on that pool.
const stmtSandboxSignupSeason = db.prepare(`SELECT s.season FROM season_roster r JOIN season_signups s ON s.id = r.signup_id WHERE r.season = 'sandbox' LIMIT 1`);
export function getSandboxSignupSeason()                  { return String(stmtSandboxSignupSeason.get()?.season ?? ''); }
// Copy to the real builder in one go: the season's teams are replaced and its roster saved
// together, so a failure part-way leaves the old draft as it was.
export function replaceSeasonDraft(season, teams, assignments) {
  db.transaction(() => {
    stmtClearSeasonTeams.run(String(season));
    teams.forEach((t, i) => upsertSeasonTeam(t.id, season, t.name, t.color, i));
    saveSeasonRoster(season, assignments);
  })();
}
export function getSeasonSignupsWithStats(season)       { return stmtGetSignupsWithStats.all(String(season)); }

export function getPortalCurrentSeason() {
  const override = getSetting('portal_season', '');
  if (override) return override;
  return String(getCurrentSeason()?.season ?? 3);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS registrations (
    id                TEXT PRIMARY KEY,
    full_name         TEXT NOT NULL,
    email             TEXT NOT NULL,
    phone             TEXT NOT NULL DEFAULT '',
    player_id         TEXT NOT NULL DEFAULT '',
    status            TEXT NOT NULL DEFAULT 'pending',
    notes             TEXT NOT NULL DEFAULT '',
    created_at        INTEGER NOT NULL,
    birthday          TEXT NOT NULL DEFAULT '',
    positions         TEXT NOT NULL DEFAULT '[]',
    height            TEXT NOT NULL DEFAULT '',
    weight            TEXT NOT NULL DEFAULT '',
    jersey_pref       TEXT NOT NULL DEFAULT '',
    dominant_hand     TEXT NOT NULL DEFAULT '',
    experience        TEXT NOT NULL DEFAULT '',
    referred_by       TEXT NOT NULL DEFAULT '',
    emergency_name    TEXT NOT NULL DEFAULT '',
    emergency_phone   TEXT NOT NULL DEFAULT '',
    motto             TEXT NOT NULL DEFAULT '',
    user_id           TEXT NOT NULL DEFAULT '',
    approved_at       INTEGER NOT NULL DEFAULT 0,
    social_handle     TEXT NOT NULL DEFAULT ''
  )
`);

// Migrations for existing registrations table
{
  const _regCols = db.prepare("PRAGMA table_info(registrations)").all().map(c => c.name);
  if (!_regCols.includes('birthday'))        db.exec(`ALTER TABLE registrations ADD COLUMN birthday        TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('positions'))       db.exec(`ALTER TABLE registrations ADD COLUMN positions       TEXT NOT NULL DEFAULT '[]'`);
  if (!_regCols.includes('height'))          db.exec(`ALTER TABLE registrations ADD COLUMN height          TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('weight'))          db.exec(`ALTER TABLE registrations ADD COLUMN weight          TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('jersey_pref'))     db.exec(`ALTER TABLE registrations ADD COLUMN jersey_pref     TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('dominant_hand'))   db.exec(`ALTER TABLE registrations ADD COLUMN dominant_hand   TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('experience'))      db.exec(`ALTER TABLE registrations ADD COLUMN experience      TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('referred_by'))     db.exec(`ALTER TABLE registrations ADD COLUMN referred_by     TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('emergency_name'))  db.exec(`ALTER TABLE registrations ADD COLUMN emergency_name  TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('emergency_phone')) db.exec(`ALTER TABLE registrations ADD COLUMN emergency_phone TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('motto'))           db.exec(`ALTER TABLE registrations ADD COLUMN motto           TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('user_id'))         db.exec(`ALTER TABLE registrations ADD COLUMN user_id         TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('approved_at'))     db.exec(`ALTER TABLE registrations ADD COLUMN approved_at     INTEGER NOT NULL DEFAULT 0`);
  if (!_regCols.includes('password_hash'))   db.exec(`ALTER TABLE registrations ADD COLUMN password_hash   TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('pw_token'))        db.exec(`ALTER TABLE registrations ADD COLUMN pw_token        TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('pw_token_exp'))    db.exec(`ALTER TABLE registrations ADD COLUMN pw_token_exp    INTEGER NOT NULL DEFAULT 0`);
  if (!_regCols.includes('is_admin'))        db.exec(`ALTER TABLE registrations ADD COLUMN is_admin         INTEGER NOT NULL DEFAULT 0`);
  if (!_regCols.includes('gender'))          db.exec(`ALTER TABLE registrations ADD COLUMN gender            TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('facebook_id'))     db.exec(`ALTER TABLE registrations ADD COLUMN facebook_id       TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('social_handle'))   db.exec(`ALTER TABLE registrations ADD COLUMN social_handle     TEXT NOT NULL DEFAULT ''`);
  if (!_regCols.includes('last_login_at'))   db.exec(`ALTER TABLE registrations ADD COLUMN last_login_at    INTEGER NOT NULL DEFAULT 0`);
  if (!_regCols.includes('can_view_sensitive')) db.exec(`ALTER TABLE registrations ADD COLUMN can_view_sensitive INTEGER NOT NULL DEFAULT 0`);
  // JSON array of admin-nav section keys (see ADMIN_SECTIONS in views/admin/layout.js) an
  // elevated player-admin is restricted to — e.g. '["papawis"]' for an admin who should only
  // touch Papawis. Empty string (the default) means unrestricted, same as every admin before
  // this column existed. Never applies to the true super-admin login, which has no row here
  // to restrict in the first place.
  if (!_regCols.includes('admin_sections')) db.exec(`ALTER TABLE registrations ADD COLUMN admin_sections TEXT NOT NULL DEFAULT ''`);
  // Separate from admin_sections — having the 'marketplace' section only lets an elevated
  // admin create/manage listings; actually triggering a group-buy charge (real money moving)
  // needs this explicit second grant, same "extra capability flag on top of section access"
  // pattern as can_view_sensitive above.
  if (!_regCols.includes('can_charge_marketplace')) db.exec(`ALTER TABLE registrations ADD COLUMN can_charge_marketplace INTEGER NOT NULL DEFAULT 0`);
  // Liability waiver — one-time at /register, typed full name as e-signature. NULL/0
  // waiver_agreed_at means a registrant predates this feature (or somehow slipped past
  // it) — season-signup's Group 08 shows them the full waiver instead of the lightweight
  // reconfirm-only version in that case, see setWaiverAgreement below.
  if (!_regCols.includes('waiver_agreed_at')) db.exec(`ALTER TABLE registrations ADD COLUMN waiver_agreed_at INTEGER NOT NULL DEFAULT 0`);
  if (!_regCols.includes('waiver_signature')) db.exec(`ALTER TABLE registrations ADD COLUMN waiver_signature TEXT NOT NULL DEFAULT ''`);
  // Last day the player loaded any page, stamped at most once a day (server.js, the
  // last-seen middleware). Unlike last_login_at it counts stay-signed-in visits, so
  // "active this week" on the admin home is real.
  if (!_regCols.includes('last_seen_at')) db.exec(`ALTER TABLE registrations ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS admin_logs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    actor      TEXT NOT NULL,
    actor_type TEXT NOT NULL DEFAULT 'super',
    method     TEXT NOT NULL,
    path       TEXT NOT NULL,
    details    TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS entity_slugs (
    type       TEXT NOT NULL,
    entity_id  TEXT NOT NULL,
    slug       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (type, entity_id),
    UNIQUE (type, slug)
  )
`);

const stmtGetSlugForEntity = db.prepare('SELECT slug       FROM entity_slugs WHERE type=? AND entity_id=?');
const stmtGetEntityForSlug = db.prepare('SELECT entity_id  FROM entity_slugs WHERE type=? AND slug=?');
const stmtSaveSlug         = db.prepare('INSERT OR REPLACE INTO entity_slugs (type,entity_id,slug,created_at) VALUES (?,?,?,?)');

export function getSlugForEntity(type, entityId) {
  return stmtGetSlugForEntity.get(type, String(entityId))?.slug ?? null;
}

export function getEntityForSlug(type, slug) {
  return stmtGetEntityForSlug.get(type, slug)?.entity_id ?? null;
}

export function saveSlug(type, entityId, slug) {
  stmtSaveSlug.run(type, String(entityId), slug, Date.now());
}

const stmtByKey = db.prepare(
  'SELECT id FROM leader_shares WHERE season=? AND category_id=? AND mode=? AND player_id=?'
);
const stmtUpdate = db.prepare(`
  UPDATE leader_shares
  SET stat_value=?,stat_fmt=?,player_name=?,team_name=?,team_color=?,top10_json=?,player_picture_url=?,card_json=?
  WHERE id=?
`);
const stmtInsert = db.prepare(`
  INSERT INTO leader_shares
    (id,season,category_id,mode,player_id,player_name,team_id,team_name,team_color,
     stat_label,stat_title,stat_value,stat_fmt,top10_json,player_picture_url,created_at,card_json)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
`);
const stmtById = db.prepare('SELECT * FROM leader_shares WHERE id=?');

export function upsertShare(data) {
  const top10Json = JSON.stringify(data.top10 || []);
  const picUrl    = data.player_picture_url || '';
  const cardJson  = data.card ? JSON.stringify(data.card) : '';
  const existing  = stmtByKey.get(data.season, data.category_id, data.mode, data.player_id);
  if (existing) {
    stmtUpdate.run(
      data.stat_value, data.stat_fmt, data.player_name,
      data.team_name, data.team_color, top10Json, picUrl, cardJson,
      existing.id
    );
    return existing.id;
  }
  stmtInsert.run(
    data.id, data.season, data.category_id, data.mode, data.player_id,
    data.player_name, data.team_id, data.team_name, data.team_color,
    data.stat_label, data.stat_title, data.stat_value, data.stat_fmt,
    top10Json, picUrl, data.created_at, cardJson
  );
  return data.id;
}

export function getShare(id) {
  return stmtById.get(id);
}

const stmtInsertReg = db.prepare(`
  INSERT INTO registrations (
    id, full_name, email, phone, player_id, status, notes, created_at,
    birthday, positions, height, weight, jersey_pref, dominant_hand, experience,
    referred_by, emergency_name, emergency_phone, motto, user_id, gender, social_handle
  ) VALUES (?, ?, ?, ?, '', 'pending', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
`);
const stmtAllRegs      = db.prepare('SELECT * FROM registrations ORDER BY created_at DESC');
const stmtRegById      = db.prepare('SELECT * FROM registrations WHERE id = ?');
const stmtRegByEmail   = db.prepare('SELECT * FROM registrations WHERE LOWER(email) = LOWER(?) ORDER BY created_at DESC LIMIT 1');
const stmtRegByPlayerId = db.prepare("SELECT * FROM registrations WHERE player_id = ? AND player_id != '' ORDER BY created_at DESC LIMIT 1");
const stmtUpdateReg    = db.prepare('UPDATE registrations SET status=?, player_id=?, notes=?, approved_at=? WHERE id=?');

export function insertRegistration({
  id, full_name, email, phone = '', birthday = '', positions = '[]',
  height = '', weight = '', jersey_pref = '', dominant_hand = '', experience = '',
  referred_by = '', emergency_name = '', emergency_phone = '', motto = '', gender = '',
  social_handle = '',
}) {
  stmtInsertReg.run(
    id, full_name, email, phone, Date.now(),
    birthday, positions, height, weight, jersey_pref, dominant_hand, experience,
    referred_by, emergency_name, emergency_phone, motto, gender, social_handle,
  );
}

export function getAllRegistrations() {
  return stmtAllRegs.all();
}

// Separate UPDATE rather than folding into stmtInsertReg's positional column list — avoids
// touching that statement's existing ?-ordering. Called right after insertRegistration on
// a fresh /register submission, and also from season-signup's Group 08 for a legacy
// registrant who signed up before this waiver existed (see waiver_agreed_at's comment
// above) — same setter either way, timestamp is always "now."
const stmtSetWaiverAgreement = db.prepare('UPDATE registrations SET waiver_agreed_at = ?, waiver_signature = ? WHERE id = ?');
export function setWaiverAgreement(regId, signature) {
  stmtSetWaiverAgreement.run(Date.now(), signature, regId);
}

const stmtInsertPlayer = db.prepare(`
  INSERT INTO players (id, team_id, first_name, last_name, number, birthday, status, sort_order)
  VALUES (?, '', ?, ?, ?, ?, 'active', (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM players))
`);
const stmtInsertPlayerPos = db.prepare(`
  INSERT INTO player_positions (player_id, position, sort_order) VALUES (?, ?, ?)
`);

export function createPlayer({ id, first_name, last_name, birthday = '', positions = [], number = '' }) {
  db.transaction(() => {
    stmtInsertPlayer.run(id, first_name, last_name, number, birthday);
    positions.forEach((pos, i) => stmtInsertPlayerPos.run(id, pos, i));
  })();
}

// "Has this player actually done anything yet" — the gate for whether it's safe to
// delete them outright rather than just marking them inactive. Any of these means real
// history (a played game, real money, a roster spot, a won award) would be lost.
const stmtCountPlayerGameStats = db.prepare(`SELECT COUNT(*) AS n FROM game_player_stats WHERE player_id = ?`);
const stmtCountPlayerLedger    = db.prepare(`SELECT COUNT(*) AS n FROM transaction_ledger WHERE player_id = ?`);
const stmtCountPlayerPapawis   = db.prepare(`SELECT COUNT(*) AS n FROM papawis_signups WHERE player_id = ? AND status != 'cancelled'`);
const stmtCountPlayerAwards    = db.prepare(`SELECT COUNT(*) AS n FROM awards WHERE player_id = ?`);
export function playerHasActivity(playerId) {
  return stmtCountPlayerGameStats.get(playerId).n > 0
    || stmtCountPlayerLedger.get(playerId).n > 0
    || stmtCountPlayerPapawis.get(playerId).n > 0
    || stmtCountPlayerAwards.get(playerId).n > 0;
}

// stmtDeletePlayerPositions is declared later in the file (shared with updatePlayer's
// own position-replace step) — referencing it here is fine, this only runs at request
// time, long after module load has finished initializing every top-level const.
const stmtDeletePlayerDetails    = db.prepare(`DELETE FROM player_details WHERE player_id = ?`);
const stmtDeletePlayerRatings    = db.prepare(`DELETE FROM player_ratings WHERE player_id = ?`);
const stmtDeletePlayerAnalysis   = db.prepare(`DELETE FROM ai_player_analysis WHERE player_id = ?`);
const stmtDeletePlayerFinancials = db.prepare(`DELETE FROM player_financials WHERE player_id = ?`);
// The registration that created this player (if any) goes back to unlinked rather than
// pointing at a now-missing player_id — re-enables "Create Player"/"Link" on that
// registration in the admin UI instead of leaving it stuck on a dangling reference.
const stmtClearRegPlayerLink     = db.prepare(`UPDATE registrations SET player_id = '' WHERE player_id = ?`);
const stmtDeletePlayerRow        = db.prepare(`DELETE FROM players WHERE id = ?`);

// Re-checks playerHasActivity() itself rather than trusting a caller's earlier check —
// this is the actual source of truth for whether the delete is safe, not just what
// gated the button in the UI.
export const deletePlayer = db.transaction((playerId) => {
  if (playerHasActivity(playerId)) return { error: 'has_activity' };
  stmtDeletePlayerPositions.run(playerId);
  stmtDeletePlayerDetails.run(playerId);
  stmtDeletePlayerRatings.run(playerId);
  stmtDeletePlayerAnalysis.run(playerId);
  stmtDeletePlayerFinancials.run(playerId);
  stmtClearRegPlayerLink.run(playerId);
  stmtDeletePlayerRow.run(playerId);
  return { ok: true };
});

export function getRegistration(id) {
  return stmtRegById.get(id);
}

export function getRegistrationByEmail(email) {
  return stmtRegByEmail.get(email);
}

export function getRegistrationByPlayerId(playerId) {
  return stmtRegByPlayerId.get(playerId);
}

export function updateRegistration(id, { status, player_id = '', notes = '', approved_at = 0 }) {
  stmtUpdateReg.run(status, player_id, notes, approved_at, id);
}

// Changes which player an already-approved registration points to, without touching status/
// approved_at/notes and without the approve email — for fixing a mislinked/mistakenly-created
// player after the fact (see updateRegistration, which would need every field re-passed and
// re-sends the approval email every time it runs).
const stmtRelinkRegPlayer = db.prepare('UPDATE registrations SET player_id = ? WHERE id = ?');
export function relinkRegistrationPlayer(id, playerId) {
  stmtRelinkRegPlayer.run(playerId, id);
}

const stmtUpdateRegContact = db.prepare(
  'UPDATE registrations SET emergency_name = ?, emergency_phone = ? WHERE id = ?'
);
// Birthday is handled separately by the existing updateRegBirthday() (keeps players.birthday
// in sync too, when the registration is linked to a player) — this only covers the two
// fields that live solely on registrations.
export function updateRegistrationContact(id, { emergency_name = '', emergency_phone = '' }) {
  stmtUpdateRegContact.run(emergency_name, emergency_phone, id);
}

// ── Players app activity (/admin/app) ──────────────────────────────────────────────────
// One row per thing a player does in the app: signin (detail = password | email_code),
// code_sent, open (first open of the day; detail = home_screen | browser), installed (first
// open from the home screen on a platform), setup_details, setup_done, signout,
// setup_season_seen, photo_failed (detail = HTTP status · upload size), passkey_added
// (detail = device), passkey_removed. signin's detail can also be passkey.
// platform: ios | android | desktop.
db.exec(`
  CREATE TABLE IF NOT EXISTS app_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    reg_id     TEXT NOT NULL,
    player_id  TEXT NOT NULL DEFAULT '',
    type       TEXT NOT NULL,
    detail     TEXT NOT NULL DEFAULT '',
    platform   TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_app_events_reg ON app_events(reg_id, type, created_at);
  CREATE INDEX IF NOT EXISTS idx_app_events_time ON app_events(created_at);
`);
// How fast the app opens on real phones (lib/app-timing.js). No player on these rows, and they go
// after 90 days.
db.exec(`
  CREATE TABLE IF NOT EXISTS app_timings (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    platform   TEXT NOT NULL DEFAULT '',
    standalone INTEGER NOT NULL DEFAULT 0,
    from_copy  INTEGER NOT NULL DEFAULT 0,
    nav        TEXT NOT NULL DEFAULT '',
    ttfb       INTEGER,
    fcp        INTEGER,
    ready      INTEGER,
    fresh      INTEGER,
    kb         INTEGER,
    net        TEXT NOT NULL DEFAULT '',
    colo       TEXT NOT NULL DEFAULT '',
    ver        TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_app_timings_time ON app_timings(created_at);
`);
// How a launch from the copy got its fresh screen (push: the worker posted it, pull: the page
// asked, none: the worker had nothing, timer: neither answered in time), how long the worker's
// fetch took (swnet) and the server's share of it (srv). Fable speed audit, 2026-12-17.
for (const [col, def] of [['how', "TEXT NOT NULL DEFAULT ''"], ['swnet', 'INTEGER'], ['srv', 'INTEGER']]) {
  if (!db.prepare('PRAGMA table_info(app_timings)').all().some(c => c.name === col)) db.exec(`ALTER TABLE app_timings ADD COLUMN ${col} ${def}`);
}
const stmtInsertAppTiming = db.prepare(`INSERT INTO app_timings (platform, standalone, from_copy, nav, ttfb, fcp, ready, fresh, how, swnet, srv, kb, net, colo, ver, created_at)
  VALUES (@platform, @standalone, @from_copy, @nav, @ttfb, @fcp, @ready, @fresh, @how, @swnet, @srv, @kb, @net, @colo, @ver, @created_at)`);
const stmtPruneAppTimings = db.prepare('DELETE FROM app_timings WHERE created_at < ?');
export function insertAppTiming(t) {
  const now = Date.now();
  stmtInsertAppTiming.run({ ...t, created_at: now });
  if (Math.random() < 0.01) stmtPruneAppTimings.run(now - 90 * 86400000);
}
export function getAppTimingsSince(since) {
  return db.prepare('SELECT * FROM app_timings WHERE created_at >= ?').all(since);
}

const stmtInsertAppEvent = db.prepare('INSERT INTO app_events (reg_id, player_id, type, detail, platform, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const stmtAppEventSince = db.prepare('SELECT 1 FROM app_events WHERE reg_id = ? AND type = ? AND created_at >= ? AND (? = \'\' OR platform = ?) LIMIT 1');
export function logAppEvent({ regId, playerId = '', type, detail = '', platform = '' }) {
  stmtInsertAppEvent.run(String(regId), String(playerId || ''), type, String(detail || ''), String(platform || ''), Date.now());
}
// Has this account logged `type` since `sinceMs` (0 = ever), optionally on one platform?
export function hasAppEvent(regId, type, sinceMs = 0, platform = '') {
  return !!stmtAppEventSince.get(String(regId), type, sinceMs, platform, platform);
}
// Who has an event of this type, with when (the Season page's "Said not this season"). → [{ reg_id, at }]
export function getAppEventRegs(type) {
  return db.prepare('SELECT reg_id, MAX(created_at) AS at FROM app_events WHERE type = ? GROUP BY reg_id ORDER BY at DESC').all(type);
}
// Takes events of a type back (the sign-up popup's "Not this season" → Undo).
export function deleteAppEventsOfType(regId, type) {
  db.prepare('DELETE FROM app_events WHERE reg_id = ? AND type = ?').run(String(regId), type);
}
// How many times (e.g. the sign-up popup's Laters, to stop asking after a few).
export function countAppEvents(regId, type) {
  return db.prepare('SELECT COUNT(*) AS n FROM app_events WHERE reg_id = ? AND type = ?').get(String(regId), type)?.n || 0;
}
// When this player last opened the app (the once-a-day 'open' from /app/ping), or 0.
const stmtLastAppOpen = db.prepare("SELECT MAX(created_at) AS t FROM app_events WHERE player_id = ? AND type = 'open'");
export function getLastAppOpenAt(playerId) { return stmtLastAppOpen.get(String(playerId || ''))?.t || 0; }
// Per account: first/last sign-in, how they signed in last, install, days opened, setup.
const stmtAppSummary = db.prepare(`
  SELECT reg_id,
         MIN(CASE WHEN type = 'signin' THEN created_at END)      AS first_signin_at,
         MAX(CASE WHEN type = 'signin' THEN created_at END)      AS last_signin_at,
         SUM(type = 'signin')                                    AS signins,
         MIN(CASE WHEN type = 'installed' THEN created_at END)   AS installed_at,
         MAX(CASE WHEN type = 'open' THEN created_at END)        AS last_open_at,
         SUM(type = 'open')                                      AS open_days,
         SUM(type = 'open' AND created_at >= ?)                  AS open_days_7,
         MIN(CASE WHEN type = 'setup_done' THEN created_at END)  AS setup_done_at,
         (SELECT e2.detail FROM app_events e2 WHERE e2.reg_id = e.reg_id AND e2.type = 'signin' ORDER BY e2.created_at DESC LIMIT 1) AS last_method,
         (SELECT group_concat(DISTINCT e3.platform) FROM app_events e3 WHERE e3.reg_id = e.reg_id AND e3.type = 'installed') AS installed_on,
         (SELECT e4.platform FROM app_events e4 WHERE e4.reg_id = e.reg_id AND e4.platform != '' ORDER BY e4.created_at DESC LIMIT 1) AS last_platform
  FROM app_events e
  GROUP BY reg_id
`);
export function getAppActivitySummary() {
  return stmtAppSummary.all(Date.now() - 7 * 24 * 60 * 60 * 1000);
}
const stmtRecentAppEvents = db.prepare(`
  SELECT e.*, r.full_name, r.email FROM app_events e LEFT JOIN registrations r ON r.id = e.reg_id
  WHERE e.type != 'open'
  ORDER BY e.created_at DESC, e.id DESC LIMIT ?
`);
// The activity log, without the daily opens (those show as "last opened" per player).
export function getRecentAppEvents(limit = 300) { return stmtRecentAppEvents.all(limit); }

// ── Push notifications for the players app (lib/push.js) ─────────────────────────────────
// One row per phone that turned notifications on (the browser's push subscription).
// push_prefs: per account, which kinds it wants ({ picks, papawis, games, comments,
// announcements } — missing = on). push_log: one-off pushes already sent (dedupe keys).
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    reg_id     TEXT NOT NULL,
    player_id  TEXT NOT NULL DEFAULT '',
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    platform   TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_ok_at INTEGER,
    failures   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_push_subs_player ON push_subscriptions(player_id);
  CREATE INDEX IF NOT EXISTS idx_push_subs_reg ON push_subscriptions(reg_id);
  CREATE TABLE IF NOT EXISTS push_prefs (reg_id TEXT PRIMARY KEY, prefs TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS push_log (key TEXT PRIMARY KEY, at INTEGER NOT NULL);
`);
const stmtPushSave = db.prepare(`INSERT INTO push_subscriptions (endpoint, reg_id, player_id, p256dh, auth, platform, created_at)
  VALUES (@endpoint, @regId, @playerId, @p256dh, @auth, @platform, @now)
  ON CONFLICT(endpoint) DO UPDATE SET reg_id = @regId, player_id = @playerId, p256dh = @p256dh, auth = @auth, platform = @platform, failures = 0`);
export function savePushSubscription({ endpoint, regId, playerId = '', p256dh, auth, platform = '' }) {
  stmtPushSave.run({ endpoint, regId: String(regId), playerId: String(playerId || ''), p256dh, auth, platform, now: Date.now() });
}
export function deletePushSubscription(endpoint) { db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint)); }
export function deletePushSubscriptionsForReg(regId) { db.prepare('DELETE FROM push_subscriptions WHERE reg_id = ?').run(String(regId)); }
export function getPushSubscriptionsForPlayer(playerId) { return db.prepare('SELECT * FROM push_subscriptions WHERE player_id = ?').all(String(playerId)); }
export function getPushSubscriptionsForReg(regId) { return db.prepare('SELECT * FROM push_subscriptions WHERE reg_id = ?').all(String(regId)); }
export function getAllPushSubscriptions() { return db.prepare('SELECT * FROM push_subscriptions').all(); }
export function markPushOk(endpoint) { db.prepare('UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE endpoint = ?').run(Date.now(), endpoint); }
export function markPushFailed(endpoint) { db.prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE endpoint = ?').run(endpoint); }
export function getPushPrefs(regId) {
  try { return JSON.parse(db.prepare('SELECT prefs FROM push_prefs WHERE reg_id = ?').get(String(regId))?.prefs || '{}'); } catch { return {}; }
}
export function setPushPref(regId, key, on) {
  const prefs = { ...getPushPrefs(regId), [key]: !!on };
  db.prepare(`INSERT INTO push_prefs (reg_id, prefs, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(reg_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at`).run(String(regId), JSON.stringify(prefs), Date.now());
  return prefs;
}
// true the first time a key is claimed (send once), false after.
export function claimPushLog(key) { return db.prepare('INSERT OR IGNORE INTO push_log (key, at) VALUES (?, ?)').run(String(key), Date.now()).changes === 1; }

// ── App announcements (the players app's feed, server.js appFeedItems) ─────────────────────
// Short posts from the league admins: text, optionally one photo (image = JPEG data URL,
// served from /app/announcements/:id/image) or one YouTube link. pinned_until (ms) keeps it
// on top of Home until then; 0 = not pinned. Deleting is soft (deleted_at) so the admin log
// still makes sense.
db.exec(`
  CREATE TABLE IF NOT EXISTS app_announcements (
    id           TEXT PRIMARY KEY,
    title        TEXT NOT NULL DEFAULT '',
    body         TEXT NOT NULL DEFAULT '',
    image        TEXT NOT NULL DEFAULT '',
    youtube_url  TEXT NOT NULL DEFAULT '',
    pinned_until INTEGER NOT NULL DEFAULT 0,
    created_by   TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    deleted_at   INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_app_ann_time ON app_announcements(created_at);
`);
// Facebook posts (2026-11-01): fb_url, a public post or video on our page shown as Facebook's
// own embed; shown_at, the date it sits at in the feed (null = when it was posted here).
{
  const cols = db.prepare('PRAGMA table_info(app_announcements)').all().map(c => c.name);
  if (!cols.includes('fb_url')) db.exec("ALTER TABLE app_announcements ADD COLUMN fb_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('shown_at')) db.exec('ALTER TABLE app_announcements ADD COLUMN shown_at INTEGER');
  // Feed post types (2026-11-01): type (announcement | highlight | photos | throwback | facebook),
  // ref (the game or run it's from: 'game:<id>' | 'pw:<runId>'), link_url (e.g. the Facebook
  // album the photos came from), hidden_at (off the feed, kept for admins).
  if (!cols.includes('type')) db.exec("ALTER TABLE app_announcements ADD COLUMN type TEXT NOT NULL DEFAULT 'announcement'");
  if (!cols.includes('ref')) db.exec("ALTER TABLE app_announcements ADD COLUMN ref TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('link_url')) db.exec("ALTER TABLE app_announcements ADD COLUMN link_url TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('hidden_at')) db.exec('ALTER TABLE app_announcements ADD COLUMN hidden_at INTEGER');
  // An uploaded video (2026-11-01: Facebook's player goes full screen on iPhone): its type
  // ('video/mp4' | 'video/quicktime', '' for none). The file: data/feed-videos/<id>.mp4.
  if (!cols.includes('video')) db.exec("ALTER TABLE app_announcements ADD COLUMN video TEXT NOT NULL DEFAULT ''");
}
// A Photos post's photos (up to 30), in order; each a resized JPEG data URL.
db.exec(`CREATE TABLE IF NOT EXISTS app_post_photos (
  post_id    TEXT NOT NULL,
  n          INTEGER NOT NULL,
  image      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, n)
)`);
const ANN_COLS = `id, title, body, youtube_url, fb_url, shown_at, type, ref, link_url, hidden_at, video, pinned_until, created_by, created_at, updated_at, length(image) > 0 AS has_image,
  (SELECT COUNT(*) FROM app_post_photos p WHERE p.post_id = app_announcements.id) AS photos`;
const stmtAnnList = db.prepare(`SELECT ${ANN_COLS} FROM app_announcements WHERE deleted_at IS NULL ORDER BY COALESCE(shown_at, created_at) DESC`);
const stmtAnnGet = db.prepare(`SELECT ${ANN_COLS} FROM app_announcements WHERE id = ? AND deleted_at IS NULL`);
const stmtAnnImage = db.prepare('SELECT image, updated_at FROM app_announcements WHERE id = ? AND deleted_at IS NULL');
const stmtAnnInsert = db.prepare(`INSERT INTO app_announcements (id, title, body, image, youtube_url, fb_url, shown_at, type, ref, link_url, pinned_until, created_by, created_at, updated_at)
  VALUES (@id, @title, @body, @image, @youtube_url, @fb_url, @shown_at, @type, @ref, @link_url, @pinned_until, @created_by, @now, @now)`);
const stmtAnnDate = db.prepare('UPDATE app_announcements SET shown_at = ?, updated_at = ? WHERE id = ?');
const stmtAnnPin = db.prepare('UPDATE app_announcements SET pinned_until = ?, updated_at = ? WHERE id = ?');
const stmtAnnDelete = db.prepare('UPDATE app_announcements SET deleted_at = ?, updated_at = ? WHERE id = ?');
export function getAppAnnouncements() { return stmtAnnList.all(); }
export function getAppAnnouncement(id) { return stmtAnnGet.get(String(id)) || null; }
export function getAppAnnouncementImage(id) { return stmtAnnImage.get(String(id)) || null; }
export function addAppAnnouncement({ id, title = '', body = '', image = '', youtubeUrl = '', fbUrl = '', shownAt = null, type = 'announcement', ref = '', linkUrl = '', pinnedUntil = 0, createdBy = '' }) {
  stmtAnnInsert.run({ id, title: String(title), body: String(body), image: String(image), youtube_url: String(youtubeUrl), fb_url: String(fbUrl), shown_at: shownAt ? Number(shownAt) : null,
    type: String(type), ref: String(ref), link_url: String(linkUrl), pinned_until: Number(pinnedUntil) || 0, created_by: String(createdBy), now: Date.now() });
}
// Edit a feed post's words and type (the media stays): { type, title, body, ref, linkUrl }.
export function editAppAnnouncement(id, { type, title, body, ref, linkUrl }) {
  db.prepare('UPDATE app_announcements SET type = ?, title = ?, body = ?, ref = ?, link_url = ?, updated_at = ? WHERE id = ?')
    .run(String(type), String(title), String(body), String(ref), String(linkUrl), Date.now(), String(id));
}
export function setAppAnnouncementVideo(id, type, image = '') {
  db.prepare(`UPDATE app_announcements SET video = ?, image = CASE WHEN ? != '' THEN ? ELSE image END, updated_at = ? WHERE id = ?`).run(String(type), String(image), String(image), Date.now(), String(id));
}
export function setAppAnnouncementFb(id, url) { db.prepare('UPDATE app_announcements SET fb_url = ?, updated_at = ? WHERE id = ?').run(String(url), Date.now(), String(id)); }
export function setAppAnnouncementHidden(id, hidden) { db.prepare('UPDATE app_announcements SET hidden_at = ?, updated_at = ? WHERE id = ?').run(hidden ? Date.now() : null, Date.now(), String(id)); }
export function addAppPostPhoto(postId, image) {
  const n = db.prepare('SELECT COALESCE(MAX(n), 0) + 1 AS n FROM app_post_photos WHERE post_id = ?').get(String(postId)).n;
  db.prepare('INSERT INTO app_post_photos (post_id, n, image, created_at) VALUES (?, ?, ?, ?)').run(String(postId), n, String(image), Date.now());
  db.prepare('UPDATE app_announcements SET updated_at = ? WHERE id = ?').run(Date.now(), String(postId));
  return n;
}
export function getAppPostPhotoNumbers(postId) { return db.prepare('SELECT n FROM app_post_photos WHERE post_id = ? ORDER BY n').all(String(postId)).map(r => r.n); }
export function getAppPostPhoto(postId, n) { return db.prepare('SELECT image FROM app_post_photos WHERE post_id = ? AND n = ?').get(String(postId), Number(n))?.image || ''; }
// Where it sits in the feed (ms), or null for when it was posted.
export function setAppAnnouncementDate(id, shownAt) { stmtAnnDate.run(shownAt ? Number(shownAt) : null, Date.now(), String(id)); }
export function setAppAnnouncementPin(id, pinnedUntil) { stmtAnnPin.run(Number(pinnedUntil) || 0, Date.now(), String(id)); }
export function deleteAppAnnouncement(id) { const now = Date.now(); stmtAnnDelete.run(now, now, String(id)); }

// ── Passkeys (Face ID / fingerprint sign-in in the app) ──────────────────────────────────
// One row per passkey a player saved (server.js /app/passkeys/*). id = the credential id
// (base64url), public_key base64url; counter is the authenticator's sign count. A password
// reset removes them all (a lost phone is a common reason to reset).
db.exec(`
  CREATE TABLE IF NOT EXISTS passkeys (
    id           TEXT PRIMARY KEY,
    reg_id       TEXT NOT NULL,
    public_key   TEXT NOT NULL,
    counter      INTEGER NOT NULL DEFAULT 0,
    transports   TEXT NOT NULL DEFAULT '',
    device       TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_passkeys_reg ON passkeys(reg_id);
`);
const stmtAddPasskey = db.prepare('INSERT INTO passkeys (id, reg_id, public_key, counter, transports, device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
const stmtPasskeysForReg = db.prepare('SELECT * FROM passkeys WHERE reg_id = ? ORDER BY created_at DESC');
const stmtGetPasskey = db.prepare('SELECT * FROM passkeys WHERE id = ?');
const stmtTouchPasskey = db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?');
const stmtDeletePasskey = db.prepare('DELETE FROM passkeys WHERE id = ? AND reg_id = ?');
const stmtDeletePasskeysForReg = db.prepare('DELETE FROM passkeys WHERE reg_id = ?');
export function addPasskey({ id, regId, publicKey, counter = 0, transports = [], device = '' }) {
  stmtAddPasskey.run(id, regId, publicKey, counter, (transports || []).join(','), device, Date.now());
}
export function getPasskeysForReg(regId) { return stmtPasskeysForReg.all(regId); }
export function getPasskey(id) { return stmtGetPasskey.get(String(id || '')) || null; }
export function touchPasskey(id, counter) { stmtTouchPasskey.run(counter, Date.now(), id); }
export function deletePasskey(id, regId) { return stmtDeletePasskey.run(id, regId).changes > 0; }
export function deletePasskeysForReg(regId) { return stmtDeletePasskeysForReg.run(regId).changes; }

// A player editing their own details in the app's setup (POST /app/setup/details). Same
// fields the register form collects; the caller pushes them into the player record with
// mergeRegistrationIntoPlayer so the public profile matches.
const stmtUpdateRegProfile = db.prepare(`UPDATE registrations SET positions = ?, height = ?, dominant_hand = ?,
  motto = ?, social_handle = ?, emergency_name = ?, emergency_phone = ? WHERE id = ?`);
export function updateRegistrationProfile(id, f) {
  stmtUpdateRegProfile.run(JSON.stringify(f.positions || []), f.height || '', f.dominant_hand || '',
    f.motto || '', f.social_handle || '', f.emergency_name || '', f.emergency_phone || '', id);
}

const stmtSetPwToken   = db.prepare('UPDATE registrations SET pw_token=?, pw_token_exp=? WHERE id=?');
const stmtGetByPwToken = db.prepare('SELECT * FROM registrations WHERE pw_token=? AND pw_token_exp > ? LIMIT 1');
const stmtSetPassword  = db.prepare('UPDATE registrations SET password_hash=?, pw_token=\'\', pw_token_exp=0 WHERE id=?');

export function setPasswordToken(id, token, expMs) { stmtSetPwToken.run(token, expMs, id); }
export function getRegByPasswordToken(token)        { return stmtGetByPwToken.get(token, Date.now()); }
export function setRegistrationPassword(id, hash)   { stmtSetPassword.run(hash, id); }

const stmtGetRegByFacebookId  = db.prepare(`SELECT * FROM registrations WHERE facebook_id = ? AND facebook_id != '' LIMIT 1`);
const stmtSetFacebookId       = db.prepare(`UPDATE registrations SET facebook_id=? WHERE id=?`);
const stmtClearFacebookId     = db.prepare(`UPDATE registrations SET facebook_id='' WHERE id=?`);
export function getRegByFacebookId(fbId)           { return stmtGetRegByFacebookId.get(String(fbId)); }
export function setFacebookId(regId, fbId)         { stmtSetFacebookId.run(String(fbId), regId); }
export function clearFacebookId(regId)             { stmtClearFacebookId.run(regId); }

const stmtSetAdmin  = db.prepare('UPDATE registrations SET is_admin=? WHERE id=?');
export function setRegistrationAdmin(id, isAdmin)   { stmtSetAdmin.run(isAdmin ? 1 : 0, id); }

const stmtSetSensitiveAccess = db.prepare('UPDATE registrations SET can_view_sensitive=? WHERE id=?');
export function setRegistrationSensitiveAccess(id, allowed) { stmtSetSensitiveAccess.run(allowed ? 1 : 0, id); }

const stmtSetMarketplaceChargeAccess = db.prepare('UPDATE registrations SET can_charge_marketplace=? WHERE id=?');
export function setRegistrationMarketplaceChargeAccess(id, allowed) { stmtSetMarketplaceChargeAccess.run(allowed ? 1 : 0, id); }

const stmtSetAdminSections = db.prepare('UPDATE registrations SET admin_sections=? WHERE id=?');
// sections: array of section keys, or empty/null to clear the restriction entirely.
export function setRegistrationAdminSections(id, sections) {
  const clean = Array.isArray(sections) ? sections.filter(Boolean) : [];
  stmtSetAdminSections.run(clean.length ? JSON.stringify(clean) : '', id);
}
// null = unrestricted (every section allowed) — the default, and always true for the
// shared super-admin login (no registrations row at all). Otherwise an array of keys.
export function getRegistrationAdminSections(reg) {
  if (!reg?.admin_sections) return null;
  try {
    const arr = JSON.parse(reg.admin_sections);
    return Array.isArray(arr) && arr.length ? arr : null;
  } catch { return null; }
}

const stmtSetLastLogin = db.prepare('UPDATE registrations SET last_login_at=? WHERE id=?');
export function setRegistrationLastLogin(id) { stmtSetLastLogin.run(Date.now(), id); }

// status: the HTTP status the request ended with (0 on rows from before it was recorded).
if (!db.prepare('PRAGMA table_info(admin_logs)').all().some(c => c.name === 'status')) {
  db.exec('ALTER TABLE admin_logs ADD COLUMN status INTEGER NOT NULL DEFAULT 0');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_admin_logs_time ON admin_logs(created_at)');
const stmtInsertLog = db.prepare('INSERT INTO admin_logs (actor, actor_type, method, path, details, created_at, status) VALUES (?,?,?,?,?,?,?)');
export function insertAdminLog({ actor, actorType = 'super', method, path, details = {}, status = 0 }) {
  stmtInsertLog.run(actor, actorType, method, path, JSON.stringify(cleanLogDetails(details)), Date.now(), status);
}

// What went wrong lately, for Home: failed or bounced emails, server errors, crashed requests.
export function getRecentProblems(since) {
  const emails = db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE sent_at >= ? AND (status = 'failed' OR bounced_at IS NOT NULL OR complained_at IS NOT NULL)").get(since).n;
  const errors = db.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS at FROM admin_logs WHERE created_at >= ? AND method = 'ERROR'").get(since);
  const latest = errors.n ? db.prepare("SELECT json_extract(details, '$.message') AS m FROM admin_logs WHERE created_at = ? AND method = 'ERROR' LIMIT 1").get(errors.at)?.m : '';
  const requests = db.prepare('SELECT COUNT(*) AS n FROM admin_logs WHERE created_at >= ? AND status >= 500').get(since).n;
  return { emails, errors: errors.n, latestError: latest || '', requests };
}

// "Wouldn't want to play with again" answers from the season sign-up (lib/season-nominations.js).
db.exec(`
  CREATE TABLE IF NOT EXISTS season_nominations (
    season            TEXT NOT NULL,
    nominator_reg_id  TEXT NOT NULL,
    nominee_player_id TEXT NOT NULL,
    created_at        INTEGER NOT NULL,
    PRIMARY KEY (season, nominator_reg_id, nominee_player_id)
  )
`);
export function saveSeasonNominations(season, regId, nomineeIds) {
  const add = db.prepare('INSERT OR IGNORE INTO season_nominations (season, nominator_reg_id, nominee_player_id, created_at) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    db.prepare('DELETE FROM season_nominations WHERE season = ? AND nominator_reg_id = ?').run(String(season), regId);
    for (const id of nomineeIds) add.run(String(season), regId, id, Date.now());
  })();
}
export function getSeasonNominations(season) {
  return db.prepare(`
    SELECT n.nominee_player_id, n.nominator_reg_id, r.full_name AS nominator_full_name, r.player_id AS nominator_player_id
    FROM season_nominations n LEFT JOIN registrations r ON r.id = n.nominator_reg_id
    WHERE n.season = ?
  `).all(String(season));
}

// "The Season N standard" sticky on the app sign-up (server.js signupStandard): when a player ticked
// Got it. Shown to players named as "rather not" by enough people; this table never says why.
db.exec(`
  CREATE TABLE IF NOT EXISTS season_standard_reads (
    season    TEXT NOT NULL,
    reg_id    TEXT NOT NULL,
    player_id TEXT,
    read_at   INTEGER NOT NULL,
    PRIMARY KEY (season, reg_id)
  )
`);
export function markSeasonStandardRead(season, regId, playerId) {
  db.prepare('INSERT OR IGNORE INTO season_standard_reads (season, reg_id, player_id, read_at) VALUES (?, ?, ?, ?)').run(String(season), String(regId), playerId || null, Date.now());
}
export function getSeasonStandardRead(season, regId) {
  return db.prepare('SELECT read_at FROM season_standard_reads WHERE season = ? AND reg_id = ?').get(String(season), String(regId))?.read_at || 0;
}
// { [playerId]: read_at } for the Season page.
export function getSeasonStandardReads(season) {
  return Object.fromEntries(db.prepare('SELECT player_id, read_at FROM season_standard_reads WHERE season = ? AND player_id IS NOT NULL').all(String(season)).map(r => [r.player_id, r.read_at]));
}

// The source tables behind the one log (/admin/logs, lib/activity-log.js), newest first.
//   from, to: ms window. limit: per source.
//   person: { playerId, regId, email, names } limits every source to one person: what they
//   did, and what was done to them (their id in the path or the form, their email on a sign-in).
// Rows from before lib/log-details.js can hold whole photos, so long details aren't read.
export function getLogSources({ from = 0, to = 8640000000000000, limit = 20000, person = null } = {}) {
  const adminWhere = ['created_at >= @from', 'created_at < @to'];
  const params = { from, to, limit };
  if (person) {
    const or = [];
    if (person.playerId) { params.pid = person.playerId; or.push('instr(path, @pid) > 0', 'instr(details, @pid) > 0'); }
    if (person.regId) { params.rid = person.regId; or.push('instr(path, @rid) > 0'); }
    if (person.email) { params.mail = `"email":"${person.email}"`; or.push('instr(details, @mail) > 0'); }
    (person.names || []).filter(Boolean).forEach((name, i) => { params[`n${i}`] = name; or.push(`actor = @n${i}`); });
    adminWhere.push(or.length ? `(${or.join(' OR ')})` : '0');
  }
  const admin = db.prepare(`
    SELECT id, actor, actor_type, method, path, status, created_at,
           CASE WHEN length(details) > 6000 THEN '{}' ELSE details END AS details
    FROM admin_logs WHERE ${adminWhere.join(' AND ')} ORDER BY created_at DESC LIMIT @limit
  `).all(params);

  const window = { from, to, limit };
  const pid = person?.playerId || '', rid = person?.regId || '', mail = String(person?.email || '').toLowerCase();
  // Roster views are 1 in 2 Papawis rows: they stay on Papawis → Activity.
  const papawis = person && !pid ? [] : db.prepare(`
    SELECT l.*, g.title AS game_title FROM papawis_activity_log l LEFT JOIN papawis_games g ON g.id = l.game_id
    WHERE l.event_type != 'viewed_roster' AND l.created_at >= @from AND l.created_at < @to ${person ? 'AND l.player_id = @pid' : ''}
    ORDER BY l.created_at DESC LIMIT @limit
  `).all(person ? { ...window, pid } : window);
  const app = person && !rid ? [] : db.prepare(`
    SELECT e.*, r.full_name, r.email FROM app_events e LEFT JOIN registrations r ON r.id = e.reg_id
    WHERE e.created_at >= @from AND e.created_at < @to ${person ? 'AND e.reg_id = @rid' : ''}
    ORDER BY e.created_at DESC LIMIT @limit
  `).all(person ? { ...window, rid } : window);
  const email = person && !mail ? [] : db.prepare(`
    SELECT id, to_email, subject, kind, sent_at, delivered_at, delayed_at, opened_at, open_count, clicked_at, bounced_at, bounce_reason, complained_at, failed_at, status, error
    FROM email_log WHERE sent_at >= @from AND sent_at < @to ${person ? 'AND to_email = @mail' : ''}
    ORDER BY sent_at DESC LIMIT @limit
  `).all(person ? { ...window, mail } : window);
  const share = person && !pid ? [] : db.prepare(`
    SELECT * FROM share_card_log WHERE created_at >= @from AND created_at < @to ${person ? 'AND player_id = @pid' : ''}
    ORDER BY created_at DESC LIMIT @limit
  `).all(person ? { ...window, pid } : window);
  const birthday = person && !pid ? [] : db.prepare(`
    SELECT * FROM birthday_email_log WHERE created_at >= @from AND created_at < @to ${person ? 'AND player_id = @pid' : ''}
    ORDER BY created_at DESC LIMIT @limit
  `).all(person ? { ...window, pid } : window);
  // Sends go to groups, not one person, so they stay out of a person's log.
  const broadcast = person ? [] : db.prepare(`
    SELECT id, kind, title, segment, created_by, created_at, bell_count, email_count FROM broadcasts
    WHERE created_at >= @from AND created_at < @to ORDER BY created_at DESC LIMIT @limit
  `).all(window);
  return { admin, papawis, app, email, share, birthday, broadcast };
}

// ── Financial ledger ──────────────────────────────────────────────────────────

// Read live from the ledger, the same sum admin screens, reminders and bans use (money plan
// phase 1): the cached player_financials row could drift. The cache is still written for now.
const LIVE_FINANCIALS = `
  SELECT player_id,
    COALESCE(SUM(CASE WHEN type = 'charge' THEN amount ELSE -amount END), 0) AS current_balance,
    COALESCE(SUM(CASE WHEN type = 'payment' THEN amount ELSE 0 END), 0) AS total_paid,
    COALESCE(SUM(CASE WHEN type = 'charge' THEN amount ELSE 0 END), 0) AS total_outstanding,
    MAX(created_at) AS updated_at
  FROM transaction_ledger WHERE status = 'confirmed'`;
const stmtGetFinancials    = db.prepare(`${LIVE_FINANCIALS} AND player_id = ? GROUP BY player_id`);
const stmtAllFinancials    = db.prepare(`${LIVE_FINANCIALS} GROUP BY player_id`);
const stmtUpsertFinancials = db.prepare(`
  INSERT INTO player_financials (player_id, current_balance, total_paid, total_outstanding, updated_at)
    VALUES (?, 0, 0, 0, ?)
  ON CONFLICT(player_id) DO NOTHING
`);
const stmtUpdateFinancials = db.prepare(`
  UPDATE player_financials
  SET current_balance = current_balance + ?,
      total_paid      = total_paid      + ?,
      total_outstanding = total_outstanding + ?,
      updated_at      = ?
  WHERE player_id = ?
`);
const stmtInsertTx      = db.prepare(`
  INSERT INTO transaction_ledger (id, player_id, amount, type, payment_method, date, status, notes, reference_no, season, category, screenshot_url, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtTxByPlayer       = db.prepare('SELECT * FROM transaction_ledger WHERE player_id = ? ORDER BY date DESC, created_at DESC');
// season = '' rows (Papawis payments, misc "Other" entries, anything not tied to a
// specific season) are OR'd in rather than excluded by the exact match — otherwise
// selecting any specific season silently hides them entirely, which reads as "the
// transaction was never recorded" even though it's sitting right there in the ledger.
const stmtTxByPlayerSeason = db.prepare(`SELECT * FROM transaction_ledger WHERE player_id = ? AND (season = ? OR season = '') ORDER BY date DESC, created_at DESC`);
const stmtAllTx            = db.prepare('SELECT * FROM transaction_ledger ORDER BY date DESC, created_at DESC');
const stmtAllTxBySeason    = db.prepare(`SELECT * FROM transaction_ledger WHERE (season = ? OR season = '') ORDER BY date DESC, created_at DESC`);
const stmtTxById           = db.prepare('SELECT * FROM transaction_ledger WHERE id = ?');
const stmtVoidTx           = db.prepare(`UPDATE transaction_ledger SET status = 'voided' WHERE id = ?`);
const stmtConfirmTx        = db.prepare(`UPDATE transaction_ledger SET status = 'confirmed' WHERE id = ? AND status = 'pending'`);
const stmtDeleteTx         = db.prepare(`DELETE FROM transaction_ledger WHERE id = ?`);
const stmtSeasonBalances   = db.prepare(`
  SELECT player_id,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) AS charged,
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS paid,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) -
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS balance,
    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count
  FROM transaction_ledger
  WHERE season = ? AND category = 'Season Fee'
  GROUP BY player_id
`);
const stmtSeasonSummary    = db.prepare(`
  SELECT
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) AS total_charged,
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS total_paid,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) -
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS total_outstanding,
    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count
  FROM transaction_ledger
  WHERE season = ?
`);
const BALANCE_SELECT = `
  SELECT player_id,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) AS charged,
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS paid,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) -
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS balance,
    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count,
    -- When they last reached out with a payment (pending counts: they sent one in), and
    -- their first charge (how old the debt is when they never paid). Balance reminders.
    -- 'YYYY-MM-DD' (the ledger date, not created_at: admins back-date entries).
    MAX(CASE WHEN type='payment' AND status<>'voided' THEN date END) AS last_payment_date,
    MIN(CASE WHEN type='charge'  AND status='confirmed' THEN date END) AS first_charge_date
  FROM transaction_ledger`;
const stmtAllBalances      = db.prepare(`${BALANCE_SELECT} GROUP BY player_id`);
// One player's row (the app's To do card, per request: not the whole ledger).
const stmtPlayerBalance    = db.prepare(`${BALANCE_SELECT} WHERE player_id = ? GROUP BY player_id`);
const stmtAllSummary       = db.prepare(`
  SELECT
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) AS total_charged,
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS total_paid,
    SUM(CASE WHEN type='charge'  AND status='confirmed' THEN amount ELSE 0 END) -
    SUM(CASE WHEN type='payment' AND status='confirmed' THEN amount ELSE 0 END) AS total_outstanding,
    SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count
  FROM transaction_ledger
`);
// Season fee paid (money plan phase 4): what payments of any kind paid toward that season's Season
// Fee charges, plus Season Fee payments for the season that no charge has taken yet (paid ahead).
// A Season Fee payment that went to runs because the fee was already covered no longer counts.
const SEASON_FEE_PAID_SQL = `
  SELECT player_id, SUM(n) AS total FROM (
    SELECT a.player_id, a.amount AS n FROM ledger_allocations a
      JOIN transaction_ledger c ON c.id = a.charge_id
      WHERE c.category = 'Season Fee' AND c.season = @season
    UNION ALL
    SELECT p.player_id, p.amount - COALESCE((SELECT SUM(amount) FROM ledger_allocations WHERE payment_id = p.id), 0) AS n
      FROM transaction_ledger p
      WHERE p.type = 'payment' AND p.status = 'confirmed' AND p.category = 'Season Fee' AND p.season = @season
  ) GROUP BY player_id`;
const stmtSeasonFeePaid   = db.prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM (${SEASON_FEE_PAID_SQL})`);
const stmtSeasonFeePaidBy = db.prepare(SEASON_FEE_PAID_SQL);
const stmtGetQuota         = db.prepare('SELECT amount FROM season_quotas WHERE season = ?');
const stmtSetQuota         = db.prepare('INSERT OR REPLACE INTO season_quotas (season, amount, created_at) VALUES (?, ?, ?)');
const stmtAllSeasons       = db.prepare(`SELECT DISTINCT season FROM transaction_ledger WHERE season != '' ORDER BY season DESC`);
const stmtPendingTx        = db.prepare(`
  SELECT tl.*, p.name AS player_name, p.team_id
  FROM transaction_ledger tl
  JOIN players p ON p.id = tl.player_id
  WHERE tl.status = 'pending'
  ORDER BY tl.date DESC, tl.created_at DESC
`);
// Paid per category = money applied to that category's charges (phase 4), plus payments no
// charge has taken yet under their own category; a season filter goes by the charge's season
// (or the unapplied payment's). Charged is unchanged.
const categoryTotalsSql = where => `
  SELECT category, SUM(paid) AS paid, SUM(charged) AS charged FROM (
    SELECT c.category, a.amount AS paid, 0 AS charged, c.season FROM ledger_allocations a
      JOIN transaction_ledger c ON c.id = a.charge_id
    UNION ALL
    SELECT p.category, p.amount - COALESCE((SELECT SUM(amount) FROM ledger_allocations WHERE payment_id = p.id), 0), 0, p.season
      FROM transaction_ledger p WHERE p.type = 'payment' AND p.status = 'confirmed'
    UNION ALL
    SELECT category, 0, amount, season FROM transaction_ledger WHERE type = 'charge' AND status = 'confirmed'
  ) ${where}
  GROUP BY category
  ORDER BY charged DESC
`;
const stmtCategoryTotals    = db.prepare(categoryTotalsSql('WHERE season = ?'));
const stmtCategoryTotalsAll = db.prepare(categoryTotalsSql(''));
const stmtTeamTotals       = db.prepare(`
  SELECT t.name AS team_name, t.color AS team_color,
    SUM(CASE WHEN tl.type='charge'  AND tl.status='confirmed' THEN tl.amount ELSE 0 END) -
    SUM(CASE WHEN tl.type='payment' AND tl.status='confirmed' THEN tl.amount ELSE 0 END) AS outstanding
  FROM transaction_ledger tl
  JOIN players p ON p.id = tl.player_id
  JOIN teams t ON t.id = p.team_id
  GROUP BY t.id
  ORDER BY outstanding DESC
`);
const stmtRecentTx         = db.prepare(`
  SELECT tl.*, p.name AS player_name
  FROM transaction_ledger tl
  JOIN players p ON p.id = tl.player_id
  ORDER BY tl.created_at DESC
  LIMIT 10
`);

const recordTxTransaction = db.transaction(({ id, player_id, amount, type, payment_method, date, status, notes, reference_no = '', season = '', category = '', screenshot_url = '' }) => {
  const now = Date.now();
  stmtUpsertFinancials.run(player_id, now);
  stmtInsertTx.run(id, player_id, amount, type, payment_method, date, status, notes, reference_no, season, category, screenshot_url, now);
  if (status === 'confirmed') {
    const balanceDelta      = type === 'payment' ? -amount : amount;
    const paidDelta         = type === 'payment' ?  amount : 0;
    const outstandingDelta  = type === 'charge'  ?  amount : 0;
    stmtUpdateFinancials.run(balanceDelta, paidDelta, outstandingDelta, now, player_id);
  }
});


const confirmTxTransaction = db.transaction((id) => {
  const tx = stmtTxById.get(id);
  if (!tx || tx.status !== 'pending') return false;
  const result = stmtConfirmTx.run(id);
  if (!result.changes) return false;
  const now = Date.now();
  const balanceDelta     = tx.type === 'payment' ? -tx.amount : tx.amount;
  const paidDelta        = tx.type === 'payment' ?  tx.amount : 0;
  const outstandingDelta = tx.type === 'charge'  ?  tx.amount : 0;
  stmtUpdateFinancials.run(balanceDelta, paidDelta, outstandingDelta, now, tx.player_id);
  return true;
});

// Category is only editable while still pending — once confirmed it's part of the
// posted record. Lets admin say what a player-submitted payment was actually for
// before it hits the ledger for real.
const stmtUpdateTxCategory = db.prepare(`UPDATE transaction_ledger SET category = ? WHERE id = ? AND status = 'pending'`);
// The season follows the category (money audit, Paolo 2026-12-13): Papawis always takes the run
// date's season (re-tagged, not just filled in), a Season Fee always has one (the season given,
// else the row's own, else the current one), anything else keeps its season unless one is given
// ('' = no season).
export function setTransactionCategory(id, category, season = null) {
  const changed = stmtUpdateTxCategory.run(category, id).changes > 0;
  if (!changed) return false;
  const tx = stmtTxById.get(id);
  let next = null;
  if (isPapawisCategory(category)) next = papawisSeasonFor(tx);
  else if (category === 'Season Fee') next = String(season || tx.season || getPortalCurrentSeason());
  else if (season !== null) next = String(season);
  if (next !== null && next !== tx.season) db.prepare('UPDATE transaction_ledger SET season = ? WHERE id = ?').run(next, id);
  return true;
}

const voidTxTransaction = db.transaction((id) => {
  const tx = stmtTxById.get(id);
  // A pending entry (e.g. a payment a player sent in that never arrived) can be voided too:
  // it never touched the balance, so nothing to reverse.
  if (tx && tx.status === 'pending') { stmtVoidTx.run(id); return true; }
  if (!tx || tx.status !== 'confirmed') return false;
  const now = Date.now();
  stmtVoidTx.run(id);
  const balanceDelta     = tx.type === 'payment' ?  tx.amount : -tx.amount;
  const paidDelta        = tx.type === 'payment' ? -tx.amount : 0;
  const outstandingDelta = tx.type === 'charge'  ? -tx.amount : 0;
  stmtUpdateFinancials.run(balanceDelta, paidDelta, outstandingDelta, now, tx.player_id);
  return true;
});

export function getAllFinancials() {
  return Object.fromEntries(stmtAllFinancials.all().map(r => [r.player_id, r]));
}

export function getPlayerFinancials(playerId) {
  return stmtGetFinancials.get(playerId) ?? { player_id: playerId, current_balance: 0, total_paid: 0, total_outstanding: 0 };
}

// player_financials.current_balance rolls up every confirmed charge/payment regardless
// of category — season fees, penalties, Papawis deposits/charges, everything. That's
// right for the admin Ledger and profile balance display, but wrong for anything that
// gates Papawis participation specifically: a player who's fully square on Papawis but
// still paying off a season fee shouldn't be locked out of joining a pickup game. This
// sums only the Papawis-related slice (category starting with "Papawis" — covers both
// "Papawis" game charges and "Papawis Deposit"), same signed convention as current_balance
// (positive = owes, negative = credit on file).
const stmtGetPapawisBalance = db.prepare(`
  SELECT COALESCE(SUM(CASE WHEN type = 'charge' THEN amount WHEN type = 'payment' THEN -amount ELSE 0 END), 0) AS balance
  FROM transaction_ledger
  WHERE player_id = ? AND status = 'confirmed' AND category LIKE 'Papawis%'
`);
export function getPlayerPapawisBalance(playerId) {
  return stmtGetPapawisBalance.get(playerId)?.balance ?? 0;
}

// The actual join-blocker signal: a specific unpaid slot on a game that's already been
// closed out, not a netted ledger balance. A player who's settled every game they've
// actually played shouldn't stay blocked over ledger bookkeeping (deposit credits,
// payment/charge ordering, etc.) — this only fires on a real, concrete unpaid debt.
// Includes guest slots the player sponsored (they're who gets charged for those too).
// Waitlist/pending/cancelled signups never got charged at close-out, so they're excluded
// by the status='confirmed' filter — only a completed game's confirmed, unpaid slot counts.
// Late drops (papawis_signups.late_*, see the table's migrations further down) are read from
// here on, so they're added before these statements are prepared.
if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'papawis_signups'").get()) {
  const cols = db.prepare('PRAGMA table_info(papawis_signups)').all().map(c => c.name);
  if (!cols.includes('late_drop_at')) db.exec('ALTER TABLE papawis_signups ADD COLUMN late_drop_at INTEGER');
  if (!cols.includes('late_outcome')) db.exec("ALTER TABLE papawis_signups ADD COLUMN late_outcome TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('late_open_before')) db.exec('ALTER TABLE papawis_signups ADD COLUMN late_open_before INTEGER NOT NULL DEFAULT 0');
}
const stmtHasUnpaidCompletedPapawis = db.prepare(`
  SELECT 1
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  WHERE s.player_id = ? AND (s.status = 'confirmed' OR s.late_outcome = 'charged') AND g.status = 'completed' AND s.paid_at IS NULL
  LIMIT 1
`);
export function hasUnpaidCompletedPapawis(playerId) {
  return !!stmtHasUnpaidCompletedPapawis.get(playerId);
}

// Payments applied to charges (money plan phase 4). Every confirmed payment of a player is spread
// over their confirmed charges by lib/money-allocate.js and stored in ledger_allocations; a run slot
// or a fine is paid when its own charge is paid in full. Before (money audit, 2026-12-13) "paid" was
// guessed from balances, newest first; now it is exact and the same everywhere.
const hasTable = name => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
let allocStmts = null;
function allocStatements() {
  return allocStmts ??= {
    // run_date: a run charge's run day (lib/money-allocate.js: money sent before it doesn't pay it).
    rows: db.prepare(`SELECT t.id, t.type, t.amount, t.date, t.created_at, t.category, t.season, t.target, t.reference_no,
        CASE WHEN t.type = 'charge' THEN g.date END AS run_date
      FROM transaction_ledger t LEFT JOIN papawis_games g ON g.id = t.reference_no AND t.reference_no != ''
      WHERE t.player_id = ? AND t.status = 'confirmed'`),
    clear: db.prepare('DELETE FROM ledger_allocations WHERE player_id = ?'),
    add: db.prepare('INSERT INTO ledger_allocations (payment_id, charge_id, player_id, amount) VALUES (?, ?, ?, ?)'),
    covered: db.prepare('SELECT charge_id, SUM(amount) AS n FROM ledger_allocations WHERE player_id = ? GROUP BY charge_id'),
    slots: db.prepare(`
      SELECT s.id, s.game_id, s.guest_name, s.paid_at, s.paid_tx_id, s.signed_up_at
      FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
      WHERE s.player_id = ? AND g.status = 'completed' AND (s.status = 'confirmed' OR s.late_outcome = 'charged')`),
    runCharges: db.prepare(`SELECT id, reference_no AS game_id FROM transaction_ledger
      WHERE player_id = ? AND type = 'charge' AND status = 'confirmed' AND reference_no != '' ORDER BY created_at, id`),
  };
}
function usedVoucherSlots(playerId) {
  return hasTable('raffle_vouchers')
    ? new Set(db.prepare("SELECT signup_id FROM raffle_vouchers WHERE player_id = ? AND status = 'used' AND signup_id != ''").all(playerId).map(r => r.signup_id))
    : new Set();
}
// Run slot → its charge: on each closed-out run, the player's live charges for it (oldest first)
// pair with their slots, their own before their guests'. A slot with no charge left owes nothing.
export function papawisSlotCharges(playerId) {
  const st = allocStatements();
  const used = usedVoucherSlots(playerId);
  const slots = st.slots.all(playerId).filter(s => !used.has(s.id));
  const charges = {};
  for (const c of st.runCharges.all(playerId)) (charges[c.game_id] ??= []).push(c.id);
  const byGame = {};
  for (const s of slots) (byGame[s.game_id] ??= []).push(s);
  const map = new Map();
  for (const [gameId, list] of Object.entries(byGame)) {
    list.sort((a, b) => (a.guest_name ? 1 : 0) - (b.guest_name ? 1 : 0) || (a.signed_up_at || 0) - (b.signed_up_at || 0));
    list.forEach((s, i) => map.set(s.id, { slot: s, chargeId: (charges[gameId] || [])[i] || '' }));
  }
  return map;
}
// The allocation's inputs for one player (charges, payments with their aims), read only: the
// "Confirming pays" preview (lib/money-view.js previewPayment) runs allocate() on them too.
export function allocationInputs(playerId) {
  const st = allocStatements();
  const rows = st.rows.all(playerId);
  const aimed = {};
  const aim = (txId, chargeId) => { if (txId && chargeId) (aimed[txId] ??= new Set()).add(chargeId); };
  for (const { slot, chargeId } of papawisSlotCharges(playerId).values()) aim(slot.paid_tx_id, chargeId);
  if (hasTable('fine_cases')) {
    for (const k of db.prepare("SELECT transaction_id, paid_tx_id FROM fine_cases WHERE player_id = ? AND paid_tx_id != '' AND transaction_id != ''").all(playerId)) aim(k.paid_tx_id, k.transaction_id);
  }
  const charges = rows.filter(r => r.type === 'charge');
  const payments = rows.filter(r => r.type === 'payment').map(p => ({
    ...p, target: [...String(p.target || '').split(',').map(s => s.trim()).filter(Boolean), ...(aimed[p.id] || [])],
  }));
  return { charges, payments };
}
// One player's allocation, rebuilt from scratch. A payment's aim: its own target ids, plus the run
// slot or fine an admin marked paid with it (paid_tx_id), so Record payment / Mark paid still pay
// exactly that slot or fine.
export function reallocatePlayer(playerId) {
  if (!playerId) return;
  const st = allocStatements();
  const { charges, payments } = allocationInputs(playerId);
  const { allocations } = allocate(charges, payments);
  db.transaction(() => {
    st.clear.run(playerId);
    for (const a of allocations) st.add.run(a.payment_id, a.charge_id, playerId, a.amount);
  })();
}
// Pesos paid toward each of a player's charges (charge id → pesos), from the stored allocation.
export function chargeCoverage(playerId) {
  return new Map(allocStatements().covered.all(playerId).map(r => [r.charge_id, r.n]));
}
// A charge is paid when what was applied to it reaches its amount (to the centavo).
const isCovered = (cov, id, amount) => Math.round((cov.get(id) || 0) * 100) >= Math.round((Number(amount) || 0) * 100);

// A run's paid follows its charge. A slot with no live charge (voided, never made) owes nothing and
// counts as paid; free-run voucher slots are left alone. Unpaid keeps paid_tx_id: an admin's Mark
// paid stays the slot's aim even while the payment is short.
export function settlePapawisSlots(playerId) {
  if (!playerId) return;
  const map = papawisSlotCharges(playerId);
  if (!map.size) return;
  const amounts = Object.fromEntries(db.prepare("SELECT id, amount FROM transaction_ledger WHERE player_id = ? AND type = 'charge' AND status = 'confirmed'").all(playerId).map(r => [r.id, r.amount]));
  const cov = chargeCoverage(playerId);
  const now = Date.now();
  const paid = db.prepare('UPDATE papawis_signups SET paid_at = ? WHERE id = ? AND paid_at IS NULL');
  const unpaid = db.prepare('UPDATE papawis_signups SET paid_at = NULL WHERE id = ?');
  db.transaction(() => {
    for (const { slot, chargeId } of map.values()) {
      const isPaid = !chargeId || isCovered(cov, chargeId, amounts[chargeId]);
      if (isPaid) { if (!slot.paid_at) paid.run(now, slot.id); }
      else if (slot.paid_at) unpaid.run(slot.id);
    }
  })();
}
// Every player with a charged slot on a closed-out run (the one-off settle at deploy).
export function settleAllPapawisSlots() {
  const ids = db.prepare(`SELECT DISTINCT s.player_id FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE g.status = 'completed' AND (s.status = 'confirmed' OR s.late_outcome = 'charged')`).all().map(r => r.player_id);
  for (const id of ids) { reallocatePlayer(id); settlePapawisSlots(id); }
  return ids.length;
}

// A fine is paid when its charge is (paying it through Settle balance and having it confirmed lifts
// a fine ban: conduct rule "it lifts the moment we confirm the payment").
export function settleFines(playerId) {
  if (!playerId || !hasTable('fine_cases')) return;
  const fines = db.prepare(`
    SELECT k.id, k.paid_at, c.id AS charge_id, c.amount
    FROM fine_cases k JOIN transaction_ledger c ON c.id = k.transaction_id AND c.type = 'charge' AND c.status = 'confirmed'
    WHERE k.player_id = ? AND k.status = 'approved' AND k.kind = 'fine'`).all(playerId);
  if (!fines.length) return;
  const cov = chargeCoverage(playerId);
  const now = Date.now();
  const paid = db.prepare('UPDATE fine_cases SET paid_at = ? WHERE id = ? AND paid_at IS NULL');
  const unpaid = db.prepare('UPDATE fine_cases SET paid_at = NULL WHERE id = ?');
  db.transaction(() => {
    for (const k of fines) {
      if (isCovered(cov, k.charge_id, k.amount)) { if (!k.paid_at) paid.run(now, k.id); }
      else if (k.paid_at) unpaid.run(k.id);
    }
  })();
}

// Anything else that wants to react when a player's money changes (lib/conduct.js lifts a fine
// ban at once instead of waiting for the hourly sweep). Registered at startup.
const moneyHooks = [];
export function onPlayerMoneyChange(fn) { moneyHooks.push(fn); }
// The one entry point after any change to a player's confirmed money: allocation, runs, fines, hooks.
export function settlePlayerMoney(playerId) {
  if (!playerId) return;
  reallocatePlayer(playerId);
  settlePapawisSlots(playerId);
  settleFines(playerId);
  for (const fn of moneyHooks) { try { fn(playerId); } catch (e) { console.error('[money hook]', e.message); } }
}
// Every player with a charged fine (the one-off settle at deploy, scripts/money-check.js). No hooks:
// a fine ban lifts at the server's next hourly sweep.
export function settleAllFines() {
  if (!hasTable('fine_cases')) return 0;
  const ids = db.prepare("SELECT DISTINCT player_id FROM fine_cases WHERE status = 'approved' AND kind = 'fine' AND transaction_id != ''").all().map(r => r.player_id);
  for (const id of ids) { reallocatePlayer(id); settleFines(id); }
  return ids.length;
}
// Everyone with ledger rows: allocations, then runs and fines (startup and money-check.js).
export function reallocateAll() {
  const ids = db.prepare('SELECT DISTINCT player_id FROM transaction_ledger').all().map(r => r.player_id);
  for (const id of ids) { reallocatePlayer(id); settlePapawisSlots(id); settleFines(id); }
  return ids.length;
}

export function getAllTransactions()                    { return stmtAllTx.all(); }
export function getPendingTransactions()               { return stmtPendingTx.all(); }
// No season given: all time (Finance's All time view).
export function getCategoryTotals(season)              { return season ? stmtCategoryTotals.all(season) : stmtCategoryTotalsAll.all(); }
// All-time, like every balance: a season filter dropped unseasoned payments (see /admin/finance).
export function getTeamTotals()                        { return stmtTeamTotals.all(); }
export function getRecentTransactions()                { return stmtRecentTx.all(); }
export function getAllTransactionsBySeason(season)      { return stmtAllTxBySeason.all(season); }
export function getPlayerTransactions(playerId)        { return stmtTxByPlayer.all(playerId); }
export function getPlayerTransactionsBySeason(playerId, season) { return stmtTxByPlayerSeason.all(playerId, season); }
export function getSeasonBalances(season)              { return stmtSeasonBalances.all(season); }
export function getSeasonSummary(season)               { return stmtSeasonSummary.get(season) ?? {}; }
export function getAllBalances()                        { return stmtAllBalances.all(); }
export function getPlayerBalanceRow(playerId)           { return stmtPlayerBalance.get(playerId) ?? null; }
// Balance reminders sent from the ledger (email_log kind 'balance_reminder', or
// 'balance_warning' when it carried the suspension warning; ref = player id):
// player id → { at: newest send of either, warnedAt: newest warning }. Prepared on first
// use: email_log is created further down.
let stmtLastBalanceReminders = null;
export function getLastBalanceReminders() {
  stmtLastBalanceReminders ??= db.prepare(`
    SELECT ref_id AS player_id, MAX(sent_at) AS at, MAX(CASE WHEN kind = 'balance_warning' THEN sent_at END) AS warned_at
    FROM email_log WHERE kind IN ('balance_reminder', 'balance_warning') GROUP BY ref_id
  `);
  return Object.fromEntries(stmtLastBalanceReminders.all().map(r => [r.player_id, { at: r.at, warnedAt: r.warned_at || 0 }]));
}
// The same for one player, or null if they've never been reminded.
let stmtLastBalanceReminderFor = null;
export function getLastBalanceReminderFor(playerId) {
  stmtLastBalanceReminderFor ??= db.prepare(`
    SELECT MAX(sent_at) AS at, MAX(CASE WHEN kind = 'balance_warning' THEN sent_at END) AS warned_at
    FROM email_log WHERE kind IN ('balance_reminder', 'balance_warning') AND ref_id = ?
  `);
  const r = stmtLastBalanceReminderFor.get(playerId);
  return r?.at ? { at: r.at, warnedAt: r.warned_at || 0 } : null;
}
// Most recent transaction date per player, across every season and status — like balance,
// this is deliberately never season-scoped: "last activity" is meant to distinguish a
// stale debt from a fresh one, and a season filter would hide more-recent activity that
// happened to land outside whatever season is currently selected.
const stmtLastTxDatePerPlayer = db.prepare(`
  SELECT player_id, MAX(date) AS last_date FROM transaction_ledger GROUP BY player_id
`);
export function getLastTransactionDates() {
  return Object.fromEntries(stmtLastTxDatePerPlayer.all().map(r => [r.player_id, r.last_date]));
}
export function getAllSummary()                         { return stmtAllSummary.get() ?? {}; }
export function getSeasonFeePaid(season)               { return stmtSeasonFeePaid.get({ season: String(season) })?.total ?? 0; }
// player id → season fee paid for a season (the same rule).
export function getSeasonFeePaidByPlayer(season) {
  return Object.fromEntries(stmtSeasonFeePaidBy.all({ season: String(season) }).map(r => [r.player_id, r.total]));
}
// Newest first, numerically ("10" after "9", not before it as the text sort had it).
export function getLedgerSeasons() {
  return stmtAllSeasons.all().map(r => r.season)
    .sort((a, b) => (Number(b) || 0) - (Number(a) || 0) || String(b).localeCompare(String(a)));
}
export function getSeasonQuota(season)                 { return stmtGetQuota.get(season)?.amount ?? 0; }
export function setSeasonQuota(season, amount)         { stmtSetQuota.run(season, amount, Date.now()); }
// Papawis money always belongs to a season (lib/papawis-season.js): the one on the run's date when
// the row is linked to a run (reference_no), else the row's own. A season picked by hand stays.
function papawisSeasonFor({ date, reference_no }) {
  const run = reference_no ? db.prepare('SELECT date FROM papawis_games WHERE id = ?').get(reference_no) : null;
  const starts = db.prepare("SELECT season, MIN(date) AS start FROM games WHERE season IS NOT NULL AND date != '' GROUP BY season").all();
  return seasonOnDate(run?.date || date || manilaTodayStr(), starts);
}
const tagPapawisSeason = id => {
  const tx = db.prepare('SELECT date, reference_no, season, category FROM transaction_ledger WHERE id = ?').get(id);
  if (tx && !tx.season && isPapawisCategory(tx.category)) db.prepare('UPDATE transaction_ledger SET season = ? WHERE id = ?').run(papawisSeasonFor(tx), id);
};
export function recordTransaction(data) {
  recordTxTransaction(!data.season && isPapawisCategory(data.category) ? { ...data, season: papawisSeasonFor(data) } : data);
  if (data.target) db.prepare('UPDATE transaction_ledger SET target = ? WHERE id = ?').run(String(data.target), data.id);
  if (data.status === 'confirmed') settlePlayerMoney(data.player_id);
}
// Every change to a player's confirmed money re-settles their runs and fines (settlePlayerMoney).
const settleAfter = (id, ok) => { if (ok) settlePlayerMoney(stmtTxById.get(id)?.player_id); return ok; };
// A voided payment no longer pays a fine either (the fine's own Mark paid is undone the same way).
const unpayFines = (id, ok) => {
  if (ok && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fine_cases'").get()) {
    db.prepare("UPDATE fine_cases SET paid_at = NULL, paid_tx_id = '' WHERE paid_tx_id = ?").run(id);
  }
  return ok;
};
// reason / by are kept on the row (shown in the ledger); routes require a reason for a confirmed payment.
export function voidTransaction(id, { reason = '', by = '' } = {}) {
  const ok = voidTxTransaction(id);
  if (ok) db.prepare('UPDATE transaction_ledger SET void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?').run(String(reason).slice(0, 300), String(by).slice(0, 120), Date.now(), id);
  return settleAfter(id, unpayFines(id, ok));
}
export function confirmTransaction(id)                 { return settleAfter(id, confirmTxTransaction(id)); }
// The amount on a payment still waiting (2026-12-21): the admin fixes it at confirm when the
// player typed one amount and sent another. Pending rows count toward nothing yet, so only the
// row changes; the amount they sent in is kept in its notes.
export function setPendingTransactionAmount(id, amount) {
  const tx = stmtTxById.get(id);
  if (!tx || tx.status !== 'pending') return false;
  const note = `Sent in as ₱${Number(tx.amount).toLocaleString('en-PH', { maximumFractionDigits: 2 })}, fixed at confirm.`;
  return db.prepare(`UPDATE transaction_ledger SET amount = ?, notes = ? WHERE id = ? AND status = 'pending'`)
    .run(amount, [String(tx.notes || '').trim(), note].filter(Boolean).join(' '), id).changes > 0;
}
export function getTransactionById(id)                 { return stmtTxById.get(id); }

export function deleteTransaction(id) {
  const tx = stmtTxById.get(id);
  if (!tx) return false;
  db.transaction(() => {
    if (tx.status === 'confirmed') {
      const now = Date.now();
      const balanceDelta     = tx.type === 'payment' ?  tx.amount : -tx.amount;
      const paidDelta        = tx.type === 'payment' ? -tx.amount : 0;
      const outstandingDelta = tx.type === 'charge'  ? -tx.amount : 0;
      stmtUpdateFinancials.run(balanceDelta, paidDelta, outstandingDelta, now, tx.player_id);
    }
    stmtDeleteTx.run(id);
  })();
  settlePlayerMoney(tx.player_id);
  return true;
}

// ── Basketball data tables (migrated from wknd-stats.db) ─────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS seasons (
    id         TEXT PRIMARY KEY,
    number     INTEGER NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    year       INTEGER NOT NULL DEFAULT 0,
    status     TEXT NOT NULL DEFAULT 'active',
    start_date TEXT NOT NULL DEFAULT '',
    end_date   TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS teams (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id          TEXT PRIMARY KEY,
    team_id     TEXT NOT NULL DEFAULT '',
    first_name  TEXT NOT NULL DEFAULT '',
    last_name   TEXT NOT NULL DEFAULT '',
    name        TEXT GENERATED ALWAYS AS (last_name || ', ' || first_name) STORED,
    number      TEXT NOT NULL DEFAULT '',
    positions   TEXT NOT NULL DEFAULT '[]',
    picture_url TEXT NOT NULL DEFAULT '',
    birthday    TEXT NOT NULL DEFAULT '',
    writeup     TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'active',
    sort_order  INTEGER NOT NULL DEFAULT 0
  )
`);

{
  const _plCols = db.prepare("PRAGMA table_info(players)").all().map(c => c.name);
  if (!_plCols.includes('user_id')) db.exec(`ALTER TABLE players ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`);
  // Compressed pre-crop source photo, kept so re-crops (main avatar or award graphics)
  // aren't boxed in by the already-cropped 400x400 picture_url. See compressSourceImage() in server.js.
  if (!_plCols.includes('photo_original')) db.exec(`ALTER TABLE players ADD COLUMN photo_original TEXT NOT NULL DEFAULT ''`);
  // When the profile photo last changed, and how: 'self', 'facebook' or 'admin:<name>'
  // (Paolo, 2026-11-01, for Admin → Players → Recent uploads; nothing was recorded before).
  if (!_plCols.includes('photo_updated_at')) db.exec('ALTER TABLE players ADD COLUMN photo_updated_at INTEGER');
  if (!_plCols.includes('photo_updated_by')) db.exec(`ALTER TABLE players ADD COLUMN photo_updated_by TEXT NOT NULL DEFAULT ''`);
  // Persistent masked identity for peer ratings (see peer_ratings below) — assigned once,
  // lazily, the first time this player submits an anonymous rating, and reused for every
  // anonymous rating they submit after that (never regenerated).
  if (!_plCols.includes('anon_alias')) db.exec(`ALTER TABLE players ADD COLUMN anon_alias TEXT NOT NULL DEFAULT ''`);
  // Manual-only for now (v1): admin puts a player on the Papawis probation list (new
  // account with no clean papawis history, or a repeat late-payer) and takes them off —
  // no auto-detection yet. While set, joining papawis lands the player in a held 'pending'
  // signup state instead of the normal confirmed/waitlist flow — see joinPapawisGame().
  if (!_plCols.includes('papawis_probation')) db.exec(`ALTER TABLE players ADD COLUMN papawis_probation INTEGER NOT NULL DEFAULT 0`);
  if (!_plCols.includes('papawis_probation_note')) db.exec(`ALTER TABLE players ADD COLUMN papawis_probation_note TEXT NOT NULL DEFAULT ''`);
  // Scorer (2026-10-26): can score any league game that has scoring on, without being picked
  // for it. Not an admin: no review, no admin pages.
  if (!_plCols.includes('is_scorer')) db.exec(`ALTER TABLE players ADD COLUMN is_scorer INTEGER NOT NULL DEFAULT 0`);
  // Stats approver (2026-11-10, Paolo): a games admin who can make a game's stats official,
  // reopen them for review and replace a box score with a re-track. The super admin always can.
  if (!_plCols.includes('is_stats_approver')) db.exec(`ALTER TABLE players ADD COLUMN is_stats_approver INTEGER NOT NULL DEFAULT 0`);
  // Papawis scorer (2026-10-30, Paolo: "separate papawis scorers from game scorers"): can score
  // any Papawis run. Its own switch: a game scorer isn't one unless switched on here too.
  if (!_plCols.includes('is_pw_scorer')) db.exec(`ALTER TABLE players ADD COLUMN is_pw_scorer INTEGER NOT NULL DEFAULT 0`);
  // Premium share cards while owing (2026-10-27): a super admin lets this player use the
  // premium templates without the lock even with a balance (server.js shareCardsLocked).
  if (!_plCols.includes('premium_cards_pass')) db.exec(`ALTER TABLE players ADD COLUMN premium_cards_pass INTEGER NOT NULL DEFAULT 0`);
  // Analytics off (2026-10-27): the player turned GA off in the app's Settings. No GA in the
  // app for them and no player ID on the site (server.js gaPlayerId).
  if (!_plCols.includes('analytics_off')) db.exec(`ALTER TABLE players ADD COLUMN analytics_off INTEGER NOT NULL DEFAULT 0`);
  // Spotter (2026-11-10): the scorer's own pick of follow-up questions, as JSON
  // { full: [kind], basic: [kind], at }. Follows them to any phone (public/scorer.js spot).
  if (!_plCols.includes('scorer_spot')) db.exec(`ALTER TABLE players ADD COLUMN scorer_spot TEXT NOT NULL DEFAULT ''`);
  // Banned: set by hand (ledger drawer, admin player page) or by the balance sweep
  // (lib/balance-reminders.js runBanSweep). Set = the banned profile look + BANNED pill, no
  // Papawis or season sign-ups. ban_reason is admin-only, never shown publicly.
  // ban_kind 'balance' = lifts on its own once their balance is settled; 'other' = only an
  // admin lifts it. ban_lifted_at = when an admin last lifted one by hand: the sweep leaves
  // that player alone for a while after.
  if (!_plCols.includes('banned_at')) db.exec(`ALTER TABLE players ADD COLUMN banned_at INTEGER`);
  if (!_plCols.includes('ban_reason')) db.exec(`ALTER TABLE players ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ''`);
  if (!_plCols.includes('ban_kind')) db.exec(`ALTER TABLE players ADD COLUMN ban_kind TEXT NOT NULL DEFAULT ''`);
  if (!_plCols.includes('ban_lifted_at')) db.exec(`ALTER TABLE players ADD COLUMN ban_lifted_at INTEGER`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS player_details (
    player_id        TEXT PRIMARY KEY,
    height            TEXT NOT NULL DEFAULT '',
    weight            TEXT NOT NULL DEFAULT '',
    hometown          TEXT NOT NULL DEFAULT '',
    school            TEXT NOT NULL DEFAULT '',
    nickname          TEXT NOT NULL DEFAULT '',
    wingspan          TEXT NOT NULL DEFAULT '',
    dominant_hand     TEXT NOT NULL DEFAULT '',
    years_playing     TEXT NOT NULL DEFAULT '',
    social_instagram  TEXT NOT NULL DEFAULT '',
    social_twitter    TEXT NOT NULL DEFAULT ''
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS player_positions (
    player_id  TEXT NOT NULL,
    position   TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (player_id, position)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS game_dnp (
    game_id   TEXT NOT NULL,
    player_id TEXT NOT NULL,
    PRIMARY KEY (game_id, player_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS player_totals (
    player_id    TEXT NOT NULL,
    season       INTEGER NOT NULL DEFAULT 3,
    games_played INTEGER NOT NULL DEFAULT 0,
    pts          INTEGER NOT NULL DEFAULT 0,
    ast          INTEGER NOT NULL DEFAULT 0,
    reb          INTEGER NOT NULL DEFAULT 0,
    stl          INTEGER NOT NULL DEFAULT 0,
    blk          INTEGER NOT NULL DEFAULT 0,
    turnover     INTEGER NOT NULL DEFAULT 0,
    pf           INTEGER NOT NULL DEFAULT 0,
    fg2m         INTEGER NOT NULL DEFAULT 0,
    fg3m         INTEGER NOT NULL DEFAULT 0,
    fg2m_miss    INTEGER NOT NULL DEFAULT 0,
    fg3m_miss    INTEGER NOT NULL DEFAULT 0,
    fg4m         INTEGER NOT NULL DEFAULT 0,
    fg4m_miss    INTEGER NOT NULL DEFAULT 0,
    ftm          INTEGER NOT NULL DEFAULT 0,
    ft_miss      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (player_id, season)
  )
`);
{
  const _totalsCols = db.prepare("PRAGMA table_info(player_totals)").all().map(c => c.name);
  if (!_totalsCols.includes('fg4m')) db.exec(`ALTER TABLE player_totals ADD COLUMN fg4m INTEGER NOT NULL DEFAULT 0`);
  if (!_totalsCols.includes('fg4m_miss')) db.exec(`ALTER TABLE player_totals ADD COLUMN fg4m_miss INTEGER NOT NULL DEFAULT 0`);
}

// One row per player — always the *current* generated analysis, overwritten on
// regeneration (not a history log). stat_snapshot is compared against the player's
// live career totals to decide whether a regeneration is warranted.
db.exec(`
  CREATE TABLE IF NOT EXISTS ai_player_analysis (
    player_id     TEXT PRIMARY KEY,
    generated_at  INTEGER NOT NULL,
    model         TEXT NOT NULL DEFAULT '',
    provider      TEXT NOT NULL DEFAULT '',
    stat_snapshot TEXT NOT NULL DEFAULT '{}',
    analysis      TEXT NOT NULL DEFAULT '',
    focus_tag     TEXT NOT NULL DEFAULT ''
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS player_ratings (
    player_id       TEXT NOT NULL,
    season          TEXT NOT NULL,
    scoring         INTEGER,
    shooting        INTEGER,
    rebounding      INTEGER,
    playmaking      INTEGER,
    defense         INTEGER,
    iq              INTEGER,
    athleticism     INTEGER,
    overall         INTEGER,
    scoring_ovr     INTEGER,
    shooting_ovr    INTEGER,
    rebounding_ovr  INTEGER,
    playmaking_ovr  INTEGER,
    defense_ovr     INTEGER,
    iq_ovr          INTEGER,
    athleticism_ovr INTEGER,
    overall_ovr     INTEGER,
    locked          INTEGER NOT NULL DEFAULT 0,
    computed_at     INTEGER,
    updated_at      INTEGER,
    PRIMARY KEY (player_id, season)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS games (
    id                    TEXT PRIMARY KEY,
    season                INTEGER NOT NULL DEFAULT 3,
    date                  TEXT NOT NULL DEFAULT '',
    game_type             TEXT NOT NULL DEFAULT 'regular',
    playoff_round         TEXT NOT NULL DEFAULT '',
    series_id             TEXT NOT NULL DEFAULT '',
    team_a_id             TEXT NOT NULL DEFAULT '',
    team_b_id             TEXT NOT NULL DEFAULT '',
    team_a_name           TEXT NOT NULL DEFAULT '',
    team_b_name           TEXT NOT NULL DEFAULT '',
    team_a_score          INTEGER NOT NULL DEFAULT 0,
    team_b_score          INTEGER NOT NULL DEFAULT 0,
    team_a_to_team        INTEGER NOT NULL DEFAULT 0,
    team_b_to_team        INTEGER NOT NULL DEFAULT 0,
    scheduled             INTEGER NOT NULL DEFAULT 0,
    under_review          INTEGER NOT NULL DEFAULT 0,
    game_writeup          TEXT NOT NULL DEFAULT '',
    potg_writeup          TEXT NOT NULL DEFAULT '',
    manual_potg_player_id TEXT NOT NULL DEFAULT '',
    youtube_url           TEXT NOT NULL DEFAULT '',
    period_snapshots_json TEXT NOT NULL DEFAULT '[]',
    dnp_players_json      TEXT NOT NULL DEFAULT '[]',
    game_log_json         TEXT NOT NULL DEFAULT '[]',
    social_cover_data_url TEXT NOT NULL DEFAULT '',
    sort_order            INTEGER NOT NULL DEFAULT 0,
    created_at            INTEGER NOT NULL DEFAULT 0,
    status                TEXT NOT NULL DEFAULT 'complete',
    overtime              INTEGER NOT NULL DEFAULT 0
  )
`);

// Migrate pre-status / pre-has_cover games
const _gamesCols = db.prepare('PRAGMA table_info(games)').all().map(c => c.name);
if (!_gamesCols.includes('overtime')) db.exec(`ALTER TABLE games ADD COLUMN overtime INTEGER NOT NULL DEFAULT 0`);
if (!_gamesCols.includes('team_a_to_team')) db.exec(`ALTER TABLE games ADD COLUMN team_a_to_team INTEGER NOT NULL DEFAULT 0`);
if (!_gamesCols.includes('team_b_to_team')) db.exec(`ALTER TABLE games ADD COLUMN team_b_to_team INTEGER NOT NULL DEFAULT 0`);
if (!_gamesCols.includes('status')) {
  db.exec(`ALTER TABLE games ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'`);
  db.exec(`UPDATE games SET status = 'scheduled' WHERE scheduled = 1`);
  // under_review=1 games are drafts (have box scores) — keep status='complete'
  // only existing regular complete games keep default 'complete'
}
// Fix incorrect migration: under_review=1 games should be 'complete', not 'final'
db.exec(`UPDATE games SET status = 'complete' WHERE status = 'final' AND under_review = 1`);
if (!_gamesCols.includes('has_cover')) {
  db.exec(`ALTER TABLE games ADD COLUMN has_cover INTEGER NOT NULL DEFAULT 0`);
  db.exec(`UPDATE games SET has_cover = 1 WHERE LENGTH(social_cover_data_url) > 0`);
}
// Review lock (Paolo, 2026-10-27): a finished game whose box score is settled can't be reviewed
// (no Review card, no re-track, no undoing the box score) until a super admin unlocks it on the
// Scoring tab. Locked when an admin saves the box score or checks a court publish; every game
// already finished when this column came in was locked then.
if (!_gamesCols.includes('review_locked')) {
  db.exec(`ALTER TABLE games ADD COLUMN review_locked INTEGER NOT NULL DEFAULT 0`);
  db.exec(`UPDATE games SET review_locked = 1 WHERE status IN ('complete', 'final') AND COALESCE(team_a_score, 0) + COALESCE(team_b_score, 0) > 0`);
}
// Where the game was played: a papawis_courts id ('' = not on file). The import only
// updates named score columns, so re-importing a game keeps its court.
if (!_gamesCols.includes('court_id')) db.exec(`ALTER TABLE games ADD COLUMN court_id TEXT NOT NULL DEFAULT ''`);
// Co-Player of the Game: an optional second POTG an admin picks from the winning team, with
// its own writeup ('' = none). Read it through server.js potgIdsFor, never directly.
if (!_gamesCols.includes('co_potg_player_id')) db.exec(`ALTER TABLE games ADD COLUMN co_potg_player_id TEXT NOT NULL DEFAULT ''`);
if (!_gamesCols.includes('co_potg_writeup')) db.exec(`ALTER TABLE games ADD COLUMN co_potg_writeup TEXT NOT NULL DEFAULT ''`);
// Tip-off time, 'HH:MM' Manila time ('' = not set yet). Shown wherever an upcoming game's
// date is; format it with gameTipLabel() in views/utils.js.
if (!_gamesCols.includes('tip_time')) db.exec(`ALTER TABLE games ADD COLUMN tip_time TEXT NOT NULL DEFAULT ''`);

db.exec(`
  CREATE TABLE IF NOT EXISTS game_player_stats (
    game_id   TEXT NOT NULL,
    player_id TEXT NOT NULL,
    team_id   TEXT NOT NULL DEFAULT '',
    pts       INTEGER NOT NULL DEFAULT 0,
    ast       INTEGER NOT NULL DEFAULT 0,
    reb       INTEGER NOT NULL DEFAULT 0,
    stl       INTEGER NOT NULL DEFAULT 0,
    blk       INTEGER NOT NULL DEFAULT 0,
    turnover  INTEGER NOT NULL DEFAULT 0,
    pf        INTEGER NOT NULL DEFAULT 0,
    fg2m      INTEGER NOT NULL DEFAULT 0,
    fg3m      INTEGER NOT NULL DEFAULT 0,
    fg2m_miss INTEGER NOT NULL DEFAULT 0,
    fg3m_miss INTEGER NOT NULL DEFAULT 0,
    fg4m      INTEGER NOT NULL DEFAULT 0,
    fg4m_miss INTEGER NOT NULL DEFAULT 0,
    ftm       INTEGER NOT NULL DEFAULT 0,
    ft_miss   INTEGER NOT NULL DEFAULT 0,
    minutes   TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (game_id, player_id)
  )
`);
{
  const _gpsCols = db.prepare("PRAGMA table_info(game_player_stats)").all().map(c => c.name);
  if (!_gpsCols.includes('fg4m')) db.exec(`ALTER TABLE game_player_stats ADD COLUMN fg4m INTEGER NOT NULL DEFAULT 0`);
  if (!_gpsCols.includes('fg4m_miss')) db.exec(`ALTER TABLE game_player_stats ADD COLUMN fg4m_miss INTEGER NOT NULL DEFAULT 0`);
  // Offensive rebounds (part of reb), from the scorer. Stored now, shown on the site next season.
  if (!_gpsCols.includes('oreb')) db.exec(`ALTER TABLE game_player_stats ADD COLUMN oreb INTEGER NOT NULL DEFAULT 0`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS awards (
    id         TEXT PRIMARY KEY,
    season     INTEGER NOT NULL DEFAULT 3,
    award_type TEXT NOT NULL,
    player_id  TEXT NOT NULL DEFAULT '',
    team_id    TEXT NOT NULL DEFAULT '',
    notes      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT 0
  )
`);

// Sparse per-player photo placement (and optional replacement photo) for a specific
// award share graphic. A missing row means "use the default rendering" — see
// buildOgStripPng() in server.js. `slot` supports MVP/DPOY's multi-image cover mode
// (several photos of the *same* confirmed player tiled side by side) — slot 0 is the
// single-hero photo, slots 1+ are only used when that award's column count is >1.
db.exec(`
  CREATE TABLE IF NOT EXISTS award_photo_overrides (
    season     INTEGER NOT NULL,
    award_type TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    slot       INTEGER NOT NULL DEFAULT 0,
    offset_x   REAL NOT NULL DEFAULT 50,
    offset_y   REAL NOT NULL DEFAULT 50,
    zoom       REAL NOT NULL DEFAULT 1,
    photo_url  TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (season, award_type, player_id, slot)
  )
`);
{
  const _apoCols = db.prepare("PRAGMA table_info(award_photo_overrides)").all().map(c => c.name);
  if (!_apoCols.includes('slot')) {
    db.exec(`
      CREATE TABLE award_photo_overrides_new (
        season     INTEGER NOT NULL,
        award_type TEXT NOT NULL,
        player_id  TEXT NOT NULL,
        slot       INTEGER NOT NULL DEFAULT 0,
        offset_x   REAL NOT NULL DEFAULT 50,
        offset_y   REAL NOT NULL DEFAULT 50,
        zoom       REAL NOT NULL DEFAULT 1,
        photo_url  TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (season, award_type, player_id, slot)
      );
      INSERT INTO award_photo_overrides_new (season, award_type, player_id, slot, offset_x, offset_y, zoom, photo_url, updated_at)
        SELECT season, award_type, player_id, 0, offset_x, offset_y, zoom, photo_url, updated_at FROM award_photo_overrides;
      DROP TABLE award_photo_overrides;
      ALTER TABLE award_photo_overrides_new RENAME TO award_photo_overrides;
    `);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id              TEXT PRIMARY KEY,
    title           TEXT NOT NULL DEFAULT '',
    slug            TEXT NOT NULL UNIQUE,
    body_html       TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'draft',
    publish_at      INTEGER,
    ai_generated    INTEGER NOT NULL DEFAULT 0,
    stat_check_json TEXT NOT NULL DEFAULT '',
    created_at      INTEGER NOT NULL DEFAULT 0,
    updated_at      INTEGER NOT NULL DEFAULT 0
  )
`);

const stmtCreatePost = db.prepare(`
  INSERT INTO posts (id, title, slug, body_html, status, publish_at, ai_generated, created_at, updated_at)
  VALUES (@id, @title, @slug, @body_html, @status, @publish_at, @ai_generated, @created_at, @updated_at)
`);
const stmtUpdatePost = db.prepare(`
  UPDATE posts SET title=@title, slug=@slug, body_html=@body_html, status=@status,
    publish_at=@publish_at, stat_check_json=@stat_check_json, updated_at=@updated_at
  WHERE id=@id
`);
const stmtDeletePost      = db.prepare('DELETE FROM posts WHERE id = ?');
const stmtGetPostById     = db.prepare('SELECT * FROM posts WHERE id = ?');
const stmtGetPostBySlug   = db.prepare('SELECT * FROM posts WHERE slug = ?');
const stmtGetPostBySlugExcl = db.prepare('SELECT id FROM posts WHERE slug = ? AND id != ?');
const stmtGetAllPostsAdmin = db.prepare('SELECT * FROM posts ORDER BY created_at DESC');
const stmtGetPublicPosts   = db.prepare(`
  SELECT * FROM posts
  WHERE status = 'published' OR (status = 'scheduled' AND publish_at <= ?)
  ORDER BY COALESCE(publish_at, created_at) DESC
`);

export function createPost({ id, title, slug, body_html = '', status = 'draft', publish_at = null, ai_generated = 0 }) {
  const now = Date.now();
  stmtCreatePost.run({ id, title, slug, body_html, status, publish_at, ai_generated: ai_generated ? 1 : 0, created_at: now, updated_at: now });
}
export function updatePost(id, { title, slug, body_html, status, publish_at = null, stat_check_json = '' }) {
  stmtUpdatePost.run({ id, title, slug, body_html, status, publish_at, stat_check_json, updated_at: Date.now() });
}
export function deletePost(id)               { stmtDeletePost.run(id); }
export function getPostById(id)              { return stmtGetPostById.get(id); }
export function getPostBySlug(slug)          { return stmtGetPostBySlug.get(slug); }
export function isPostSlugTaken(slug, excludeId = '') { return !!stmtGetPostBySlugExcl.get(slug, excludeId); }
export function getAllPostsAdmin()           { return stmtGetAllPostsAdmin.all(); }
export function getPublicPosts()             { return stmtGetPublicPosts.all(Date.now()); }

db.exec(`
  CREATE TABLE IF NOT EXISTS seo_overrides (
    slug        TEXT PRIMARY KEY,
    title       TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    image_url   TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL DEFAULT 0,
    updated_at  INTEGER NOT NULL DEFAULT 0
  )
`);

const stmtGetSeoOverride    = db.prepare('SELECT * FROM seo_overrides WHERE slug = ?');
const stmtGetAllSeoOverrides = db.prepare('SELECT * FROM seo_overrides ORDER BY slug ASC');
const stmtUpsertSeoOverride = db.prepare(`
  INSERT INTO seo_overrides (slug, title, description, image_url, created_at, updated_at)
  VALUES (@slug, @title, @description, @image_url, @created_at, @updated_at)
  ON CONFLICT(slug) DO UPDATE SET title=@title, description=@description, image_url=@image_url, updated_at=@updated_at
`);
const stmtDeleteSeoOverride = db.prepare('DELETE FROM seo_overrides WHERE slug = ?');

export function getSeoOverride(slug)    { return stmtGetSeoOverride.get(slug) || null; }
export function getAllSeoOverrides()    { return stmtGetAllSeoOverrides.all(); }
export function upsertSeoOverride({ slug, title = '', description = '', image_url = '' }) {
  const now = Date.now();
  const existing = stmtGetSeoOverride.get(slug);
  stmtUpsertSeoOverride.run({ slug, title, description, image_url, created_at: existing?.created_at || now, updated_at: now });
}
export function deleteSeoOverride(slug) { stmtDeleteSeoOverride.run(slug); }

// ── Game comments + reactions ───────────────────────────────────────────────────
// One level of replies: parent_id is the top-level comment a reply sits under (a reply to a
// reply goes under the same top-level comment). game_id is a game's id, or `ann:<id>` for an
// app announcement's thread (the app's feed; joins on games simply skip those rows). The same
// goes for game_reactions: `ann:<id>` is a 🔥 on an announcement.
db.exec(`
  CREATE TABLE IF NOT EXISTS game_comments (
    id         TEXT PRIMARY KEY,
    game_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    body       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_game_comments_game ON game_comments(game_id)`);
if (!db.prepare('PRAGMA table_info(game_comments)').all().some(c => c.name === 'parent_id')) {
  db.exec('ALTER TABLE game_comments ADD COLUMN parent_id TEXT');
}
db.exec(`CREATE INDEX IF NOT EXISTS idx_game_comments_parent ON game_comments(parent_id)`);

db.exec(`
  CREATE TABLE IF NOT EXISTS comment_reactions (
    comment_id TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (comment_id, player_id)
  )
`);

const stmtInsertComment = db.prepare(`
  INSERT INTO game_comments (id, game_id, player_id, body, created_at, parent_id) VALUES (?, ?, ?, ?, ?, ?)
`);
const stmtDeleteComment = db.prepare('DELETE FROM game_comments WHERE id = ?');
const stmtDeleteCommentReactions = db.prepare('DELETE FROM comment_reactions WHERE comment_id = ?');
// Reaction count + "did the current viewer react" resolved in one pass per comment via
// a correlated subquery/EXISTS, rather than N+1 queries per comment on render.
const stmtGetGameComments = db.prepare(`
  SELECT c.id, c.game_id, c.player_id, c.body, c.created_at, c.parent_id,
    p.name AS player_name, p.team_id, t.name AS team_name,
    (SELECT COUNT(*) FROM comment_reactions r WHERE r.comment_id = c.id) AS reaction_count
  FROM game_comments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE c.game_id = ?
  ORDER BY c.created_at ASC
`);
const stmtGetCommentById = db.prepare('SELECT * FROM game_comments WHERE id = ?');
// Same joined shape as stmtGetGameComments, single row — used to build the WebSocket
// broadcast payload right after a comment is inserted (a freshly-created comment isn't
// in the game.status='final' snapshot getGameComments would otherwise re-derive).
const stmtGetCommentWithMeta = db.prepare(`
  SELECT c.id, c.game_id, c.player_id, c.body, c.created_at, c.parent_id,
    p.name AS player_name, p.team_id, t.name AS team_name,
    (SELECT COUNT(*) FROM comment_reactions r WHERE r.comment_id = c.id) AS reaction_count
  FROM game_comments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE c.id = ?
`);
const stmtGetReaction = db.prepare('SELECT 1 FROM comment_reactions WHERE comment_id = ? AND player_id = ?');
const stmtInsertReaction = db.prepare('INSERT OR IGNORE INTO comment_reactions (comment_id, player_id, created_at) VALUES (?, ?, ?)');
const stmtDeleteReaction = db.prepare('DELETE FROM comment_reactions WHERE comment_id = ? AND player_id = ?');
const stmtCountReactions = db.prepare('SELECT COUNT(*) AS n FROM comment_reactions WHERE comment_id = ?');

export function getGameComments(gameId) { return stmtGetGameComments.all(gameId); }
export function getCommentById(id)      { return stmtGetCommentById.get(id); }
export function getCommentWithMeta(id)  { return stmtGetCommentWithMeta.get(id); }

export function addGameComment({ gameId, playerId, body, parentId = null }) {
  const id = crypto.randomUUID();
  stmtInsertComment.run(id, gameId, playerId, body, Date.now(), parentId || null);
  return id;
}

// Deleting a comment takes its replies with it. Returns every id removed.
const stmtReplyIds = db.prepare('SELECT id FROM game_comments WHERE parent_id = ?');
export function deleteGameComment(id) {
  const ids = [...stmtReplyIds.all(id).map(r => r.id), id];
  for (const x of ids) { stmtDeleteCommentReactions.run(x); stmtDeleteComment.run(x); }
  return ids;
}
// Who's in a reply thread: the top-level comment's author and everyone who replied under it.
const stmtThreadPlayerIds = db.prepare('SELECT DISTINCT player_id FROM game_comments WHERE id = ? OR parent_id = ?');
export function getThreadPlayerIds(topId) { return stmtThreadPlayerIds.all(topId, topId).map(r => r.player_id); }

// Toggle: reacting again removes the reaction. Returns the fresh count and whether the
// caller is now reacted, so the route can hand both straight back to the client.
export function toggleCommentReaction(commentId, playerId) {
  const already = !!stmtGetReaction.get(commentId, playerId);
  if (already) stmtDeleteReaction.run(commentId, playerId);
  else stmtInsertReaction.run(commentId, playerId, Date.now());
  return { reacted: !already, count: stmtCountReactions.get(commentId).n };
}

// Set of player_ids who reacted to any comment in this list — used to mark "you reacted"
// on initial page render without a per-comment query.
export function getReactedCommentIdsForPlayer(commentIds, playerId) {
  if (!playerId || !commentIds.length) return new Set();
  const placeholders = commentIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT comment_id FROM comment_reactions WHERE player_id = ? AND comment_id IN (${placeholders})`).all(playerId, ...commentIds);
  return new Set(rows.map(r => r.comment_id));
}

// Page-level reaction ("liked the game itself") — separate from comment_reactions
// (which is always tied to one specific comment). Same toggle shape, deliberately kept
// as its own table rather than a polymorphic target_type/target_id design; the two are
// conceptually distinct enough (and each already has its own real query shape) that a
// shared table would just be indirection without saving anything concrete yet.
db.exec(`
  CREATE TABLE IF NOT EXISTS game_reactions (
    game_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id)
  )
`);
const stmtGetGameReaction    = db.prepare('SELECT 1 FROM game_reactions WHERE game_id = ? AND player_id = ?');
const stmtInsertGameReaction = db.prepare('INSERT OR IGNORE INTO game_reactions (game_id, player_id, created_at) VALUES (?, ?, ?)');
const stmtDeleteGameReaction = db.prepare('DELETE FROM game_reactions WHERE game_id = ? AND player_id = ?');
const stmtCountGameReactions = db.prepare('SELECT COUNT(*) AS n FROM game_reactions WHERE game_id = ?');

export function toggleGameReaction(gameId, playerId) {
  const already = !!stmtGetGameReaction.get(gameId, playerId);
  if (already) stmtDeleteGameReaction.run(gameId, playerId);
  else stmtInsertGameReaction.run(gameId, playerId, Date.now());
  return { reacted: !already, count: stmtCountGameReactions.get(gameId).n };
}

// Who reacted to a game, newest first, with their team for the avatar ring.
const stmtGetGameReactors = db.prepare(`
  SELECT r.player_id AS id, p.name, t.name AS team, r.created_at
  FROM game_reactions r JOIN players p ON p.id = r.player_id LEFT JOIN teams t ON t.id = p.team_id
  WHERE r.game_id = ? ORDER BY r.created_at DESC`);
export function getGameReactors(gameId) { return stmtGetGameReactors.all(gameId); }

export function getGameReactionState(gameId, playerId) {
  return {
    count: stmtCountGameReactions.get(gameId).n,
    reacted: playerId ? !!stmtGetGameReaction.get(gameId, playerId) : false,
  };
}

// The newest comment on each game, for the one-line snippet on /games and homepage cards.
export function getLatestCommentsForGames(gameIds) {
  if (!gameIds.length) return {};
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT c.game_id, c.player_id, c.body, c.created_at, p.name AS player_name, t.name AS team_name
    FROM game_comments c
    JOIN players p ON p.id = c.player_id
    LEFT JOIN teams t ON t.id = p.team_id
    WHERE c.game_id IN (${placeholders})
      AND c.created_at = (SELECT MAX(c2.created_at) FROM game_comments c2 WHERE c2.game_id = c.game_id)
  `).all(...gameIds);
  return Object.fromEntries(rows.map(r => [r.game_id, r]));
}

// Everyone who has commented on a game — they hear about new comments in the thread.
const stmtGameCommenterIds = db.prepare('SELECT DISTINCT player_id FROM game_comments WHERE game_id = ?');
export function getGameCommenterIds(gameId) { return stmtGameCommenterIds.all(gameId).map(r => r.player_id); }

// Players (with a login) currently on either team — who hears about pre-game chatter.
const stmtTeamPlayerIdsWithAccounts = db.prepare(`
  SELECT DISTINCT p.id FROM players p JOIN registrations r ON r.player_id = p.id
  WHERE p.team_id IN (?, ?) AND p.status != 'inactive' AND r.status = 'approved' AND r.password_hash != ''
`);
export function getTeamPlayerIdsWithAccounts(teamAId, teamBId) { return stmtTeamPlayerIdsWithAccounts.all(teamAId, teamBId).map(r => r.id); }

// Bulk variants for list pages (e.g. /games) — one query per list instead of N+1 per row.
// Same placeholders-from-array technique as getReactedCommentIdsForPlayer above.
export function getGameCommentCounts(gameIds) {
  if (!gameIds.length) return {};
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT game_id, COUNT(*) AS n FROM game_comments WHERE game_id IN (${placeholders}) GROUP BY game_id`).all(...gameIds);
  return Object.fromEntries(rows.map(r => [r.game_id, r.n]));
}

export function getGameReactionCounts(gameIds) {
  if (!gameIds.length) return {};
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT game_id, COUNT(*) AS n FROM game_reactions WHERE game_id IN (${placeholders}) GROUP BY game_id`).all(...gameIds);
  return Object.fromEntries(rows.map(r => [r.game_id, r.n]));
}

export function getReactedGameIdsForPlayer(gameIds, playerId) {
  if (!playerId || !gameIds.length) return new Set();
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT game_id FROM game_reactions WHERE player_id = ? AND game_id IN (${placeholders})`).all(playerId, ...gameIds);
  return new Set(rows.map(r => r.game_id));
}

// ── The scorer (replaces the wknd-stats file import; public/score-engine.js) ───────────
// score_games: one row per league game being scored. status: setup → live → review → published.
//   settings_json: { rules overrides, dnp: [playerId], official: { a, b } }.
// score_scorers: who may score that game (admins pick; admins can always score).
// score_events: every play, never edited. id is made on the phone, so a play sent twice is
//   stored once. pos orders them (inserts land between two plays). pass: 'live' now, 'video'
//   for the home re-track later. payload_json: the play's own fields (see the engine).
db.exec(`
  CREATE TABLE IF NOT EXISTS score_games (
    game_id       TEXT PRIMARY KEY,
    status        TEXT NOT NULL DEFAULT 'setup',
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    published_at  INTEGER
  );
  CREATE TABLE IF NOT EXISTS score_scorers (
    game_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    lane       TEXT NOT NULL DEFAULT 'both',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id)
  );
  CREATE TABLE IF NOT EXISTS score_events (
    id           TEXT PRIMARY KEY,
    game_id      TEXT NOT NULL,
    pass         TEXT NOT NULL DEFAULT 'live',
    pos          REAL NOT NULL,
    type         TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    author_id    TEXT,
    device_id    TEXT,
    created_at   INTEGER NOT NULL,
    received_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_score_events_game ON score_events (game_id, pass, received_at);
`);
const stmtGetScoreGame = db.prepare('SELECT * FROM score_games WHERE game_id = ?');
const stmtInsertScoreGame = db.prepare(`INSERT OR IGNORE INTO score_games (game_id, status, settings_json, created_at, updated_at) VALUES (?, 'setup', '{}', ?, ?)`);
const stmtSetScoreGame = db.prepare('UPDATE score_games SET status = ?, settings_json = ?, updated_at = ?, published_at = ? WHERE game_id = ?');
const stmtGetScorers = db.prepare('SELECT player_id, lane FROM score_scorers WHERE game_id = ? ORDER BY created_at');
const stmtDeleteScorers = db.prepare('DELETE FROM score_scorers WHERE game_id = ?');
const stmtAddScorer = db.prepare('INSERT OR IGNORE INTO score_scorers (game_id, player_id, lane, created_at) VALUES (?, ?, ?, ?)');
const stmtScorerGames = db.prepare(`SELECT s.game_id FROM score_scorers s JOIN score_games g ON g.game_id = s.game_id WHERE s.player_id = ? AND g.status != 'published'`);
const stmtInsertScoreEvent = db.prepare(`INSERT OR IGNORE INTO score_events (id, game_id, pass, pos, type, payload_json, author_id, device_id, created_at, received_at) VALUES (@id, @game_id, @pass, @pos, @type, @payload_json, @author_id, @device_id, @created_at, @received_at)`);
const stmtGetScoreEvents = db.prepare('SELECT * FROM score_events WHERE game_id = ? AND pass = ? ORDER BY pos, received_at');

const parseScoreGame = row => (row ? { ...row, settings: (() => { try { return JSON.parse(row.settings_json || '{}'); } catch { return {}; } })() } : null);
export function getScoreGame(gameId) { return parseScoreGame(stmtGetScoreGame.get(gameId)); }
// Creates the row if needed, then applies the changes ({ status, settings, published_at }).
export function saveScoreGame(gameId, { status, settings, publishedAt } = {}) {
  const now = Date.now();
  stmtInsertScoreGame.run(gameId, now, now);
  const cur = getScoreGame(gameId);
  stmtSetScoreGame.run(status ?? cur.status, JSON.stringify(settings ?? cur.settings), now, publishedAt === undefined ? cur.published_at : publishedAt, gameId);
  return getScoreGame(gameId);
}
export function getScorers(gameId) { return stmtGetScorers.all(gameId); }
export const setScorers = db.transaction((gameId, playerIds) => {
  stmtDeleteScorers.run(gameId);
  const now = Date.now();
  playerIds.forEach((pid, i) => stmtAddScorer.run(gameId, pid, 'both', now + i));
});
export function getScorerGameIds(playerId) { return playerId ? stmtScorerGames.all(playerId).map(r => r.game_id) : []; }
// Stores a batch of plays; ones already stored (same id) are skipped. Returns how many were new.
export const addScoreEvents = db.transaction((gameId, events, { pass = 'live', authorId = null, deviceId = null } = {}) => {
  const now = Date.now();
  let added = 0;
  for (const e of events) {
    const { id, pos, type, ...rest } = e;
    added += stmtInsertScoreEvent.run({ id: String(id), game_id: gameId, pass, pos: Number(pos), type: String(type), payload_json: JSON.stringify(rest), author_id: authorId, device_id: deviceId, created_at: Number(e.at) || now, received_at: now }).changes;
  }
  return added;
});
// The plays in engine shape ({ id, pos, type, ...payload }), in order.
export function getScoreEvents(gameId, pass = 'live') {
  return stmtGetScoreEvents.all(gameId, pass).map(r => ({ ...JSON.parse(r.payload_json), id: r.id, pos: r.pos, type: r.type, author: r.author_id, device: r.device_id }));
}
// ── Papawis scoring (2026-10-30, mockup claude.ai/artifact/QyYMf51jSBCFrSK3ddi1ss) ──
// A run is one scoring session (score_games 'pw_<runId>'); its games are numbered inside it
// (each play carries `game`, each game starts with a `setup` play). Finishing the run saves
// the kept games here: one row per run (the games' results, the Player of the Day) and one
// line per player per game. player_key is the player's id, or 'g<signupId>' for a guest.
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_scored (
    run_id       TEXT PRIMARY KEY,
    potd_key     TEXT,
    games_json   TEXT NOT NULL DEFAULT '[]',
    finished_by  TEXT,
    finished_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS papawis_stat_lines (
    run_id     TEXT NOT NULL,
    game_n     INTEGER NOT NULL,
    player_key TEXT NOT NULL,
    player_id  TEXT,
    guest_name TEXT,
    side       TEXT NOT NULL,
    level      TEXT NOT NULL DEFAULT 'basic',
    pts INTEGER NOT NULL DEFAULT 0, reb INTEGER NOT NULL DEFAULT 0, ast INTEGER NOT NULL DEFAULT 0,
    stl INTEGER NOT NULL DEFAULT 0, blk INTEGER NOT NULL DEFAULT 0, turnover INTEGER NOT NULL DEFAULT 0, pf INTEGER NOT NULL DEFAULT 0,
    fg2m INTEGER NOT NULL DEFAULT 0, fg2m_miss INTEGER NOT NULL DEFAULT 0, fg3m INTEGER NOT NULL DEFAULT 0, fg3m_miss INTEGER NOT NULL DEFAULT 0,
    fg4m INTEGER NOT NULL DEFAULT 0, fg4m_miss INTEGER NOT NULL DEFAULT 0, ftm INTEGER NOT NULL DEFAULT 0, ft_miss INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (run_id, game_n, player_key)
  );
  CREATE INDEX IF NOT EXISTS idx_papawis_stat_lines_player ON papawis_stat_lines (player_id);
`);
const PW_LINE_KEYS = ['pts', 'reb', 'ast', 'stl', 'blk', 'turnover', 'pf', 'fg2m', 'fg2m_miss', 'fg3m', 'fg3m_miss', 'fg4m', 'fg4m_miss', 'ftm', 'ft_miss'];
export function getPapawisScored(runId) {
  const r = db.prepare('SELECT * FROM papawis_scored WHERE run_id = ?').get(runId);
  return r ? { ...r, games: (() => { try { return JSON.parse(r.games_json || '[]'); } catch { return []; } })() } : null;
}
// Every scored run and when it was finished (the app feed's results cards).
export function getPapawisScoredList() { return db.prepare('SELECT run_id, finished_at FROM papawis_scored').all(); }
// A no-show's or DNP's line (the scorer had them on court, often all zeros) is left out of
// every read: the run's box score and cards, careers, averages (Paolo, 2026-10-31). The line
// stays stored, so clearing the mark brings it back.
const PW_LINE_NOT_MARKED = `NOT EXISTS (SELECT 1 FROM papawis_signups ms WHERE ms.game_id = l.run_id AND ms.status = 'confirmed' AND ms.attendance != ''
  AND ((l.player_id IS NOT NULL AND ms.player_id = l.player_id AND ms.guest_name = '') OR l.player_key = 'g' || ms.id))`;
export function getPapawisStatLines(runId) { return db.prepare(`SELECT l.* FROM papawis_stat_lines l WHERE l.run_id = ? AND ${PW_LINE_NOT_MARKED} ORDER BY l.game_n, l.pts DESC`).all(runId); }
// Saving again replaces the run's lines (an admin re-finishing it after an edit).
export const savePapawisScored = db.transaction((runId, { potdKey = null, games = [], by = '' }, lines) => {
  db.prepare('DELETE FROM papawis_stat_lines WHERE run_id = ?').run(runId);
  const ins = db.prepare(`INSERT INTO papawis_stat_lines (run_id, game_n, player_key, player_id, guest_name, side, level, ${PW_LINE_KEYS.join(', ')})
    VALUES (@run_id, @game_n, @player_key, @player_id, @guest_name, @side, @level, ${PW_LINE_KEYS.map(k => '@' + k).join(', ')})`);
  for (const l of lines) ins.run({ run_id: runId, game_n: l.game_n, player_key: l.player_key, player_id: l.player_id || null, guest_name: l.guest_name || null, side: l.side, level: l.level || 'basic', ...Object.fromEntries(PW_LINE_KEYS.map(k => [k, Number(l[k]) || 0])) });
  db.prepare(`INSERT INTO papawis_scored (run_id, potd_key, games_json, finished_by, finished_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET potd_key = excluded.potd_key, games_json = excluded.games_json, finished_by = excluded.finished_by, finished_at = excluded.finished_at`)
    .run(runId, potdKey, JSON.stringify(games), by, Date.now());
});
// A player's Papawis Player of the Day count (profiles: "2× Papawis Player of the Day").
export function getPapawisPotdCount(playerId) { return playerId ? db.prepare('SELECT COUNT(*) n FROM papawis_scored WHERE potd_key = ?').get(playerId).n : 0; }
// A player's scored Papawis games, summed (career line on profiles; games = scored games).
export function getPapawisScoredTotals(playerId) {
  if (!playerId) return null;
  const r = db.prepare(`SELECT COUNT(*) games, SUM(level = 'full') full_games, ${PW_LINE_KEYS.map(k => `SUM(${k}) ${k}`).join(', ')} FROM papawis_stat_lines l WHERE l.player_id = ? AND ${PW_LINE_NOT_MARKED}`).get(playerId);
  return r && r.games ? r : null;
}

// A player's scored runs, one day line per run (Share my stats: "vs your Papawis average").
export function getPapawisRunLines(playerId) {
  if (!playerId) return [];
  return db.prepare(`SELECT l.run_id, g.date, COUNT(*) games, ${PW_LINE_KEYS.map(k => `SUM(l.${k}) ${k}`).join(', ')}
    FROM papawis_stat_lines l JOIN papawis_games g ON g.id = l.run_id WHERE l.player_id = ? AND ${PW_LINE_NOT_MARKED} GROUP BY l.run_id ORDER BY g.date`).all(playerId);
}

// ── Publish safety (2026-10-26) ──
// Before the scorer publishes a game, a copy of what the game had (its row's result fields,
// every box score line, DNP marks) goes into score_publish_snapshots, so an admin can undo a
// wrong publish. And only one publish can run at a time (claimScorePublish).
db.exec(`CREATE TABLE IF NOT EXISTS score_publish_snapshots (
  game_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  data_json  TEXT NOT NULL,
  PRIMARY KEY (game_id, created_at)
)`);
const GAME_RESULT_COLS = ['team_a_score', 'team_b_score', 'scheduled', 'under_review', 'status', 'overtime', 'period_snapshots_json', 'game_log_json', 'team_a_to_team', 'team_b_to_team'];
export function snapshotGameBeforePublish(gameId) {
  const g = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
  if (!g) return null;
  const data = {
    game: Object.fromEntries(GAME_RESULT_COLS.filter(c => c in g).map(c => [c, g[c]])),
    stats: db.prepare('SELECT * FROM game_player_stats WHERE game_id = ?').all(gameId),
    dnp: db.prepare('SELECT player_id FROM game_dnp WHERE game_id = ?').all(gameId).map(r => r.player_id),
  };
  const at = Date.now();
  db.prepare('INSERT OR REPLACE INTO score_publish_snapshots (game_id, created_at, data_json) VALUES (?, ?, ?)').run(gameId, at, JSON.stringify(data));
  return at;
}
export function latestPublishSnapshot(gameId) {
  const r = db.prepare('SELECT * FROM score_publish_snapshots WHERE game_id = ? ORDER BY created_at DESC LIMIT 1').get(gameId);
  return r ? { at: r.created_at, ...JSON.parse(r.data_json) } : null;
}
// Puts the game back as it was before the publish (the snapshot), then recomputes the season.
export function restoreGameFromSnapshot(gameId, snap, season) {
  db.transaction(() => {
    const cols = Object.keys(snap.game);
    if (cols.length) db.prepare(`UPDATE games SET ${cols.map(c => `${c} = @${c}`).join(', ')} WHERE id = @id`).run({ ...snap.game, id: gameId });
    stmtDeleteGameStats.run(gameId);
    stmtDeleteGameDnp.run(gameId);
    for (const row of snap.stats) {
      const keys = Object.keys(row);
      db.prepare(`INSERT OR REPLACE INTO game_player_stats (${keys.join(', ')}) VALUES (${keys.map(k => '@' + k).join(', ')})`).run(row);
    }
    for (const pid of snap.dnp) stmtInsertDnp.run(gameId, pid);
  })();
  recomputePlayerTotals(season);
}
// One snapshot by its time (Undo the replace puts back exactly the box score it replaced), and
// dropping it once used, so a later Undo reaches the one before it.
export function publishSnapshotAt(gameId, at) {
  const r = db.prepare('SELECT * FROM score_publish_snapshots WHERE game_id = ? AND created_at = ?').get(gameId, at);
  return r ? { at: r.created_at, ...JSON.parse(r.data_json) } : null;
}
// The first copy taken at or after a time: the box score a replace at that time put away.
export function publishSnapshotFrom(gameId, at) {
  const r = db.prepare('SELECT * FROM score_publish_snapshots WHERE game_id = ? AND created_at >= ? ORDER BY created_at LIMIT 1').get(gameId, at);
  return r ? { at: r.created_at, ...JSON.parse(r.data_json) } : null;
}
// A game's put-away plays: 'prev_<time>', one per replace still in place.
export function archivedScorePasses(gameId) {
  return db.prepare("SELECT DISTINCT pass FROM score_events WHERE game_id = ? AND pass GLOB 'prev_*'").all(gameId).map(r => r.pass);
}
export function deletePublishSnapshot(gameId, at) {
  db.prepare('DELETE FROM score_publish_snapshots WHERE game_id = ? AND created_at = ?').run(gameId, at);
}
// Every play of one track moves to another (the re-track becoming the game's plays on a
// replace, and back on an undo). Returns how many moved.
export function renameScorePass(gameId, from, to) {
  return db.prepare('UPDATE score_events SET pass = ? WHERE game_id = ? AND pass = ?').run(to, gameId, from).changes;
}
// A replace (Paolo, 2026-11-10): one at a time, on a game whose box score is saved.
export function claimScoreReplace(gameId) {
  return db.prepare("UPDATE score_games SET status = 'publishing', updated_at = ? WHERE game_id = ? AND status = 'published'").run(Date.now(), gameId).changes === 1;
}
// One publish at a time: true for the caller that got it.
export function claimScorePublish(gameId) {
  return db.prepare("UPDATE score_games SET status = 'publishing', updated_at = ? WHERE game_id = ? AND status NOT IN ('published', 'publishing')").run(Date.now(), gameId).changes === 1;
}
export function releaseScorePublish(gameId, status) {
  db.prepare("UPDATE score_games SET status = ?, updated_at = ? WHERE game_id = ? AND status = 'publishing'").run(status, Date.now(), gameId);
}
// Daily copy of the whole database (production): data/backups/portal-YYYY-MM-DD.db, the last
// `keep` days. Returns the file written, or '' when today's is there already.
export async function dailyBackup(dir, ymd, keep = 14) {
  const fs = await import('node:fs');
  const pathMod = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = pathMod.join(dir, `portal-${ymd}.db`);
  if (fs.existsSync(file)) return '';
  await db.backup(file);
  const old = fs.readdirSync(dir).filter(f => /^portal-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -keep);
  for (const f of old) { try { fs.unlinkSync(pathMod.join(dir, f)); } catch {} }
  return file;
}

// Late plays (pass 'late': after the game ended, or from a phone that was taken over) are
// moved into the live track when an admin adds them, or to 'dropped' when left out.
const stmtSetEventPass = db.prepare('UPDATE score_events SET pass = ? WHERE game_id = ? AND id = ? AND pass = ?');
export const moveScoreEvents = db.transaction((gameId, ids, from, to) => {
  let n = 0;
  for (const id of ids) n += stmtSetEventPass.run(to, gameId, String(id), from).changes;
  return n;
});
// Discard a review (the Scoring tab): its plays move to pass 'discarded' (kept on record, never
// counted). all: a review of a game played without the scorer: every play, and scoring itself
// switched off again (the game goes back to its final score only). Otherwise only the review's
// own changes: the video re-track, and on the live track the corrections admins made since the
// review started (removals: voids; fixes: plays that replace another). New plays are never
// touched there: the same admins may have scored the game live.
export const discardReview = db.transaction((gameId, { since = 0, authors = [], all = false } = {}) => {
  let n = db.prepare("UPDATE score_events SET pass = 'discarded' WHERE game_id = ? AND pass = 'video'").run(gameId).changes;
  if (all) {
    n += db.prepare("UPDATE score_events SET pass = 'discarded' WHERE game_id = ? AND pass IN ('live', 'late')").run(gameId).changes;
    db.prepare('DELETE FROM score_scorers WHERE game_id = ?').run(gameId);
    db.prepare('DELETE FROM score_games WHERE game_id = ?').run(gameId);
    return n;
  }
  const who = new Set(authors);
  const rows = db.prepare("SELECT id, type, author_id, payload_json, received_at FROM score_events WHERE game_id = ? AND pass = 'live' AND received_at >= ?").all(gameId, since);
  const fixed = new Set();
  for (const r of rows) { if (!who.has(r.author_id)) continue; try { const p = JSON.parse(r.payload_json); if (p.fixes) fixed.add(r.id); } catch {} }
  const ids = rows.filter(r => who.has(r.author_id) && (r.type === 'void' || fixed.has(r.id))).map(r => r.id);
  const move = db.prepare("UPDATE score_events SET pass = 'discarded' WHERE game_id = ? AND id = ? AND pass = 'live'");
  for (const id of ids) n += move.run(gameId, id).changes;
  return n;
});
// Offensive rebounds for a published game (importGameResults doesn't know the column).
const stmtSetOreb = db.prepare('UPDATE game_player_stats SET oreb = ? WHERE game_id = ? AND player_id = ?');
export const setGameOrebs = db.transaction((gameId, byPlayer) => {
  for (const [pid, n] of Object.entries(byPlayer)) stmtSetOreb.run(Number(n) || 0, gameId, pid);
});

// ── "Who wins?" picks on upcoming games (/games matchup cards) ────────────────
// One pick per player per game; side is 'a' or 'b' (the game's team_a / team_b). Picks are
// only accepted while the game is still scheduled — the route checks that, not the table.
db.exec(`
  CREATE TABLE IF NOT EXISTS game_picks (
    game_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    side       TEXT NOT NULL CHECK (side IN ('a','b')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id)
  )
`);
// Finals Game 1 tiebreaker: "my side wins by N". Lives on the pick row, so removing the pick
// removes the guess; switching sides keeps the number.
if (!db.prepare('PRAGMA table_info(game_picks)').all().some(c => c.name === 'margin_guess')) {
  db.exec('ALTER TABLE game_picks ADD COLUMN margin_guess INTEGER');
}
const stmtUpsertGamePick = db.prepare(`
  INSERT INTO game_picks (game_id, player_id, side, created_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(game_id, player_id) DO UPDATE SET side = excluded.side, created_at = excluded.created_at
`);
const stmtDeleteGamePick = db.prepare('DELETE FROM game_picks WHERE game_id = ? AND player_id = ?');

export function setGamePick(gameId, playerId, side) {
  if (side === 'a' || side === 'b') stmtUpsertGamePick.run(gameId, playerId, side, Date.now());
  else stmtDeleteGamePick.run(gameId, playerId);
}

// Sets (or clears, with null) the margin guess on an existing pick. false = no pick to attach it to.
const stmtSetGamePickMargin = db.prepare('UPDATE game_picks SET margin_guess = ? WHERE game_id = ? AND player_id = ?');
export function setGamePickMargin(gameId, playerId, margin) {
  return stmtSetGamePickMargin.run(margin ?? null, gameId, playerId).changes > 0;
}
// A player's saved margin guess on one game (null: none, or no pick).
const stmtGetGamePickMargin = db.prepare('SELECT margin_guess FROM game_picks WHERE game_id = ? AND player_id = ?');
export function getGamePickMargin(gameId, playerId) {
  return playerId ? (stmtGetGamePickMargin.get(gameId, playerId)?.margin_guess ?? null) : null;
}

// { [gameId]: { a, b } } for every game in the list (zeros when nobody has picked yet).
export function getGamePickCounts(gameIds) {
  const out = Object.fromEntries(gameIds.map(id => [id, { a: 0, b: 0 }]));
  if (!gameIds.length) return out;
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT game_id, side, COUNT(*) AS n FROM game_picks WHERE game_id IN (${placeholders}) GROUP BY game_id, side`).all(...gameIds);
  for (const r of rows) out[r.game_id][r.side] = r.n;
  return out;
}

// { [gameId]: 'a' | 'b' } for the games this player has picked.
export function getPlayerGamePicks(gameIds, playerId) {
  if (!playerId || !gameIds.length) return {};
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT game_id, side FROM game_picks WHERE player_id = ? AND game_id IN (${placeholders})`).all(playerId, ...gameIds);
  return Object.fromEntries(rows.map(r => [r.game_id, r.side]));
}

// Every pick ever made — small (players × games), and records/streaks/leaderboards need the
// whole history in game order anyway, so callers group it in lib/picks.js.
const stmtAllGamePicks = db.prepare('SELECT game_id, player_id, side, created_at, margin_guess FROM game_picks');
export function getAllGamePicks() {
  return stmtAllGamePicks.all();
}

// One game's picks with names, for the admin game page and the "Called it" avatars.
const stmtGamePicksWithPlayers = db.prepare(`
  SELECT gp.player_id, gp.side, gp.created_at, gp.margin_guess, p.name AS player_name, t.name AS team_name
  FROM game_picks gp
  LEFT JOIN players p ON p.id = gp.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE gp.game_id = ?
  ORDER BY gp.created_at ASC
`);
export function getGamePicksWithPlayers(gameId) {
  return stmtGamePicksWithPlayers.all(gameId);
}

// Per-game admin overrides for "Who wins?". A missing row means "all automatic".
//   closed:    NULL = auto (closes at the game-day cut-off), 1 = closed now, 0 = reopened
//   hide_odds: 1 = don't show odds for this game (e.g. a key player is out)
//   settled_at: when the after-game "you called it" notifications went out — set once so a
//              re-import or score fix never notifies twice
db.exec(`
  CREATE TABLE IF NOT EXISTS game_pick_settings (
    game_id    TEXT PRIMARY KEY,
    closed     INTEGER,
    hide_odds  INTEGER NOT NULL DEFAULT 0,
    settled_at INTEGER
  )
`);
const stmtAllPickSettings = db.prepare('SELECT * FROM game_pick_settings');
export function getAllGamePickSettings() {
  return Object.fromEntries(stmtAllPickSettings.all().map(r => [r.game_id, r]));
}
const stmtEnsurePickSettings = db.prepare('INSERT OR IGNORE INTO game_pick_settings (game_id) VALUES (?)');
export function setGamePickClosed(gameId, closed) {
  stmtEnsurePickSettings.run(gameId);
  db.prepare('UPDATE game_pick_settings SET closed = ? WHERE game_id = ?').run(closed == null ? null : (closed ? 1 : 0), gameId);
}
export function setGamePickHideOdds(gameId, hide) {
  stmtEnsurePickSettings.run(gameId);
  db.prepare('UPDATE game_pick_settings SET hide_odds = ? WHERE game_id = ?').run(hide ? 1 : 0, gameId);
}
// Claims the settle for this game: true only for the first caller, so the notifications
// that follow can't be sent twice even if two admin actions land at once.
export function claimGamePickSettle(gameId) {
  stmtEnsurePickSettings.run(gameId);
  return db.prepare('UPDATE game_pick_settings SET settled_at = ? WHERE game_id = ? AND settled_at IS NULL').run(Date.now(), gameId).changes === 1;
}

// Matchup previews (/picks/<game>): the full preview — matchup numbers, storyline, odds —
// saved as JSON. Rewritten while picks are open; frozen once they close (or the game is
// played), so the archive shows the preview exactly as it stood before tip-off. ymd is the
// game day it was frozen for — a postponed game unfreezes and is rebuilt.
db.exec(`
  CREATE TABLE IF NOT EXISTS game_previews (
    game_id    TEXT PRIMARY KEY,
    ymd        TEXT,
    matchup    TEXT NOT NULL,
    story      TEXT,
    odds       TEXT,
    frozen     INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    frozen_at  INTEGER
  )
`);
const parseJson = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const stmtGetPreview = db.prepare('SELECT * FROM game_previews WHERE game_id = ?');
export function getGamePreview(gameId) {
  const r = stmtGetPreview.get(gameId);
  return r ? { ...r, matchup: parseJson(r.matchup), story: parseJson(r.story), odds: parseJson(r.odds), frozen: !!r.frozen } : null;
}
const stmtSavePreview = db.prepare(`
  INSERT INTO game_previews (game_id, ymd, matchup, story, odds, frozen, updated_at, frozen_at)
  VALUES (@gameId, @ymd, @matchup, @story, @odds, @frozen, @now, CASE WHEN @frozen = 1 THEN @now END)
  ON CONFLICT(game_id) DO UPDATE SET ymd = @ymd, matchup = @matchup, story = @story, odds = @odds, frozen = @frozen,
    updated_at = @now, frozen_at = CASE WHEN @frozen = 1 THEN COALESCE(game_previews.frozen_at, @now) END
`);
export function saveGamePreview({ gameId, ymd, matchup, story = null, odds = null, frozen = false }) {
  stmtSavePreview.run({
    gameId, ymd: ymd || null, matchup: JSON.stringify(matchup), story: story ? JSON.stringify(story) : null,
    odds: odds ? JSON.stringify(odds) : null, frozen: frozen ? 1 : 0, now: Date.now(),
  });
}
const stmtPreviewIds = db.prepare('SELECT game_id FROM game_previews');
export function getGamePreviewIds() {
  return new Set(stmtPreviewIds.all().map(r => r.game_id));
}

// ── Marketplace (Phase 1: admin group-buy listings)─────────────────────────────
// type='group_buy' rows only for now — type='player' listings + the comment tables land in
// Phase 2. min_buyers is a floor checked only at charge-trigger time, never a cap enforced on
// commit (unlike Papawis's max_slots, which is a ceiling) — see the trigger route in server.js.
db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_listings (
    id                   TEXT PRIMARY KEY,
    type                 TEXT NOT NULL,
    seller_id            TEXT NOT NULL DEFAULT '',
    created_by_reg_id    TEXT NOT NULL DEFAULT '',
    title                TEXT NOT NULL,
    description          TEXT NOT NULL DEFAULT '',
    price                REAL NOT NULL DEFAULT 0,
    compare_at_price     REAL NOT NULL DEFAULT 0,
    photos               TEXT NOT NULL DEFAULT '[]',
    status               TEXT NOT NULL DEFAULT 'active',
    min_buyers           INTEGER NOT NULL DEFAULT 0,
    variant_options      TEXT NOT NULL DEFAULT '[]',
    charge_triggered_at  INTEGER NOT NULL DEFAULT 0,
    charge_triggered_by  TEXT NOT NULL DEFAULT '',
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL,
    sold_at              INTEGER NOT NULL DEFAULT 0
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_marketplace_listings_type_status ON marketplace_listings(type, status)`);
{
  const _mlCols = db.prepare('PRAGMA table_info(marketplace_listings)').all().map(c => c.name);
  if (!_mlCols.includes('compare_at_price')) db.exec(`ALTER TABLE marketplace_listings ADD COLUMN compare_at_price REAL NOT NULL DEFAULT 0`);
  if (!_mlCols.includes('view_count')) db.exec(`ALTER TABLE marketplace_listings ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0`);
  if (!_mlCols.includes('goal_group_id')) db.exec(`ALTER TABLE marketplace_listings ADD COLUMN goal_group_id TEXT NOT NULL DEFAULT ''`);
}

// Lets separate, independently-priced/photographed listings pool one shared "how many
// buyers so far" progress bar — e.g. two different jersey designs sold as their own
// listings that should still read as one combined commit goal. A listing with a non-empty
// goal_group_id has its committed count/avatars/threshold computed from every listing
// sharing that group id instead of itself alone (see getGroupCommittedPlayers below);
// everything else about it (title, photos, variants, price) stays fully independent.
db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_listing_groups (
    id          TEXT PRIMARY KEY,
    label       TEXT NOT NULL DEFAULT '',
    min_buyers  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  )
`);

export function createMarketplaceListingGroup({ label = '', minBuyers = 0 }) {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO marketplace_listing_groups (id, label, min_buyers, created_at) VALUES (?, ?, ?, ?)')
    .run(id, label, Number(minBuyers) || 0, Date.now());
  return id;
}

export function getMarketplaceListingGroups() {
  return db.prepare('SELECT * FROM marketplace_listing_groups ORDER BY created_at DESC').all();
}

export function getMarketplaceListingGroupById(id) {
  return db.prepare('SELECT * FROM marketplace_listing_groups WHERE id = ?').get(id) || null;
}

export function updateMarketplaceListingGroup(id, { label, minBuyers }) {
  db.prepare('UPDATE marketplace_listing_groups SET label = ?, min_buyers = ? WHERE id = ?')
    .run(label, Number(minBuyers) || 0, id);
}

// Every committed row across every listing that shares this goal_group_id — the pooled
// equivalent of getMarketplaceCommitments for a single listing.
const stmtGetGroupCommittedPlayers = db.prepare(`
  SELECT c.*, p.name AS player_name, p.picture_url, t.name AS team_name
  FROM marketplace_commitments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  JOIN marketplace_listings l ON l.id = c.listing_id
  WHERE l.goal_group_id = ? AND c.status = 'committed'
  ORDER BY c.committed_at ASC
`);
export function getGroupCommittedPlayers(groupId) {
  return stmtGetGroupCommittedPlayers.all(groupId);
}

// No UNIQUE(listing_id, player_id) — rows are never deleted (a player can cancel then
// re-commit, and history should survive), same reasoning as papawis_signups never being
// hard-deleted. "Already has an active commitment" is enforced in application code via
// stmtActiveMarketplaceCommitment below, mirroring the active-papawis-signup check pattern.
db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_commitments (
    id             TEXT PRIMARY KEY,
    listing_id     TEXT NOT NULL,
    player_id      TEXT NOT NULL,
    variant        TEXT NOT NULL DEFAULT '',
    custom_name    TEXT NOT NULL DEFAULT '',
    custom_number  TEXT NOT NULL DEFAULT '',
    notes          TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'committed',
    committed_at   INTEGER NOT NULL,
    cancelled_at   INTEGER NOT NULL DEFAULT 0,
    charged_at     INTEGER NOT NULL DEFAULT 0,
    transaction_id TEXT NOT NULL DEFAULT ''
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_marketplace_commitments_listing ON marketplace_commitments(listing_id)`);
{
  const _mcCols = db.prepare('PRAGMA table_info(marketplace_commitments)').all().map(c => c.name);
  if (!_mcCols.includes('custom_name'))   db.exec(`ALTER TABLE marketplace_commitments ADD COLUMN custom_name TEXT NOT NULL DEFAULT ''`);
  if (!_mcCols.includes('custom_number')) db.exec(`ALTER TABLE marketplace_commitments ADD COLUMN custom_number TEXT NOT NULL DEFAULT ''`);
  if (!_mcCols.includes('notes'))         db.exec(`ALTER TABLE marketplace_commitments ADD COLUMN notes TEXT NOT NULL DEFAULT ''`);
  if (!_mcCols.includes('fulfilled_at'))  db.exec(`ALTER TABLE marketplace_commitments ADD COLUMN fulfilled_at INTEGER NOT NULL DEFAULT 0`);
}

const stmtInsertMarketplaceListing = db.prepare(`
  INSERT INTO marketplace_listings
    (id, type, seller_id, created_by_reg_id, title, description, price, compare_at_price, photos, status,
     min_buyers, variant_options, goal_group_id, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
export function createMarketplaceListing({
  type, sellerId = '', createdByRegId = '', title, description = '', price = 0, compareAtPrice = 0,
  photos = [], status = 'active', minBuyers = 0, variantOptions = [], goalGroupId = '',
}) {
  const id = crypto.randomUUID();
  const now = Date.now();
  stmtInsertMarketplaceListing.run(
    id, type, sellerId, createdByRegId, title, description, Number(price) || 0, Number(compareAtPrice) || 0,
    JSON.stringify(photos), status, Number(minBuyers) || 0, JSON.stringify(variantOptions), goalGroupId || '',
    now, now
  );
  return id;
}

const stmtGetMarketplaceListingById = db.prepare('SELECT * FROM marketplace_listings WHERE id = ?');
export function getMarketplaceListingById(id) { return stmtGetMarketplaceListingById.get(id) || null; }

export function getMarketplaceListings({ type = '', status = '' } = {}) {
  let sql = 'SELECT * FROM marketplace_listings WHERE 1=1';
  const params = [];
  if (type)   { sql += ' AND type = ?';   params.push(type); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  sql += ' ORDER BY created_at DESC';
  return db.prepare(sql).all(...params);
}

const stmtUpdateMarketplaceListing = db.prepare(`
  UPDATE marketplace_listings
  SET title = ?, description = ?, price = ?, compare_at_price = ?, min_buyers = ?, variant_options = ?, goal_group_id = ?, updated_at = ?
  WHERE id = ?
`);
export function updateMarketplaceListing(id, { title, description = '', price = 0, compareAtPrice = 0, minBuyers = 0, variantOptions = [], goalGroupId = '' }) {
  stmtUpdateMarketplaceListing.run(title, description, Number(price) || 0, Number(compareAtPrice) || 0, Number(minBuyers) || 0, JSON.stringify(variantOptions), goalGroupId || '', Date.now(), id);
}

// Raw hit counter, incremented once per detail-page load (no dedup by viewer/session) — kept
// deliberately simple, same "just count the requests" spirit as everything else in this file
// that isn't trying to be full analytics. Doesn't bump updated_at, since a view isn't an edit.
const stmtIncrementMarketplaceListingViews = db.prepare('UPDATE marketplace_listings SET view_count = view_count + 1 WHERE id = ?');
export function incrementMarketplaceListingViews(id) { stmtIncrementMarketplaceListingViews.run(id); }

const stmtSetMarketplaceListingStatus = db.prepare('UPDATE marketplace_listings SET status = ?, updated_at = ? WHERE id = ?');
export function setMarketplaceListingStatus(id, status) { stmtSetMarketplaceListingStatus.run(status, Date.now(), id); }

const stmtSetMarketplaceListingPhotos = db.prepare('UPDATE marketplace_listings SET photos = ?, updated_at = ? WHERE id = ?');
export function setMarketplaceListingPhotos(id, photos) { stmtSetMarketplaceListingPhotos.run(JSON.stringify(photos), Date.now(), id); }

// Variant-options-only update — used when a photo delete/reorder needs to re-point
// photo-backed variant options at their new indices without touching title/price/etc.
const stmtSetMarketplaceListingVariantOptions = db.prepare('UPDATE marketplace_listings SET variant_options = ?, updated_at = ? WHERE id = ?');
export function setMarketplaceListingVariantOptions(id, variantOptions) { stmtSetMarketplaceListingVariantOptions.run(JSON.stringify(variantOptions), Date.now(), id); }

const stmtChargeMarketplaceListing = db.prepare(`
  UPDATE marketplace_listings SET status = 'charged', charge_triggered_at = ?, charge_triggered_by = ?, updated_at = ? WHERE id = ?
`);
export function markMarketplaceListingCharged(id, triggeredBy) {
  const now = Date.now();
  stmtChargeMarketplaceListing.run(now, triggeredBy, now, id);
}

const stmtDeleteMarketplaceListing = db.prepare('DELETE FROM marketplace_listings WHERE id = ?');
export function deleteMarketplaceListing(id) { stmtDeleteMarketplaceListing.run(id); }

const stmtInsertMarketplaceCommitment = db.prepare(`
  INSERT INTO marketplace_commitments (id, listing_id, player_id, variant, custom_name, custom_number, notes, status, committed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'committed', ?)
`);
export function commitToMarketplaceListing(listingId, playerId, variant = '', { customName = '', customNumber = '', notes = '' } = {}) {
  const id = crypto.randomUUID();
  stmtInsertMarketplaceCommitment.run(id, listingId, playerId, variant, customName, customNumber, notes, Date.now());
  return id;
}

const stmtActiveMarketplaceCommitment = db.prepare(`
  SELECT * FROM marketplace_commitments WHERE listing_id = ? AND player_id = ? AND status = 'committed'
`);
export function getActiveMarketplaceCommitment(listingId, playerId) {
  return stmtActiveMarketplaceCommitment.get(listingId, playerId) || null;
}

// A player can hold several active commitments on the same listing — e.g. one photo-backed
// grid explodes a jersey design into its own card, and a buyer ordering both a Bucks and a
// Chicago jersey ends up with two separate line items here, each with its own variant
// selections/custom name/number. getActiveMarketplaceCommitment above still returns just one
// (used only for "does this player have anything at all" existence checks); this is the
// full list, oldest first, used anywhere the actual order needs to be shown or totaled.
const stmtActiveMarketplaceCommitmentsForPlayer = db.prepare(`
  SELECT * FROM marketplace_commitments WHERE listing_id = ? AND player_id = ? AND status = 'committed' ORDER BY committed_at ASC
`);
export function getActiveMarketplaceCommitmentsForPlayer(listingId, playerId) {
  return stmtActiveMarketplaceCommitmentsForPlayer.all(listingId, playerId);
}

const stmtGetMarketplaceCommitmentById = db.prepare('SELECT * FROM marketplace_commitments WHERE id = ?');
export function getMarketplaceCommitmentById(id) { return stmtGetMarketplaceCommitmentById.get(id) || null; }

const stmtCancelMarketplaceCommitment = db.prepare(`
  UPDATE marketplace_commitments SET status = 'cancelled', cancelled_at = ? WHERE id = ?
`);
export function cancelMarketplaceCommitment(id) { stmtCancelMarketplaceCommitment.run(Date.now(), id); }

const stmtGetMarketplaceCommitments = db.prepare(`
  SELECT c.*, p.name AS player_name, p.picture_url, t.name AS team_name
  FROM marketplace_commitments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE c.listing_id = ? AND c.status = ?
  ORDER BY c.committed_at ASC
`);
export function getMarketplaceCommitments(listingId, status = 'committed') {
  return stmtGetMarketplaceCommitments.all(listingId, status);
}

const stmtCountActiveMarketplaceCommitments = db.prepare(`
  SELECT COUNT(*) AS n FROM marketplace_commitments WHERE listing_id = ? AND status = 'committed'
`);
export function countActiveMarketplaceCommitments(listingId) {
  return stmtCountActiveMarketplaceCommitments.get(listingId)?.n ?? 0;
}

const stmtMarkMarketplaceCommitmentCharged = db.prepare(`
  UPDATE marketplace_commitments SET status = 'charged', charged_at = ?, transaction_id = ? WHERE id = ?
`);
export function markMarketplaceCommitmentCharged(id, txId) {
  stmtMarkMarketplaceCommitmentCharged.run(Date.now(), txId, id);
}

// Admin-side "this order's been handled" — status='fulfilled' takes it out of every
// committed-only count (listing meters, group goals, a player's Your orders), so marking a
// batch fulfilled resets the counter for the next round while the listing stays open.
// Only flips rows still 'committed'; the ledger isn't touched (that's trigger-charge's job).
const stmtMarkMarketplaceCommitmentFulfilled = db.prepare(`
  UPDATE marketplace_commitments SET status = 'fulfilled', fulfilled_at = ? WHERE id = ? AND status = 'committed'
`);
export const markMarketplaceCommitmentsFulfilled = db.transaction((ids) => {
  const now = Date.now();
  let n = 0;
  for (const id of ids) n += stmtMarkMarketplaceCommitmentFulfilled.run(now, id).changes;
  return n;
});

// ── Marketplace comments + reactions ────────────────────────────────────────────
// Exact parallel of game_comments/comment_reactions/game_reactions above, listing_id in
// place of game_id — its own parallel tables rather than a polymorphic target, same
// reasoning as game_reactions' own comment there. No @mentions here (unlike game
// comments) — marketplace listings don't have a "who played" pool to mention.
db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_listing_comments (
    id         TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    body       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_marketplace_listing_comments_listing ON marketplace_listing_comments(listing_id)`);

db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_comment_reactions (
    comment_id TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (comment_id, player_id)
  )
`);

const stmtInsertMarketplaceComment = db.prepare(`
  INSERT INTO marketplace_listing_comments (id, listing_id, player_id, body, created_at) VALUES (?, ?, ?, ?, ?)
`);
const stmtDeleteMarketplaceComment = db.prepare('DELETE FROM marketplace_listing_comments WHERE id = ?');
const stmtDeleteMarketplaceCommentReactions = db.prepare('DELETE FROM marketplace_comment_reactions WHERE comment_id = ?');
const stmtGetMarketplaceListingComments = db.prepare(`
  SELECT c.id, c.listing_id, c.player_id, c.body, c.created_at,
    p.name AS player_name, p.team_id, t.name AS team_name,
    (SELECT COUNT(*) FROM marketplace_comment_reactions r WHERE r.comment_id = c.id) AS reaction_count
  FROM marketplace_listing_comments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE c.listing_id = ?
  ORDER BY c.created_at ASC
`);
const stmtGetMarketplaceCommentById = db.prepare('SELECT * FROM marketplace_listing_comments WHERE id = ?');
// Same joined shape as stmtGetMarketplaceListingComments, single row — used to build the
// WebSocket broadcast payload right after a comment is inserted.
const stmtGetMarketplaceCommentWithMeta = db.prepare(`
  SELECT c.id, c.listing_id, c.player_id, c.body, c.created_at,
    p.name AS player_name, p.team_id, t.name AS team_name,
    (SELECT COUNT(*) FROM marketplace_comment_reactions r WHERE r.comment_id = c.id) AS reaction_count
  FROM marketplace_listing_comments c
  JOIN players p ON p.id = c.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE c.id = ?
`);
const stmtGetMarketplaceCommentReaction = db.prepare('SELECT 1 FROM marketplace_comment_reactions WHERE comment_id = ? AND player_id = ?');
const stmtInsertMarketplaceCommentReaction = db.prepare('INSERT OR IGNORE INTO marketplace_comment_reactions (comment_id, player_id, created_at) VALUES (?, ?, ?)');
const stmtDeleteMarketplaceCommentReaction = db.prepare('DELETE FROM marketplace_comment_reactions WHERE comment_id = ? AND player_id = ?');
const stmtCountMarketplaceCommentReactions = db.prepare('SELECT COUNT(*) AS n FROM marketplace_comment_reactions WHERE comment_id = ?');

export function getMarketplaceListingComments(listingId) { return stmtGetMarketplaceListingComments.all(listingId); }
export function getMarketplaceCommentById(id)             { return stmtGetMarketplaceCommentById.get(id); }
export function getMarketplaceCommentWithMeta(id)         { return stmtGetMarketplaceCommentWithMeta.get(id); }

export function addMarketplaceComment({ listingId, playerId, body }) {
  const id = crypto.randomUUID();
  stmtInsertMarketplaceComment.run(id, listingId, playerId, body, Date.now());
  return id;
}

export function deleteMarketplaceComment(id) {
  stmtDeleteMarketplaceCommentReactions.run(id);
  stmtDeleteMarketplaceComment.run(id);
}

export function toggleMarketplaceCommentReaction(commentId, playerId) {
  const already = !!stmtGetMarketplaceCommentReaction.get(commentId, playerId);
  if (already) stmtDeleteMarketplaceCommentReaction.run(commentId, playerId);
  else stmtInsertMarketplaceCommentReaction.run(commentId, playerId, Date.now());
  return { reacted: !already, count: stmtCountMarketplaceCommentReactions.get(commentId).n };
}

export function getReactedMarketplaceCommentIdsForPlayer(commentIds, playerId) {
  if (!playerId || !commentIds.length) return new Set();
  const placeholders = commentIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT comment_id FROM marketplace_comment_reactions WHERE player_id = ? AND comment_id IN (${placeholders})`).all(playerId, ...commentIds);
  return new Set(rows.map(r => r.comment_id));
}

export function getMarketplaceCommentCounts(listingIds) {
  if (!listingIds.length) return {};
  const placeholders = listingIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT listing_id, COUNT(*) AS n FROM marketplace_listing_comments WHERE listing_id IN (${placeholders}) GROUP BY listing_id`).all(...listingIds);
  return Object.fromEntries(rows.map(r => [r.listing_id, r.n]));
}

// Page-level "like this listing" reaction — same shape/reasoning as game_reactions above.
db.exec(`
  CREATE TABLE IF NOT EXISTS marketplace_listing_reactions (
    listing_id TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (listing_id, player_id)
  )
`);
const stmtGetMarketplaceListingReaction    = db.prepare('SELECT 1 FROM marketplace_listing_reactions WHERE listing_id = ? AND player_id = ?');
const stmtInsertMarketplaceListingReaction = db.prepare('INSERT OR IGNORE INTO marketplace_listing_reactions (listing_id, player_id, created_at) VALUES (?, ?, ?)');
const stmtDeleteMarketplaceListingReaction = db.prepare('DELETE FROM marketplace_listing_reactions WHERE listing_id = ? AND player_id = ?');
const stmtCountMarketplaceListingReactions = db.prepare('SELECT COUNT(*) AS n FROM marketplace_listing_reactions WHERE listing_id = ?');

export function toggleMarketplaceListingReaction(listingId, playerId) {
  const already = !!stmtGetMarketplaceListingReaction.get(listingId, playerId);
  if (already) stmtDeleteMarketplaceListingReaction.run(listingId, playerId);
  else stmtInsertMarketplaceListingReaction.run(listingId, playerId, Date.now());
  return { reacted: !already, count: stmtCountMarketplaceListingReactions.get(listingId).n };
}

export function getMarketplaceListingReactionState(listingId, playerId) {
  return {
    count: stmtCountMarketplaceListingReactions.get(listingId).n,
    reacted: playerId ? !!stmtGetMarketplaceListingReaction.get(listingId, playerId) : false,
  };
}

export function getMarketplaceListingReactionCounts(listingIds) {
  if (!listingIds.length) return {};
  const placeholders = listingIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT listing_id, COUNT(*) AS n FROM marketplace_listing_reactions WHERE listing_id IN (${placeholders}) GROUP BY listing_id`).all(...listingIds);
  return Object.fromEntries(rows.map(r => [r.listing_id, r.n]));
}

const stmtGetHeadToHead = db.prepare(`
  SELECT date, team_a_id, team_a_name, team_a_score, team_b_id, team_b_name, team_b_score, game_type
  FROM games
  WHERE status = 'complete' AND under_review = 0
    AND ((team_a_id = ? AND team_b_id = ?) OR (team_a_id = ? AND team_b_id = ?))
  ORDER BY date ASC
`);
export function getHeadToHeadRecord(teamAId, teamBId) {
  const games = stmtGetHeadToHead.all(teamAId, teamBId, teamBId, teamAId);
  let teamAWins = 0, teamBWins = 0;
  for (const g of games) {
    const aScore = g.team_a_id === teamAId ? g.team_a_score : g.team_b_score;
    const bScore = g.team_a_id === teamAId ? g.team_b_score : g.team_a_score;
    if (aScore > bScore) teamAWins++; else if (bScore > aScore) teamBWins++;
  }
  return { teamAWins, teamBWins, games };
}

// Same as getHeadToHeadRecord, but scoped to one season's regular-season games only — used
// as a standings/seeding tiebreaker, where a result from a different season (or a playoff
// game) shouldn't count.
const stmtGetHeadToHeadSeason = db.prepare(`
  SELECT date, team_a_id, team_a_score, team_b_id, team_b_score
  FROM games
  WHERE status = 'complete' AND under_review = 0 AND season = ? AND game_type = 'regular'
    AND ((team_a_id = ? AND team_b_id = ?) OR (team_a_id = ? AND team_b_id = ?))
  ORDER BY date ASC
`);
export function getHeadToHeadRecordForSeason(teamAId, teamBId, season) {
  const games = stmtGetHeadToHeadSeason.all(String(season), teamAId, teamBId, teamBId, teamAId);
  let teamAWins = 0, teamBWins = 0;
  for (const g of games) {
    const aScore = g.team_a_id === teamAId ? g.team_a_score : g.team_b_score;
    const bScore = g.team_a_id === teamAId ? g.team_b_score : g.team_a_score;
    if (aScore > bScore) teamAWins++; else if (bScore > aScore) teamBWins++;
  }
  return { teamAId, teamBId, teamAWins, teamBWins, games };
}

// ── Basketball query functions ────────────────────────────────────────────────

const stmtGetTeams = db.prepare(
  'SELECT id, name, color FROM teams ORDER BY sort_order ASC, id ASC'
);

const stmtGetPlayers = db.prepare(`
  SELECT p.id, p.team_id, p.first_name, p.last_name, p.name, p.number,
         COALESCE((SELECT json_group_array(pp.position ORDER BY pp.sort_order)
                   FROM player_positions pp WHERE pp.player_id = p.id), '[]') AS positions,
         p.picture_url, p.birthday, p.writeup, p.status, p.sort_order, p.banned_at,
         COALESCE(t.games_played, 0) AS games_played,
         COALESCE(t.pts, 0) AS pts,
         COALESCE(t.ast, 0) AS ast,
         COALESCE(t.reb, 0) AS reb,
         COALESCE(t.stl, 0) AS stl,
         COALESCE(t.blk, 0) AS blk,
         COALESCE(t.fg2m, 0) AS fg2m,
         COALESCE(t.fg3m, 0) AS fg3m,
         COALESCE(t.fg4m, 0) AS fg4m,
         COALESCE(t.fg2m_miss, 0) AS fg2m_miss,
         COALESCE(t.fg3m_miss, 0) AS fg3m_miss,
         COALESCE(t.fg4m_miss, 0) AS fg4m_miss,
         COALESCE(t.ftm, 0) AS ftm,
         COALESCE(t.ft_miss, 0) AS ft_miss,
         COALESCE(t.turnover, 0) AS turnover,
         COALESCE(t.pf, 0) AS pf,
         tm.name AS team_name, tm.color AS team_color
  FROM players p
  LEFT JOIN player_totals t ON t.player_id = p.id
    AND t.season = (SELECT MAX(season) FROM games WHERE game_type = 'regular' AND status IN ('final','complete'))
  LEFT JOIN teams tm ON tm.id = p.team_id
  ORDER BY p.sort_order ASC, p.id ASC
`);

// ── /players directory ────────────────────────────────────────────────────────
// Regular-season lines per player for one season (@season) or every season (@season NULL).
// Unlike getLeaders this doesn't join on the player's CURRENT team, so a Season 3 player
// with no team today still shows up; team_name is the team of their latest game in range.
const stmtGetPlayerSeasonLines = db.prepare(`
  SELECT gps.player_id AS id,
         COUNT(DISTINCT gps.game_id)       AS games_played,
         COALESCE(SUM(gps.pts), 0)         AS pts,
         COALESCE(SUM(gps.ast), 0)         AS ast,
         COALESCE(SUM(gps.reb), 0)         AS reb,
         COALESCE(SUM(gps.stl), 0)         AS stl,
         COALESCE(SUM(gps.blk), 0)         AS blk,
         COALESCE(SUM(gps.turnover), 0)    AS turnover,
         COALESCE(SUM(gps.fg2m), 0)        AS fg2m,
         COALESCE(SUM(gps.fg3m), 0)        AS fg3m,
         COALESCE(SUM(gps.fg4m), 0)        AS fg4m,
         COALESCE(SUM(gps.fg2m_miss), 0)   AS fg2m_miss,
         COALESCE(SUM(gps.fg3m_miss), 0)   AS fg3m_miss,
         COALESCE(SUM(gps.fg4m_miss), 0)   AS fg4m_miss,
         COALESCE(SUM(gps.ftm), 0)         AS ftm,
         COALESCE(SUM(gps.ft_miss), 0)     AS ft_miss,
         (SELECT t.name FROM game_player_stats g2
            JOIN games gg ON gg.id = g2.game_id
            JOIN teams t ON t.id = g2.team_id
           WHERE g2.player_id = gps.player_id AND gg.game_type = 'regular' AND gg.status = 'complete' AND gg.under_review = 0
             AND (@season IS NULL OR gg.season = @season)
           ORDER BY gg.date DESC, gg.id DESC LIMIT 1) AS team_name
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE g.game_type = 'regular' AND g.status = 'complete' AND g.under_review = 0
    AND (@season IS NULL OR g.season = @season)
    AND ${playedSql()}
  GROUP BY gps.player_id
`);

// Points in each regular-season game of a season, oldest first (card sparklines).
const stmtGetSeasonPointsByGame = db.prepare(`
  SELECT gps.player_id, gps.pts
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE g.season = ? AND g.game_type = 'regular' AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
  ORDER BY g.date ASC, g.id ASC
`);

const stmtGetPlayerSeasonTotalsLite = db.prepare(`
  SELECT player_id, season, games_played, pts FROM player_totals WHERE games_played > 0
`);

// papawis_signups.attendance (no-show / DNP, see the table's migrations further down) is read
// from here on, so it's added before these statements are prepared.
if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'papawis_signups'").get()
  && !db.prepare('PRAGMA table_info(papawis_signups)').all().some(c => c.name === 'attendance')) {
  db.exec(`ALTER TABLE papawis_signups ADD COLUMN attendance TEXT NOT NULL DEFAULT ''`);
}
// Papawis sessions a player was confirmed for and that actually happened.
const stmtGetPapawisPlayedCounts = db.prepare(`
  SELECT s.player_id, COUNT(*) AS n
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  WHERE s.status = 'confirmed' AND s.attendance = '' AND g.status = 'completed' AND s.player_id IS NOT NULL
  GROUP BY s.player_id
`);

const stmtGetGames = db.prepare(`
  SELECT id, date, team_a_id, team_b_id, team_a_name, team_b_name,
         team_a_score, team_b_score, game_writeup, potg_writeup,
         manual_potg_player_id, co_potg_player_id, co_potg_writeup, under_review, season, game_type,
         playoff_round, series_id, youtube_url, scheduled, status, overtime,
         has_cover, court_id, tip_time, review_locked,
         (SELECT 1 FROM score_games sg WHERE sg.game_id = games.id AND json_type(sg.settings_json, '$.statsPending') = 'object') AS stats_pending,
         (SELECT 1 FROM score_games sg WHERE sg.game_id = games.id AND json_type(sg.settings_json, '$.underReview') = 'object') AS stats_review
  FROM games
  ORDER BY date DESC, id DESC
`);

const stmtGetGameCover = db.prepare(
  'SELECT social_cover_data_url FROM games WHERE id = ?'
);

const stmtGetTeamSeasonStats = db.prepare(`
  SELECT gps.team_id, t.name AS team_name,
         COUNT(DISTINCT gps.game_id)                                             AS gp,
         COALESCE(SUM(gps.pts), 0)                                               AS pts,
         COALESCE(SUM(gps.reb), 0)                                               AS reb,
         COALESCE(SUM(gps.ast), 0)                                               AS ast,
         COALESCE(SUM(gps.stl), 0)                                               AS stl,
         COALESCE(SUM(gps.blk), 0)                                               AS blk,
         COALESCE(SUM(gps.fg3m), 0)                                              AS fg3m,
         COALESCE(SUM(gps.fg4m), 0)                                              AS fg4m,
         COALESCE(SUM(gps.fg2m + gps.fg3m + gps.fg4m), 0)                       AS fgm,
         COALESCE(SUM(gps.fg2m + gps.fg3m + gps.fg4m + gps.fg2m_miss + gps.fg3m_miss + gps.fg4m_miss), 0) AS fga,
         COALESCE(SUM(gps.fg3m + gps.fg3m_miss), 0)                             AS fg3a,
         COALESCE(SUM(gps.fg4m + gps.fg4m_miss), 0)                             AS fg4a,
         COALESCE(SUM(gps.ftm), 0)                                               AS ftm,
         COALESCE(SUM(gps.ft_miss), 0)                                           AS ft_miss,
         COALESCE(SUM(gps.turnover), 0)                                          AS turnover,
         COALESCE(SUM(gps.pf), 0)                                                AS pf
  FROM game_player_stats gps
  JOIN teams t ON t.id = gps.team_id
  JOIN games g  ON g.id = gps.game_id
  WHERE g.season = ?
    AND g.game_type = 'regular' AND g.status = 'complete' AND g.under_review = 0
  GROUP BY gps.team_id, t.name
  ORDER BY t.sort_order ASC
`);

// Turnovers attributed to the team as a whole (shot clock violations, etc.),
// not to any individual player — kept out of game_player_stats/player_totals
// entirely so leaders/ratings/PER are unaffected. Merged into team season
// totals only (see getTeamSeasonStats).
const stmtGetTeamOnlyTurnovers = db.prepare(`
  SELECT team_a_id AS team_id, COALESCE(SUM(team_a_to_team), 0) AS turnover
  FROM games WHERE season = ? AND game_type = 'regular' AND status = 'complete' AND under_review = 0
  GROUP BY team_a_id
  UNION ALL
  SELECT team_b_id AS team_id, COALESCE(SUM(team_b_to_team), 0) AS turnover
  FROM games WHERE season = ? AND game_type = 'regular' AND status = 'complete'
  GROUP BY team_b_id
`);

const stmtGetTeamRecords = db.prepare(`
  SELECT team_id,
         SUM(CASE WHEN team_score > opp_score THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN team_score < opp_score THEN 1 ELSE 0 END) AS losses
  FROM (
    SELECT team_a_id AS team_id, team_a_score AS team_score, team_b_score AS opp_score FROM games
    WHERE season = ?
      AND game_type = 'regular' AND status = 'complete' AND under_review = 0
    UNION ALL
    SELECT team_b_id, team_b_score, team_a_score FROM games
    WHERE season = ?
      AND game_type = 'regular' AND status = 'complete' AND under_review = 0
  )
  GROUP BY team_id
`);

// Points for/against per team, league-wide — same team_a/team_b union shape as
// stmtGetTeamRecords, just summing scores instead of counting wins. Used for the team page's
// "Defense" rank card (points allowed per game) alongside every other team's, not just the
// one team server.js's team-detail route otherwise computes this for.
const stmtGetTeamPointsForAgainst = db.prepare(`
  SELECT team_id, SUM(team_score) AS points_for, SUM(opp_score) AS points_against
  FROM (
    SELECT team_a_id AS team_id, team_a_score AS team_score, team_b_score AS opp_score FROM games
    WHERE season = ?
      AND game_type = 'regular' AND status = 'complete' AND under_review = 0
    UNION ALL
    SELECT team_b_id, team_b_score, team_a_score FROM games
    WHERE season = ?
      AND game_type = 'regular' AND status = 'complete' AND under_review = 0
  )
  GROUP BY team_id
`);

// Returns team records for all regular-season games completed on or before the given date.
// Used for game recap articles so records reflect the state after the recapped game, not today.
const stmtGetTeamRecordsAsOf = db.prepare(`
  SELECT team_id,
         SUM(CASE WHEN team_score > opp_score THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN team_score < opp_score THEN 1 ELSE 0 END) AS losses
  FROM (
    SELECT team_a_id AS team_id, team_a_score AS team_score, team_b_score AS opp_score FROM games
    WHERE season = ? AND game_type = 'regular' AND status IN ('final','complete') AND under_review = 0 AND date < ?
    UNION ALL
    SELECT team_b_id, team_b_score, team_a_score FROM games
    WHERE season = ? AND game_type = 'regular' AND status IN ('final','complete') AND under_review = 0 AND date < ?
  )
  GROUP BY team_id
`);

// LEFT JOIN on the current team: a player who has since left every team still played that
// season (Season 3's rebounds and blocks leader would otherwise vanish from /leaders and the
// career boards). getLeaders/getPlayoffLeaders then swap in the team they played for.
const stmtGetLeaders = db.prepare(`
  SELECT p.id, p.name, p.team_id, p.picture_url, p.number,
         tm.name AS team_name,
         COUNT(DISTINCT gps.game_id)       AS games_played,
         COALESCE(SUM(gps.pts), 0)         AS pts,
         COALESCE(SUM(gps.ast), 0)         AS ast,
         COALESCE(SUM(gps.reb), 0)         AS reb,
         COALESCE(SUM(gps.stl), 0)         AS stl,
         COALESCE(SUM(gps.blk), 0)         AS blk,
         COALESCE(SUM(gps.turnover), 0)    AS turnover,
         COALESCE(SUM(gps.pf), 0)          AS pf,
         COALESCE(SUM(gps.fg2m), 0)        AS fg2m,
         COALESCE(SUM(gps.fg3m), 0)        AS fg3m,
         COALESCE(SUM(gps.fg4m), 0)        AS fg4m,
         COALESCE(SUM(gps.fg2m_miss), 0)   AS fg2m_miss,
         COALESCE(SUM(gps.fg3m_miss), 0)   AS fg3m_miss,
         COALESCE(SUM(gps.fg4m_miss), 0)   AS fg4m_miss,
         COALESCE(SUM(gps.ftm), 0)         AS ftm,
         COALESCE(SUM(gps.ft_miss), 0)     AS ft_miss
  FROM players p
  LEFT JOIN teams tm ON tm.id = p.team_id
  JOIN game_player_stats gps ON gps.player_id = p.id
  JOIN games g ON g.id = gps.game_id
  WHERE g.season = ?
    AND g.game_type = 'regular'
    AND g.status = 'complete'
    AND g.under_review = 0
    AND ${playedSql()}
  GROUP BY p.id, p.name, p.team_id, tm.name
  ORDER BY p.sort_order ASC, p.id ASC
`);

const stmtGetPlayoffLeaders = db.prepare(`
  SELECT p.id, p.name, p.team_id, p.picture_url, p.number,
         tm.name AS team_name,
         COUNT(DISTINCT gps.game_id)       AS games_played,
         COALESCE(SUM(gps.pts), 0)         AS pts,
         COALESCE(SUM(gps.ast), 0)         AS ast,
         COALESCE(SUM(gps.reb), 0)         AS reb,
         COALESCE(SUM(gps.stl), 0)         AS stl,
         COALESCE(SUM(gps.blk), 0)         AS blk,
         COALESCE(SUM(gps.turnover), 0)    AS turnover,
         COALESCE(SUM(gps.pf), 0)          AS pf,
         COALESCE(SUM(gps.fg2m), 0)        AS fg2m,
         COALESCE(SUM(gps.fg3m), 0)        AS fg3m,
         COALESCE(SUM(gps.fg4m), 0)        AS fg4m,
         COALESCE(SUM(gps.fg2m_miss), 0)   AS fg2m_miss,
         COALESCE(SUM(gps.fg3m_miss), 0)   AS fg3m_miss,
         COALESCE(SUM(gps.fg4m_miss), 0)   AS fg4m_miss,
         COALESCE(SUM(gps.ftm), 0)         AS ftm,
         COALESCE(SUM(gps.ft_miss), 0)     AS ft_miss
  FROM players p
  LEFT JOIN teams tm ON tm.id = p.team_id
  JOIN game_player_stats gps ON gps.player_id = p.id
  JOIN games g ON g.id = gps.game_id
  WHERE g.season = ?
    AND g.game_type IN ('playoff', 'finals')
    AND g.status = 'complete'
    AND g.under_review = 0
    AND ${playedSql()}
  GROUP BY p.id, p.name, p.team_id, tm.name
  ORDER BY p.sort_order ASC, p.id ASC
`);

const stmtGetLeadersAllTime = db.prepare(`
  SELECT p.id, p.name, p.team_id, p.picture_url, p.number,
         tm.name AS team_name,
         COUNT(DISTINCT gps.game_id)       AS games_played,
         COALESCE(SUM(gps.pts), 0)         AS pts,
         COALESCE(SUM(gps.ast), 0)         AS ast,
         COALESCE(SUM(gps.reb), 0)         AS reb,
         COALESCE(SUM(gps.stl), 0)         AS stl,
         COALESCE(SUM(gps.blk), 0)         AS blk,
         COALESCE(SUM(gps.turnover), 0)    AS turnover,
         COALESCE(SUM(gps.pf), 0)          AS pf,
         COALESCE(SUM(gps.fg2m), 0)        AS fg2m,
         COALESCE(SUM(gps.fg3m), 0)        AS fg3m,
         COALESCE(SUM(gps.fg4m), 0)        AS fg4m,
         COALESCE(SUM(gps.fg2m_miss), 0)   AS fg2m_miss,
         COALESCE(SUM(gps.fg3m_miss), 0)   AS fg3m_miss,
         COALESCE(SUM(gps.fg4m_miss), 0)   AS fg4m_miss,
         COALESCE(SUM(gps.ftm), 0)         AS ftm,
         COALESCE(SUM(gps.ft_miss), 0)     AS ft_miss
  FROM players p
  LEFT JOIN teams tm ON tm.id = p.team_id
  JOIN game_player_stats gps ON gps.player_id = p.id
  JOIN games g ON g.id = gps.game_id
  WHERE g.game_type = 'regular'
    AND g.status = 'complete'
    AND g.under_review = 0
    AND ${playedSql()}
  GROUP BY p.id, p.name, p.team_id, tm.name
  ORDER BY p.sort_order ASC, p.id ASC
`);

const stmtGetLeaderSeasons = db.prepare(`
  SELECT DISTINCT season FROM games
  WHERE game_type = 'regular' AND status = 'complete'
  ORDER BY season DESC
`);

// Team = the one the player suited up for in THAT game (game_player_stats.team_id), not their
// current team — 155 rows differ after trades, which flipped the opponent and W/L on records.
// recordContext() reads player_team_id to pick the side.
const stmtGetGameRecords = db.prepare(`
  SELECT
    p.id AS player_id, p.name, p.number, COALESCE(gps.team_id, p.team_id) AS team_id, gps.team_id AS player_team_id, p.picture_url,
    COALESCE(gt.name, t.name) AS team_name,
    gps.pts, gps.reb, gps.ast, gps.stl, gps.blk,
    gps.fg2m, gps.fg3m, gps.fg4m, gps.fg2m_miss, gps.fg3m_miss, gps.fg4m_miss,
    gps.ftm, gps.ft_miss, gps.turnover, gps.pf,
    g.id AS game_id, g.date, g.season, g.game_type,
    g.team_a_id, g.team_a_name, g.team_a_score,
    g.team_b_id, g.team_b_name, g.team_b_score
  FROM game_player_stats gps
  JOIN players p ON p.id = gps.player_id
  JOIN teams t ON t.id = p.team_id
  LEFT JOIN teams gt ON gt.id = gps.team_id
  JOIN games g ON g.id = gps.game_id
  WHERE g.under_review = 0 AND g.status = 'complete'
    AND ${playedSql()}
  ORDER BY g.sort_order DESC, g.id DESC
`);

const stmtGetGameById = db.prepare(`
  SELECT id, date, team_a_id, team_b_id, team_a_name, team_b_name,
         team_a_score, team_b_score, team_a_to_team, team_b_to_team,
         game_writeup, potg_writeup,
         manual_potg_player_id, co_potg_player_id, co_potg_writeup, under_review, scheduled, season, game_type,
         playoff_round, youtube_url, period_snapshots_json, dnp_players_json, game_log_json,
         status, overtime,
         has_cover, court_id, tip_time, review_locked,
         (SELECT 1 FROM score_games sg WHERE sg.game_id = games.id AND json_type(sg.settings_json, '$.statsPending') = 'object') AS stats_pending,
         (SELECT 1 FROM score_games sg WHERE sg.game_id = games.id AND json_type(sg.settings_json, '$.underReview') = 'object') AS stats_review
  FROM games WHERE id = ?
`);

const stmtGetGameDetailStats = db.prepare(`
  SELECT gps.player_id, gps.team_id,
         gps.pts, gps.ast, gps.reb, gps.stl, gps.blk, gps.turnover, gps.pf,
         gps.fg2m, gps.fg3m, gps.fg4m, gps.fg2m_miss, gps.fg3m_miss, gps.fg4m_miss, gps.ftm, gps.ft_miss, gps.minutes,
         p.name, p.number, p.picture_url,
         t.name AS team_name, t.color AS team_color
  FROM game_player_stats gps
  JOIN players p ON p.id = gps.player_id
  JOIN teams t ON t.id = gps.team_id
  WHERE gps.game_id = ?
    AND ${playedSql()}
  ORDER BY gps.pts DESC
`);

const stmtGetGameStats = db.prepare(`
  SELECT player_id, team_id, pts, ast, reb, stl, blk, turnover,
         fg2m, fg3m, fg4m, fg2m_miss, fg3m_miss, fg4m_miss, ftm, ft_miss, minutes
  FROM game_player_stats
  WHERE game_id = ?
  ORDER BY pts DESC
`);

// p.* still carries the legacy players.positions column, which nothing writes to
// anymore (positions live in player_positions since the normalization) — the
// COALESCE(...) AS positions at the end overrides it in the returned row object
// (duplicate column names: the last one wins), same pattern as stmtGetPlayers.
const stmtGetPlayerWithTeam = db.prepare(`
  SELECT p.*, t.name AS team_name,
         d.height, d.weight, d.hometown, d.school, d.nickname,
         d.wingspan, d.dominant_hand, d.years_playing,
         d.social_instagram, d.social_twitter,
         COALESCE((SELECT json_group_array(pp.position ORDER BY pp.sort_order)
                   FROM player_positions pp WHERE pp.player_id = p.id), '[]') AS positions
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN player_details d ON d.player_id = p.id
  WHERE p.id = ?
`);

const stmtGetPlayerById = db.prepare(`
  SELECT *,
         COALESCE((SELECT json_group_array(pp.position ORDER BY pp.sort_order)
                   FROM player_positions pp WHERE pp.player_id = players.id), '[]') AS positions
  FROM players WHERE id = ?
`);
const stmtGetTeamById      = db.prepare('SELECT * FROM teams WHERE id = ?');
const stmtGetPlayerPhoto   = db.prepare('SELECT picture_url FROM players WHERE id = ?');
const stmtGetAllPlayerPhotoUrls = db.prepare("SELECT id, picture_url FROM players WHERE picture_url IS NOT NULL AND picture_url != ''");
const stmtUpdatePlayerPhoto = db.prepare('UPDATE players SET picture_url = ?, photo_updated_at = ?, photo_updated_by = ? WHERE id = ?');
const stmtGetPlayerPhotoOriginal    = db.prepare('SELECT photo_original FROM players WHERE id = ?');
const stmtUpdatePlayerPhotoOriginal = db.prepare('UPDATE players SET photo_original = ? WHERE id = ?');
const stmtGetCurrentSeason = db.prepare(
  `SELECT MAX(season) AS season FROM games WHERE game_type = 'regular' AND status IN ('final','complete')`
);

const stmtGetSeasonLatestWeek = db.prepare(
  `SELECT (COUNT(*) + 1) / 2 AS week FROM games WHERE season = ? AND game_type = 'regular' AND status IN ('final','complete') AND date <= date('now')`
);

const stmtGetPlayerTotals = db.prepare(`
  SELECT gps.player_id,
         COUNT(DISTINCT gps.game_id) AS games_played,
         SUM(gps.pts)       AS pts,
         SUM(gps.ast)       AS ast,
         SUM(gps.reb)       AS reb,
         SUM(gps.stl)       AS stl,
         SUM(gps.blk)       AS blk,
         SUM(gps.turnover)  AS turnover,
         SUM(gps.pf)        AS pf,
         SUM(gps.fg2m)      AS fg2m,
         SUM(gps.fg3m)      AS fg3m,
         SUM(gps.fg4m)      AS fg4m,
         SUM(gps.fg2m_miss) AS fg2m_miss,
         SUM(gps.fg3m_miss) AS fg3m_miss,
         SUM(gps.fg4m_miss) AS fg4m_miss,
         SUM(gps.ftm)       AS ftm,
         SUM(gps.ft_miss)   AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
    AND g.status = 'complete'
    AND g.under_review = 0
  WHERE gps.player_id = ?
    AND ${playedSql()}
`);

const stmtGetPlayerGameLog = db.prepare(`
  SELECT g.id, g.date, g.season, g.game_type,
         g.team_a_id, g.team_a_name, g.team_a_score,
         g.team_b_id, g.team_b_name, g.team_b_score,
         g.manual_potg_player_id, g.co_potg_player_id,
         CASE WHEN gps.player_id IS NOT NULL AND ${playedSql()} THEN 'played' ELSE 'dnp' END AS status,
         COALESCE(
           gps.team_id,
           (SELECT gps2.team_id
            FROM game_player_stats gps2
            JOIN games g2 ON g2.id = gps2.game_id
            WHERE gps2.player_id = p.id AND g2.season = g.season AND g2.status = 'complete'
              AND ABS(julianday(g2.date) - julianday(g.date)) = (
                SELECT MIN(ABS(julianday(g3.date) - julianday(g.date)))
                FROM game_player_stats gps3
                JOIN games g3 ON g3.id = gps3.game_id
                WHERE gps3.player_id = p.id AND g3.season = g.season AND g3.status = 'complete'
              )
            LIMIT 1),
           p.team_id
         ) AS player_team_id,
         gps.pts, gps.reb, gps.ast, gps.stl, gps.blk,
         gps.fg2m, gps.fg3m, gps.fg4m, gps.fg2m_miss, gps.fg3m_miss, gps.fg4m_miss,
         gps.ftm, gps.ft_miss, gps.turnover, gps.pf
  FROM games g
  JOIN players p ON p.id = ?
  LEFT JOIN game_player_stats gps ON gps.game_id = g.id AND gps.player_id = p.id
  LEFT JOIN game_dnp d ON d.game_id = g.id AND d.player_id = p.id
  WHERE g.status = 'complete' AND COALESCE(g.under_review, 0) = 0
    AND (gps.player_id IS NOT NULL OR d.player_id IS NOT NULL)
  ORDER BY g.date DESC, g.id DESC
`);

const stmtGetPlayerPotgCandidates = db.prepare(`
  SELECT g.id, g.date, g.team_a_id, g.team_a_name, g.team_a_score,
         g.team_b_id, g.team_b_name, g.team_b_score, g.potg_writeup,
         g.manual_potg_player_id, g.co_potg_player_id, g.co_potg_writeup,
         gps.team_id AS player_team_id,
         gps.pts, gps.reb, gps.ast, gps.stl, gps.blk,
         gps.fg2m, gps.fg3m, gps.fg4m, gps.fg2m_miss, gps.fg3m_miss, gps.fg4m_miss, gps.ftm, gps.ft_miss
  FROM games g
  JOIN game_player_stats gps ON gps.game_id = g.id AND gps.player_id = @id
  WHERE g.status = 'complete'
    AND (g.potg_writeup != '' OR (g.co_potg_player_id = @id AND g.co_potg_writeup != ''))
  ORDER BY g.id DESC
`);

const stmtGetPlayerCareerHighs = db.prepare(`
  SELECT MAX(pts) AS pts, MAX(reb) AS reb, MAX(ast) AS ast,
         MAX(stl) AS stl, MAX(blk) AS blk, MAX(fg3m) AS fg3m, MAX(fg4m) AS fg4m
  FROM game_player_stats WHERE player_id = ?
`);

const stmtGetPlayerAwards = db.prepare(
  'SELECT * FROM awards WHERE player_id = ? ORDER BY season DESC'
);

// How many regular-season games a team played in a season — the denominator for the
// Iron Man badge (games_played === this, not some fixed schedule-length constant, since
// season length varies).
const stmtGetTeamGamesCount = db.prepare(`
  SELECT COUNT(*) AS c FROM games
  WHERE season = ? AND game_type = 'regular' AND status = 'complete' AND under_review = 0
    AND (team_a_id = ? OR team_b_id = ?)
`);

const stmtGetSeasonAwards = db.prepare(`
  SELECT a.id, a.award_type, a.season, a.notes, a.player_id, a.team_id,
         p.name AS player_name, p.picture_url,
         t.name AS team_name, t.color AS team_color,
         COALESCE(s.games_played, 0) AS games_played,
         COALESCE(s.pts,        0)   AS pts,
         COALESCE(s.ast,        0)   AS ast,
         COALESCE(s.reb,        0)   AS reb,
         COALESCE(s.stl,        0)   AS stl,
         COALESCE(s.blk,        0)   AS blk,
         COALESCE(s.fg2m,       0)   AS fg2m,
         COALESCE(s.fg3m,       0)   AS fg3m,
         COALESCE(s.fg4m,       0)   AS fg4m,
         COALESCE(s.fg2m_miss,  0)   AS fg2m_miss,
         COALESCE(s.fg3m_miss,  0)   AS fg3m_miss,
         COALESCE(s.fg4m_miss,  0)   AS fg4m_miss,
         COALESCE(s.ftm,        0)   AS ftm,
         COALESCE(s.ft_miss,    0)   AS ft_miss
  FROM awards a
  LEFT JOIN players p ON p.id = a.player_id
  LEFT JOIN teams t ON t.id = COALESCE(NULLIF(a.team_id, ''), p.team_id)
  LEFT JOIN (
    SELECT gps.player_id,
           COUNT(DISTINCT gps.game_id) AS games_played,
           SUM(gps.pts)       AS pts,
           SUM(gps.ast)       AS ast,
           SUM(gps.reb)       AS reb,
           SUM(gps.stl)       AS stl,
           SUM(gps.blk)       AS blk,
           SUM(gps.fg2m)      AS fg2m,
           SUM(gps.fg3m)      AS fg3m,
           SUM(gps.fg4m)      AS fg4m,
           SUM(gps.fg2m_miss) AS fg2m_miss,
           SUM(gps.fg3m_miss) AS fg3m_miss,
           SUM(gps.fg4m_miss) AS fg4m_miss,
           SUM(gps.ftm)       AS ftm,
           SUM(gps.ft_miss)   AS ft_miss
    FROM game_player_stats gps
    JOIN games g ON g.id = gps.game_id
      AND g.season        = @season
      AND g.game_type     = 'regular'
      AND g.under_review  = 0
      AND g.status        = 'complete'
    WHERE ${playedSql()}
    GROUP BY gps.player_id
  ) s ON s.player_id = a.player_id
  WHERE a.season = @season
  ORDER BY a.id ASC
`);

const stmtGetAwardSeasons = db.prepare(
  'SELECT DISTINCT season FROM awards ORDER BY season DESC'
);

const stmtGetGameDnpPlayers = db.prepare(`
  SELECT p.id, p.name, dt.resolved_team_id AS team_id, t.name AS team_name
  FROM (
    SELECT d.player_id,
           COALESCE(
             (SELECT gps2.team_id
              FROM game_player_stats gps2
              JOIN games g2 ON g2.id = gps2.game_id
              WHERE gps2.player_id = d.player_id AND g2.season = g.season AND g2.status = 'complete'
                AND ABS(julianday(g2.date) - julianday(g.date)) = (
                  SELECT MIN(ABS(julianday(g3.date) - julianday(g.date)))
                  FROM game_player_stats gps3
                  JOIN games g3 ON g3.id = gps3.game_id
                  WHERE gps3.player_id = d.player_id AND g3.season = g.season AND g3.status = 'complete'
                )
              LIMIT 1),
             (SELECT team_id FROM players WHERE id = d.player_id)
           ) AS resolved_team_id
    FROM game_dnp d
    JOIN games g ON g.id = d.game_id
    WHERE d.game_id = ?
  ) dt
  JOIN players p ON p.id = dt.player_id
  JOIN teams t ON t.id = dt.resolved_team_id
  ORDER BY t.sort_order, p.sort_order
`);

const stmtUpdateGameRecap   = db.prepare('UPDATE games SET game_writeup = ? WHERE id = ?');
const stmtUpdateGameYoutube = db.prepare('UPDATE games SET youtube_url = ? WHERE id = ?');
const stmtUpdateGameCover   = db.prepare('UPDATE games SET social_cover_data_url = ?, has_cover = (CASE WHEN LENGTH(?) > 0 THEN 1 ELSE 0 END) WHERE id = ?');
const stmtUpdateGamePotg    = db.prepare('UPDATE games SET potg_writeup = ?, manual_potg_player_id = ? WHERE id = ?');
const stmtUpdateGameReview  = db.prepare('UPDATE games SET under_review = ? WHERE id = ?');
const stmtUpdateGameAll     = db.prepare(`
  UPDATE games
  SET game_writeup=?, potg_writeup=?, manual_potg_player_id=?, co_potg_player_id=?, co_potg_writeup=?, youtube_url=?, under_review=?, date=?
  WHERE id=?
`);

export function updateGameRecap(id, writeup)        { stmtUpdateGameRecap.run(writeup, id); }
export function updateGameYoutube(id, url)          { stmtUpdateGameYoutube.run(url, id); }
// Bumped on every cover write so server.js's cover-version memo drops its old hashes at once.
let gameCoverWrites = 0;
export function getGameCoverWrites()                 { return gameCoverWrites; }
export function updateGameCover(id, dataUrl)        { stmtUpdateGameCover.run(dataUrl, dataUrl, id); gameCoverWrites++; }
export function updateGamePotg(id, writeup, player) { stmtUpdateGamePotg.run(String(writeup || ''), String(player || ''), id); }export function updateGameReview(id, flag)          { stmtUpdateGameReview.run(flag ? 1 : 0, id); }
const stmtDeleteGameStats = db.prepare('DELETE FROM game_player_stats WHERE game_id = ?');
const stmtDeleteGameDnp   = db.prepare('DELETE FROM game_dnp WHERE game_id = ?');
const stmtDeleteGame      = db.prepare('DELETE FROM games WHERE id = ?');

export function deleteGame(id) {
  const game = db.prepare('SELECT season FROM games WHERE id = ?').get(id);
  stmtDeleteGameStats.run(id);
  stmtDeleteGameDnp.run(id);
  stmtDeleteGame.run(id);
  recomputePlayerTotals(game?.season ?? null);
}

const stmtCreateGame = db.prepare(`
  INSERT INTO games (id, date, team_a_id, team_b_id, team_a_name, team_b_name,
    team_a_score, team_b_score, season, game_type, series_id, scheduled, sort_order, status)
  VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, 0, 'scheduled')
`);
export function createGame({ date, teamAId, teamBId, season, gameType, seriesId }) {
  const teamA = stmtGetTeamById.get(teamAId);
  const teamB = stmtGetTeamById.get(teamBId);
  if (!teamA || !teamB) throw new Error('Invalid team IDs');
  if (teamAId === teamBId) throw new Error('Teams must be different');
  const id = `game_sched_${Date.now()}`;
  stmtCreateGame.run(id, date, teamAId, teamBId, teamA.name, teamB.name, Number(season), gameType || 'regular', seriesId || '');
  return id;
}

const stmtMarkFinal = db.prepare(`
  UPDATE games
  SET team_a_score=?, team_b_score=?, scheduled=0, under_review=0,
      status='final', overtime=?
  WHERE id=?
`);
const stmtSetOvertime = db.prepare(`UPDATE games SET overtime=? WHERE id=?`);

const stmtImportScores = db.prepare(`
  UPDATE games
  SET team_a_score=?, team_b_score=?, scheduled=0, under_review=0,
      status='complete', overtime=?,
      period_snapshots_json=?, game_log_json=?,
      team_a_to_team=?, team_b_to_team=?
  WHERE id=?
`);
const stmtInsertGameStat = db.prepare(`
  INSERT OR REPLACE INTO game_player_stats
    (game_id, player_id, team_id, pts, ast, reb, stl, blk, turnover, pf,
     fg2m, fg3m, fg4m, fg2m_miss, fg3m_miss, fg4m_miss, ftm, ft_miss, minutes)
  VALUES
    (@game_id,@player_id,@team_id,@pts,@ast,@reb,@stl,@blk,@turnover,@pf,
     @fg2m,@fg3m,@fg4m,@fg2m_miss,@fg3m_miss,@fg4m_miss,@ftm,@ft_miss,@minutes)
`);
const stmtInsertDnp      = db.prepare('INSERT OR IGNORE INTO game_dnp (game_id, player_id) VALUES (?,?)');
const stmtGetPlayerTeam  = db.prepare('SELECT team_id FROM players WHERE id = ?');

// The review lock (see the review_locked column).
const stmtSetReviewLock = db.prepare('UPDATE games SET review_locked = ? WHERE id = ?');
export function setGameReviewLocked(gameId, on) { stmtSetReviewLock.run(on ? 1 : 0, gameId); }
// A finished game's final score corrected (its box score stays; status untouched).
const stmtSetFinalScore = db.prepare('UPDATE games SET team_a_score = ?, team_b_score = ? WHERE id = ?');
export function setGameFinalScore(gameId, a, b) { stmtSetFinalScore.run(Number(a), Number(b), gameId); }
export function markGameFinal(gameId, { teamAScore, teamBScore, overtime = 0 }) {
  stmtMarkFinal.run(Number(teamAScore), Number(teamBScore), Number(overtime) || 0, gameId);
}

// Fields an admin can hand-correct on a single box score line. `pts` is deliberately excluded —
// it's always re-derived from the made-shot fields below so it can't drift out of sync with them.
export const EDITABLE_STAT_FIELDS = new Set([
  'ast', 'reb', 'stl', 'blk', 'turnover', 'pf',
  'fg2m', 'fg3m', 'fg4m', 'fg2m_miss', 'fg3m_miss', 'fg4m_miss', 'ftm', 'ft_miss',
]);

const stmtGetGamePlayerStat = db.prepare('SELECT * FROM game_player_stats WHERE game_id = ? AND player_id = ?');
export function getGamePlayerStat(gameId, playerId) { return stmtGetGamePlayerStat.get(gameId, playerId); }

const stmtRecalcPts = db.prepare(`
  UPDATE game_player_stats SET pts = fg2m*2 + fg3m*3 + fg4m*4 + ftm
  WHERE game_id = ? AND player_id = ?
`);

// One-field correction to an already-imported box score line, for fixing a single mistyped
// stat without re-importing (and overwriting) the whole game. pts is recomputed from the made-
// shot fields on every call so a fg2m/fg3m/fg4m/ftm edit can never leave pts stale.
export function updateGamePlayerStat(gameId, playerId, field, value) {
  if (!EDITABLE_STAT_FIELDS.has(field)) throw new Error(`Field "${field}" is not editable`);
  const val = Number(value) | 0;
  db.prepare(`UPDATE game_player_stats SET ${field} = ? WHERE game_id = ? AND player_id = ?`).run(val, gameId, playerId);
  stmtRecalcPts.run(gameId, playerId);
  const game = db.prepare('SELECT season FROM games WHERE id = ?').get(gameId);
  recomputePlayerTotals(game?.season ?? null);
  return stmtGetGamePlayerStat.get(gameId, playerId);
}

const stmtGetLogsForGame = db.prepare(`
  SELECT * FROM admin_logs WHERE path LIKE ? ORDER BY created_at DESC LIMIT ?
`);
export function getStatCorrectionsForGame(gameId, limit = 50) {
  return stmtGetLogsForGame.all(`/admin/games/${gameId}/stats/%`, limit);
}
// Regular season, playoff or finals (admin game page, Settings).
const stmtSetGameType = db.prepare(`UPDATE games SET game_type=? WHERE id=?`);
const stmtSetGameCourt = db.prepare('UPDATE games SET court_id = ? WHERE id = ?');
// Same court for several games at once (e.g. every game on one game day).
export const setGamesCourt = db.transaction((gameIds, courtId) => {
  for (const id of gameIds) stmtSetGameCourt.run(courtId || '', id);
});

// Tip-off time for several games at once ('HH:MM', anything else clears it).
const stmtSetGameTipTime = db.prepare('UPDATE games SET tip_time = ? WHERE id = ?');
export const setGamesTipTime = db.transaction((gameIds, tipTime) => {
  const t = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(tipTime || '')) ? String(tipTime) : '';
  for (const id of gameIds) stmtSetGameTipTime.run(t, id);
});

export function setGameType(gameId, type) {
  if (['regular', 'playoff', 'finals'].includes(type)) stmtSetGameType.run(type, gameId);
}
export function setGameOvertime(gameId, overtime) {
  stmtSetOvertime.run(Number(overtime) || 0, gameId);
}

export function importGameResults(gameId, { teamAScore, teamBScore, periodSnapshots, gameLog, dnpPlayerIds, playerStats, season, teamATeamTurnovers, teamBTeamTurnovers }) {
  const otCount = Math.max(0, (periodSnapshots || []).length - 4);
  const t1 = Date.now();
  db.transaction(() => {
    stmtDeleteGameStats.run(gameId);
    stmtDeleteGameDnp.run(gameId);
    stmtImportScores.run(
      Number(teamAScore), Number(teamBScore),
      otCount,
      JSON.stringify(periodSnapshots || []),
      JSON.stringify(Array.isArray(gameLog) ? gameLog : []),
      Number(teamATeamTurnovers) || 0, Number(teamBTeamTurnovers) || 0,
      gameId
    );
    // A player in both lists: an empty line is the DNP's leftover (skip the stat row); a line
    // with real stats means they played (skip the DNP mark). Same rule as playedSql().
    const dnpIds = new Set((dnpPlayerIds || []).filter(Boolean));
    const keptDnp = new Set(dnpIds);
    for (const [playerId, s] of Object.entries(playerStats || {})) {
      if (dnpIds.has(playerId)) {
        const hasStats = ['pts', 'ast', 'reb', 'stl', 'blk', 'to', 'pf', 'fg2m', 'fg3m', 'fg4m',
          'fg2m_miss', 'fg3m_miss', 'fg4m_miss', 'ftm', 'ft_miss'].some(k => (s[k] | 0) !== 0);
        if (!hasStats) continue;
        keptDnp.delete(playerId);
        console.warn(`[importGameResults] ${gameId}: ${playerId} is marked DNP but has stats — keeping the stats, dropping the DNP mark`);
      }
      const row = stmtGetPlayerTeam.get(playerId);
      stmtInsertGameStat.run({
        game_id: gameId, player_id: playerId, team_id: row?.team_id || '',
        pts: s.pts|0, ast: s.ast|0, reb: s.reb|0, stl: s.stl|0, blk: s.blk|0,
        turnover: s.to|0, pf: s.pf|0,
        fg2m: s.fg2m|0, fg3m: s.fg3m|0, fg4m: s.fg4m|0,
        fg2m_miss: s.fg2m_miss|0, fg3m_miss: s.fg3m_miss|0, fg4m_miss: s.fg4m_miss|0,
        ftm: s.ftm|0, ft_miss: s.ft_miss|0,
        minutes: String(s.min || ''),
      });
    }
    for (const pid of keptDnp) stmtInsertDnp.run(gameId, pid);
  })();
  console.log(`[importGameResults] transaction=${Date.now() - t1}ms`);
  const t2 = Date.now();
  recomputePlayerTotals(season);
  console.log(`[importGameResults] recomputePlayerTotals=${Date.now() - t2}ms`);
}

export function updateGameAll(id, { game_writeup, potg_writeup, manual_potg_player_id, co_potg_player_id, co_potg_writeup, youtube_url, under_review, date }) {
  stmtUpdateGameAll.run(
    String(game_writeup || ''),
    String(potg_writeup || ''),
    String(manual_potg_player_id || ''),
    String(co_potg_player_id || ''),
    String(co_potg_writeup || ''),
    String(youtube_url || ''),
    under_review ? 1 : 0,
    String(date || ''),
    id
  );
}

// The ticker shows the latest 30 games (TICKER_LIMIT in views/ticker.js); the extra rows are
// headroom so a playoff series cut off at the 30th game can still show its earlier games.
const stmtGetTickerGames = db.prepare(`
  SELECT id, date, team_a_id, team_b_id, team_a_name, team_b_name, team_a_score, team_b_score,
         game_type, season, series_id, scheduled, period_snapshots_json, overtime, status, tip_time
  FROM games
  WHERE status IN ('scheduled','final','complete')
  ORDER BY date DESC, id DESC
  LIMIT 36
`);

// Completed games in the same season + game_type, for tallying a playoff/finals series'
// win count "as of" a given game (the ticker's series line, the writers' SITUATION line).
// getSeriesRecordForGame groups them by the two teams: series_id is optional and was missing
// on a Game 2 once.
const stmtGetSeriesCompletedGames = db.prepare(`
  SELECT id, date, team_a_id, team_b_id, team_a_score, team_b_score, series_id
  FROM games
  WHERE season = ? AND game_type = ? AND status IN ('final','complete')
  ORDER BY date ASC, id ASC
`);

// The playoff format, from the Season format text on /admin/season (lib/series-format.js):
// how many wins each side of a semifinal and the Finals needs.
export function getSeriesFormat() { return parseSeasonFormat(getSetting('season_format', '')); }

// highTeamId only matters when a round is "twice to beat" (the higher seed needs 1 win, the
// lower seed 2; see seriesState() in views/playoffs.js, which reads the same format). A
// best-of-N or one-game round is symmetric, so seeding is ignored. Pass null/omit when the
// caller doesn't know seeding — a twice-to-beat series then won't report as decided, the
// safe default over guessing wrong.
export function getSeriesRecordForGame(game, highTeamId = null) {
  if (!game || (game.game_type !== 'playoff' && game.game_type !== 'finals')) return null;
  // The two teams, never series_id: a Game 2 scheduled without the series tag (semi-2) was
  // counted on its own, so Black eliminating Maroon 2-0 read as "forcing a deciding game"
  // (2026-11-11). Within one season and game type a pair only ever meets in one series.
  const keyOf = (g) => [g.team_a_id, g.team_b_id].sort().join('_');
  const myKey = keyOf(game);
  const rows = stmtGetSeriesCompletedGames.all(game.season, game.game_type)
    .filter(g => keyOf(g) === myKey && (g.date < game.date || (g.date === game.date && g.id <= game.id)));

  let teamAWins = 0, teamBWins = 0;
  for (const g of rows) {
    if (Number(g.team_a_score) === 0 && Number(g.team_b_score) === 0) continue;
    const winnerId = Number(g.team_a_score) > Number(g.team_b_score) ? g.team_a_id : g.team_b_id;
    if (winnerId === game.team_a_id) teamAWins++; else teamBWins++;
  }

  let decided = false, winnerTeamId = null;
  const fmt = getSeriesFormat();
  const r = game.game_type === 'finals' ? fmt.finals : fmt.semis;
  if (r.kind !== 'twice') {
    decided = teamAWins >= r.high || teamBWins >= r.high;
    winnerTeamId = teamAWins >= r.high ? game.team_a_id : teamBWins >= r.high ? game.team_b_id : null;
  } else if (highTeamId) {
    const lowTeamId = highTeamId === game.team_a_id ? game.team_b_id : game.team_a_id;
    const highWins  = highTeamId === game.team_a_id ? teamAWins : teamBWins;
    const lowWins   = highTeamId === game.team_a_id ? teamBWins : teamAWins;
    decided = highWins >= r.high || lowWins >= r.low;
    winnerTeamId = highWins >= r.high ? highTeamId : lowWins >= r.low ? lowTeamId : null;
  }

  return { teamAWins, teamBWins, decided, winnerTeamId };
}

const stmtGetLastFinalsGame = db.prepare(`
  SELECT * FROM games WHERE season = ? AND game_type = 'finals'
  ORDER BY date DESC, id DESC LIMIT 1
`);

// Whether this season's best-of-N finals series has been decided, and by whom.
// Reuses getSeriesRecordForGame against the most recent finals game on record —
// that function already tallies completed games in the series regardless of
// whether the latest row is itself played yet.
export function getFinalsSeriesResult(season) {
  const game = stmtGetLastFinalsGame.get(String(season));
  if (!game) return null;
  const rec = getSeriesRecordForGame(game);
  if (!rec) return null;
  return {
    ...rec,
    teamAId:   game.team_a_id,
    teamBId:   game.team_b_id,
    teamAName: game.team_a_name,
    teamBName: game.team_b_name,
    winnerTeamName: rec.winnerTeamId === game.team_a_id ? game.team_a_name
      : rec.winnerTeamId === game.team_b_id ? game.team_b_name
      : null,
  };
}

const stmtRecentPlayedGames = db.prepare(`
  SELECT id, date, team_a_name, team_b_name, team_a_score, team_b_score,
         game_type, season, under_review, status
  FROM games
  WHERE status IN ('final','complete')
  ORDER BY date DESC, id DESC
  LIMIT 5
`);
const stmtScheduledGames = db.prepare(`
  SELECT id, date, team_a_name, team_b_name, game_type, season
  FROM games
  WHERE scheduled = 1
  ORDER BY date ASC, id ASC
  LIMIT 3
`);
const stmtGamesUnderReview = db.prepare(
  `SELECT COUNT(*) AS n FROM games WHERE under_review = 1`
);
const stmtCountActivePlayers = db.prepare(
  `SELECT COUNT(*) AS n FROM players WHERE status != 'inactive'`
);
const stmtCountPlayedGames = db.prepare(
  `SELECT COUNT(*) AS n FROM games WHERE status IN ('final','complete')`
);

export function getRecentPlayedGames()               { return stmtRecentPlayedGames.all(); }
export function getScheduledGames()                  { return stmtScheduledGames.all(); }
export function getGamesUnderReviewCount()           { return stmtGamesUnderReview.get()?.n ?? 0; }
// markGameFinal and setGameOvertime are exported alongside importGameResults above
export function getPlayerSeasonLines(season = null)   { return stmtGetPlayerSeasonLines.all({ season: season == null ? null : String(season) }); }
export function getSeasonPointsByGame(season) {
  const out = {};
  for (const r of stmtGetSeasonPointsByGame.all(String(season))) (out[r.player_id] ||= []).push(r.pts || 0);
  return out;
}
export function getPlayerSeasonTotalsLite()           { return stmtGetPlayerSeasonTotalsLite.all(); }
// Which of the player's played runs this one is (1 = their first): the Papawis share cards'
// "RUN #4". Same "played" as the counts above, up to and including this run.
// "RUN #n": the player's scored runs up to and including this one (a run is scored before it's
// closed out, so counting closed-out runs gave RUN #0 in between). Same as profiles count.
export function getPapawisRunNumber(playerId, run) {
  return db.prepare(`SELECT COUNT(DISTINCT l.run_id) AS n FROM papawis_stat_lines l JOIN papawis_games g ON g.id = l.run_id
    WHERE l.player_id = ? AND (g.date < ? OR (g.date = ? AND g.id <= ?))`).get(playerId, run.date, run.date, run.id).n;
}
export function getPapawisPlayedCounts() {
  return Object.fromEntries(stmtGetPapawisPlayedCounts.all().map(r => [r.player_id, r.n]));
}
export function getActivePlayerCount()               { return stmtCountActivePlayers.get()?.n ?? 0; }
export function getPlayedGamesCount()                { return stmtCountPlayedGames.get()?.n ?? 0; }
export function getTickerGames()                     { return stmtGetTickerGames.all(); }
export function getGameRecords()                     { return stmtGetGameRecords.all(); }
export function getAllTeams()                        { return stmtGetTeams.all(); }
export function getAllPlayers()                      { return stmtGetPlayers.all(); }
export function getAllGames()                        { return stmtGetGames.all(); }
export function getGameCover(id)                    { return stmtGetGameCover.get(id); }
export function getTeamSeasonStats(season) {
  const rows = stmtGetTeamSeasonStats.all(String(season));
  const teamOnly = {};
  for (const r of stmtGetTeamOnlyTurnovers.all(String(season), String(season))) {
    teamOnly[r.team_id] = (teamOnly[r.team_id] || 0) + r.turnover;
  }
  for (const r of rows) r.turnover += teamOnly[r.team_id] || 0;
  return rows;
}
export function getTeamRecords(season)              { return stmtGetTeamRecords.all(String(season), String(season)); }
// Regular-season games each team has played (complete, not under review) — the denominator
// for the attendance rules in lib/qualification.js. { [team_id]: games }
const stmtGetTeamGameCounts = db.prepare(`
  SELECT team_id, COUNT(*) AS games FROM (
    SELECT team_a_id AS team_id FROM games
    WHERE season = ? AND game_type = 'regular' AND status = 'complete' AND under_review = 0
    UNION ALL
    SELECT team_b_id FROM games
    WHERE season = ? AND game_type = 'regular' AND status = 'complete' AND under_review = 0
  )
  GROUP BY team_id
`);
export function getTeamGameCounts(season) {
  return Object.fromEntries(stmtGetTeamGameCounts.all(String(season), String(season)).map(r => [r.team_id, r.games]));
}
export function getTeamPointsForAgainst(season)     { return stmtGetTeamPointsForAgainst.all(String(season), String(season)); }
// Records *entering* `date` — strictly earlier game days only, so the game itself (and the
// other game played the same day) aren't counted. Each team plays at most once per date.
export function getTeamRecordsAsOf(season, date)   { return stmtGetTeamRecordsAsOf.all(season, date, season, date); }
// A player who has since moved teams still shows the team they actually played that season
// for, not their current live team — same "team a player earned it with" rule getPlayerTeamIdForSeason
// applies to awards (see below). Defined further down in this file but hoisted, so usable here.
function withSeasonTeam(p, season) {
  const teamId = getPlayerTeamIdForSeason(p.id, season);
  if (!teamId || teamId === p.team_id) return p;
  const team = stmtGetTeamById.get(teamId);
  return team ? { ...p, team_id: teamId, team_name: team.name } : p;
}
export function getLeaders(season)                  { return stmtGetLeaders.all(String(season)).map(p => withSeasonTeam(p, season)); }
export function getPlayoffLeaders(season)           { return stmtGetPlayoffLeaders.all(String(season)).map(p => withSeasonTeam(p, season)); }
export function getLeadersAllTime()                 { return stmtGetLeadersAllTime.all(); }
export function getLeaderSeasons()                  { return stmtGetLeaderSeasons.all().map(r => r.season); }
export function getGameById(id)                     { return stmtGetGameById.get(id); }
export function getGameDetailStats(gameId)          { return stmtGetGameDetailStats.all(gameId); }
export function getGameStats(gameId)                { return stmtGetGameStats.all(gameId); }
export function getPlayerWithTeam(id)               { return stmtGetPlayerWithTeam.get(id); }
export function getPlayerById(id)                   { return stmtGetPlayerById.get(id); }
export function getTeamById(id)                     { return stmtGetTeamById.get(id); }
export function getPlayerTotals(playerId)           { return stmtGetPlayerTotals.get(playerId); }
export function getPlayerGameLog(playerId)          { return stmtGetPlayerGameLog.all(playerId); }
export function getPlayerPotgCandidates(id)         { return stmtGetPlayerPotgCandidates.all({ id }); }
export function getPlayerCareerHighs(playerId)      { return stmtGetPlayerCareerHighs.get(playerId); }
// Career highs from games strictly before `date` — lets a recap say "new career high" about
// the game it's describing without counting that game (or anything played after it).
const stmtGetPlayerCareerHighsBefore = db.prepare(`
  SELECT COUNT(*) AS gp, MAX(gps.pts) AS pts, MAX(gps.reb) AS reb, MAX(gps.ast) AS ast,
         MAX(gps.stl) AS stl, MAX(gps.blk) AS blk, MAX(gps.fg3m) AS fg3m
  FROM game_player_stats gps JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND g.date < ? AND g.under_review = 0 AND g.status = 'complete'
    AND ${playedSql()}
`);
export function getPlayerCareerHighsBefore(playerId, date) { return stmtGetPlayerCareerHighsBefore.get(playerId, date); }
// Every played line in a public, complete game, oldest first, for career feats (lib/feats.js):
// one player's, several players', one season's, or the whole league's (firsts in WKND history).
const FEAT_LINE_SQL = `
  SELECT gps.player_id, gps.game_id, gps.team_id, p.name, p.team_id AS player_team_now,
         g.date, g.season, g.game_type, g.team_a_id, g.team_a_name, g.team_a_score, g.team_b_id, g.team_b_name, g.team_b_score,
         COALESCE(gps.pts, 0) AS pts, COALESCE(gps.reb, 0) AS reb, COALESCE(gps.ast, 0) AS ast,
         COALESCE(gps.stl, 0) AS stl, COALESCE(gps.blk, 0) AS blk, COALESCE(gps.fg3m, 0) AS fg3m
  FROM game_player_stats gps JOIN games g ON g.id = gps.game_id JOIN players p ON p.id = gps.player_id
  WHERE g.status = 'complete' AND COALESCE(g.under_review, 0) = 0 AND ${playedSql()}`;
const stmtFeatLinesFor = db.prepare(`${FEAT_LINE_SQL} AND gps.player_id IN (SELECT value FROM json_each(?)) ORDER BY g.date, g.id`);
const stmtFeatLinesSeason = db.prepare(`${FEAT_LINE_SQL} AND CAST(g.season AS TEXT) = ? ORDER BY g.date, g.id`);
const stmtFeatLinesAll = db.prepare(`${FEAT_LINE_SQL} ORDER BY g.date, g.id`);
export function getFeatLines({ playerIds = null, season = null } = {}) {
  if (playerIds) return stmtFeatLinesFor.all(JSON.stringify([...playerIds]));
  if (season != null) return stmtFeatLinesSeason.all(String(season));
  return stmtFeatLinesAll.all();
}
// League single-game records, for the AI writers' highlights (server.js gameHighlights): the
// best in every other game up to this one's date — same-day games count, so two 30-point
// nights on one game day can't both be "the record". Box scores go back to Season 3.
// The best one-game `stat` by anyone: { v, name, date, holders } or undefined. holders = every
// player who reached that best, in date order, each with how many times — a record of 6 threes
// shared by Salazar and Angeles (twice) must be said as shared, never credited to one of them.
const LEAGUE_BEST_STATS = ['pts', 'reb', 'ast', 'stl', 'blk', 'fg3m'];
const stmtsLeagueBestBefore = Object.fromEntries(LEAGUE_BEST_STATS.map(k => [k, db.prepare(`
  SELECT gps.${k} AS v, p.name, g.date, g.season
  FROM game_player_stats gps JOIN games g ON g.id = gps.game_id JOIN players p ON p.id = gps.player_id
  WHERE g.date <= ? AND g.id <> ? AND g.under_review = 0 AND g.status = 'complete'
    AND gps.${k} = (
      SELECT MAX(gps2.${k}) FROM game_player_stats gps2 JOIN games g2 ON g2.id = gps2.game_id
      WHERE g2.date <= ? AND g2.id <> ? AND g2.under_review = 0 AND g2.status = 'complete'
    )
  ORDER BY g.date ASC
`)]));
export function getLeagueBestBefore(stat, game) {
  const rows = stmtsLeagueBestBefore[stat]?.all(game.date, game.id, game.date, game.id) || [];
  if (!rows.length) return undefined;
  const holders = [];
  for (const r of rows) {
    const h = holders.find(x => x.name === r.name);
    if (h) { h.times++; if (!h.seasons.includes(r.season)) h.seasons.push(r.season); } else holders.push({ name: r.name, date: r.date, times: 1, seasons: [r.season] });
  }
  return { v: rows[0].v, name: rows[0].name, date: rows[0].date, holders };
}
// The most points one team scored in any other game up to this one's date: { v, team, date }.
const stmtTeamBestScoreBefore = db.prepare(`
  SELECT v, team, date, season FROM (
    SELECT team_a_score AS v, team_a_name AS team, date, season FROM games WHERE date <= ? AND id <> ? AND under_review = 0 AND status IN ('final','complete')
    UNION ALL
    SELECT team_b_score AS v, team_b_name AS team, date, season FROM games WHERE date <= ? AND id <> ? AND under_review = 0 AND status IN ('final','complete')
  ) ORDER BY v DESC, date ASC LIMIT 1
`);
export function getTeamBestScoreBefore(game) { return stmtTeamBestScoreBefore.get(game.date, game.id, game.date, game.id); }
// A player's points in every game on record before `date` (Season 3 on).
const stmtCareerPointsBefore = db.prepare(`
  SELECT COALESCE(SUM(gps.pts), 0) AS pts, COUNT(*) AS gp
  FROM game_player_stats gps JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND g.date < ? AND g.under_review = 0 AND g.status = 'complete'
    AND ${playedSql()}
`);
export function getCareerPointsBefore(playerId, date) { return stmtCareerPointsBefore.get(playerId, date); }
export function getPlayerAwards(playerId)           { return stmtGetPlayerAwards.all(playerId); }
export function getTeamGamesCount(teamId, season)   { return stmtGetTeamGamesCount.get(String(season), teamId, teamId)?.c ?? 0; }
export function getSeasonAwards(season)             { return stmtGetSeasonAwards.all({ season }); }

// ── AI player analysis (Coach's Note) ────────────────────────────────────────

// Career totals + positions for every player who has logged a game — used to
// build position-peer averages for the coach analysis. Mirrors getPlayerTotals'
// own aggregation (complete, non-under-review games) but for the whole league.
const stmtGetAllPlayerCareerTotals = db.prepare(`
  SELECT gps.player_id,
         COALESCE((SELECT json_group_array(pp.position) FROM player_positions pp WHERE pp.player_id = gps.player_id), '[]') AS positions,
         COUNT(DISTINCT gps.game_id) AS games_played,
         SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
         SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover,
         SUM(gps.fg2m) AS fg2m, SUM(gps.fg3m) AS fg3m, SUM(gps.fg4m) AS fg4m,
         SUM(gps.fg2m_miss) AS fg2m_miss, SUM(gps.fg3m_miss) AS fg3m_miss, SUM(gps.fg4m_miss) AS fg4m_miss,
         SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id AND g.status = 'complete' AND g.under_review = 0
  WHERE ${playedSql()}
  GROUP BY gps.player_id
  HAVING games_played > 0
`);
export function getAllPlayerCareerTotals()          { return stmtGetAllPlayerCareerTotals.all(); }

const stmtGetCoachAnalysis  = db.prepare('SELECT * FROM ai_player_analysis WHERE player_id = ?');
const stmtSaveCoachAnalysis = db.prepare(`
  INSERT INTO ai_player_analysis (player_id, generated_at, model, provider, stat_snapshot, analysis, focus_tag)
  VALUES (@player_id, @generated_at, @model, @provider, @stat_snapshot, @analysis, @focus_tag)
  ON CONFLICT(player_id) DO UPDATE SET
    generated_at=excluded.generated_at, model=excluded.model, provider=excluded.provider,
    stat_snapshot=excluded.stat_snapshot, analysis=excluded.analysis, focus_tag=excluded.focus_tag
`);
const stmtGetAllCoachAnalyses = db.prepare(`
  SELECT a.*, p.name AS player_name, t.name AS team_name
  FROM ai_player_analysis a
  JOIN players p ON p.id = a.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  ORDER BY a.generated_at DESC
`);

export function getCoachAnalysis(playerId)          { return stmtGetCoachAnalysis.get(playerId); }
export function saveCoachAnalysis(data)             { stmtSaveCoachAnalysis.run({ generated_at: Date.now(), ...data }); }
export function getAllCoachAnalyses()               { return stmtGetAllCoachAnalyses.all(); }
export function getAwardSeasons()                   { return stmtGetAwardSeasons.all().map(r => r.season); }

const stmtUpsertAward = db.prepare(
  `INSERT OR REPLACE INTO awards (id, season, award_type, player_id, team_id, notes, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
);
const stmtDeleteAward       = db.prepare('DELETE FROM awards WHERE id = ?');
const stmtClearAwardType    = db.prepare('DELETE FROM awards WHERE season = ? AND award_type = ?');
const stmtGetAwardPlayers = db.prepare(
  `SELECT id, name, team_id FROM players WHERE status != 'inactive' ORDER BY team_id, sort_order, name`
);

// Active players with a real, usable portal login — approved registration AND an
// actual password set (an approved-but-never-set-a-password registration can't log in
// yet, so mentioning that player wouldn't actually reach anyone). Used to scope
// @mentions on game comments to people who could plausibly see/react to being tagged.
const stmtGetPlayersWithAccounts = db.prepare(`
  SELECT DISTINCT p.id, p.name
  FROM players p
  JOIN registrations r ON r.player_id = p.id
  WHERE p.status != 'inactive' AND r.status = 'approved' AND r.password_hash != ''
  ORDER BY p.name
`);
export function getPlayersWithAccounts() { return stmtGetPlayersWithAccounts.all(); }

const stmtGetSeasonPlayerStats = db.prepare(`
  SELECT p.id, p.name, p.number, p.positions, t.name AS team_name, t.id AS team_id, t.color AS team_color, p.picture_url,
         COUNT(DISTINCT gps.game_id)  AS games_played,
         SUM(gps.pts)       AS pts,  SUM(gps.ast)      AS ast,  SUM(gps.reb) AS reb,
         SUM(gps.stl)       AS stl,  SUM(gps.blk)      AS blk,  SUM(gps.turnover) AS turnover,
         SUM(gps.fg2m)      AS fg2m, SUM(gps.fg2m_miss) AS fg2m_miss,
         SUM(gps.fg3m)      AS fg3m, SUM(gps.fg3m_miss) AS fg3m_miss,
         SUM(gps.fg4m)      AS fg4m, SUM(gps.fg4m_miss) AS fg4m_miss,
         SUM(gps.ftm)       AS ftm,  SUM(gps.ft_miss)   AS ft_miss,
         pr.overall_ovr     AS overall_ovr
  FROM game_player_stats gps
  JOIN games g   ON g.id   = gps.game_id
  JOIN players p ON p.id   = gps.player_id
  JOIN teams t   ON t.id   = gps.team_id
  LEFT JOIN player_ratings pr ON pr.player_id = p.id AND pr.season = CAST(? AS TEXT)
  WHERE g.season = ? AND g.under_review = 0 AND g.game_type = 'regular' AND g.status = 'complete'
    AND ${playedSql()}
  GROUP BY gps.player_id
  HAVING games_played >= 1
`);

const stmtGetPlayerSeasonTeamId = db.prepare(`
  SELECT gps.team_id
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND g.season = ? AND g.status = 'complete'
  ORDER BY g.date DESC, g.id DESC
  LIMIT 1
`);
// Team the player actually played for in the given season (their most recent played
// game that season), not their current live team — awards must reflect the team a
// player earned the award with, even after a later trade moves them elsewhere.
export function getPlayerTeamIdForSeason(playerId, season) {
  const row = stmtGetPlayerSeasonTeamId.get(playerId, season);
  if (row) return row.team_id;
  const player = stmtGetPlayerById.get(playerId);
  return player ? player.team_id : '';
}

export function upsertAward({ id, season, award_type, player_id, team_id = '', notes = '' }) {
  const resolvedTeamId = team_id || getPlayerTeamIdForSeason(player_id, season);
  stmtUpsertAward.run(id, season, award_type, player_id, resolvedTeamId, notes, Date.now());
}
export function deleteAward(id)                        { stmtDeleteAward.run(id); }
export function clearAwardType(season, award_type)     { stmtClearAwardType.run(season, award_type); }
export function getActivePlayers()                     { return stmtGetAwardPlayers.all(); }
export function getSeasonPlayerStats(season)           { return stmtGetSeasonPlayerStats.all(season, season); }
export function getGameDnpPlayers(gameId)           { return stmtGetGameDnpPlayers.all(gameId); }
export function getPlayerPhoto(id)                  { return stmtGetPlayerPhoto.get(id); }
export function getAllPlayerPhotoUrls()             { return stmtGetAllPlayerPhotoUrls.all(); }
// Bumped on every photo write so server.js's photo-version snapshot refreshes immediately.
let playerPhotoWrites = 0;
export function getPlayerPhotoWrites()               { return playerPhotoWrites; }
export function updatePlayerPhoto(id, dataUrl, by = '') { stmtUpdatePlayerPhoto.run(dataUrl, Date.now(), String(by || ''), id); playerPhotoWrites++; }
export function getPlayerPhotoOriginal(id)          { return stmtGetPlayerPhotoOriginal.get(id)?.photo_original || ''; }
export function updatePlayerPhotoOriginal(id, dataUrl) { stmtUpdatePlayerPhotoOriginal.run(dataUrl || '', id); }

// Team/stat-leader graphics: one override per (different) player, always slot 0.
const stmtGetAwardPhotoOverrides = db.prepare(
  'SELECT player_id, offset_x, offset_y, zoom, photo_url FROM award_photo_overrides WHERE season = ? AND award_type = ? AND slot = 0'
);
// MVP/DPOY multi-image cover mode: several slots for the *same* player.
const stmtGetAwardPhotoOverridesForPlayer = db.prepare(
  'SELECT slot, offset_x, offset_y, zoom, photo_url FROM award_photo_overrides WHERE season = ? AND award_type = ? AND player_id = ?'
);
const stmtUpsertAwardPhotoOverride = db.prepare(`
  INSERT INTO award_photo_overrides (season, award_type, player_id, slot, offset_x, offset_y, zoom, photo_url, updated_at)
  VALUES (@season, @award_type, @player_id, @slot, @offset_x, @offset_y, @zoom, @photo_url, @updated_at)
  ON CONFLICT(season, award_type, player_id, slot) DO UPDATE SET
    offset_x = excluded.offset_x, offset_y = excluded.offset_y,
    zoom = excluded.zoom, photo_url = excluded.photo_url, updated_at = excluded.updated_at
`);
const stmtDeleteAwardPhotoOverride = db.prepare(
  'DELETE FROM award_photo_overrides WHERE season = ? AND award_type = ? AND player_id = ? AND slot = ?'
);
const stmtDeleteAwardPhotoOverridesAbove = db.prepare(
  'DELETE FROM award_photo_overrides WHERE season = ? AND award_type = ? AND player_id = ? AND slot >= ?'
);

export function getAwardPhotoOverrides(season, award_type) {
  const rows = stmtGetAwardPhotoOverrides.all(season, award_type);
  return Object.fromEntries(rows.map(r => [r.player_id, r]));
}
export function getAwardPhotoOverridesForPlayer(season, award_type, player_id) {
  const rows = stmtGetAwardPhotoOverridesForPlayer.all(season, award_type, player_id);
  return Object.fromEntries(rows.map(r => [r.slot, r]));
}
export function upsertAwardPhotoOverride({ season, award_type, player_id, slot = 0, offset_x = 50, offset_y = 50, zoom = 1, photo_url = '' }) {
  stmtUpsertAwardPhotoOverride.run({ season, award_type, player_id, slot, offset_x, offset_y, zoom, photo_url, updated_at: Date.now() });
}
export function deleteAwardPhotoOverride(season, award_type, player_id, slot = 0) {
  stmtDeleteAwardPhotoOverride.run(season, award_type, player_id, slot);
}
// Drops slots that no longer exist after the column count is reduced.
export function deleteAwardPhotoOverridesFromSlot(season, award_type, player_id, fromSlot) {
  stmtDeleteAwardPhotoOverridesAbove.run(season, award_type, player_id, fromSlot);
}

// MVP Race page photos reuse this table under award_type 'mvp_race': slot 0 = desktop,
// slot 1 = phone (optional; its photo_url is '' for "same photo as desktop" or the literal
// 'profile' for "profile photo even though desktop has a custom one"). The page render
// only needs crop + a version for cache-busting, never the image data itself (the image
// is served separately by /api/mvp/:season/:playerId/photo).
const stmtGetMvpPhotoMeta = db.prepare(
  `SELECT player_id, slot, offset_x, offset_y, zoom,
          photo_url LIKE 'data:%' AS has_photo, photo_url = 'profile' AS is_profile, updated_at
   FROM award_photo_overrides WHERE season = ? AND award_type = 'mvp_race' AND slot IN (0, 1)`
);
// → { playerId: { 0: desktopRow, 1: phoneRow } }
export function getMvpPhotoMeta(season) {
  const out = {};
  for (const r of stmtGetMvpPhotoMeta.all(season)) (out[r.player_id] ||= {})[r.slot] = r;
  return out;
}
// Every uploaded photo a player already has on an award graphic (any season/type), for
// the MVP photo picker. Metadata only — the picker loads each image by its key.
const stmtGetPlayerAwardPhotoKeys = db.prepare(
  `SELECT season, award_type, slot, updated_at FROM award_photo_overrides
   WHERE player_id = ? AND photo_url != '' ORDER BY updated_at DESC`
);
export function getPlayerAwardPhotoKeys(player_id) {
  return stmtGetPlayerAwardPhotoKeys.all(player_id);
}

const stmtUpdatePlayer = db.prepare(
  `UPDATE players SET first_name=?, last_name=?, number=?, positions=?, status=? WHERE id=?`
);
const stmtDeletePlayerPositions = db.prepare(`DELETE FROM player_positions WHERE player_id = ?`);
export function updatePlayer(id, { first_name, last_name, number, positions, status }) {
  const posArr = Array.isArray(positions) ? positions : [];
  db.transaction(() => {
    stmtUpdatePlayer.run(
      String(first_name || '').trim(),
      String(last_name || '').trim(),
      String(number || '').trim(),
      JSON.stringify(posArr),
      ['active','inactive'].includes(status) ? status : 'active',
      id
    );
    stmtDeletePlayerPositions.run(id);
    posArr.forEach((pos, i) => stmtInsertPlayerPos.run(id, pos, i));
  })();
}
export function getCurrentSeason()                  { return stmtGetCurrentSeason.get(); }
export function getSeasonLatestWeek(season)         { return stmtGetSeasonLatestWeek.get(season); }

// ── Player ratings ────────────────────────────────────────────────────────────
const stmtGetGameSeasons = db.prepare(
  `SELECT DISTINCT CAST(season AS TEXT) AS season FROM games WHERE season IS NOT NULL ORDER BY season DESC`
);
export function getGameSeasons() { return stmtGetGameSeasons.all().map(r => r.season); }

const stmtGameCountsBySeason = db.prepare(`
  SELECT CAST(season AS TEXT) AS season,
    SUM(CASE WHEN game_type = 'regular' AND status = 'complete' AND under_review = 0 THEN 1 ELSE 0 END) AS regular_games,
    SUM(CASE WHEN game_type = 'playoff' AND status = 'complete' AND under_review = 0 THEN 1 ELSE 0 END) AS playoff_games,
    SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END) AS scheduled_games
  FROM games
  WHERE season IS NOT NULL
  GROUP BY season
  ORDER BY season DESC
`);
export function getGameCountsBySeason() { return stmtGameCountsBySeason.all(); }

const stmtSignupStatsBySeason = db.prepare(`
  SELECT season,
    COUNT(*)                                                       AS total,
    SUM(CASE WHEN status = 'confirmed'  THEN 1 ELSE 0 END)        AS confirmed,
    SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END)        AS waitlisted,
    SUM(CASE WHEN status = 'rejected'   THEN 1 ELSE 0 END)        AS rejected
  FROM season_signups
  GROUP BY season
`);
export function getSignupStatsBySeason() { return stmtSignupStatsBySeason.all(); }

const stmtAllSeasonQuotas = db.prepare('SELECT season, amount FROM season_quotas ORDER BY season DESC');
export function getAllSeasonQuotas() { return stmtAllSeasonQuotas.all(); }

const stmtGetPlayersWithRatings = db.prepare(`
  SELECT p.id, p.name, p.number, p.status, p.sort_order, p.picture_url,
         COALESCE((SELECT SUM(pt.games_played) FROM player_totals pt WHERE pt.player_id = p.id), 0) AS career_games,
         t.name AS team_name, t.color AS team_color,
         COALESCE((SELECT json_group_array(pp.position ORDER BY pp.sort_order)
                   FROM player_positions pp WHERE pp.player_id = p.id), '[]') AS positions,
         r.scoring, r.shooting, r.rebounding, r.playmaking, r.defense, r.iq, r.usage, r.overall,
         r.scoring_ovr, r.shooting_ovr, r.rebounding_ovr, r.playmaking_ovr,
         r.defense_ovr, r.iq_ovr, r.usage_ovr, r.overall_ovr,
         r.locked, r.computed_at,
         COALESCE(r.overall_ovr, r.overall)       AS eff_overall,
         COALESCE(r.scoring_ovr, r.scoring)       AS eff_scoring,
         COALESCE(r.shooting_ovr, r.shooting)     AS eff_shooting,
         COALESCE(r.rebounding_ovr, r.rebounding) AS eff_rebounding,
         COALESCE(r.playmaking_ovr, r.playmaking) AS eff_playmaking,
         COALESCE(r.defense_ovr, r.defense)       AS eff_defense,
         COALESCE(r.iq_ovr, r.iq)                 AS eff_iq,
         COALESCE(r.usage_ovr, r.usage)           AS eff_usage
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN player_ratings r ON r.player_id = p.id AND r.season = ?
  ORDER BY p.status ASC, COALESCE(r.overall_ovr, r.overall) DESC, p.sort_order ASC
`);
export function getPlayersWithRatings(season) { return stmtGetPlayersWithRatings.all(String(season ?? '')); }

const stmtSetPlayerNumber = db.prepare(`UPDATE players SET number = ? WHERE id = ?`);
export function setPlayerNumber(id, number) { stmtSetPlayerNumber.run(String(number ?? '').trim(), id); }

const stmtSetPlayerStatus = db.prepare(`UPDATE players SET status = ? WHERE id = ?`);
export function setPlayerStatus(id, status) {
  stmtSetPlayerStatus.run(['active','inactive'].includes(status) ? status : 'active', id);
}

const stmtSetPlayerTeam = db.prepare(`UPDATE players SET team_id = ? WHERE id = ?`);
export function setPlayerTeam(id, teamId) { stmtSetPlayerTeam.run(String(teamId ?? ''), id); }

// The team a player was actually on as of their most recent real game before the given
// season — used to detect "new"/"traded" for a season that's already started, where
// players.team_id has already been synced to match the *new* roster (see the "Start
// Season" flow) and season_roster from an earlier season may not even exist (the draft
// tool postdates some past seasons). Game history is untouched by either of those and
// goes back further, so it's the only durable source for "what team were they on before."
const stmtPlayerLastTeamBeforeSeason = db.prepare(`
  SELECT gps.team_id
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND g.season < ?
  ORDER BY g.date DESC, g.id DESC
  LIMIT 1
`);
export function getPlayerLastTeamIdBeforeSeason(playerId, season) {
  return stmtPlayerLastTeamBeforeSeason.get(playerId, Number(season))?.team_id || '';
}

const stmtSetPlayerScorer = db.prepare('UPDATE players SET is_scorer = ? WHERE id = ?');
export function setPlayerScorer(id, on) { stmtSetPlayerScorer.run(on ? 1 : 0, id); }
export function getStatsApproverIds() { return db.prepare('SELECT id FROM players WHERE is_stats_approver = 1').all().map(r => r.id); }
export function setPlayerStatsApprover(id, on) { db.prepare('UPDATE players SET is_stats_approver = ? WHERE id = ?').run(on ? 1 : 0, id); }
// Practice games (the app's Scoring → Practice game, 2026-10-27): the game itself never leaves
// the phone; the phone only reports that a practice happened, for the admin Scorers page. One
// row per practice, made by its first report (a practice opened and left untouched isn't one),
// then updated as it goes (plays, quarter, score) and when it ends.
db.exec(`
  CREATE TABLE IF NOT EXISTS practice_log (
    id          TEXT PRIMARY KEY,
    player_id   TEXT NOT NULL,
    team_a      TEXT NOT NULL DEFAULT '',
    team_b      TEXT NOT NULL DEFAULT '',
    period_min  INTEGER NOT NULL DEFAULT 12,
    started_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    plays       INTEGER NOT NULL DEFAULT 0,
    period      TEXT NOT NULL DEFAULT '',
    score_a     INTEGER NOT NULL DEFAULT 0,
    score_b     INTEGER NOT NULL DEFAULT 0,
    tips_done   INTEGER NOT NULL DEFAULT 0,
    finished    INTEGER NOT NULL DEFAULT 0,
    reset       INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_practice_player ON practice_log(player_id, started_at);
`);
const stmtPracticeUpsert = db.prepare(`INSERT INTO practice_log (id, player_id, team_a, team_b, period_min, started_at, updated_at, plays, period, score_a, score_b, tips_done, finished, reset)
  VALUES (@id, @playerId, @teamA, @teamB, @periodMin, @now, @now, @plays, @period, @a, @b, @tips, @finished, @reset)
  ON CONFLICT(id) DO UPDATE SET updated_at = @now, plays = MAX(plays, @plays), period = @period, score_a = @a, score_b = @b, tips_done = MAX(tips_done, @tips),
    finished = MAX(finished, @finished), reset = MAX(reset, @reset) WHERE practice_log.player_id = @playerId`);
export function savePractice({ id, playerId, teamA = '', teamB = '', periodMin = 12, plays = 0, period = '', a = 0, b = 0, tips = 0, finished = false, reset = false }) {
  stmtPracticeUpsert.run({ id, playerId, teamA, teamB, periodMin, now: Date.now(), plays, period, a, b, tips, finished: finished ? 1 : 0, reset: reset ? 1 : 0 });
}
export function getPracticeLog(limit = 200) { return db.prepare('SELECT * FROM practice_log ORDER BY started_at DESC LIMIT ?').all(limit); }
const stmtSetPremiumCardsPass = db.prepare('UPDATE players SET premium_cards_pass = ? WHERE id = ?');
export function setPlayerPremiumCardsPass(id, on) { stmtSetPremiumCardsPass.run(on ? 1 : 0, id); }
const stmtSetAnalyticsOff = db.prepare('UPDATE players SET analytics_off = ? WHERE id = ?');
export function setPlayerAnalyticsOff(id, off) { stmtSetAnalyticsOff.run(off ? 1 : 0, id); }
// Spotter: which follow-up questions the scorer wants. Only known kinds are kept: full (league
// games and Papawis Full) and basic (Papawis Basic, makes + REB + AST only).
export const SPOT_KINDS = { full: ['rebound', 'ast', 'lost', 'blocked', 'wentoff'], basic: ['ast', 'wentoff'] };
const stmtSetScorerSpot = db.prepare('UPDATE players SET scorer_spot = ? WHERE id = ?');
export function getScorerSpot(id) {
  try { const v = JSON.parse(db.prepare('SELECT scorer_spot FROM players WHERE id = ?').get(String(id || ''))?.scorer_spot || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
export function setScorerSpot(id, v) {
  const keep = (k, list) => (Array.isArray(list) ? [...new Set(list.filter(x => SPOT_KINDS[k].includes(x)))] : null);
  const full = keep('full', v && v.full), basic = keep('basic', v && v.basic);
  if (!full || !basic) return null;
  const at = Math.min(Number(v.at) || Date.now(), Date.now());
  const out = { full, basic, at };
  stmtSetScorerSpot.run(JSON.stringify(out), String(id));
  return out;
}
const stmtScorerPlayerIds = db.prepare("SELECT id FROM players WHERE is_scorer = 1 AND status != 'inactive'");
export function getScorerPlayerIds() { return stmtScorerPlayerIds.all().map(r => r.id); }
const stmtSetPlayerPwScorer = db.prepare('UPDATE players SET is_pw_scorer = ? WHERE id = ?');
export function setPlayerPwScorer(id, on) { stmtSetPlayerPwScorer.run(on ? 1 : 0, id); }
const stmtPwScorerPlayerIds = db.prepare("SELECT id FROM players WHERE is_pw_scorer = 1 AND status != 'inactive'");
export function getPwScorerPlayerIds() { return stmtPwScorerPlayerIds.all().map(r => r.id); }
const stmtSetPlayerProbation = db.prepare(`UPDATE players SET papawis_probation = ?, papawis_probation_note = ? WHERE id = ?`);
export function setPlayerPapawisProbation(id, on, note = '') {
  stmtSetPlayerProbation.run(on ? 1 : 0, on ? String(note || '').trim() : '', id);
}

const stmtBanPlayer = db.prepare(`UPDATE players SET banned_at = ?, ban_reason = ?, ban_kind = ? WHERE id = ?`);
const stmtLiftBan = db.prepare(`UPDATE players SET banned_at = NULL, ban_reason = '', ban_kind = '', ban_lifted_at = COALESCE(?, ban_lifted_at) WHERE id = ?`);
// kind: 'balance' (lifts itself once settled), 'fine' (an unpaid fine past its due date, lifts
// once paid: lib/conduct.js runFineSweep) or 'other'. byAdmin on a lift stamps ban_lifted_at so
// the automatic sweep doesn't ban them straight back.
export function setPlayerBanned(id, on, reason = '', { kind = 'balance', byAdmin = true } = {}) {
  if (on) stmtBanPlayer.run(Date.now(), String(reason || '').trim(), ['other', 'fine'].includes(kind) ? kind : 'balance', id);
  else stmtLiftBan.run(byAdmin ? Date.now() : null, id);
}
const stmtBannedPlayers = db.prepare(`SELECT id, name, banned_at, ban_kind, ban_lifted_at FROM players WHERE banned_at IS NOT NULL`);
export function getBannedPlayers() { return stmtBannedPlayers.all(); }
export function getBannedPlayerIds() { return new Set(stmtBannedPlayers.all().map(r => r.id)); }
const stmtBanLiftedAt = db.prepare(`SELECT id, ban_lifted_at FROM players WHERE ban_lifted_at IS NOT NULL`);
export function getBanLiftedAt() { return Object.fromEntries(stmtBanLiftedAt.all().map(r => [r.id, r.ban_lifted_at])); }

const stmtGetPlayerRating = db.prepare('SELECT * FROM player_ratings WHERE player_id = ? AND season = ?');
export function getPlayerRating(playerId, season) { return stmtGetPlayerRating.get(playerId, String(season ?? '')); }

const stmtDeleteUnlockedRating = db.prepare(
  `DELETE FROM player_ratings WHERE player_id = ? AND season = ? AND locked = 0`
);
export function deleteUnlockedRating(playerId, season) {
  stmtDeleteUnlockedRating.run(playerId, String(season ?? ''));
}

const stmtUpsertComputedRating = db.prepare(`
  INSERT INTO player_ratings
    (player_id, season, scoring, shooting, rebounding, playmaking, defense, iq, usage, overall, computed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(player_id, season) DO UPDATE SET
    scoring=excluded.scoring, shooting=excluded.shooting, rebounding=excluded.rebounding,
    playmaking=excluded.playmaking, defense=excluded.defense, iq=excluded.iq,
    usage=excluded.usage, overall=excluded.overall, computed_at=excluded.computed_at
  WHERE locked = 0
`);
export function upsertComputedRating(playerId, season, r) {
  stmtUpsertComputedRating.run(
    playerId, String(season ?? ''),
    r.scoring, r.shooting, r.rebounding, r.playmaking, r.defense, r.iq, r.usage, r.overall,
    Date.now()
  );
}

const stmtSaveRatingOverrides = db.prepare(`
  INSERT INTO player_ratings
    (player_id, season, scoring_ovr, shooting_ovr, rebounding_ovr, playmaking_ovr,
     defense_ovr, iq_ovr, usage_ovr, overall_ovr, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(player_id, season) DO UPDATE SET
    scoring_ovr=excluded.scoring_ovr, shooting_ovr=excluded.shooting_ovr,
    rebounding_ovr=excluded.rebounding_ovr, playmaking_ovr=excluded.playmaking_ovr,
    defense_ovr=excluded.defense_ovr, iq_ovr=excluded.iq_ovr,
    usage_ovr=excluded.usage_ovr, overall_ovr=excluded.overall_ovr,
    updated_at=excluded.updated_at
`);
// ovr keys: scoring_ovr … overall_ovr (what POST /admin/players/:id/ratings builds); the
// bare names (scoring …) are still read as a fallback. Reading only the bare names silently
// dropped every override.
export function saveRatingOverrides(playerId, season, ovr) {
  const n = v => (v !== '' && v != null && !isNaN(Number(v))) ? Number(v) : null;
  const v = k => n(ovr[`${k}_ovr`] ?? ovr[k]);
  stmtSaveRatingOverrides.run(
    playerId, String(season ?? ''),
    v('scoring'), v('shooting'), v('rebounding'), v('playmaking'),
    v('defense'), v('iq'), v('usage'), v('overall'),
    Date.now()
  );
}

const stmtGetStatsBySeason = db.prepare(`
  SELECT gps.player_id,
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover,
    SUM(gps.pf) AS pf, SUM(gps.fg3m) AS fg3m, SUM(gps.fg3m_miss) AS fg3m_miss,
    SUM(gps.fg4m) AS fg4m, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.fg2m) AS fg2m, SUM(gps.fg2m_miss) AS fg2m_miss,
    SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE CAST(g.season AS TEXT) = ? AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
  GROUP BY gps.player_id
`);
const stmtGetStatsAllTime = db.prepare(`
  SELECT gps.player_id,
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover,
    SUM(gps.pf) AS pf, SUM(gps.fg3m) AS fg3m, SUM(gps.fg3m_miss) AS fg3m_miss,
    SUM(gps.fg4m) AS fg4m, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.fg2m) AS fg2m, SUM(gps.fg2m_miss) AS fg2m_miss,
    SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
  GROUP BY gps.player_id
`);
export function getStatsBySeason(season) {
  return season ? stmtGetStatsBySeason.all(String(season)) : stmtGetStatsAllTime.all();
}

const stmtGetOnePlayerStatsBySeason = db.prepare(`
  SELECT gps.player_id,
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover,
    SUM(gps.pf) AS pf, SUM(gps.fg3m) AS fg3m, SUM(gps.fg3m_miss) AS fg3m_miss,
    SUM(gps.fg4m) AS fg4m, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.fg2m) AS fg2m, SUM(gps.fg2m_miss) AS fg2m_miss,
    SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND CAST(g.season AS TEXT) = ? AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
`);
const stmtGetOnePlayerStatsAllTime = db.prepare(`
  SELECT gps.player_id,
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover,
    SUM(gps.pf) AS pf, SUM(gps.fg3m) AS fg3m, SUM(gps.fg3m_miss) AS fg3m_miss,
    SUM(gps.fg4m) AS fg4m, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.fg2m) AS fg2m, SUM(gps.fg2m_miss) AS fg2m_miss,
    SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ? AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
`);
export function getOnePlayerStats(playerId, season) {
  return season
    ? stmtGetOnePlayerStatsBySeason.get(playerId, String(season))
    : stmtGetOnePlayerStatsAllTime.get(playerId);
}

const stmtUpsertPlayerDetails = db.prepare(`
  INSERT INTO player_details
    (player_id, height, weight, hometown, school, nickname, wingspan, dominant_hand, years_playing, social_instagram, social_twitter)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(player_id) DO UPDATE SET
    height=excluded.height, weight=excluded.weight, hometown=excluded.hometown,
    school=excluded.school, nickname=excluded.nickname, wingspan=excluded.wingspan,
    dominant_hand=excluded.dominant_hand, years_playing=excluded.years_playing,
    social_instagram=excluded.social_instagram, social_twitter=excluded.social_twitter
`);
export function upsertPlayerDetails(playerId, d) {
  const s = v => String(v || '').trim();
  stmtUpsertPlayerDetails.run(
    playerId, s(d.height), s(d.weight), s(d.hometown), s(d.school),
    s(d.nickname), s(d.wingspan), s(d.dominant_hand), s(d.years_playing),
    s(d.social_instagram), s(d.social_twitter)
  );
}

const stmtGetAllPlayerHeights = db.prepare(`SELECT player_id, height FROM player_details WHERE height IS NOT NULL AND height != ''`);
export function getAllPlayerHeights() { return stmtGetAllPlayerHeights.all(); }

const stmtUpdateWriteup  = db.prepare(`UPDATE players SET writeup = ? WHERE id = ?`);
export function updatePlayerWriteup(id, writeup) { stmtUpdateWriteup.run(String(writeup || '').trim(), id); }

const stmtUpdatePlayerUserId        = db.prepare(`UPDATE players SET user_id  = ? WHERE id = ?`);
const stmtUpdatePlayerBirthday      = db.prepare(`UPDATE players SET birthday = ? WHERE id = ? AND (birthday = '' OR birthday IS NULL)`);
const stmtUpdatePlayerBirthdayForce = db.prepare(`UPDATE players SET birthday = ? WHERE id = ?`);
const stmtUpdateRegBirthday         = db.prepare(`UPDATE registrations SET birthday = ? WHERE id = ?`);
const stmtUpdatePlayerName          = db.prepare(`UPDATE players SET first_name = ?, last_name = ? WHERE id = ?`);

export function updateRegBirthday(regId, birthday, playerId = null) {
  db.transaction(() => {
    stmtUpdateRegBirthday.run(birthday, regId);
    if (playerId) stmtUpdatePlayerBirthdayForce.run(birthday, playerId);
  })();
}

export function mergeRegistrationIntoPlayer(playerId, reg) {
  db.transaction(() => {
    // Parse "LASTNAME, Firstname" from full_name
    const parts     = (reg.full_name || '').split(',');
    const last_name  = (parts[0] || '').trim();
    const first_name = (parts[1] || '').trim();
    if (first_name || last_name) stmtUpdatePlayerName.run(first_name, last_name, playerId);

    if (reg.user_id)  stmtUpdatePlayerUserId.run(reg.user_id, playerId);
    if (reg.birthday) stmtUpdatePlayerBirthday.run(reg.birthday, playerId);
    if (reg.motto)    stmtUpdateWriteup.run(reg.motto.trim(), playerId);
    // Registration positions only replace the player's if the registrant actually
    // picked any — an admin linking to an existing player shouldn't wipe out
    // positions the player already has just because this particular registration
    // row left the field blank.
    let regPositions = [];
    try { regPositions = JSON.parse(reg.positions || '[]'); } catch {}
    if (Array.isArray(regPositions) && regPositions.length) {
      stmtDeletePlayerPositions.run(playerId);
      regPositions.forEach((pos, i) => stmtInsertPlayerPos.run(playerId, pos, i));
    }
    // upsertPlayerDetails writes every field it's given, blanking whatever's omitted (the
    // admin bio editor relies on that to let an admin clear a field) — so a registration,
    // which only ever supplies these three, must carry the player's other existing details
    // through untouched rather than let them fall through to upsertPlayerDetails as blank.
    if (reg.height || reg.weight || reg.dominant_hand) {
      const existing = stmtGetPlayerWithTeam.get(playerId) || {};
      upsertPlayerDetails(playerId, {
        nickname:         existing.nickname,
        hometown:         existing.hometown,
        school:           existing.school,
        wingspan:         existing.wingspan,
        years_playing:    existing.years_playing,
        social_instagram: existing.social_instagram,
        social_twitter:   existing.social_twitter,
        height:        reg.height        || existing.height,
        weight:        reg.weight        || existing.weight,
        dominant_hand: reg.dominant_hand || existing.dominant_hand,
      });
    }
  })();
}

// Most recent meeting *before* `game` (any season — caller labels cross-season results).
const stmtPrevMatchup = db.prepare(`
  SELECT id, date, season, game_type, team_a_id, team_b_id, team_a_name, team_b_name, team_a_score, team_b_score
  FROM games
  WHERE status IN ('final','complete') AND under_review = 0 AND id != ? AND date < ?
    AND ((team_a_id = ? AND team_b_id = ?) OR (team_a_id = ? AND team_b_id = ?))
    AND team_a_score + team_b_score > 0
  ORDER BY date DESC, id DESC
  LIMIT 1
`);
export function getPrevMatchup(game) {
  return stmtPrevMatchup.get(game.id, game.date, game.team_a_id, game.team_b_id, game.team_b_id, game.team_a_id) ?? null;
}

// Streak entering `game`, within the same season only — a new season starts every team at 0.
// Prepared once: the AI writers' highlights call this on page views.
const stmtTeamStreakGames = db.prepare(`
  SELECT team_a_id, team_a_score, team_b_score
  FROM games
  WHERE status IN ('final','complete') AND under_review = 0 AND id != ?
    AND season = ? AND date < ?
    AND (team_a_id = ? OR team_b_id = ?)
    AND team_a_score + team_b_score > 0
  ORDER BY date DESC, id DESC
`);
export function getTeamStreak(teamId, game) {
  const games = stmtTeamStreakGames.all(game.id, game.season, game.date, teamId, teamId);
  if (!games.length) return { streak: 0, type: null };
  let streak = 0, type = null;
  for (const g of games) {
    const teamScore = g.team_a_id === teamId ? g.team_a_score : g.team_b_score;
    const oppScore  = g.team_a_id === teamId ? g.team_b_score : g.team_a_score;
    const won = teamScore > oppScore;
    if (type === null) { type = won ? 'W' : 'L'; streak = 1; }
    else if ((type === 'W') === won) streak++;
    else break;
  }
  return { streak, type };
}

// Scoring rank among players who meet the leader attendance rule (lib/qualification.js), so
// "Nth in the league" matches the /leaders PPG board.
export function getPlayerLeagueRank(playerId, season) {
  const teamGames = getTeamGameCounts(season);
  const maxTeamGames = Math.max(0, ...Object.values(teamGames));
  const rows = getLeaders(season)
    .filter(p => p.games_played >= leaderMinGames(teamGames[p.team_id] ?? maxTeamGames))
    .map(p => ({ player_id: p.id, ppg: p.pts / p.games_played }))
    .sort((a, b) => b.ppg - a.ppg);
  const idx = rows.findIndex(r => r.player_id === playerId);
  return idx >= 0 ? idx + 1 : null;
}

export function getPlayerSeasonStats(playerId, season) {
  return db.prepare('SELECT * FROM player_totals WHERE player_id = ? AND season = ?').get(playerId, season) ?? null;
}

// Returns rows per (season, game_type) plus a synthetic 'career' row summing everything.
export function getPlayerStatsByType(playerId) {
  const rows = db.prepare(`
    SELECT g.season, g.game_type,
      COUNT(DISTINCT gps.game_id)                               AS games_played,
      SUM(gps.pts) AS pts, SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
      SUM(gps.stl) AS stl, SUM(gps.blk) AS blk, SUM(gps.turnover) AS turnover, SUM(gps.pf) AS pf,
      SUM(gps.fg2m) AS fg2m, SUM(gps.fg3m) AS fg3m, SUM(gps.fg4m) AS fg4m,
      SUM(gps.fg2m_miss) AS fg2m_miss, SUM(gps.fg3m_miss) AS fg3m_miss, SUM(gps.fg4m_miss) AS fg4m_miss,
      SUM(gps.ftm) AS ftm, SUM(gps.ft_miss) AS ft_miss
    FROM game_player_stats gps
    JOIN games g ON g.id = gps.game_id
    WHERE gps.player_id = ? AND g.status = 'complete' AND g.under_review = 0
      AND ${playedSql()}
    GROUP BY g.season, g.game_type
    ORDER BY g.season DESC, g.game_type ASC
  `).all(playerId);

  if (!rows.length) return { seasons: [], career: null };

  const sum = (field) => rows.reduce((acc, r) => acc + (r[field] ?? 0), 0);
  const career = {
    season: null, game_type: 'career',
    games_played: sum('games_played'),
    pts: sum('pts'), ast: sum('ast'), reb: sum('reb'),
    stl: sum('stl'), blk: sum('blk'), turnover: sum('turnover'), pf: sum('pf'),
    fg2m: sum('fg2m'), fg3m: sum('fg3m'), fg4m: sum('fg4m'),
    fg2m_miss: sum('fg2m_miss'), fg3m_miss: sum('fg3m_miss'), fg4m_miss: sum('fg4m_miss'),
    ftm: sum('ftm'), ft_miss: sum('ft_miss'),
  };

  return { seasons: rows, career };
}

export function recomputePlayerTotals(season) {
  const s = season ?? db.prepare(`SELECT MAX(season) AS s FROM games WHERE status = 'complete'`).get()?.s ?? 3;
  const rows = db.prepare(`
    SELECT player_id,
      COUNT(DISTINCT game_id) AS games_played,
      SUM(pts) AS pts, SUM(ast) AS ast, SUM(reb) AS reb,
      SUM(stl) AS stl, SUM(blk) AS blk, SUM(turnover) AS turnover, SUM(pf) AS pf,
      SUM(fg2m) AS fg2m, SUM(fg3m) AS fg3m, SUM(fg4m) AS fg4m,
      SUM(fg2m_miss) AS fg2m_miss, SUM(fg3m_miss) AS fg3m_miss, SUM(fg4m_miss) AS fg4m_miss,
      SUM(ftm) AS ftm, SUM(ft_miss) AS ft_miss
    FROM game_player_stats gps
    JOIN games g ON g.id = gps.game_id
    WHERE g.season = ? AND g.status = 'complete' AND g.game_type = 'regular' AND g.under_review = 0
      AND ${playedSql()}
    GROUP BY player_id
  `).all(s);
  const upsert = db.prepare(`
    INSERT INTO player_totals
      (player_id, season, games_played, pts, ast, reb, stl, blk, turnover, pf,
       fg2m, fg3m, fg4m, fg2m_miss, fg3m_miss, fg4m_miss, ftm, ft_miss)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(player_id, season) DO UPDATE SET
      games_played=excluded.games_played, pts=excluded.pts, ast=excluded.ast,
      reb=excluded.reb, stl=excluded.stl, blk=excluded.blk,
      turnover=excluded.turnover, pf=excluded.pf, fg2m=excluded.fg2m,
      fg3m=excluded.fg3m, fg4m=excluded.fg4m, fg2m_miss=excluded.fg2m_miss,
      fg3m_miss=excluded.fg3m_miss, fg4m_miss=excluded.fg4m_miss,
      ftm=excluded.ftm, ft_miss=excluded.ft_miss
  `);
  const run = db.transaction(() => {
    for (const r of rows) {
      upsert.run(r.player_id, s, r.games_played, r.pts, r.ast, r.reb, r.stl, r.blk,
        r.turnover, r.pf, r.fg2m, r.fg3m, r.fg4m, r.fg2m_miss, r.fg3m_miss, r.fg4m_miss, r.ftm, r.ft_miss);
    }
  });
  run();
  return rows.length;
}

// ── Rating context queries ────────────────────────────────────────────────────

// Team-level FGA/FTA/TOV totals for USG% calculation
const stmtGetTeamRatingTotals = db.prepare(`
  SELECT gps.team_id,
    SUM(gps.fg2m + gps.fg3m + gps.fg4m + gps.fg2m_miss + gps.fg3m_miss + gps.fg4m_miss) AS fga,
    SUM(gps.ftm  + gps.ft_miss)                               AS fta,
    SUM(gps.turnover)                                          AS tov
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE CAST(g.season AS TEXT) = ? AND g.status = 'complete' AND g.under_review = 0
  GROUP BY gps.team_id
`);
const stmtGetTeamRatingTotalsAll = db.prepare(`
  SELECT gps.team_id,
    SUM(gps.fg2m + gps.fg3m + gps.fg4m + gps.fg2m_miss + gps.fg3m_miss + gps.fg4m_miss) AS fga,
    SUM(gps.ftm  + gps.ft_miss)                               AS fta,
    SUM(gps.turnover)                                          AS tov
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE g.status = 'complete' AND g.under_review = 0
  GROUP BY gps.team_id
`);
export function getTeamRatingTotals(season) {
  const rows = season
    ? stmtGetTeamRatingTotals.all(String(season))
    : stmtGetTeamRatingTotalsAll.all();
  return Object.fromEntries(rows.map(r => [r.team_id, { fga: r.fga || 0, fta: r.fta || 0, tov: r.tov || 0 }]));
}

// Last N games stats for a player (for recency blend)
const stmtGetPlayerRecentStats = db.prepare(`
  SELECT
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts)       AS pts,  SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl)       AS stl,  SUM(gps.blk) AS blk,
    SUM(gps.turnover)  AS turnover, SUM(gps.pf) AS pf,
    SUM(gps.fg2m)      AS fg2m, SUM(gps.fg3m) AS fg3m, SUM(gps.fg4m) AS fg4m,
    SUM(gps.fg2m_miss) AS fg2m_miss, SUM(gps.fg3m_miss) AS fg3m_miss, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.ftm)       AS ftm,  SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND CAST(g.season AS TEXT) = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND gps.game_id IN (
      SELECT gps2.game_id FROM game_player_stats gps2
      JOIN games g2 ON g2.id = gps2.game_id
      WHERE gps2.player_id = ?
        AND CAST(g2.season AS TEXT) = ?
        AND g2.status = 'complete' AND g2.under_review = 0
        AND ${playedSql('gps2')}
      ORDER BY g2.date DESC, g2.id DESC
      LIMIT 5
    )
`);
const stmtGetPlayerRecentStatsAll = db.prepare(`
  SELECT
    COUNT(DISTINCT gps.game_id) AS games_played,
    SUM(gps.pts)       AS pts,  SUM(gps.ast) AS ast, SUM(gps.reb) AS reb,
    SUM(gps.stl)       AS stl,  SUM(gps.blk) AS blk,
    SUM(gps.turnover)  AS turnover, SUM(gps.pf) AS pf,
    SUM(gps.fg2m)      AS fg2m, SUM(gps.fg3m) AS fg3m, SUM(gps.fg4m) AS fg4m,
    SUM(gps.fg2m_miss) AS fg2m_miss, SUM(gps.fg3m_miss) AS fg3m_miss, SUM(gps.fg4m_miss) AS fg4m_miss,
    SUM(gps.ftm)       AS ftm,  SUM(gps.ft_miss) AS ft_miss
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND gps.game_id IN (
      SELECT gps2.game_id FROM game_player_stats gps2
      JOIN games g2 ON g2.id = gps2.game_id
      WHERE gps2.player_id = ?
        AND g2.status = 'complete' AND g2.under_review = 0
        AND ${playedSql('gps2')}
      ORDER BY g2.date DESC, g2.id DESC
      LIMIT 5
    )
`);
export function getPlayerRecentStats(playerId, season) {
  return season
    ? stmtGetPlayerRecentStats.get(playerId, String(season), playerId, String(season))
    : stmtGetPlayerRecentStatsAll.get(playerId, playerId);
}

// Per-game pts array for consistency calculation
const stmtGetPlayerGamePts = db.prepare(`
  SELECT gps.pts
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND CAST(g.season AS TEXT) = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
  ORDER BY g.date DESC, g.id DESC
`);
const stmtGetPlayerGamePtsAll = db.prepare(`
  SELECT gps.pts
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
  ORDER BY g.date DESC, g.id DESC
`);
export function getPlayerGamePts(playerId, season) {
  return (season
    ? stmtGetPlayerGamePts.all(playerId, String(season))
    : stmtGetPlayerGamePtsAll.all(playerId)
  ).map(r => r.pts || 0);
}

// Win rate for games a player appeared in
const stmtGetPlayerWinRate = db.prepare(`
  SELECT
    COUNT(*) AS gp,
    SUM(CASE
      WHEN gps.team_id = g.team_a_id AND g.team_a_score > g.team_b_score THEN 1
      WHEN gps.team_id = g.team_b_id AND g.team_b_score > g.team_a_score THEN 1
      ELSE 0
    END) AS wins
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND CAST(g.season AS TEXT) = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
`);
const stmtGetPlayerWinRateAll = db.prepare(`
  SELECT
    COUNT(*) AS gp,
    SUM(CASE
      WHEN gps.team_id = g.team_a_id AND g.team_a_score > g.team_b_score THEN 1
      WHEN gps.team_id = g.team_b_id AND g.team_b_score > g.team_a_score THEN 1
      ELSE 0
    END) AS wins
  FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id
  WHERE gps.player_id = ?
    AND g.status = 'complete' AND g.under_review = 0
    AND ${playedSql()}
`);
export function getPlayerWinRate(playerId, season) {
  const row = season
    ? stmtGetPlayerWinRate.get(playerId, String(season))
    : stmtGetPlayerWinRateAll.get(playerId);
  if (!row || !row.gp) return null;
  return row.wins / row.gp;
}

// Total completed games in a season (for availability)
const stmtGetTotalSeasonGames = db.prepare(`
  SELECT COUNT(*) AS n FROM games
  WHERE CAST(season AS TEXT) = ? AND status = 'complete' AND under_review = 0
`);
const stmtGetTotalSeasonGamesAll = db.prepare(`
  SELECT COUNT(*) AS n FROM games WHERE status = 'complete' AND under_review = 0
`);
export function getTotalSeasonGames(season) {
  return season
    ? (stmtGetTotalSeasonGames.get(String(season))?.n ?? 0)
    : (stmtGetTotalSeasonGamesAll.get()?.n ?? 0);
}

// ── Compare cache ─────────────────────────────────────────────────────────────
const stmtGetCompareCache = db.prepare(
  `SELECT writeup FROM compare_cache WHERE pair_key = ? AND stats_key = ?`
);
const stmtSetCompareCache = db.prepare(
  `INSERT OR REPLACE INTO compare_cache (pair_key, stats_key, writeup, created_at, view_count, last_viewed_at, model)
   VALUES (?, ?, ?, ?, 1, ?, ?)`
);
const stmtIncrementCompareViews = db.prepare(
  `UPDATE compare_cache SET view_count = view_count + 1, last_viewed_at = ? WHERE pair_key = ?`
);
const stmtGetCompareAnalytics = db.prepare(`
  SELECT
    cc.pair_key,
    cc.writeup,
    cc.view_count,
    cc.last_viewed_at,
    cc.created_at,
    cc.model,
    p1.id   AS player_a_id,
    p1.name AS player_a_name,
    p2.id   AS player_b_id,
    p2.name AS player_b_name
  FROM compare_cache cc
  LEFT JOIN players p1 ON p1.id = substr(cc.pair_key, 1, instr(cc.pair_key, '|') - 1)
  LEFT JOIN players p2 ON p2.id = substr(cc.pair_key, instr(cc.pair_key, '|') + 1)
  ORDER BY cc.view_count DESC, cc.last_viewed_at DESC
`);

function comparePairKey(idA, idB) { return [idA, idB].sort().join('|'); }
function compareStatsKey(idA, idB, tA, tB) {
  // Always encode stats in sorted-ID order so A vs B == B vs A
  const [first, second] = idA < idB ? [tA, tB] : [tB, tA];
  return `${first?.games_played|0}_${first?.pts|0}_${first?.reb|0}_${first?.ast|0}_${second?.games_played|0}_${second?.pts|0}_${second?.reb|0}_${second?.ast|0}`;
}

// `variant` (voice version + season, e.g. "conyo1|s4") prefixes the stats key, so a new voice
// or a different season never serves an old write-up.
export function getCompareCache(idA, idB, tA, tB, variant = '') {
  const pair = comparePairKey(idA, idB);
  const stats = (variant ? `${variant}|` : '') + compareStatsKey(idA, idB, tA, tB);
  const row = stmtGetCompareCache.get(pair, stats);
  return row ? row.writeup : null;
}

export function setCompareCache(idA, idB, tA, tB, writeup, model = null, variant = '') {
  const pair = comparePairKey(idA, idB);
  const stats = (variant ? `${variant}|` : '') + compareStatsKey(idA, idB, tA, tB);
  const now = Date.now();
  stmtSetCompareCache.run(pair, stats, writeup, now, now, model);
}

export function incrementCompareViews(idA, idB) {
  stmtIncrementCompareViews.run(Date.now(), comparePairKey(idA, idB));
}

export function getCompareAnalytics() {
  return stmtGetCompareAnalytics.all();
}

// ── MVP cache ─────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS mvp_cache (
    player_id  TEXT NOT NULL,
    season     TEXT NOT NULL,
    stats_key  TEXT NOT NULL,
    writeup    TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, season)
  )
`);

const stmtGetMvpWriteup = db.prepare(
  `SELECT writeup FROM mvp_cache WHERE player_id=? AND season=? AND stats_key=?`
);
const stmtSetMvpWriteup = db.prepare(
  `INSERT OR REPLACE INTO mvp_cache (player_id, season, stats_key, writeup, created_at)
   VALUES (?, ?, ?, ?, ?)`
);
// Team win/loss context always reflects the regular season (used for computeMvpScore's
// winMult), independent of which game_type the candidate stats themselves are scoped to.
// Team = the one the player suited up for in their latest game of this season and game type
// (season_team), not players.team_id — a mid-season mover is scored with the record of the
// team they play for now in that season, and Finals MVP candidates filter by the team they
// played the Finals for.
const stmtGetCandidatesForGameType = db.prepare(`
  WITH team_records AS (
    SELECT team_id,
           SUM(CASE WHEN team_score > opp_score THEN 1 ELSE 0 END) AS wins,
           SUM(CASE WHEN team_score < opp_score THEN 1 ELSE 0 END) AS losses
    FROM (
      SELECT team_a_id AS team_id, team_a_score AS team_score, team_b_score AS opp_score
      FROM games WHERE season = @season AND game_type = 'regular' AND status = 'complete' AND under_review = 0 AND date < @before
      UNION ALL
      SELECT team_b_id, team_b_score, team_a_score
      FROM games WHERE season = @season AND game_type = 'regular' AND status = 'complete' AND under_review = 0 AND date < @before
    ) GROUP BY team_id
  ),
  season_team AS (
    SELECT player_id, team_id FROM (
      SELECT gps.player_id, gps.team_id,
             ROW_NUMBER() OVER (PARTITION BY gps.player_id ORDER BY g.date DESC, g.id DESC) AS rn
      FROM game_player_stats gps
      JOIN games g ON g.id = gps.game_id
      WHERE g.season = @season AND g.under_review = 0 AND g.game_type = @type
        AND g.status = 'complete' AND g.date < @before AND COALESCE(gps.team_id, '') != ''
    ) WHERE rn = 1
  )
  SELECT
    p.id, p.name, p.number, p.picture_url, COALESCE(st.team_id, p.team_id) AS team_id,
    t.name  AS team_name,
    t.color AS team_color,
    COUNT(gps.game_id)                                         AS gp,
    SUM(gps.pts)                                               AS pts,
    SUM(gps.reb)                                               AS reb,
    SUM(gps.ast)                                               AS ast,
    SUM(gps.stl)                                               AS stl,
    SUM(gps.blk)                                               AS blk,
    SUM(gps.turnover)                                          AS tov,
    SUM(COALESCE(gps.pf, 0))                                   AS pf,
    SUM(gps.fg2m + gps.fg3m + gps.fg4m)                       AS fgm,
    SUM(gps.fg2m + gps.fg3m + gps.fg4m + gps.fg2m_miss + gps.fg3m_miss + gps.fg4m_miss) AS fga,
    SUM(gps.fg3m)                                              AS fg3m,
    SUM(gps.fg3m + gps.fg3m_miss)                             AS fg3a,
    SUM(gps.fg4m)                                              AS fg4m,
    SUM(gps.fg4m + gps.fg4m_miss)                             AS fg4a,
    SUM(gps.ftm)                                               AS ftm,
    SUM(gps.ftm + gps.ft_miss)                                AS fta,
    SUM(gps.fg2m_miss + gps.fg3m_miss + gps.fg4m_miss)        AS fgmiss,
    SUM(gps.ft_miss)                                           AS ftmiss,
    COALESCE(tr.wins, 0)                                       AS wins,
    COALESCE(tr.losses, 0)                                     AS losses
  FROM game_player_stats gps
  JOIN games        g  ON g.id  = gps.game_id
  JOIN players      p  ON p.id  = gps.player_id
  LEFT JOIN season_team st ON st.player_id = p.id
  JOIN teams        t  ON t.id  = COALESCE(st.team_id, p.team_id)
  LEFT JOIN team_records tr ON tr.team_id = COALESCE(st.team_id, p.team_id)
  WHERE g.season = @season AND g.under_review = 0 AND g.game_type = @type
    AND g.status = 'complete' AND g.date < @before
    AND ${playedSql()}
  GROUP BY p.id
`);
// beforeDate (YYYY-MM-DD, exclusive) snapshots the race as it stood earlier — the MVP page
// uses it to compute last week's ranks for the up/down movement arrows.
function getCandidatesForGameType(season, gameType, beforeDate = '9999-12-31') {
  return stmtGetCandidatesForGameType.all({ season: String(season), type: gameType, before: beforeDate });
}
const stmtGetTotalSeasonGamesForMvp = db.prepare(`
  SELECT COUNT(*) AS cnt FROM games
  WHERE season=? AND under_review=0 AND game_type='regular' AND status='complete'
`);

export function getMvpWriteup(playerId, season, statsKey) {
  const row = stmtGetMvpWriteup.get(playerId, String(season), statsKey);
  return row ? row.writeup : null;
}
const stmtGetMvpWriteupsForSeason = db.prepare(`SELECT writeup FROM mvp_cache WHERE season=? ORDER BY created_at DESC`);
export function getMvpWriteupsForSeason(season) { return stmtGetMvpWriteupsForSeason.all(String(season)).map(r => r.writeup); }
export function setMvpWriteup(playerId, season, statsKey, writeup) {
  stmtSetMvpWriteup.run(playerId, String(season), statsKey, writeup, Date.now());
}

const stmtDeleteMvpWriteupForPlayer = db.prepare(`DELETE FROM mvp_cache WHERE player_id=? AND season=?`);
const stmtClearMvpWriteupSeason     = db.prepare(`DELETE FROM mvp_cache WHERE season=?`);
export function deleteMvpWriteupForPlayer(playerId, season) { stmtDeleteMvpWriteupForPlayer.run(playerId, String(season)); }
export function clearMvpWriteupSeason(season)               { stmtClearMvpWriteupSeason.run(String(season)); }
// Only players who meet the leader attendance rule (lib/qualification.js: two thirds of their team's
// games as of beforeDate) are in the race, so the MVP and Best Defender races, their cards and
// the podium rank the same pool as /leaders and the award suggestions.
export function getMvpCandidates(season, beforeDate) {
  const rows = getCandidatesForGameType(season, 'regular', beforeDate);
  const maxTeamGames = Math.max(0, ...rows.map(r => r.wins + r.losses));
  return rows
    .map(r => ({ ...r, min_gp: leaderMinGames((r.wins + r.losses) || maxTeamGames) }))
    .filter(qualifiesPerGame);
}
// ── Best Defender race writeups (/dpoy) ───────────────────────────────────────
// Same shape and rules as mvp_cache: one writeup per player per season, keyed on stats.
db.exec(`
  CREATE TABLE IF NOT EXISTS dpoy_cache (
    player_id  TEXT NOT NULL,
    season     TEXT NOT NULL,
    stats_key  TEXT NOT NULL,
    writeup    TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, season)
  )
`);
const stmtGetDpoyWriteup = db.prepare(`SELECT writeup FROM dpoy_cache WHERE player_id=? AND season=? AND stats_key=?`);
const stmtSetDpoyWriteup = db.prepare(`INSERT OR REPLACE INTO dpoy_cache (player_id, season, stats_key, writeup, created_at) VALUES (?, ?, ?, ?, ?)`);
const stmtGetDpoyWriteupsForSeason = db.prepare(`SELECT writeup FROM dpoy_cache WHERE season=? ORDER BY created_at DESC`);
const stmtDeleteDpoyWriteupForPlayer = db.prepare(`DELETE FROM dpoy_cache WHERE player_id=? AND season=?`);
const stmtClearDpoyWriteupSeason = db.prepare(`DELETE FROM dpoy_cache WHERE season=?`);
export function getDpoyWriteup(playerId, season, statsKey) { return stmtGetDpoyWriteup.get(playerId, String(season), statsKey)?.writeup ?? null; }
export function setDpoyWriteup(playerId, season, statsKey, writeup) { stmtSetDpoyWriteup.run(playerId, String(season), statsKey, writeup, Date.now()); }
export function getDpoyWriteupsForSeason(season) { return stmtGetDpoyWriteupsForSeason.all(String(season)).map(r => r.writeup); }
export function deleteDpoyWriteupForPlayer(playerId, season) { stmtDeleteDpoyWriteupForPlayer.run(playerId, String(season)); }
export function clearDpoyWriteupSeason(season) { stmtClearDpoyWriteupSeason.run(String(season)); }

// ── MVP reveal lock: forecast writeups + the podium ballot ────────────────────
// While the race is locked (lib/mvp-lock.js), /mvp shows the ten cases with a "Sunday's job"
// forecast + closing question instead of the ranked writeups, one per player per season,
// keyed on the facts that fed the prompt (fact_key) so new games regenerate it.
// mvp_ballots: each player's "Call the podium" ballot (p1–p3 = player ids for 1st–3rd; null
// = not picked yet), editable until the MVP is awarded at Finals Game 2.
// mvp_ballot_bonus: the same ballot as it stood at the Pickmaster bonus cut-off (the last
// regular-season tip-off). Only this copy earns bonus points; it is written alongside
// mvp_ballots while the bonus is open and never touched after.
db.exec(`
  CREATE TABLE IF NOT EXISTS mvp_lock_writeups (
    player_id  TEXT NOT NULL,
    season     TEXT NOT NULL,
    fact_key   TEXT NOT NULL,
    job        TEXT NOT NULL,
    question   TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, season)
  );
  CREATE TABLE IF NOT EXISTS mvp_ballots (
    season     TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    p1         TEXT,
    p2         TEXT,
    p3         TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (season, player_id)
  );
  CREATE TABLE IF NOT EXISTS mvp_ballot_bonus (
    season     TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    p1         TEXT,
    p2         TEXT,
    p3         TEXT,
    saved_at   INTEGER NOT NULL,
    PRIMARY KEY (season, player_id)
  );
`);
const stmtGetLockWriteup = db.prepare(`SELECT job, question FROM mvp_lock_writeups WHERE player_id=? AND season=? AND fact_key=?`);
const stmtSetLockWriteup = db.prepare(`INSERT OR REPLACE INTO mvp_lock_writeups (player_id, season, fact_key, job, question, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
const stmtDelLockWriteup = db.prepare(`DELETE FROM mvp_lock_writeups WHERE player_id=? AND season=?`);
const stmtClearLockWriteups = db.prepare(`DELETE FROM mvp_lock_writeups WHERE season=?`);
const stmtLockOpenings = db.prepare(`SELECT job FROM mvp_lock_writeups WHERE season=? ORDER BY created_at DESC LIMIT 10`);
export function getMvpLockWriteup(playerId, season, factKey) { return stmtGetLockWriteup.get(playerId, String(season), factKey) || null; }
export function setMvpLockWriteup(playerId, season, factKey, job, question) { stmtSetLockWriteup.run(playerId, String(season), factKey, job, question, Date.now()); }
export function deleteMvpLockWriteup(playerId, season) { stmtDelLockWriteup.run(playerId, String(season)); }
export function clearMvpLockWriteups(season) { stmtClearLockWriteups.run(String(season)); }
export function getMvpLockOpenings(season) { return stmtLockOpenings.all(String(season)).map(r => r.job); }
const stmtCountLockWriteups = db.prepare(`SELECT COUNT(*) AS n FROM mvp_lock_writeups WHERE season=?`);
export function countMvpLockWriteups(season) { return stmtCountLockWriteups.get(String(season)).n; }

// The Best Defender race's locked /dpoy cards: same shape as mvp_lock_writeups (no ballot).
db.exec(`
  CREATE TABLE IF NOT EXISTS dpoy_lock_writeups (
    player_id  TEXT NOT NULL,
    season     TEXT NOT NULL,
    fact_key   TEXT NOT NULL,
    job        TEXT NOT NULL,
    question   TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, season)
  )
`);
const stmtGetDpoyLock = db.prepare(`SELECT job, question FROM dpoy_lock_writeups WHERE player_id=? AND season=? AND fact_key=?`);
const stmtSetDpoyLock = db.prepare(`INSERT OR REPLACE INTO dpoy_lock_writeups (player_id, season, fact_key, job, question, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
const stmtDelDpoyLock = db.prepare(`DELETE FROM dpoy_lock_writeups WHERE player_id=? AND season=?`);
const stmtClearDpoyLock = db.prepare(`DELETE FROM dpoy_lock_writeups WHERE season=?`);
const stmtDpoyLockOpenings = db.prepare(`SELECT job FROM dpoy_lock_writeups WHERE season=? ORDER BY created_at DESC LIMIT 10`);
const stmtCountDpoyLock = db.prepare(`SELECT COUNT(*) AS n FROM dpoy_lock_writeups WHERE season=?`);
export function getDpoyLockWriteup(playerId, season, factKey) { return stmtGetDpoyLock.get(playerId, String(season), factKey) || null; }
export function setDpoyLockWriteup(playerId, season, factKey, job, question) { stmtSetDpoyLock.run(playerId, String(season), factKey, job, question, Date.now()); }
export function deleteDpoyLockWriteup(playerId, season) { stmtDelDpoyLock.run(playerId, String(season)); }
export function clearDpoyLockWriteups(season) { stmtClearDpoyLock.run(String(season)); }
export function getDpoyLockOpenings(season) { return stmtDpoyLockOpenings.all(String(season)).map(r => r.job); }
export function countDpoyLockWriteups(season) { return stmtCountDpoyLock.get(String(season)).n; }

const stmtGetBallot = db.prepare(`SELECT p1, p2, p3, updated_at FROM mvp_ballots WHERE season=? AND player_id=?`);
const stmtGetBonusBallot = db.prepare(`SELECT p1, p2, p3, saved_at FROM mvp_ballot_bonus WHERE season=? AND player_id=?`);
const stmtSetBallot = db.prepare(`INSERT OR REPLACE INTO mvp_ballots (season, player_id, p1, p2, p3, updated_at) VALUES (?, ?, ?, ?, ?, ?)`);
const stmtSetBonusBallot = db.prepare(`INSERT OR REPLACE INTO mvp_ballot_bonus (season, player_id, p1, p2, p3, saved_at) VALUES (?, ?, ?, ?, ?, ?)`);
const stmtDelBallot = db.prepare(`DELETE FROM mvp_ballots WHERE season=? AND player_id=?`);
const stmtDelBonusBallot = db.prepare(`DELETE FROM mvp_ballot_bonus WHERE season=? AND player_id=?`);
const stmtCountBallots = db.prepare(`SELECT COUNT(*) AS n FROM mvp_ballots WHERE season=? AND p1 IS NOT NULL AND p2 IS NOT NULL AND p3 IS NOT NULL`);
export function getMvpBallot(season, playerId) { return stmtGetBallot.get(String(season), playerId) || null; }
export function getMvpBonusBallot(season, playerId) { return stmtGetBonusBallot.get(String(season), playerId) || null; }
export function countMvpBallots(season) { return stmtCountBallots.get(String(season)).n; }
const stmtListBallots = db.prepare(`SELECT player_id, p1, p2, p3, updated_at FROM mvp_ballots WHERE season=? ORDER BY updated_at DESC`);
const stmtListBonusBallots = db.prepare(`SELECT player_id, p1, p2, p3, saved_at FROM mvp_ballot_bonus WHERE season=?`);
export function listMvpBallots(season) { return stmtListBallots.all(String(season)); }
export function listMvpBonusBallots(season) { return stmtListBonusBallots.all(String(season)); }

// The site-wide podium bar (views/layout.js): a player who closes it never sees it again.
db.exec(`
  CREATE TABLE IF NOT EXISTS mvp_bar_dismissed (
    season       TEXT NOT NULL,
    player_id    TEXT NOT NULL,
    dismissed_at INTEGER NOT NULL,
    PRIMARY KEY (season, player_id)
  )
`);
const stmtDismissBar = db.prepare(`INSERT OR IGNORE INTO mvp_bar_dismissed (season, player_id, dismissed_at) VALUES (?, ?, ?)`);
const stmtBarDismissed = db.prepare(`SELECT 1 FROM mvp_bar_dismissed WHERE season=? AND player_id=?`);
export function dismissMvpBar(season, playerId) { stmtDismissBar.run(String(season), playerId, Date.now()); }
export function isMvpBarDismissed(season, playerId) { return !!stmtBarDismissed.get(String(season), playerId); }
const stmtCountBarDismissed = db.prepare(`SELECT COUNT(*) AS n FROM mvp_bar_dismissed WHERE season=?`);
export function countMvpBarDismissed(season) { return stmtCountBarDismissed.get(String(season)).n; }

// picks = { p1, p2, p3 } (ids or null). An empty ballot is deleted. bonusOpen: also (re)write
// the bonus copy — the caller decides from the cut-off, so after it the bonus copy is frozen.
export const saveMvpBallot = db.transaction((season, playerId, { p1 = null, p2 = null, p3 = null }, bonusOpen) => {
  const s = String(season), now = Date.now();
  const empty = !p1 && !p2 && !p3;
  if (empty) stmtDelBallot.run(s, playerId);
  else stmtSetBallot.run(s, playerId, p1, p2, p3, now);
  if (!bonusOpen) return;
  if (empty) stmtDelBonusBallot.run(s, playerId);
  else stmtSetBonusBallot.run(s, playerId, p1, p2, p3, now);
});

export function getFinalsMvpCandidates(season) {
  return getCandidatesForGameType(season, 'finals');
}
export function getTotalSeasonGamesForMvp(season) {
  return stmtGetTotalSeasonGamesForMvp.get(String(season))?.cnt ?? 0;
}

// ── Playoffs ──────────────────────────────────────────────────────────────────
const stmtGetSeasonStandings = db.prepare(`
  SELECT t.id, t.name, t.color, t.sort_order,
    COALESCE(SUM(CASE
      WHEN (g.team_a_id = t.id AND g.team_a_score > g.team_b_score)
        OR (g.team_b_id = t.id AND g.team_b_score > g.team_a_score) THEN 1 ELSE 0 END), 0) AS wins,
    COALESCE(SUM(CASE
      WHEN (g.team_a_id = t.id AND g.team_a_score < g.team_b_score)
        OR (g.team_b_id = t.id AND g.team_b_score < g.team_a_score) THEN 1 ELSE 0 END), 0) AS losses,
    COALESCE(SUM(CASE
      WHEN g.team_a_id = t.id THEN g.team_a_score - g.team_b_score
      WHEN g.team_b_id = t.id THEN g.team_b_score - g.team_a_score
      ELSE 0 END), 0) AS point_diff,
    COALESCE(SUM(CASE
      WHEN g.team_a_id = t.id THEN g.team_a_score
      WHEN g.team_b_id = t.id THEN g.team_b_score
      ELSE 0 END), 0) AS pf,
    COALESCE(SUM(CASE
      WHEN g.team_a_id = t.id THEN g.team_b_score
      WHEN g.team_b_id = t.id THEN g.team_a_score
      ELSE 0 END), 0) AS pa
  FROM teams t
  LEFT JOIN games g ON (g.team_a_id = t.id OR g.team_b_id = t.id)
    -- 'final' = a result entered without a box score; it counts in the standings like any
    -- other (the Oct 18 2026 White–Black game was missing, putting White at 4-1).
    AND g.season = ? AND g.game_type = 'regular' AND g.status IN ('complete', 'final') AND g.under_review = 0
    AND g.team_a_score + g.team_b_score > 0
  GROUP BY t.id
  ORDER BY wins DESC, point_diff DESC, t.sort_order ASC
`);
// Head-to-head only ever overrides the point-diff order above for a *two*-team tie on wins —
// with three or more teams tied, a round-robin among them can be circular (A beat B, B beat
// C, C beat A) or incomplete, so that case is left on point-diff/sort_order as already
// ordered by SQL. Win-count ties are already contiguous runs after ORDER BY wins DESC, so
// this only needs one pass grouping equal-wins runs and swapping runs of exactly two.
export function getSeasonStandings(season) {
  const rows = stmtGetSeasonStandings.all(String(season));
  let i = 0;
  while (i < rows.length) {
    let j = i + 1;
    while (j < rows.length && rows[j].wins === rows[i].wins) j++;
    if (j - i === 2) {
      const a = rows[i], b = rows[j - 1];
      const h2h = getHeadToHeadRecordForSeason(a.id, b.id, season);
      if (h2h.teamBWins > h2h.teamAWins) { rows[i] = b; rows[j - 1] = a; }
    }
    i = j;
  }
  return rows;
}

const stmtGetPlayoffGames = db.prepare(`
  SELECT id, date, game_type, playoff_round, series_id,
    team_a_id, team_a_name, team_a_score,
    team_b_id, team_b_name, team_b_score,
    status, overtime
  FROM games
  WHERE season = ? AND game_type IN ('playoff', 'finals') AND under_review = 0
  ORDER BY date ASC, sort_order ASC, id ASC
`);
export function getPlayoffGames(season) { return stmtGetPlayoffGames.all(String(season)); }

// ── Papawis (pickup games) ─────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_games (
    id               TEXT PRIMARY KEY,
    title            TEXT NOT NULL DEFAULT '',
    date             TEXT NOT NULL,
    time_label       TEXT NOT NULL DEFAULT '',
    location         TEXT NOT NULL DEFAULT '',
    max_slots        INTEGER NOT NULL DEFAULT 10,
    price_per_player REAL,
    status           TEXT NOT NULL DEFAULT 'open',
    notes            TEXT NOT NULL DEFAULT '',
    created_by       TEXT NOT NULL DEFAULT '',
    created_at       INTEGER NOT NULL,
    completed_at     INTEGER
  )
`);
const _papawisCols = db.prepare('PRAGMA table_info(papawis_games)').all().map(c => c.name);
if (!_papawisCols.includes('start_time')) db.exec(`ALTER TABLE papawis_games ADD COLUMN start_time TEXT NOT NULL DEFAULT ''`);
if (!_papawisCols.includes('end_time'))   db.exec(`ALTER TABLE papawis_games ADD COLUMN end_time   TEXT NOT NULL DEFAULT ''`);
// NULL = sign-ups open immediately. Set = sign-ups are shown as "Scheduled" (not joinable)
// until this many days before the game date, then automatically read as open — see
// isSignupOpen() below, computed at read time rather than a background status flip.
if (!_papawisCols.includes('open_days_before')) db.exec(`ALTER TABLE papawis_games ADD COLUMN open_days_before INTEGER`);
// Manual roster lock — set once an admin has actually sent the numbered list out (e.g.
// via "Copy for Messenger"), independent of the automated reminder-email flag. While set,
// the admin UI swaps the interactive confirmed/waitlist/teams panels for a static summary
// table; see the signups_locked_at guard on the mutation routes in server.js.
if (!_papawisCols.includes('signups_locked_at')) db.exec(`ALTER TABLE papawis_games ADD COLUMN signups_locked_at INTEGER`);
// "Close out" calculator breakdown — set together with price_per_player when a session is
// completed (or ahead of time via savePapawisEstimate), purely for record-keeping/estimating:
// court rate × hours + referee rate × hours, floored at min_per_player. None of these feed
// back into the actual charge; price_per_player alone drives that.
if (!_papawisCols.includes('court_rate_per_hour')) db.exec(`ALTER TABLE papawis_games ADD COLUMN court_rate_per_hour REAL`);
if (!_papawisCols.includes('session_hours'))       db.exec(`ALTER TABLE papawis_games ADD COLUMN session_hours REAL`);
if (!_papawisCols.includes('has_referee'))         db.exec(`ALTER TABLE papawis_games ADD COLUMN has_referee INTEGER NOT NULL DEFAULT 0`);
if (!_papawisCols.includes('actual_total'))        db.exec(`ALTER TABLE papawis_games ADD COLUMN actual_total REAL`);
if (!_papawisCols.includes('min_per_player'))      db.exec(`ALTER TABLE papawis_games ADD COLUMN min_per_player REAL`);
// referee_fee → referee_rate_per_hour rename: the referee is now priced the same way the
// court is (₱/hr × session hours) rather than one flat fee — copies over any value already
// on file under the old (flat-fee) column name before it stops being written to.
if (!_papawisCols.includes('referee_rate_per_hour')) {
  db.exec(`ALTER TABLE papawis_games ADD COLUMN referee_rate_per_hour REAL`);
  if (_papawisCols.includes('referee_fee')) db.exec(`UPDATE papawis_games SET referee_rate_per_hour = referee_fee`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_signups (
    id           TEXT PRIMARY KEY,
    game_id      TEXT NOT NULL,
    player_id    TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'confirmed',
    signed_up_at INTEGER NOT NULL,
    cancelled_at INTEGER
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_papawis_signups_game ON papawis_signups(game_id)`);
{
  // Empty = a real signup for player_id. Non-empty = a guest slot sponsored by player_id —
  // player_id is who gets charged, guest_name is who's actually attending.
  const _psCols = db.prepare('PRAGMA table_info(papawis_signups)').all().map(c => c.name);
  if (!_psCols.includes('guest_name')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN guest_name TEXT NOT NULL DEFAULT ''`);
  // Admin-draggable order within a status group (confirmed/waitlist are ordered
  // separately — see stmtPapawisSignups' ORDER BY). Defaults to 0 for pre-existing
  // rows, which just means they all sort together by signed_up_at until an admin
  // actually drags something, at which point every touched row gets a real value.
  if (!_psCols.includes('sort_order')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);
  // '' = not yet assigned to a scrimmage side. 'light'/'dark' once the admin has run (or
  // manually set) the team split for that game — see buildBalancedTeams() in
  // lib/papawis-teams.js. Independent of status: only 'confirmed' signups are ever
  // assigned, but the column isn't constrained to that so a status change later doesn't
  // require touching it.
  if (!_psCols.includes('team')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN team TEXT NOT NULL DEFAULT ''`);
  // Attendance, set by an admin on the day or after (Paolo, 2026-10-31): '' = played,
  // 'noshow' = signed up and didn't come, 'dnp' = came and didn't play. Both are still
  // charged (the bill never reads this); neither counts as a run played.
  if (!_psCols.includes('attendance')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN attendance TEXT NOT NULL DEFAULT ''`);
  // NULL = the pre-game reminder email hasn't gone out yet. Set on send by the reminder
  // job (see getPapawisSignupsDueForReminder/markPapawisReminderSent + lib/papawis-notify.js).
  // Deliberately a per-signup flag rather than "games created after date X" — that's what
  // lets a game already sitting inside the reminder window (created before this feature
  // existed, or joined late) get caught up on the very next scan instead of being skipped.
  if (!_psCols.includes('reminder_sent_at')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN reminder_sent_at INTEGER`);
  // NULL = no one-time "you've been placed on Team X" catch-up email has been sent for
  // this signup. Distinct from reminder_sent_at — that's the automatic pre-game reminder,
  // which only mentions a team if one was already assigned *when the scan ran*. This column
  // exists for the gap case: reminder already went out with no team yet, team gets arranged
  // afterward, and an admin manually sends this exactly once (see sendPapawisTeamAssignedEmail
  // in lib/papawis-notify.js and the "Notify Team" button in views/admin/papawis.js) — never
  // an automated resend, since nothing re-scans reminder_sent_at signups.
  if (!_psCols.includes('team_notified_at')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN team_notified_at INTEGER`);
  // Paid status for a completed game's charge — NULL/unset until an admin hits "Mark
  // Paid". paid_tx_id links to the exact transaction_ledger row that payment created, so
  // un-marking can void that specific transaction instead of guessing which one to reverse.
  if (!_psCols.includes('paid_at'))    db.exec(`ALTER TABLE papawis_signups ADD COLUMN paid_at INTEGER`);
  if (!_psCols.includes('paid_tx_id')) db.exec(`ALTER TABLE papawis_signups ADD COLUMN paid_tx_id TEXT NOT NULL DEFAULT ''`);
  // Late drops (Paolo, 2026-11-01): a confirmed player giving their slot back inside the
  // 3-day window. late_outcome: 'open' (no one has taken the slot yet), 'replaced' (someone
  // did: nothing to pay), 'charged' (no one did: charged at close-out), 'excused' (an admin
  // excused it: no charge, not on their record). late_open_before: the run's open slots just
  // before the drop, so a later join counts as taking it (reconcilePapawisLateDrops).
  if (!_psCols.includes('late_drop_at')) db.exec('ALTER TABLE papawis_signups ADD COLUMN late_drop_at INTEGER');
  if (!_psCols.includes('late_outcome')) db.exec("ALTER TABLE papawis_signups ADD COLUMN late_outcome TEXT NOT NULL DEFAULT ''");
  if (!_psCols.includes('late_open_before')) db.exec('ALTER TABLE papawis_signups ADD COLUMN late_open_before INTEGER NOT NULL DEFAULT 0');
}

// ── Papawis Courts ───────────────────────────────────────────────────────────
// A venue + price reference list — deliberately NOT a foreign key on papawis_games.location
// (that column stays free text, unchanged), so renaming or archiving a court never touches
// past sessions. Rate is per HOUR (not per player) — the "Close out" calculator multiplies
// this by session hours, adds a referee fee if any, then divides by headcount for the actual
// per-player charge.
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_courts (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    price_per_hour  REAL NOT NULL DEFAULT 0,
    active          INTEGER NOT NULL DEFAULT 1,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL
  )
`);
// price_per_player → price_per_hour rename, for any db file created while this table briefly
// shipped under the old (per-player) pricing model — every row on file at the time had price
// 0 anyway, so a straight copy-and-drop-the-old-name is safe with zero data loss.
{
  const _courtCols = db.prepare('PRAGMA table_info(papawis_courts)').all().map(c => c.name);
  if (!_courtCols.includes('price_per_hour')) {
    db.exec(`ALTER TABLE papawis_courts ADD COLUMN price_per_hour REAL NOT NULL DEFAULT 0`);
    if (_courtCols.includes('price_per_player')) {
      db.exec(`UPDATE papawis_courts SET price_per_hour = price_per_player`);
    }
  }
  // A photo for the venue — same "store the compressed image as a data: URI directly in the
  // column" approach as players.picture_url (see updatePlayerPhoto/sendPlayerPhotoUrl), just
  // reused here via the same serving helper. Empty string = no photo, same convention.
  if (!_courtCols.includes('image_url')) db.exec(`ALTER TABLE papawis_courts ADD COLUMN image_url TEXT NOT NULL DEFAULT ''`);
  // Optional structured address, geocoded in preference to the court's (often unmappable)
  // display name — see papawisMapQuery in server.js. Empty = fall back to name-based lookup,
  // same as before this column existed.
  if (!_courtCols.includes('address')) db.exec(`ALTER TABLE papawis_courts ADD COLUMN address TEXT NOT NULL DEFAULT ''`);
}
const stmtInsertCourt   = db.prepare(`INSERT INTO papawis_courts (id, name, price_per_hour, address, active, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)`);
const stmtUpdateCourt   = db.prepare(`UPDATE papawis_courts SET name = ?, price_per_hour = ?, address = ? WHERE id = ?`);
const stmtSetCourtActive = db.prepare(`UPDATE papawis_courts SET active = ? WHERE id = ?`);
const stmtAllCourts     = db.prepare(`SELECT * FROM papawis_courts ORDER BY sort_order ASC, name ASC`);
const stmtActiveCourts  = db.prepare(`SELECT * FROM papawis_courts WHERE active = 1 ORDER BY sort_order ASC, name ASC`);
const stmtCourtByName   = db.prepare(`SELECT * FROM papawis_courts WHERE name = ? AND active = 1 LIMIT 1`);
const stmtCourtById     = db.prepare(`SELECT * FROM papawis_courts WHERE id = ?`);
const stmtMaxCourtSort  = db.prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM papawis_courts`);
const stmtUpdateCourtImage = db.prepare(`UPDATE papawis_courts SET image_url = ? WHERE id = ?`);
const stmtSetCourtSortOrder = db.prepare(`UPDATE papawis_courts SET sort_order = ? WHERE id = ?`);
// orderedIds is the full court list's ids in their new order (drag-drop on the admin Courts
// page) — each just gets its array index as its new sort_order, same "assign 0..n-1 by
// position" approach as the marketplace photo reorder.
const reorderCourtsTx = db.transaction((orderedIds) => {
  orderedIds.forEach((id, i) => stmtSetCourtSortOrder.run(i, id));
});
export function reorderPapawisCourts(orderedIds) { reorderCourtsTx(orderedIds); }

export function addPapawisCourt(name, pricePerHour, address = '') {
  const id = `pc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const sortOrder = (stmtMaxCourtSort.get()?.m ?? -1) + 1;
  stmtInsertCourt.run(id, String(name || '').trim(), Number(pricePerHour) || 0, String(address || '').trim(), sortOrder, Date.now());
  return id;
}
export function updatePapawisCourt(id, name, pricePerHour, address = '') {
  stmtUpdateCourt.run(String(name || '').trim(), Number(pricePerHour) || 0, String(address || '').trim(), id);
}
export function setPapawisCourtActive(id, active)  { stmtSetCourtActive.run(active ? 1 : 0, id); }
export function getAllPapawisCourts()               { return stmtAllCourts.all(); }
export function getActivePapawisCourts()            { return stmtActiveCourts.all(); }
export function getPapawisCourtByName(name)         { return stmtCourtByName.get(String(name || '')) || null; }
export function getPapawisCourtById(id)             { return stmtCourtById.get(id) || null; }
export function updatePapawisCourtImage(id, dataUrl) { stmtUpdateCourtImage.run(dataUrl || '', id); }

// ── Public court pages (/courts/:slug, admin Papawis → Courts → a court) ─────────────────
// slug: the page address, made once from the name and kept when the name changes (links and
// search results stay valid). city: kicker + search text. info_json: "Good to know" fields.
// writeup: the approved "About this court" text; writeup_draft: an AI or hand draft waiting
// for approval. page_hidden: admin switch, on top of "no runs or games yet". gallery_*: which
// photos the page leaves out and which one leads. seo_*: optional title/description overrides.
{
  const cols = db.prepare('PRAGMA table_info(papawis_courts)').all().map(c => c.name);
  const add = (name, def) => { if (!cols.includes(name)) db.exec(`ALTER TABLE papawis_courts ADD COLUMN ${name} ${def}`); };
  add('slug', "TEXT NOT NULL DEFAULT ''");
  add('city', "TEXT NOT NULL DEFAULT ''");
  add('info_json', "TEXT NOT NULL DEFAULT '{}'");
  add('writeup', "TEXT NOT NULL DEFAULT ''");
  add('writeup_draft', "TEXT NOT NULL DEFAULT ''");
  add('writeup_at', 'INTEGER NOT NULL DEFAULT 0');
  add('page_hidden', 'INTEGER NOT NULL DEFAULT 0');
  add('gallery_hidden_json', "TEXT NOT NULL DEFAULT '[]'");
  add('gallery_main', "TEXT NOT NULL DEFAULT ''");
  add('seo_title', "TEXT NOT NULL DEFAULT ''");
  add('seo_description', "TEXT NOT NULL DEFAULT ''");
  // Backfill: every court gets a unique slug from its name (a short id suffix on a clash).
  const taken = new Set(db.prepare("SELECT slug FROM papawis_courts WHERE slug != ''").all().map(r => r.slug));
  for (const c of db.prepare("SELECT id, name FROM papawis_courts WHERE slug = '' ORDER BY sort_order, created_at").all()) {
    let s = slugify(c.name) || 'court';
    if (taken.has(s)) s = `${s}-${String(c.id).slice(-4)}`;
    taken.add(s);
    db.prepare('UPDATE papawis_courts SET slug = ? WHERE id = ?').run(s, c.id);
  }
}
const stmtCourtBySlug = db.prepare('SELECT * FROM papawis_courts WHERE slug = ?');
export function getPapawisCourtBySlug(slug) { return stmtCourtBySlug.get(String(slug || '')) || null; }
// A new court gets its slug as soon as it exists (addPapawisCourt runs before any page view).
export function ensurePapawisCourtSlug(id) {
  const c = stmtCourtById.get(id);
  if (!c || c.slug) return c?.slug || '';
  let s = slugify(c.name) || 'court';
  if (stmtCourtBySlug.get(s)) s = `${s}-${String(c.id).slice(-4)}`;
  db.prepare('UPDATE papawis_courts SET slug = ? WHERE id = ?').run(s, id);
  return s;
}
const COURT_PAGE_FIELDS = ['city', 'info_json', 'writeup', 'writeup_draft', 'writeup_at', 'page_hidden', 'gallery_hidden_json', 'gallery_main', 'seo_title', 'seo_description'];
export function updatePapawisCourtPage(id, fields) {
  const keys = Object.keys(fields).filter(k => COURT_PAGE_FIELDS.includes(k));
  if (!keys.length) return;
  db.prepare(`UPDATE papawis_courts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), id);
}
// Runs at a court: locations are typed by hand, so match the court name ignoring case and
// stray spaces (the /papawis lookup itself stays exact).
const stmtRunsAtCourt = db.prepare(`
  SELECT id, title, date, start_time, end_time, status, max_slots, price_per_player, min_per_player, has_referee, location
  FROM papawis_games
  WHERE lower(trim(replace(replace(location, '  ', ' '), '  ', ' '))) = lower(trim(replace(replace(?, '  ', ' '), '  ', ' ')))
  ORDER BY date ASC, start_time ASC
`);
export function getPapawisRunsAtCourt(courtName) { return stmtRunsAtCourt.all(String(courtName || '')); }
// Completed runs and their per-player price range, for /join.
const stmtPapawisJoinStats = db.prepare(`
  SELECT COUNT(*) AS runs,
         MIN(NULLIF(COALESCE(price_per_player, min_per_player, 0), 0)) AS min_price,
         MAX(NULLIF(COALESCE(price_per_player, min_per_player, 0), 0)) AS max_price
  FROM papawis_games WHERE status = 'completed'
`);
export function getPapawisJoinStats() { return stmtPapawisJoinStats.get(); }
// Runs with an uploaded cover photo (the /join Papawis card picks one at random).
let stmtPapawisCoverRuns;
export function getPapawisCoverRunIds() {
  stmtPapawisCoverRuns ||= db.prepare(`SELECT c.game_id FROM papawis_covers c JOIN papawis_games g ON g.id = c.game_id WHERE g.status != 'cancelled' ORDER BY g.date DESC`);
  return stmtPapawisCoverRuns.all().map(r => r.game_id);
}
const stmtCourtSignups = db.prepare(`
  SELECT s.game_id, s.player_id, s.guest_name, s.status, s.signed_up_at, p.name AS player_name
  FROM papawis_signups s LEFT JOIN players p ON p.id = s.player_id
  WHERE s.game_id IN (SELECT value FROM json_each(?))
`);
export function getPapawisSignupsForRuns(runIds) { return runIds.length ? stmtCourtSignups.all(JSON.stringify(runIds)) : []; }
// Each player's first confirmed run anywhere (for "played their first-ever Papawis here").
const stmtFirstRuns = db.prepare(`
  SELECT s.player_id, MIN(g.date || ' ' || COALESCE(g.start_time, '')) AS first_at,
         (SELECT g2.id FROM papawis_signups s2 JOIN papawis_games g2 ON g2.id = s2.game_id
           WHERE s2.player_id = s.player_id AND s2.status = 'confirmed' AND s2.attendance = '' AND (s2.guest_name IS NULL OR s2.guest_name = '') AND g2.status = 'completed'
           ORDER BY g2.date, g2.start_time LIMIT 1) AS first_game_id
  FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
  WHERE s.status = 'confirmed' AND s.attendance = '' AND (s.guest_name IS NULL OR s.guest_name = '') AND g.status = 'completed'
  GROUP BY s.player_id
`);
export function getPapawisFirstRuns() { return stmtFirstRuns.all(); }
const stmtCoverVers = db.prepare(`SELECT game_id, updated_at FROM papawis_covers WHERE game_id IN (SELECT value FROM json_each(?))`);
export function getPapawisCoverVersions(runIds) { return runIds.length ? Object.fromEntries(stmtCoverVers.all(JSON.stringify(runIds)).map(r => [r.game_id, r.updated_at])) : {}; }
const stmtCourtGameIds = db.prepare('SELECT id FROM games WHERE court_id = ?');
export function getGameIdsAtCourt(courtId) { return stmtCourtGameIds.all(courtId).map(r => r.id); }
// Who played in a set of league games (court totals: appearances and different players).
const stmtLeagueAppearances = db.prepare(`SELECT gps.game_id, gps.player_id FROM game_player_stats gps
  JOIN games g ON g.id = gps.game_id AND g.status = 'complete' AND g.under_review = 0
  WHERE gps.game_id IN (SELECT value FROM json_each(?)) AND ${playedSql()}`);
export function getLeagueAppearancesForGames(gameIds) { return gameIds.length ? stmtLeagueAppearances.all(JSON.stringify(gameIds)) : []; }
// Everyone a player has been confirmed into a completed Papawis run with ("players you've run with").
const stmtPapawisCoPlayers = db.prepare(`
  SELECT DISTINCT s2.player_id FROM papawis_signups s1
  JOIN papawis_games g ON g.id = s1.game_id AND g.status = 'completed'
  JOIN papawis_signups s2 ON s2.game_id = s1.game_id AND s2.status = 'confirmed' AND s2.attendance = '' AND s2.player_id IS NOT NULL AND (s2.guest_name IS NULL OR s2.guest_name = '')
  WHERE s1.player_id = ? AND s1.status = 'confirmed' AND s1.attendance = '' AND (s1.guest_name IS NULL OR s1.guest_name = '') AND s2.player_id != s1.player_id
`);
export function getPapawisCoPlayerIds(playerId) { return playerId ? stmtPapawisCoPlayers.all(playerId).map(r => r.player_id) : []; }

// ── Court page extras (2026-10-17): partner courts, ratings, open times + run votes, rent
// requests. Each ships behind its own papawis_court_*_enabled setting (off by default).
// partner: the court has claimed its page; partner_email gets its rent requests.
{
  const cols = db.prepare('PRAGMA table_info(papawis_courts)').all().map(c => c.name);
  if (!cols.includes('partner')) db.exec('ALTER TABLE papawis_courts ADD COLUMN partner INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('partner_email')) db.exec("ALTER TABLE papawis_courts ADD COLUMN partner_email TEXT NOT NULL DEFAULT ''");
}
COURT_PAGE_FIELDS.push('partner', 'partner_email');
// extra_facts: facts an admin checked (front desk, the court's page, Google reviews read by a
// person), one per line; they feed the About writeup's facts. map_lat/map_lng: an exact pin
// for the court page map, over the address geocode (which can land on the city centre).
{
  const cols = db.prepare('PRAGMA table_info(papawis_courts)').all().map(c => c.name);
  if (!cols.includes('extra_facts')) db.exec("ALTER TABLE papawis_courts ADD COLUMN extra_facts TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('map_lat')) db.exec('ALTER TABLE papawis_courts ADD COLUMN map_lat REAL');
  if (!cols.includes('map_lng')) db.exec('ALTER TABLE papawis_courts ADD COLUMN map_lng REAL');
}
COURT_PAGE_FIELDS.push('extra_facts', 'map_lat', 'map_lng');
// SEO (2026-11-11). page_early: admin switch to publish a court page before anything is played
// there (a venue WKND is about to use). weekly_note: the automated "Last week at <court>"
// paragraph (lib/seo-jobs.js), its own column so automation never touches the writeup.
{
  const cols = db.prepare('PRAGMA table_info(papawis_courts)').all().map(c => c.name);
  if (!cols.includes('page_early')) db.exec('ALTER TABLE papawis_courts ADD COLUMN page_early INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('weekly_note')) db.exec("ALTER TABLE papawis_courts ADD COLUMN weekly_note TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('weekly_note_at')) db.exec('ALTER TABLE papawis_courts ADD COLUMN weekly_note_at INTEGER NOT NULL DEFAULT 0');
}
COURT_PAGE_FIELDS.push('page_early', 'weekly_note', 'weekly_note_at');
// One rating per player per court (editable). Stars count as soon as they're in; written
// text waits for an admin (body_status pending → approved). hidden: an admin took it down.
db.exec(`
  CREATE TABLE IF NOT EXISTS court_ratings (
    id             TEXT PRIMARY KEY,
    court_id       TEXT NOT NULL,
    player_id      TEXT NOT NULL,
    stars          INTEGER NOT NULL,
    aspects_json   TEXT NOT NULL DEFAULT '{}',
    tags_json      TEXT NOT NULL DEFAULT '[]',
    body           TEXT NOT NULL DEFAULT '',
    body_status    TEXT NOT NULL DEFAULT 'none',
    hidden         INTEGER NOT NULL DEFAULT 0,
    owner_reply    TEXT NOT NULL DEFAULT '',
    owner_reply_at INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    UNIQUE (court_id, player_id)
  );
  CREATE TABLE IF NOT EXISTS court_rating_helpful (
    rating_id  TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (rating_id, player_id)
  );
  CREATE TABLE IF NOT EXISTS court_open_slots (
    id          TEXT PRIMARY KEY,
    court_id    TEXT NOT NULL,
    date        TEXT NOT NULL,
    start_time  TEXT NOT NULL DEFAULT '',
    end_time    TEXT NOT NULL DEFAULT '',
    threshold   INTEGER NOT NULL DEFAULT 16,
    run_id      TEXT NOT NULL DEFAULT '',
    reached_at  INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS court_slot_votes (
    slot_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (slot_id, player_id)
  );
  CREATE TABLE IF NOT EXISTS court_requests (
    id          TEXT PRIMARY KEY,
    court_id    TEXT NOT NULL,
    date        TEXT NOT NULL,
    start_time  TEXT NOT NULL DEFAULT '',
    hours       REAL NOT NULL DEFAULT 2,
    court_size  TEXT NOT NULL DEFAULT 'full',
    name        TEXT NOT NULL,
    contact     TEXT NOT NULL,
    note        TEXT NOT NULL DEFAULT '',
    player_id   TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'new',
    created_at  INTEGER NOT NULL
  );
`);
const cid = p => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// Ratings: rows for a court with the rater's name and how many found each one helpful.
const stmtCourtRatings = db.prepare(`
  SELECT r.*, p.name AS player_name, p.team_id,
         (SELECT COUNT(*) FROM court_rating_helpful h WHERE h.rating_id = r.id) AS helpful
  FROM court_ratings r LEFT JOIN players p ON p.id = r.player_id
  WHERE r.court_id = ? ORDER BY r.created_at DESC
`);
export function getCourtRatings(courtId) { return stmtCourtRatings.all(courtId); }
const stmtRatingHelpfulBy = db.prepare(`SELECT h.rating_id FROM court_rating_helpful h JOIN court_ratings r ON r.id = h.rating_id WHERE r.court_id = ? AND h.player_id = ?`);
export function getCourtRatingHelpfulBy(courtId, playerId) { return playerId ? stmtRatingHelpfulBy.all(courtId, playerId).map(r => r.rating_id) : []; }
const stmtMyRating = db.prepare('SELECT * FROM court_ratings WHERE court_id = ? AND player_id = ?');
export function getMyCourtRating(courtId, playerId) { return playerId ? stmtMyRating.get(courtId, playerId) || null : null; }
// is_anonymous: the writer ticked "Post anonymously". The review then shows as "A WKND
// player" on the court page; admins still see who wrote it.
{
  const cols = db.prepare('PRAGMA table_info(court_ratings)').all().map(c => c.name);
  if (!cols.includes('is_anonymous')) db.exec('ALTER TABLE court_ratings ADD COLUMN is_anonymous INTEGER NOT NULL DEFAULT 0');
}
// A changed text goes back to pending; unchanged text keeps its approval. isAnonymous
// undefined keeps whatever the rating had.
export function saveCourtRating({ courtId, playerId, stars, aspects, tags, body, isAnonymous }) {
  const now = Date.now();
  const prev = stmtMyRating.get(courtId, playerId);
  const text = String(body || '').trim();
  const bodyStatus = !text ? 'none' : prev && prev.body === text && prev.body_status === 'approved' ? 'approved' : 'pending';
  const anon = isAnonymous == null ? (prev?.is_anonymous ? 1 : 0) : (isAnonymous ? 1 : 0);
  if (prev) {
    db.prepare('UPDATE court_ratings SET stars = ?, aspects_json = ?, tags_json = ?, body = ?, body_status = ?, is_anonymous = ?, updated_at = ? WHERE id = ?')
      .run(stars, JSON.stringify(aspects || {}), JSON.stringify(tags || []), text, bodyStatus, anon, now, prev.id);
    return { id: prev.id, bodyStatus };
  }
  const id = cid('crt');
  db.prepare('INSERT INTO court_ratings (id, court_id, player_id, stars, aspects_json, tags_json, body, body_status, is_anonymous, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, courtId, playerId, stars, JSON.stringify(aspects || {}), JSON.stringify(tags || []), text, bodyStatus, anon, now, now);
  return { id, bodyStatus };
}
// Written court reviews waiting for an admin, grouped by court, so the admin home's
// "court review waiting" card can say which court and link to it.
export function getPendingCourtReviewCourts() {
  return db.prepare(`SELECT r.court_id AS id, COALESCE(c.name, '') AS name, COUNT(*) AS n
    FROM court_ratings r LEFT JOIN papawis_courts c ON c.id = r.court_id
    WHERE r.body_status = 'pending' AND r.hidden = 0 AND r.body != ''
    GROUP BY r.court_id ORDER BY n DESC, name ASC`).all();
}
export function getCourtRating(id) { return db.prepare('SELECT * FROM court_ratings WHERE id = ?').get(id) || null; }
export function moderateCourtRating(id, { bodyStatus, hidden, ownerReply } = {}) {
  const r = getCourtRating(id);
  if (!r) return false;
  if (bodyStatus) db.prepare('UPDATE court_ratings SET body_status = ? WHERE id = ?').run(bodyStatus, id);
  if (hidden != null) db.prepare('UPDATE court_ratings SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
  if (ownerReply != null) db.prepare('UPDATE court_ratings SET owner_reply = ?, owner_reply_at = ? WHERE id = ?').run(String(ownerReply).trim(), String(ownerReply).trim() ? Date.now() : 0, id);
  return true;
}
export function toggleCourtRatingHelpful(ratingId, playerId) {
  const has = db.prepare('SELECT 1 FROM court_rating_helpful WHERE rating_id = ? AND player_id = ?').get(ratingId, playerId);
  if (has) db.prepare('DELETE FROM court_rating_helpful WHERE rating_id = ? AND player_id = ?').run(ratingId, playerId);
  else db.prepare('INSERT INTO court_rating_helpful (rating_id, player_id, created_at) VALUES (?, ?, ?)').run(ratingId, playerId, Date.now());
  return { on: !has, count: db.prepare('SELECT COUNT(*) AS n FROM court_rating_helpful WHERE rating_id = ?').get(ratingId).n };
}

// Open times + run votes.
const stmtCourtSlots = db.prepare(`
  SELECT s.*, (SELECT COUNT(*) FROM court_slot_votes v WHERE v.slot_id = s.id) AS votes
  FROM court_open_slots s WHERE s.court_id = ? ORDER BY s.date ASC, s.start_time ASC
`);
export function getCourtOpenSlots(courtId) { return stmtCourtSlots.all(courtId); }
export function getCourtOpenSlot(id) { return db.prepare('SELECT s.*, (SELECT COUNT(*) FROM court_slot_votes v WHERE v.slot_id = s.id) AS votes FROM court_open_slots s WHERE s.id = ?').get(id) || null; }
export function addCourtOpenSlot({ courtId, date, start, end, threshold }) {
  const id = cid('cos');
  db.prepare('INSERT INTO court_open_slots (id, court_id, date, start_time, end_time, threshold, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, courtId, date, start || '', end || '', Math.max(2, Number(threshold) || 16), Date.now());
  return id;
}
export function deleteCourtOpenSlot(id) {
  db.prepare('DELETE FROM court_slot_votes WHERE slot_id = ?').run(id);
  db.prepare('DELETE FROM court_open_slots WHERE id = ?').run(id);
}
export function setCourtSlotRun(id, runId) { db.prepare('UPDATE court_open_slots SET run_id = ? WHERE id = ?').run(String(runId || ''), id); }
export function markCourtSlotReached(id) { db.prepare('UPDATE court_open_slots SET reached_at = ? WHERE id = ? AND reached_at = 0').run(Date.now(), id); }
export function getCourtSlotVoterIds(slotId) { return db.prepare('SELECT player_id FROM court_slot_votes WHERE slot_id = ? ORDER BY created_at').all(slotId).map(r => r.player_id); }
export function getCourtSlotVotesBy(courtId, playerId) {
  return playerId ? db.prepare('SELECT v.slot_id FROM court_slot_votes v JOIN court_open_slots s ON s.id = v.slot_id WHERE s.court_id = ? AND v.player_id = ?').all(courtId, playerId).map(r => r.slot_id) : [];
}
export function toggleCourtSlotVote(slotId, playerId) {
  const has = db.prepare('SELECT 1 FROM court_slot_votes WHERE slot_id = ? AND player_id = ?').get(slotId, playerId);
  if (has) db.prepare('DELETE FROM court_slot_votes WHERE slot_id = ? AND player_id = ?').run(slotId, playerId);
  else db.prepare('INSERT INTO court_slot_votes (slot_id, player_id, created_at) VALUES (?, ?, ?)').run(slotId, playerId, Date.now());
  return { on: !has, votes: db.prepare('SELECT COUNT(*) AS n FROM court_slot_votes WHERE slot_id = ?').get(slotId).n };
}

// "How was the court?" asks (lib/court-rate-ask.js): each player is asked once per court,
// after their first run or league game there with ratings on. The row is the dedupe.
db.exec(`
  CREATE TABLE IF NOT EXISTS court_rate_asks (
    court_id  TEXT NOT NULL,
    player_id TEXT NOT NULL,
    ref       TEXT NOT NULL DEFAULT '',
    asked_at  INTEGER NOT NULL,
    PRIMARY KEY (court_id, player_id)
  )
`);
export function wasAskedToRateCourt(courtId, playerId) { return !!db.prepare('SELECT 1 FROM court_rate_asks WHERE court_id = ? AND player_id = ?').get(courtId, playerId); }
// True when this call recorded the ask (false: asked before).
export function markAskedToRateCourt(courtId, playerId, ref = '') {
  return db.prepare('INSERT OR IGNORE INTO court_rate_asks (court_id, player_id, ref, asked_at) VALUES (?, ?, ?, ?)').run(courtId, playerId, String(ref || ''), Date.now()).changes > 0;
}
// A run's free-text location → its court, matched like getPapawisRunsAtCourt (case and extra
// spaces ignored), so "Gameville Central Park " still finds the page.
export function findCourtForLocation(location) {
  const key = String(location || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!key) return null;
  return db.prepare('SELECT * FROM papawis_courts').all().find(c => String(c.name || '').toLowerCase().replace(/\s+/g, ' ').trim() === key) || null;
}

// Rent requests.
export function addCourtRequest(r) {
  const id = cid('crq');
  db.prepare('INSERT INTO court_requests (id, court_id, date, start_time, hours, court_size, name, contact, note, player_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, r.courtId, r.date, r.start || '', Number(r.hours) || 2, r.size === 'half' ? 'half' : 'full', r.name, r.contact, r.note || '', r.playerId || '', Date.now());
  return id;
}
export function getCourtRequests(courtId) { return db.prepare('SELECT * FROM court_requests WHERE court_id = ? ORDER BY created_at DESC').all(courtId); }
export function setCourtRequestStatus(id, status) { db.prepare('UPDATE court_requests SET status = ? WHERE id = ?').run(status === 'done' ? 'done' : 'new', id); }
export function getCourtRequest(id) { return db.prepare('SELECT * FROM court_requests WHERE id = ?').get(id) || null; }
// Points per player across a set of games (a court's "Top scorer here").
const stmtScoringForGames = db.prepare(`
  SELECT gps.player_id, p.name, SUM(gps.pts) AS pts, MAX(gps.pts) AS max_pts, COUNT(*) AS gp
  FROM game_player_stats gps LEFT JOIN players p ON p.id = gps.player_id
  WHERE gps.game_id IN (SELECT value FROM json_each(?))
  GROUP BY gps.player_id
`);
export function getScoringForGames(gameIds) { return gameIds.length ? stmtScoringForGames.all(JSON.stringify(gameIds)) : []; }

// Optional custom cover per run (admin upload) — leads the homepage hero slide and the
// /papawis banner, ahead of the court photo. Own table so the image data never rides along
// on getPapawisGames(); the run rows only carry cover_ver (its updated_at, or null).
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_covers (
    game_id    TEXT PRIMARY KEY,
    image_url  TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
`);
const stmtGetPapawisCover    = db.prepare(`SELECT image_url FROM papawis_covers WHERE game_id = ?`);
const stmtSetPapawisCover    = db.prepare(`INSERT INTO papawis_covers (game_id, image_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(game_id) DO UPDATE SET image_url = excluded.image_url, updated_at = excluded.updated_at`);
const stmtDeletePapawisCover = db.prepare(`DELETE FROM papawis_covers WHERE game_id = ?`);
export function getPapawisCover(gameId)            { return stmtGetPapawisCover.get(gameId)?.image_url || ''; }
export function setPapawisCover(gameId, dataUrl)   { stmtSetPapawisCover.run(gameId, dataUrl, Date.now()); }
export function deletePapawisCover(gameId)         { stmtDeletePapawisCover.run(gameId); }

// One-time seed from the previously-hardcoded location list (views/admin/papawis.js), so the
// dropdown doesn't go blank on the first request after this table exists. Price starts at 0 —
// admin fills those in once from the new Courts page; a 0 price is treated the same as "no
// court match" by the "Close out" default-price lookup, so nothing regresses in the meantime.
{
  if (stmtAllCourts.all().length === 0) {
    const seedNames = [
      'Cloverleaf Basketball Court, Makati',
      'Gatorade Hoops Center, Mandaluyong',
      'Gameville Ball Park, Mandaluyong',
      'Dumlao Sports Center, Mandaluyong',
      'Reyes Gym Basketball Court, Mandaluyong',
      'Activate Hoop Arena, Pasig',
      'The Upper Deck Sports Center, Pasig',
      'G Court, Mandaluyong',
      'Meralco Basketball Gym, Pasig',
      'Philsports Arena Basketball Court, Pasig',
    ];
    seedNames.forEach((name, i) => stmtInsertCourt.run(`pc_seed_${i}`, name, 0, i, Date.now()));
  }
}

// Geocoded coordinates for a papawis game's free-text location — used to show a default
// map banner on cards with no court photo. Keyed by the normalized location text (not the
// game) so every game at the same venue shares one lookup. Populated lazily by a
// fire-and-forget background call on GET /papawis (see server.js) rather than blocking that
// request on a network call — a location with no cache entry yet just falls back to no
// banner for that one render, same as an unmatched/photo-less court already does.
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_location_geocode (
    location_key TEXT PRIMARY KEY,
    lat          REAL NOT NULL,
    lng          REAL NOT NULL,
    geocoded_at  INTEGER NOT NULL
  )
`);
// The composited dark-map banner image (data: URI) for this location — built once from
// OSM tiles alongside the geocode lookup (see buildPapawisMapImage in server.js) and cached
// here forever, same "store the compressed image as a data: URI directly in the column"
// convention as players.picture_url/papawis_courts.image_url.
if (!db.prepare('PRAGMA table_info(papawis_location_geocode)').all().some(c => c.name === 'map_image')) {
  db.exec(`ALTER TABLE papawis_location_geocode ADD COLUMN map_image TEXT NOT NULL DEFAULT ''`);
}
const stmtGetPapawisLocationGeocode = db.prepare(`SELECT lat, lng, map_image FROM papawis_location_geocode WHERE location_key = ?`);
const stmtSetPapawisLocationGeocode = db.prepare(`
  INSERT INTO papawis_location_geocode (location_key, lat, lng, map_image, geocoded_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(location_key) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, map_image = excluded.map_image, geocoded_at = excluded.geocoded_at
`);
function normalizePapawisLocationKey(text) { return String(text || '').trim().toLowerCase(); }
export function getPapawisLocationGeocode(text) {
  const key = normalizePapawisLocationKey(text);
  return key ? (stmtGetPapawisLocationGeocode.get(key) || null) : null;
}
export function setPapawisLocationGeocode(text, lat, lng, mapImage = '') {
  const key = normalizePapawisLocationKey(text);
  if (!key || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  stmtSetPapawisLocationGeocode.run(key, lat, lng, mapImage || '', Date.now());
}

// Admin-facing audit trail per papawis game. game_id = '' for events not tied to any one
// game (currently only 'registered' — a new member signing up via a shared papawis link,
// since the public page lists every game rather than linking to one specific game).
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_activity_log (
    id          TEXT PRIMARY KEY,
    game_id     TEXT NOT NULL DEFAULT '',
    event_type  TEXT NOT NULL,
    player_id   TEXT NOT NULL DEFAULT '',
    player_name TEXT NOT NULL DEFAULT '',
    notes       TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_papawis_activity_game ON papawis_activity_log(game_id)`);

// Teams final (2026-11-05): once set, nobody rearranges the sides until a super admin reopens
// them. teams_reopened_at holds off the automatic finalize for a while after a reopen.
if (!_papawisCols.includes('teams_final_at')) {
  db.exec(`ALTER TABLE papawis_games ADD COLUMN teams_final_at INTEGER`);
  db.exec(`ALTER TABLE papawis_games ADD COLUMN teams_reopened_at INTEGER`);
  // Upcoming runs when this shipped: a reminder that named the player's current side counts
  // as their team email (so it isn't sent twice), and a run whose players were told is final.
  const told = db.prepare(`
    SELECT s.id, s.game_id, s.team, s.player_id FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE g.status = 'open' AND s.status = 'confirmed' AND s.guest_name = '' AND s.team IN ('light', 'dark') AND s.team_notified_at IS NULL
  `).all();
  const reminder = db.prepare(`SELECT notes, created_at FROM papawis_activity_log WHERE game_id = ? AND player_id = ? AND event_type = 'reminded' ORDER BY created_at DESC LIMIT 1`);
  const stamp = db.prepare(`UPDATE papawis_signups SET team_notified_at = ? WHERE id = ?`);
  for (const s of told) {
    const r = reminder.get(s.game_id, s.player_id);
    if (r?.notes.includes(s.team === 'dark' ? 'Team Dark' : 'Team Light')) stamp.run(r.created_at, s.id);
  }
  db.prepare(`
    UPDATE papawis_games SET teams_final_at = ? WHERE status = 'open' AND id IN (
      SELECT game_id FROM papawis_signups WHERE status = 'confirmed' AND team_notified_at IS NOT NULL)
  `).run(Date.now());
}

const stmtInsertPapawisActivity = db.prepare(`
  INSERT INTO papawis_activity_log (id, game_id, event_type, player_id, player_name, notes, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
export function logPapawisActivity({ gameId = '', eventType, playerId = '', playerName = '', notes = '' }) {
  const id = `pal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertPapawisActivity.run(id, gameId, eventType, playerId, playerName, notes, Date.now());
}

const stmtPapawisActivityForGame = db.prepare(`
  SELECT * FROM papawis_activity_log WHERE game_id = ? ORDER BY created_at DESC
`);
export function getPapawisActivityForGame(gameId) { return stmtPapawisActivityForGame.all(gameId); }

const stmtAllPapawisActivity = db.prepare(`
  SELECT l.*, g.title AS game_title
  FROM papawis_activity_log l
  LEFT JOIN papawis_games g ON g.id = l.game_id
  ORDER BY l.created_at DESC
  LIMIT ?
`);
export function getAllPapawisActivity(limit = 200) { return stmtAllPapawisActivity.all(limit); }

// Admin-facing log of "Share My Stats" ("Stravagant") card actions. Save/Copy/
// Share all happen entirely client-side against an already-fetched PNG blob —
// the server never sees them otherwise — so this is the only signal an admin
// gets that a player actually used the feature, vs. just opening the editor.
// Same shape as papawis_activity_log: prefixed-random id, player_name
// denormalized at write time so the common admin listing needs no join.
db.exec(`
  CREATE TABLE IF NOT EXISTS share_card_log (
    id          TEXT PRIMARY KEY,
    game_id     TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    player_name TEXT NOT NULL DEFAULT '',
    action      TEXT NOT NULL,
    template    TEXT NOT NULL DEFAULT '',
    focus       TEXT NOT NULL DEFAULT '',
    accent      TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_share_card_log_game ON share_card_log(game_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_share_card_log_player ON share_card_log(player_id)`);

const stmtInsertShareCardLog = db.prepare(`
  INSERT INTO share_card_log (id, game_id, player_id, player_name, action, template, focus, accent, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
export function logShareCardAction({ gameId, playerId, playerName = '', action, template = '', focus = '', accent = '' }) {
  const id = `scl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertShareCardLog.run(id, gameId, playerId, playerName, action, template, focus, accent, Date.now());
}

const stmtAllShareCardLog = db.prepare(`
  SELECT l.*, g.date AS game_date, g.team_a_name, g.team_b_name
  FROM share_card_log l
  LEFT JOIN games g ON g.id = l.game_id
  ORDER BY l.created_at DESC
  LIMIT ?
`);
export function getAllShareCardLog(limit = 200) { return stmtAllShareCardLog.all(limit); }

// Real signups only (guest_name = '') — a player being flaky is only meaningful for
// their own accountability, not for guests they happened to bring and un-bring.
const stmtFrequentPapawisCancellers = db.prepare(`
  SELECT s.player_id, p.name AS player_name, t.name AS team_name, COUNT(*) AS cancel_count
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE s.status = 'cancelled' AND s.guest_name = ''
  GROUP BY s.player_id
  HAVING cancel_count >= 2
  ORDER BY cancel_count DESC
`);
export function getFrequentPapawisCancellers() { return stmtFrequentPapawisCancellers.all(); }

// Regulars — confirmed (real signup, not a guest slot) in at least minGames of the last
// windowSize non-cancelled papawis games. A rolling recent window rather than an all-time
// count, same reasoning as getMaxPapawisPrice's lookback: someone who played every week for
// a year but stopped months ago shouldn't still read as a "regular" forever.
const stmtFrequentPapawisPlayers = db.prepare(`
  SELECT s.player_id, p.name AS player_name, t.name AS team_name, COUNT(*) AS games_played
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE s.status = 'confirmed' AND s.attendance = '' AND s.guest_name = ''
    AND s.game_id IN (SELECT id FROM papawis_games WHERE status != 'cancelled' ORDER BY date DESC LIMIT ?)
  GROUP BY s.player_id
  HAVING games_played >= ?
  ORDER BY games_played DESC
`);
export function getFrequentPapawisPlayers(windowSize = 10, minGames = 5) {
  return stmtFrequentPapawisPlayers.all(windowSize, minGames);
}

// Games a player is (or was) actually part of — confirmed or waitlisted, own signup or a
// guest they sponsored (still "their" involvement either way). Grouped by game since a
// player can have two rows for the same game (themselves + a guest); any_confirmed flags
// whether at least one of those rows is confirmed, so a guest-waitlisted-but-self-confirmed
// player still reads as "confirmed" for that game.
// all_paid: MIN across only the confirmed rows' (paid_at IS NOT NULL) — 0 if even one of
// the player's confirmed rows for that game (their own signup or a guest they sponsored)
// is still unpaid, 1 only if every one of them is, NULL if they were never confirmed at
// all (pure waitlist, paid_at is meaningless there). MAX would silently ignore an unpaid
// row sitting alongside a paid one, which is exactly the case this needs to catch.
const stmtPapawisGamesForPlayer = db.prepare(`
  SELECT g.id, g.title, g.date, g.start_time, g.end_time, g.location, g.status,
    MAX(CASE WHEN s.status = 'confirmed' THEN 1 ELSE 0 END) AS any_confirmed,
    MIN(CASE WHEN s.status = 'confirmed' THEN (s.paid_at IS NOT NULL) END) AS all_paid
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  WHERE s.player_id = ? AND s.status IN ('confirmed', 'waitlist')
  GROUP BY g.id
  ORDER BY g.date DESC
`);
export function getPapawisGamesForPlayer(playerId) { return stmtPapawisGamesForPlayer.all(playerId); }

// Every Papawis sign-up of one player (cancelled ones too, guests they brought included),
// newest run first: the Papawis tab of /admin/players/:id.
const stmtPapawisHistoryForPlayer = db.prepare(`
  SELECT s.id, s.status, s.guest_name, s.signed_up_at, s.cancelled_at, s.paid_at,
    g.id AS game_id, g.title, g.date, g.start_time, g.location, g.status AS game_status, g.price_per_player
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  WHERE s.player_id = ?
  ORDER BY g.date DESC, s.signed_up_at DESC
  LIMIT ?
`);
export function getPapawisHistoryForPlayer(playerId, limit = 30) { return stmtPapawisHistoryForPlayer.all(playerId, limit); }

// One player's Papawis totals over every completed run: runs they played themselves, and
// what they've paid / still owe (guest slots they sponsored included, as on Settle).
// A spot paid with a free run (raffle_vouchers used) is not money paid (Paolo, 2026-12-19).
// Prepared on first use: raffle_vouchers is made by lib/raffle.js, which loads after this file.
let totalsStmt = null;
const papawisTotalsSql = `
  SELECT
    SUM(CASE WHEN (s.guest_name IS NULL OR s.guest_name = '') AND s.attendance = '' THEN 1 ELSE 0 END) AS played,
    SUM(CASE WHEN s.paid_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM raffle_vouchers v WHERE v.signup_id = s.id AND v.status = 'used')
      THEN COALESCE(g.price_per_player, 0) ELSE 0 END) AS paid,
    SUM(CASE WHEN s.paid_at IS NULL THEN COALESCE(g.price_per_player, 0) ELSE 0 END) AS owing
  FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
  WHERE s.player_id = ? AND s.status = 'confirmed' AND g.status = 'completed'
`;
export function getPapawisTotalsForPlayer(playerId) {
  const r = (totalsStmt ??= db.prepare(papawisTotalsSql)).get(playerId) || {};
  return { played: r.played || 0, paid: r.paid || 0, owing: r.owing || 0 };
}

// ── In-site notifications ─────────────────────────────────────────────────────
// One generic table for every feature to write into — `type` is just a label for
// display/analytics, never branched on by the notification system itself. Any feature
// (ledger, Papawis, comments, whatever comes later) calls createNotification() at its own
// existing event points; nothing here needs to know what those features are.
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id         TEXT PRIMARY KEY,
    player_id  TEXT NOT NULL,
    type       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    link       TEXT NOT NULL DEFAULT '',
    read_at    INTEGER,
    created_at INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_notifications_player ON notifications(player_id, created_at DESC)`);

const stmtInsertNotification = db.prepare(`
  INSERT INTO notifications (id, player_id, type, title, body, link, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
// broadcastId: the group send (broadcasts table) this bell belongs to, if any.
// A listener for new notifications (server.js: the players app's push, lib/push.js). It runs
// after the insert, off this call, so a slow push never holds up whoever created it.
let notificationListener = null;
export function onNotificationCreated(fn) { notificationListener = fn; }
// actorId: the player whose doing it is (the commenter, the 🔥-er), so the app can show their face.
export function createNotification({ playerId, type, title, body = '', link = '', broadcastId = '', actorId = '' }) {
  const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertNotification.run(id, playerId, type, title, body, link, Date.now());
  if (broadcastId) setNotificationBroadcast(id, broadcastId);
  if (actorId) addNotificationActor(id, actorId);
  if (notificationListener) setImmediate(() => { try { notificationListener({ id, playerId, type, title, body, link, actorId }); } catch (e) { console.error('[notification listener]', e.message); } });
  return id;
}

// An unread notification of this type and link, if there is one — lets a busy comment thread
// update one "N new comments" notification instead of stacking a new one per comment.
const stmtUnreadNotificationLike = db.prepare(`
  SELECT id, title, body FROM notifications WHERE player_id = ? AND type = ? AND link = ? AND read_at IS NULL
  ORDER BY created_at DESC LIMIT 1
`);
const stmtRefreshNotification = db.prepare('UPDATE notifications SET title = ?, body = ?, created_at = ? WHERE id = ?');
export function findUnreadNotification(playerId, type, link) { return stmtUnreadNotificationLike.get(playerId, type, link) || null; }
export function refreshNotification(id, { title, body, actorId = '' }) {
  stmtRefreshNotification.run(title, body, Date.now(), id);
  if (actorId) addNotificationActor(id, actorId);
}

const stmtNotificationsForPlayer = db.prepare(`
  SELECT * FROM notifications WHERE player_id = ? ORDER BY created_at DESC LIMIT ?
`);
export function getNotificationsForPlayer(playerId, limit = 20) {
  return stmtNotificationsForPlayer.all(playerId, limit);
}
// One page of the app's notifications list (/app/notifications/items), newest first.
// before = { at, id } of the last row already shown; null for the first page.
const stmtNotificationsPage = db.prepare(`
  SELECT * FROM notifications
  WHERE player_id = ? AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
  ORDER BY created_at DESC, id DESC LIMIT ?
`);
export function getNotificationsPage(playerId, { before = null, limit = 20 } = {}) {
  const at = before ? Number(before.at) : null, id = before ? String(before.id) : null;
  return stmtNotificationsPage.all(playerId, at, at, at, id, limit);
}

const stmtUnreadNotificationCount = db.prepare(`
  SELECT COUNT(*) AS n FROM notifications WHERE player_id = ? AND read_at IS NULL
`);
export function getUnreadNotificationCount(playerId) {
  return stmtUnreadNotificationCount.get(playerId).n;
}

const stmtMarkNotificationsRead = db.prepare(`
  UPDATE notifications SET read_at = ? WHERE player_id = ? AND read_at IS NULL
`);
export function markNotificationsRead(playerId) {
  stmtMarkNotificationsRead.run(Date.now(), playerId);
}

const stmtPapawisGames = db.prepare(`
  SELECT g.*,
    (SELECT COUNT(*) FROM papawis_signups s WHERE s.game_id = g.id AND s.status = 'confirmed') AS confirmed_count,
    (SELECT COUNT(*) FROM papawis_signups s WHERE s.game_id = g.id AND s.status IN ('waitlist', 'pending'))  AS waitlist_count,
    (SELECT c.updated_at FROM papawis_covers c WHERE c.game_id = g.id) AS cover_ver
  FROM papawis_games g
  ORDER BY g.date DESC, g.created_at DESC
`);
const stmtPapawisGame = db.prepare(`
  SELECT g.*,
    (SELECT COUNT(*) FROM papawis_signups s WHERE s.game_id = g.id AND s.status = 'confirmed') AS confirmed_count,
    (SELECT COUNT(*) FROM papawis_signups s WHERE s.game_id = g.id AND s.status IN ('waitlist', 'pending'))  AS waitlist_count,
    (SELECT c.updated_at FROM papawis_covers c WHERE c.game_id = g.id) AS cover_ver
  FROM papawis_games g
  WHERE g.id = ?
`);
const stmtInsertPapawisGame = db.prepare(`
  INSERT INTO papawis_games (id, title, date, start_time, end_time, location, max_slots, status, notes, created_by, created_at, open_days_before)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
`);
const stmtSetPapawisGameCompleted = db.prepare(`
  UPDATE papawis_games SET status = 'completed', price_per_player = ?, completed_at = ?,
    court_rate_per_hour = ?, session_hours = ?, has_referee = ?, referee_rate_per_hour = ?,
    actual_total = ?, min_per_player = ?
  WHERE id = ?
`);
const stmtSetPapawisGameCancelled = db.prepare(`UPDATE papawis_games SET status = 'cancelled' WHERE id = ?`);
const stmtLockPapawisSignups   = db.prepare(`UPDATE papawis_games SET signups_locked_at = ? WHERE id = ?`);
const stmtUnlockPapawisSignups = db.prepare(`UPDATE papawis_games SET signups_locked_at = NULL WHERE id = ?`);
const stmtSetPapawisOpenDelay  = db.prepare(`UPDATE papawis_games SET open_days_before = ? WHERE id = ?`);
const stmtDeletePapawisGame = db.prepare(`DELETE FROM papawis_games WHERE id = ?`);
const stmtDeletePapawisGameSignups = db.prepare(`DELETE FROM papawis_signups WHERE game_id = ?`);

// 'pending' = a probationary player's signup, held for admin deposit confirmation before
// it enters the normal confirmed/waitlist flow — see joinPapawisGame() and
// promotePapawisPendingSignup(). Sorted last so it reads as "still waiting" everywhere
// this feeds (admin board, public roster).
const stmtPapawisSignups = db.prepare(`
  SELECT s.*, p.name AS player_name, p.team_id, t.name AS team_name
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE s.game_id = ? AND s.status IN ('confirmed', 'waitlist', 'pending')
  ORDER BY (CASE s.status WHEN 'confirmed' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END), s.sort_order ASC, s.signed_up_at ASC
`);
// Next sort_order for appending a signup to the end of its status group (confirmed
// and waitlist are ordered independently) — used on insert, on manual confirm/waitlist
// moves, and when a cancellation auto-promotes the earliest waitlisted signup.
const stmtMaxPapawisSortOrder = db.prepare(`
  SELECT COALESCE(MAX(sort_order), -1) AS m FROM papawis_signups WHERE game_id = ? AND status = ?
`);
function nextPapawisSortOrder(gameId, status) { return stmtMaxPapawisSortOrder.get(gameId, status).m + 1; }
// guest_name = '' — a sponsor's own guest slots (guest_name != '') never block or get
// mistaken for their personal signup here.
const stmtPapawisActiveSignupForPlayer = db.prepare(`
  SELECT * FROM papawis_signups WHERE game_id = ? AND player_id = ? AND guest_name = '' AND status IN ('confirmed', 'waitlist', 'pending')
`);
const stmtCountConfirmed = db.prepare(`
  SELECT COUNT(*) AS n FROM papawis_signups WHERE game_id = ? AND status = 'confirmed'
`);
const stmtEarliestWaitlisted = db.prepare(`
  SELECT * FROM papawis_signups WHERE game_id = ? AND status = 'waitlist' ORDER BY signed_up_at ASC LIMIT 1
`);
const stmtInsertPapawisSignup = db.prepare(`
  INSERT INTO papawis_signups (id, game_id, player_id, status, signed_up_at, guest_name, sort_order)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const stmtCancelPapawisSignup = db.prepare(`
  UPDATE papawis_signups SET status = 'cancelled', cancelled_at = ? WHERE id = ?
`);
// Shared by cancel's auto-promote and the admin's manual confirm/waitlist move below —
// always pairs a status change with a fresh sort_order at the end of the destination
// group, so a row promoted out of the waitlist doesn't drag its old waitlist position
// into the confirmed list (which has its own independent ordering).
const stmtSetPapawisSignupStatus = db.prepare(`
  UPDATE papawis_signups SET status = ?, sort_order = ? WHERE id = ?
`);
const stmtSetPapawisSortOrder = db.prepare(`
  UPDATE papawis_signups SET sort_order = ? WHERE id = ? AND game_id = ? AND status = ?
`);
const stmtPapawisSignupById = db.prepare(`SELECT * FROM papawis_signups WHERE id = ?`);
const stmtMarkPapawisSignupPaid   = db.prepare(`UPDATE papawis_signups SET paid_at = ?, paid_tx_id = ? WHERE id = ?`);
const stmtMarkPapawisSignupUnpaid = db.prepare(`UPDATE papawis_signups SET paid_at = NULL, paid_tx_id = '' WHERE id = ?`);

// Confirmed roster for the team-builder page: real signups carry their player's
// positions + height for balancing; guest signups have no player_details row of their
// own (guest_name is just a string billed to a sponsor), so height/positions come back
// null/'[]' for them and buildBalancedTeams() treats that as "assign randomly."
const stmtPapawisConfirmedForTeams = db.prepare(`
  SELECT s.id, s.player_id, s.guest_name, s.team, p.name AS player_name,
    COALESCE((SELECT json_group_array(pp.position) FROM player_positions pp WHERE pp.player_id = p.id), '[]') AS positions,
    d.height AS height
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  LEFT JOIN player_details d ON d.player_id = p.id
  WHERE s.game_id = ? AND s.status = 'confirmed'
  ORDER BY s.sort_order ASC, s.signed_up_at ASC
`);
// A player moved to the other side has to be told again, so the side change clears the flag.
const stmtSetPapawisSignupTeam = db.prepare(`UPDATE papawis_signups SET team_notified_at = CASE WHEN team = @team THEN team_notified_at ELSE NULL END, team = @team WHERE id = @id`);

export function getPapawisGames()       { return stmtPapawisGames.all(); }

// Homepage "Join the community" band — social proof for logged-out visitors. A mix of
// accumulated league numbers (players, points, threes…) and community numbers (members,
// Papawis); the band shows a random 4 per page view. League totals only cover the games in
// this DB, so firstSeason is returned for labelling them honestly ("since Season 3").
// lastPapawis is the most recent session already played (on or before today, not cancelled).
const stmtApprovedMemberCount = db.prepare(`SELECT COUNT(*) AS n FROM registrations WHERE status = 'approved'`);
const stmtPapawisPlayedCount  = db.prepare(`
  SELECT COUNT(*) AS n FROM papawis_games
  WHERE status != 'cancelled' AND date <= date('now', 'localtime')
`);
const stmtLastPlayedPapawis   = db.prepare(`
  SELECT g.id, g.date, g.max_slots,
    SUM(CASE WHEN s.status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
    SUM(CASE WHEN s.status = 'waitlist'  THEN 1 ELSE 0 END) AS waitlist
  FROM papawis_games g
  LEFT JOIN papawis_signups s ON s.game_id = g.id
  WHERE g.status != 'cancelled' AND g.date <= date('now', 'localtime')
  GROUP BY g.id
  ORDER BY g.date DESC
  LIMIT 1
`);
const stmtLeaguePlayerCount = db.prepare(`SELECT COUNT(*) AS n FROM players`);
const stmtLeagueGameTotals  = db.prepare(`
  SELECT COUNT(*) AS games,
    MIN(CAST(season AS INTEGER)) AS firstSeason,
    SUM(CASE WHEN COALESCE(youtube_url, '') != '' THEN 1 ELSE 0 END) AS onYoutube
  FROM games
  WHERE COALESCE(under_review, 0) = 0 AND (COALESCE(team_a_score, 0) + COALESCE(team_b_score, 0)) > 0
`);
const stmtLeagueStatTotals  = db.prepare(`
  SELECT SUM(s.pts) AS pts, SUM(s.reb) AS reb, SUM(s.ast) AS ast, SUM(s.stl) AS stl, SUM(s.fg3m) AS threes, SUM(s.fg4m) AS fours
  FROM game_player_stats s
  JOIN games g ON g.id = s.game_id
  WHERE COALESCE(g.under_review, 0) = 0
`);
const stmtPapawisAttendance = db.prepare(`
  SELECT COUNT(*) AS spots, COUNT(DISTINCT COALESCE(s.player_id, s.guest_name)) AS players,
    COUNT(DISTINCT g.location) AS courts
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  WHERE s.status = 'confirmed' AND s.attendance = '' AND g.status != 'cancelled' AND g.date <= date('now', 'localtime')
`);
// Homepage "New in the community" card — most recently approved members within `days`.
// Name only (the card shortens it to first name + last initial); never email/phone.
const stmtRecentlyApprovedMembers = db.prepare(`
  SELECT id, full_name, player_id, approved_at
  FROM registrations
  WHERE status = 'approved' AND approved_at IS NOT NULL AND approved_at >= ?
  ORDER BY approved_at DESC
  LIMIT ?
`);
const stmtRecentlyApprovedCount = db.prepare(`
  SELECT COUNT(*) AS n FROM registrations
  WHERE status = 'approved' AND approved_at IS NOT NULL AND approved_at >= ?
`);
export function getRecentlyApprovedMembers(days = 30, limit = 6) {
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  return { members: stmtRecentlyApprovedMembers.all(since, limit), total: stmtRecentlyApprovedCount.get(since).n };
}

export function getCommunityStats() {
  const games = stmtLeagueGameTotals.get();
  const stats = stmtLeagueStatTotals.get();
  const papawis = stmtPapawisAttendance.get();
  return {
    members:        stmtApprovedMemberCount.get().n,
    papawisRuns:    stmtPapawisPlayedCount.get().n,
    lastPapawis:    stmtLastPlayedPapawis.get() || null,
    leaguePlayers:  stmtLeaguePlayerCount.get().n,
    firstSeason:    games.firstSeason || null,
    gamesTracked:   games.games || 0,
    gamesOnYoutube: games.onYoutube || 0,
    points:         stats.pts || 0,
    rebounds:       stats.reb || 0,
    assists:        stats.ast || 0,
    steals:         stats.stl || 0,
    threes:         stats.threes || 0,
    fours:          stats.fours || 0,
    papawisSpots:   papawis.spots || 0,
    papawisPlayers: papawis.players || 0,
    papawisCourts:  papawis.courts || 0,
  };
}

// Highest price_per_player among the last `lookback` closed-out sessions (most recent
// game date first) — used as the probation deposit floor. A rolling recent window rather
// than all-time: one old outlier (pricier court, a referee that's no longer used) would
// otherwise keep the floor stuck high forever even after prices settle back down. Null
// until at least one game has been completed.
const stmtRecentPapawisPrices = db.prepare(`
  SELECT price_per_player FROM papawis_games
  WHERE status = 'completed' AND price_per_player IS NOT NULL
  ORDER BY date DESC, completed_at DESC
  LIMIT ?
`);
export function getMaxPapawisPrice(lookback = 5) {
  const rows = stmtRecentPapawisPrices.all(lookback);
  return rows.length ? Math.max(...rows.map(r => r.price_per_player)) : null;
}
export function getPapawisGame(id)      { return stmtPapawisGame.get(id); }
export function getPapawisSignups(gameId) { return stmtPapawisSignups.all(gameId); }
// No-show / DNP / played ('') for one confirmed signup of a run (the bill is untouched).
const stmtSetPapawisAttendance = db.prepare(`UPDATE papawis_signups SET attendance = ? WHERE id = ? AND game_id = ? AND status = 'confirmed'`);
export function setPapawisAttendance(gameId, signupId, mark) {
  return stmtSetPapawisAttendance.run(mark === 'noshow' || mark === 'dnp' ? mark : '', signupId, gameId).changes > 0;
}

// Every unpaid confirmed slot across every completed game, in one query — the admin-facing
// "who still owes money" view (views/admin/papawis.js's list page), so an admin doesn't have
// to open each completed game individually to find them. Same underlying signal as
// hasUnpaidCompletedPapawis() above (confirmed + game completed + paid_at IS NULL), just
// listing every matching row instead of a single yes/no for one player.
const stmtAllUnpaidCompletedPapawisSignups = db.prepare(`
  SELECT s.*, p.name AS player_name, p.team_id, t.name AS team_name,
    g.title AS game_title, g.date AS game_date, g.location AS game_location, g.price_per_player
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  JOIN players p ON p.id = s.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  WHERE (s.status = 'confirmed' OR s.late_outcome = 'charged') AND g.status = 'completed' AND s.paid_at IS NULL
  ORDER BY p.name ASC, g.date DESC
`);
export function getAllUnpaidCompletedPapawisSignups() { return stmtAllUnpaidCompletedPapawisSignups.all(); }
export function getPapawisSignupById(id) { return stmtPapawisSignupById.get(id); }
export function markPapawisSignupPaid(id, txId = '')  { stmtMarkPapawisSignupPaid.run(Date.now(), txId, id); }
export function markPapawisSignupUnpaid(id)            { stmtMarkPapawisSignupUnpaid.run(id); }

// A payment the player sent that's still waiting for an admin (status pending), for a run's
// Money tab (Paolo, 2026-10-31): filed under Papawis from the run's day on, or any category on
// the run's day itself. Deposits have their own flow and aren't offered.
const stmtPendingRunPayments = db.prepare(`
  SELECT * FROM transaction_ledger
  WHERE player_id = ? AND type = 'payment' AND status = 'pending'
    AND LOWER(COALESCE(category, '')) != 'papawis deposit'
    AND ((LOWER(COALESCE(category, '')) = 'papawis' AND date >= ?) OR date = ?)
  ORDER BY date ASC, created_at ASC
`);
export function getPendingRunPayments(playerId, date) { const d = String(date || '').slice(0, 10); return playerId && d ? stmtPendingRunPayments.all(playerId, d, d) : []; }
const stmtPapawisSignupsByTxId = db.prepare(`SELECT * FROM papawis_signups WHERE paid_tx_id = ?`);
export function getPapawisSignupsByTxId(txId) { return txId ? stmtPapawisSignupsByTxId.all(txId) : []; }

export function lockPapawisSignups(id)   { stmtLockPapawisSignups.run(Date.now(), id); }
export function unlockPapawisSignups(id) { stmtUnlockPapawisSignups.run(id); }
// days = null turns the countdown off (session opens immediately); any other value is the
// number of days before game day sign-ups hold back until 8AM Manila — see
// papawisSignupOpensAtMs() in views/utils.js, the single source of truth this and the join
// gate both key off. Previously only settable once at creation time (POST /admin/papawis);
// this is the same field, just editable afterward too.
export function setPapawisOpenDelay(id, days) { stmtSetPapawisOpenDelay.run(days, id); }
export function getPapawisActiveSignupForPlayer(gameId, playerId) { return stmtPapawisActiveSignupForPlayer.get(gameId, playerId); }

// Every held signup for a player, across any game — used to promote them all once a
// probation deposit is confirmed, regardless of whether that confirmation happened through
// the Papawis admin page (one signup at a time) or the generic ledger confirm route (which
// only knows the player, not which game they're waiting on).
const stmtPendingPapawisSignupsForPlayer = db.prepare(`SELECT * FROM papawis_signups WHERE player_id = ? AND status = 'pending'`);
export function getPendingPapawisSignupsForPlayer(playerId) { return stmtPendingPapawisSignupsForPlayer.all(playerId); }

// A player-submitted (settle-balance) deposit still awaiting admin confirmation — surfaced
// on the Papawis admin page as a "possible match" so confirming it reuses that exact
// transaction instead of recording a second, duplicate payment.
const stmtUnconfirmedPapawisDeposit = db.prepare(`
  SELECT * FROM transaction_ledger
  WHERE player_id = ? AND type = 'payment' AND status = 'pending' AND category = 'Papawis Deposit'
  ORDER BY created_at DESC LIMIT 1
`);
export function getUnconfirmedPapawisDeposit(playerId) { return stmtUnconfirmedPapawisDeposit.get(playerId) || null; }

export function createPapawisGame({ id, title, date, start_time, end_time, location, max_slots, notes, created_by, open_days_before = null }) {
  stmtInsertPapawisGame.run(id, title || '', date, start_time || '', end_time || '', location || '', max_slots || 10, notes || '', created_by || '', Date.now(), open_days_before || null);
  return getPapawisGame(id);
}

// True once a game's sign-ups should be visible/joinable to the public — either it was
// never delayed (open_days_before is null) or it's past the 8AM-Manila open instant. See
// papawisSignupOpensAtMs() in views/utils.js — the single source of truth this, the
// "Scheduled" badge, and the live countdown all key off, so they can't disagree.
export function isPapawisSignupOpen(game) {
  return isPapawisSignupOpenNow(game);
}

// Atomic: counts confirmed slots and decides confirmed-vs-waitlist in the same
// synchronous transaction as the insert, so two near-simultaneous joins can never
// land on the same slot — whichever request's handler runs first wins it.
const stmtPlayerNameById = db.prepare('SELECT name FROM players WHERE id = ?');

// Day-granularity, same as the rest of papawis' date handling (see CUTOFF_DAYS/daysUntil
// in views/papawis.js) — a game is "passed" once its calendar date (Manila) is behind
// today's, not tied to its exact start/end time. An admin can still mark it completed/
// cancelled at any point regardless; this only gates new joins that never got closed out.
export function isPapawisGamePassed(game) { return game.date < manilaTodayStr(); }

// isProbation: bypasses the normal confirmed/waitlist capacity check entirely — the
// player lands in 'pending' regardless of open slots, and only an admin confirming their
// deposit (see promotePapawisPendingSignup) moves them into the real confirmed/waitlist
// flow. See players.papawis_probation.
// forceWaitlist: too many late drops or no-shows lately (server.js PW_STRIKE_LIMIT): listed on
// the waitlist even with a slot open, for an admin to move in.
export const joinPapawisGame = db.transaction((gameId, playerId, signupId, isProbation = false, forceWaitlist = false) => {
  const game = stmtPapawisGame.get(gameId);
  if (!game) return { error: 'not_found' };
  if (game.status !== 'open') return { error: 'not_open' };
  if (!isPapawisSignupOpen(game)) return { error: 'not_open' };
  if (isPapawisGamePassed(game)) return { error: 'passed' };
  const existing = stmtPapawisActiveSignupForPlayer.get(gameId, playerId);
  if (existing) return { error: 'already_listed', status: existing.status };
  const playerName = stmtPlayerNameById.get(playerId)?.name || '';
  if (isProbation) {
    stmtInsertPapawisSignup.run(signupId, gameId, playerId, 'pending', Date.now(), '', nextPapawisSortOrder(gameId, 'pending'));
    logPapawisActivity({ gameId, eventType: 'joined', playerId, playerName, notes: 'pending deposit' });
    return { status: 'pending' };
  }
  const confirmedCount = stmtCountConfirmed.get(gameId).n;
  const status = confirmedCount < game.max_slots && !forceWaitlist ? 'confirmed' : 'waitlist';
  stmtInsertPapawisSignup.run(signupId, gameId, playerId, status, Date.now(), '', nextPapawisSortOrder(gameId, status));
  logPapawisActivity({ gameId, eventType: 'joined', playerId, playerName, notes: status === 'waitlist' ? (forceWaitlist ? 'waitlisted (late drops)' : 'waitlisted') : '' });
  return { status };
});

// Admin confirms a probationary player's deposit — moves their held 'pending' signup into
// the real confirmed/waitlist flow, using the same capacity check joinPapawisGame would
// have applied at join time (a slot may have opened or filled since they first listed).
export const promotePapawisPendingSignup = db.transaction((signupId) => {
  const signup = stmtPapawisSignupById.get(signupId);
  if (!signup || signup.status !== 'pending') return { error: 'not_found' };
  const confirmedCount = stmtCountConfirmed.get(signup.game_id).n;
  const game = stmtPapawisGame.get(signup.game_id);
  const status = confirmedCount < (game?.max_slots ?? 0) ? 'confirmed' : 'waitlist';
  stmtSetPapawisSignupStatus.run(status, nextPapawisSortOrder(signup.game_id, status), signupId);
  const playerName = stmtPlayerNameById.get(signup.player_id)?.name || '';
  logPapawisActivity({ gameId: signup.game_id, eventType: 'joined', playerId: signup.player_id, playerName, notes: `deposit confirmed — ${status}` });
  return { status };
});

// Atomic: marks a signup cancelled and, if it freed a confirmed slot, promotes the
// earliest waitlisted signup in the same transaction.
export const cancelPapawisSignup = db.transaction((signupId, actor = 'player') => {
  const signup = stmtPapawisSignupById.get(signupId);
  if (!signup || signup.status === 'cancelled') return { error: 'not_found' };
  const wasConfirmed = signup.status === 'confirmed';
  stmtCancelPapawisSignup.run(Date.now(), signupId);
  let promoted = null;
  if (wasConfirmed) {
    const next = stmtEarliestWaitlisted.get(signup.game_id);
    if (next) {
      stmtSetPapawisSignupStatus.run('confirmed', nextPapawisSortOrder(signup.game_id, 'confirmed'), next.id);
      promoted = next;
    }
  }
  const playerName = signup.guest_name || stmtPlayerNameById.get(signup.player_id)?.name || '';
  logPapawisActivity({
    gameId: signup.game_id, eventType: 'cancelled', playerId: signup.player_id, playerName,
    notes: actor === 'admin' ? 'removed by admin' : '',
  });
  return { ok: true, promoted };
});

// Admin override: adds an existing registered player directly, bypassing the
// balance gate and FIFO capacity logic (still records signed_up_at for ordering).
// guestName set: adds a guest slot instead — playerId is who gets billed, guestName is
// who's actually attending. A sponsor can have any number of guest slots alongside (or
// instead of) their own, so the duplicate check only applies to a player's own signup.
export function adminAddPapawisSignup({ id, gameId, playerId, status = 'confirmed', guestName = '' }) {
  if (!guestName) {
    const existing = stmtPapawisActiveSignupForPlayer.get(gameId, playerId);
    if (existing) return { error: 'already_listed' };
  }
  stmtInsertPapawisSignup.run(id, gameId, playerId, status, Date.now(), guestName || '', nextPapawisSortOrder(gameId, status));
  const playerName = guestName || stmtPlayerNameById.get(playerId)?.name || '';
  logPapawisActivity({ gameId, eventType: 'joined', playerId, playerName, notes: 'added by admin' + (status === 'waitlist' ? ', waitlisted' : '') });
  return { ok: true };
}

// Admin convenience: bulk-adds the known "regulars" (same definition as the Papawis
// Activity page's getFrequentPapawisPlayers — confirmed in at least minGames of the last
// windowSize non-cancelled games) who aren't already on this game's roster. Skips anyone
// who isn't an active player (checkActivePlayer: valid email, active, approved), anyone
// with a real unpaid Papawis debt (hasUnpaidCompletedPapawis — a concrete unpaid slot on a
// closed-out game, not a netted ledger balance) or on probation, since both need a human
// decision rather than a blanket auto-add. Same confirmed/waitlist capacity split as a
// normal join, batched in one transaction so the confirmed count can't drift mid-loop.
export const autofillPapawisRegulars = db.transaction((gameId, { windowSize = 10, minGames = 5 } = {}) => {
  const game = stmtPapawisGame.get(gameId);
  if (!game) return { error: 'not_found' };
  const regulars = stmtFrequentPapawisPlayers.all(windowSize, minGames);
  let confirmedCount = stmtCountConfirmed.get(gameId).n;
  const added = [];
  const skipped = [];
  for (const r of regulars) {
    const active = checkActivePlayer(r.player_id);
    if (!active.ok) { skipped.push({ player_id: r.player_id, player_name: r.player_name, reason: active.reason }); continue; }
    const { player } = active;
    if (stmtPapawisActiveSignupForPlayer.get(gameId, r.player_id)) { skipped.push({ player_id: r.player_id, player_name: r.player_name, reason: 'already_listed' }); continue; }
    if (hasUnpaidCompletedPapawis(r.player_id)) { skipped.push({ player_id: r.player_id, player_name: r.player_name, reason: 'unpaid' }); continue; }
    if (player.papawis_probation) { skipped.push({ player_id: r.player_id, player_name: r.player_name, reason: 'probation' }); continue; }
    const status = confirmedCount < game.max_slots ? 'confirmed' : 'waitlist';
    const signupId = randomBytes(6).toString('hex');
    stmtInsertPapawisSignup.run(signupId, gameId, r.player_id, status, Date.now(), '', nextPapawisSortOrder(gameId, status));
    if (status === 'confirmed') confirmedCount++;
    logPapawisActivity({ gameId, eventType: 'joined', playerId: r.player_id, playerName: r.player_name, notes: 'added by admin — autofill regular' + (status === 'waitlist' ? ', waitlisted' : '') });
    added.push({ player_id: r.player_id, player_name: r.player_name, status });
  }
  return { ok: true, added, skipped };
});

// Admin removal — same atomic cancel+promote path players use for their own cancellation.
export function adminRemovePapawisSignup(signupId) { return cancelPapawisSignup(signupId, 'admin'); }

// Papawis active (2026-11-01: who sees the Papawis scoring practice and guide): played a run
// since sinceYmd (not a no-show), or on the list or waitlist for a run from todayYmd on.
export function isPapawisActive(playerId, sinceYmd, todayYmd) {
  if (!playerId) return false;
  return !!db.prepare(`SELECT 1 FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE s.player_id = ? AND s.guest_name = '' AND (
      (g.status = 'completed' AND s.status = 'confirmed' AND s.attendance != 'noshow' AND g.date >= ?)
      OR (g.status = 'open' AND g.date >= ? AND s.status IN ('confirmed', 'waitlist', 'pending'))) LIMIT 1`).get(playerId, sinceYmd, todayYmd);
}

// ── Late drops (2026-11-01) ──
// A just-cancelled confirmed signup, given back inside the 3-day window. replaced: the next
// on the waitlist took the slot in the same step. excused: an admin excused it.
export function markPapawisLateDrop(signupId, { openBefore = 0, replaced = false, excused = false } = {}) {
  db.prepare('UPDATE papawis_signups SET late_drop_at = ?, late_outcome = ?, late_open_before = ? WHERE id = ?')
    .run(Date.now(), excused ? 'excused' : replaced ? 'replaced' : 'open', Math.max(0, openBefore), signupId);
}
export function setPapawisLateOutcome(signupId, outcome) { db.prepare('UPDATE papawis_signups SET late_outcome = ? WHERE id = ?').run(outcome, signupId); }
// Every late drop on a run, earliest first, with the player's name (rosters, close-out).
export function getPapawisLateDrops(gameId) {
  return db.prepare(`SELECT s.*, p.name AS player_name FROM papawis_signups s LEFT JOIN players p ON p.id = s.player_id
    WHERE s.game_id = ? AND s.late_drop_at IS NOT NULL ORDER BY s.late_drop_at`).all(gameId);
}
// Hands the slots filled since the earliest open late drop to the open drops, earliest first,
// and returns the drops it just marked 'replaced'. Open slots now vs. just before that drop:
// each slot filled since then is one dropped slot taken.
export const reconcilePapawisLateDrops = db.transaction((gameId) => {
  const game = stmtPapawisGame.get(gameId);
  if (!game) return [];
  const open = db.prepare("SELECT * FROM papawis_signups WHERE game_id = ? AND late_outcome = 'open' ORDER BY late_drop_at").all(gameId);
  if (!open.length) return [];
  // Excused drops since then freed slots too: they queue with the open ones (earliest first)
  // but have nothing to settle.
  const queue = db.prepare(`SELECT * FROM papawis_signups WHERE game_id = ? AND late_drop_at >= ? AND late_outcome IN ('open', 'excused')
    ORDER BY late_drop_at`).all(gameId, open[0].late_drop_at);
  const unfilled = Math.max(0, (game.max_slots || 0) - stmtCountConfirmed.get(gameId).n);
  const taken = Math.min(queue.length, Math.max(0, open[0].late_open_before + queue.length - unfilled));
  const done = queue.slice(0, taken).filter(d => d.late_outcome === 'open');
  for (const d of done) setPapawisLateOutcome(d.id, 'replaced');
  return done;
});
// A player's Papawis record: runs played, late drops by outcome, no-shows, and strikes (late
// drops that weren't excused, plus no-shows, since sinceMs).
export function getPapawisRecord(playerId, sinceMs) {
  if (!playerId) return null;
  const played = db.prepare(`SELECT COUNT(*) n FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE s.player_id = ? AND s.guest_name = '' AND s.status = 'confirmed' AND s.attendance != 'noshow' AND g.status = 'completed'`).get(playerId).n;
  const noShows = db.prepare(`SELECT g.date FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE s.player_id = ? AND s.guest_name = '' AND s.status = 'confirmed' AND s.attendance = 'noshow' AND g.status = 'completed'`).all(playerId);
  const late = db.prepare(`SELECT late_outcome, late_drop_at FROM papawis_signups
    WHERE player_id = ? AND guest_name = '' AND late_drop_at IS NOT NULL AND late_outcome != 'excused'`).all(playerId);
  const sinceYmd = new Date(sinceMs + 8 * 3600e3).toISOString().slice(0, 10);
  const count = o => late.filter(r => r.late_outcome === o).length;
  return {
    played, noShows: noShows.length, replaced: count('replaced'), charged: count('charged'), open: count('open'),
    strikes: late.filter(r => r.late_drop_at >= sinceMs).length + noShows.filter(r => String(r.date) >= sinceYmd).length,
  };
}
// The player's confirmed slots in runs whose free-cancel window has closed (fromYmd: today,
// toYmd: the last date still inside the window), earliest first. The caller drops runs that
// have already started (the red "You're locked in" bar).
export function getPapawisLockedSlots(playerId, fromYmd, toYmd) {
  if (!playerId) return [];
  return db.prepare(`SELECT g.*, s.id AS signup_id FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
    WHERE s.player_id = ? AND s.guest_name = '' AND s.status = 'confirmed' AND g.status = 'open' AND g.date BETWEEN ? AND ?
    ORDER BY g.date, g.start_time`).all(playerId, fromYmd, toYmd);
}

// Manual move between confirmed/waitlist from the admin roster UI. Moving INTO confirmed
// is capacity-checked against max_slots (mirrors joinPapawisGame's own gate) — moving INTO
// waitlist is always allowed, there's no cap on that side. Always lands at the end of the
// destination group; reorderPapawisSignups (below) handles fine-tuning the position after.
// overCap: a waitlisted player who played (the scorer brought them in) is confirmed even past
// max_slots, so the close-out charges them like everyone who played.
export const setPapawisSignupStatus = db.transaction((signupId, newStatus, { overCap = false, notes = 'moved by admin' } = {}) => {
  const signup = stmtPapawisSignupById.get(signupId);
  if (!signup || signup.status === 'cancelled') return { error: 'not_found' };
  if (signup.status === newStatus) return { ok: true };
  if (newStatus === 'confirmed' && !overCap) {
    const game = stmtPapawisGame.get(signup.game_id);
    const confirmedCount = stmtCountConfirmed.get(signup.game_id).n;
    if (confirmedCount >= game.max_slots) return { error: 'full' };
  }
  stmtSetPapawisSignupStatus.run(newStatus, nextPapawisSortOrder(signup.game_id, newStatus), signupId);
  const playerName = signup.guest_name || stmtPlayerNameById.get(signup.player_id)?.name || '';
  logPapawisActivity({
    gameId: signup.game_id, eventType: newStatus === 'confirmed' ? 'promoted' : 'waitlisted',
    playerId: signup.player_id, playerName, notes,
  });
  return { ok: true };
});

// Persists a drag-reordered list — ids must all belong to the same game+status group
// (the admin UI only ever drags within one of its two columns at a time).
export const reorderPapawisSignups = db.transaction((gameId, status, orderedIds) => {
  orderedIds.forEach((id, i) => stmtSetPapawisSortOrder.run(i, id, gameId, status));
  return { ok: true };
});

// Reorders within one side of the team-builder page (light or dark). sort_order is a
// single shared sequence across *all* confirmed signups for the game (same field the
// confirmed/waitlist board above reorders) — rewriting it for only this team's ids would
// leave the other team's rows with stale/colliding values, so this walks the *current*
// full confirmed order and substitutes in the new arrangement only where a row belongs to
// `team`, preserving every other row's relative position exactly where it already was.
export const reorderPapawisTeam = db.transaction((gameId, team, orderedIds) => {
  const confirmed = stmtPapawisSignups.all(gameId).filter(s => s.status === 'confirmed');
  const queue = orderedIds.slice();
  const merged = confirmed.map(s => (s.team === team && queue.length) ? queue.shift() : s.id);
  merged.forEach((id, i) => stmtSetPapawisSortOrder.run(i, id, gameId, 'confirmed'));
  return { ok: true };
});

export function completePapawisGame(gameId, pricePerPlayer, breakdown = {}) {
  const { courtRate = null, hours = null, hasReferee = false, refereeRate = null, actualTotal = null, minPerPlayer = null } = breakdown;
  stmtSetPapawisGameCompleted.run(
    pricePerPlayer, Date.now(),
    courtRate, hours, hasReferee ? 1 : 0, refereeRate, actualTotal, minPerPlayer,
    gameId
  );
  return getPapawisGame(gameId);
}

const stmtSavePapawisEstimate = db.prepare(`
  UPDATE papawis_games SET
    court_rate_per_hour = ?, session_hours = ?, has_referee = ?, referee_rate_per_hour = ?, actual_total = ?, min_per_player = ?
  WHERE id = ? AND status = 'open'
`);
// Same breakdown columns completePapawisGame writes, but savable ahead of the game actually
// happening (while status is still 'open') and without touching price_per_player/completed_at
// or charging anyone. This is what lets the pre-game reminder email quote a real estimate
// instead of the generic headcount-only guess (see defaultPapawisPrice) — an admin who's
// already booked the court and referee can save that total the moment they know it.
export function savePapawisEstimate(gameId, breakdown = {}) {
  const { courtRate = null, hours = null, hasReferee = false, refereeRate = null, actualTotal = null, minPerPlayer = null } = breakdown;
  stmtSavePapawisEstimate.run(courtRate, hours, hasReferee ? 1 : 0, refereeRate, actualTotal, minPerPlayer, gameId);
  return getPapawisGame(gameId);
}
export function cancelPapawisGame(gameId) { stmtSetPapawisGameCancelled.run(gameId); return getPapawisGame(gameId); }

// Free-text, same as at creation — not a foreign key on papawis_courts, so this works
// whether the admin picks a known court or types something else entirely.
const stmtSetPapawisGameLocation = db.prepare(`UPDATE papawis_games SET location = ? WHERE id = ?`);
export function setPapawisGameLocation(gameId, location) { stmtSetPapawisGameLocation.run(String(location || '').trim(), gameId); }

const stmtSetPapawisGameTime = db.prepare(`UPDATE papawis_games SET start_time = ?, end_time = ? WHERE id = ?`);
export function setPapawisGameTime(gameId, startTime, endTime) {
  stmtSetPapawisGameTime.run(String(startTime || '').trim(), String(endTime || '').trim(), gameId);
}

// Lowering this below the current confirmed count doesn't bump anyone off — confirmed stays
// confirmed either way, same as the site never re-checks capacity except at join time
// (joinPapawisGame/promotePapawisPendingSignup) — this only changes the cap those checks use.
const stmtSetPapawisGameMaxSlots = db.prepare(`UPDATE papawis_games SET max_slots = ? WHERE id = ?`);
export function setPapawisGameMaxSlots(gameId, maxSlots) {
  stmtSetPapawisGameMaxSlots.run(Math.max(1, Number(maxSlots) || 1), gameId);
}
export function deletePapawisGame(gameId) {
  stmtDeletePapawisGameSignups.run(gameId);
  stmtDeletePapawisGame.run(gameId);
}

export function getPapawisConfirmedForTeams(gameId) { return stmtPapawisConfirmedForTeams.all(gameId); }
export function setPapawisTeamsFinal(gameId) { db.prepare(`UPDATE papawis_games SET teams_final_at = ?, teams_reopened_at = NULL WHERE id = ?`).run(Date.now(), gameId); }
export function reopenPapawisTeams(gameId) { db.prepare(`UPDATE papawis_games SET teams_final_at = NULL, teams_reopened_at = ? WHERE id = ?`).run(Date.now(), gameId); }
export function getPapawisConfirmedCount(gameId) { return stmtCountConfirmed.get(gameId).n; }

// ── Papawis notification support ──────────────────────────────────────────────
// Real signups due for their pre-game reminder: not yet sent, still an active status,
// game still open, and its date falls within [today, today+reminderDays]. Bounding by
// "today" too (not just the far edge) keeps a game that already happened and was never
// closed out from silently emailing people forever. guest_name='' — guests have no
// account/email of their own, so only the sponsor's own signup row gets reminded (see
// lib/papawis-notify.js for how the sponsor is told who's coming, guests included).
const stmtPapawisSignupsDueForReminder = db.prepare(`
  SELECT s.id, s.game_id, s.player_id, s.status, s.team,
    p.name AS player_name,
    (SELECT r.email FROM registrations r WHERE r.player_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS player_email,
    g.title AS game_title, g.date AS game_date, g.start_time, g.end_time, g.location, g.max_slots
  FROM papawis_signups s
  JOIN papawis_games g ON g.id = s.game_id
  JOIN players p ON p.id = s.player_id
  WHERE s.reminder_sent_at IS NULL
    AND s.guest_name = ''
    AND s.status IN ('confirmed', 'waitlist')
    AND g.status = 'open'
    AND g.date >= ? AND g.date <= ?
  ORDER BY g.date ASC, (s.status = 'waitlist'), s.sort_order ASC
`);
function addDaysToDateStr(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().split('T')[0];
}
export function getPapawisSignupsDueForReminder(reminderDays) {
  const today = manilaTodayStr();
  return stmtPapawisSignupsDueForReminder.all(today, addDaysToDateStr(today, reminderDays));
}
const stmtMarkPapawisReminderSent = db.prepare(`UPDATE papawis_signups SET reminder_sent_at = ? WHERE id = ?`);
export function markPapawisReminderSent(signupId) { stmtMarkPapawisReminderSent.run(Date.now(), signupId); }

// Real (non-guest) confirmed/waitlist signups for one game, with email resolved the same
// way as the reminder query — used for the immediate cancellation notice, which fires
// once on cancel rather than through the reminder scan.
const stmtPapawisSignupsWithEmail = db.prepare(`
  SELECT s.*, p.name AS player_name,
    (SELECT r.email FROM registrations r WHERE r.player_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS player_email
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  WHERE s.game_id = ? AND s.status IN ('confirmed', 'waitlist') AND s.guest_name = ''
  ORDER BY (s.status = 'waitlist'), s.sort_order ASC, s.signed_up_at ASC
`);
export function getPapawisSignupsWithEmail(gameId) { return stmtPapawisSignupsWithEmail.all(gameId); }

const stmtPapawisSignupWithEmailById = db.prepare(`
  SELECT s.*, p.name AS player_name,
    (SELECT r.email FROM registrations r WHERE r.player_id = p.id ORDER BY r.created_at DESC LIMIT 1) AS player_email
  FROM papawis_signups s
  JOIN players p ON p.id = s.player_id
  WHERE s.id = ?
`);
export function getPapawisSignupWithEmail(id) { return stmtPapawisSignupWithEmailById.get(id); }
const stmtMarkPapawisTeamNotified = db.prepare(`UPDATE papawis_signups SET team_notified_at = ? WHERE id = ? AND team_notified_at IS NULL`);
// Guarded by "AND team_notified_at IS NULL" in the UPDATE itself (not just a pre-check in
// the caller) so this is safe even if two clicks race — only the first actually flips the
// flag, changes=0 on the second tells the caller nothing needs to be (re)sent.
export function markPapawisTeamNotified(signupId) {
  return stmtMarkPapawisTeamNotified.run(Date.now(), signupId).changes > 0;
}

// Next upcoming open game after (or on) the given date, excluding one game id — used to
// point a waitlisted or cancelled-out player at what's coming up next.
const stmtNextOpenPapawisGame = db.prepare(`
  SELECT * FROM papawis_games WHERE status = 'open' AND date >= ? AND id != ? ORDER BY date ASC LIMIT 1
`);
export function getNextOpenPapawisGame(afterDate, excludeGameId) { return stmtNextOpenPapawisGame.get(afterDate, excludeGameId || ''); }

// Single drag-drop move on the team-builder page — auto-saves on drop, same pattern as
// setPapawisSignupStatus for the confirmed/waitlist board.
export function setPapawisSignupTeam(signupId, team) {
  if (team !== 'light' && team !== 'dark') return { error: 'invalid_team' };
  const signup = stmtPapawisSignupById.get(signupId);
  if (!signup || signup.status !== 'confirmed') return { error: 'not_found' };
  stmtSetPapawisSignupTeam.run({ team, id: signupId });
  return { ok: true };
}

// Bulk-writes a full team split in one transaction — used both for the first auto-arrange
// on page load and for the "Re-shuffle" button (which discards whatever's there and
// recomputes from scratch).
export const setPapawisTeams = db.transaction((assignments) => {
  for (const { id, team } of assignments) stmtSetPapawisSignupTeam.run({ team, id });
  return { ok: true };
});

// ── Season contributions ────────────────────────────────────────────────────────
// Help an admin ticks by hand for the next-season candidates page (lib/season-candidates.js):
// setup and equipment, refereeing, anything else. Scoring games is counted from the scorer.
db.exec(`
  CREATE TABLE IF NOT EXISTS season_contributions (
    id         TEXT PRIMARY KEY,
    player_id  TEXT NOT NULL,
    kind       TEXT NOT NULL,
    added_by   TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_season_contributions_player ON season_contributions(player_id)`);
export const CONTRIBUTION_KINDS = { setup: 'Setup or equipment', referee: 'Refereed', other: 'Other help' };
export function addSeasonContribution(playerId, kind, addedBy = '') {
  if (!CONTRIBUTION_KINDS[kind]) return { error: 'bad_kind' };
  db.prepare('INSERT INTO season_contributions (id, player_id, kind, added_by, created_at) VALUES (?, ?, ?, ?, ?)').run(crypto.randomUUID(), playerId, kind, addedBy, Date.now());
  return { ok: true };
}
// Takes back the newest one (a mis-tap), so the row menu needs no list to pick from.
export function removeLastSeasonContribution(playerId) {
  return db.prepare('DELETE FROM season_contributions WHERE id = (SELECT id FROM season_contributions WHERE player_id = ? ORDER BY created_at DESC LIMIT 1)').run(playerId).changes;
}

// ── Team Heads / Coaches ────────────────────────────────────────────────────────
// A team head is just an existing registered player granted one extra privilege: voting
// on (and filing) fine cases for their team, via the *player* session — see requireHead
// in server.js. Deliberately not folded into the admin-core is_admin/isElevatedPlayer
// mechanism (docs/agents/features/admin-core.md) — heads are team-scoped, not admins.
db.exec(`
  CREATE TABLE IF NOT EXISTS team_heads (
    id         TEXT PRIMARY KEY,
    team_id    TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(team_id, player_id)
  )
`);
const stmtInsertTeamHead = db.prepare(`INSERT OR IGNORE INTO team_heads (id, team_id, player_id, created_at) VALUES (?, ?, ?, ?)`);
export function addTeamHead(teamId, playerId) {
  const id = `th_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertTeamHead.run(id, teamId, playerId, Date.now());
}
const stmtDeleteTeamHead = db.prepare(`DELETE FROM team_heads WHERE id = ?`);
export function removeTeamHead(id) { stmtDeleteTeamHead.run(id); }
const stmtAllTeamHeads = db.prepare(`
  SELECT th.*, p.name AS player_name, t.name AS team_name
  FROM team_heads th
  JOIN players p ON p.id = th.player_id
  JOIN teams t ON t.id = th.team_id
  ORDER BY t.sort_order ASC, p.name ASC
`);
export function getAllTeamHeads() { return stmtAllTeamHeads.all(); }
// Team id(s) a player heads, empty array if they're not a head at all — the fast-path
// check requireHead runs on every /fines request, so this stays a single indexed lookup.
const stmtTeamIdsForHead = db.prepare(`SELECT team_id FROM team_heads WHERE player_id = ?`);
export function getHeadTeamIds(playerId) { return stmtTeamIdsForHead.all(playerId).map(r => r.team_id); }

// Active roster for a head's own-team page — inactive players (departed, etc.) excluded
// same as the rest of the public site's player listings.
const stmtPlayersByTeam = db.prepare(`SELECT * FROM players WHERE team_id = ? AND status != 'inactive' ORDER BY sort_order ASC, name ASC`);
export function getPlayersByTeam(teamId) { return stmtPlayersByTeam.all(teamId); }

// ── League Polls ─────────────────────────────────────────────────────────────
// Single-question, multiple-choice, admin-created polls with two independent tier settings:
// `visibility` (who can see the poll/results) and `voter_eligibility` (who's actually allowed
// to vote) — a poll can be visible wider than it's votable (e.g. shown to everyone, only heads
// vote). Tiers are 'admins' | 'heads' | 'players', cascading — an admin can see/vote anything
// a head can, a head anything a player can — resolved in server.js's currentPollVoterIdentity/
// pollTierQualifies, not stored here; this file just persists the raw rows.
db.exec(`
  CREATE TABLE IF NOT EXISTS league_polls (
    id                TEXT PRIMARY KEY,
    question          TEXT NOT NULL,
    description       TEXT NOT NULL DEFAULT '',
    options           TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'open',
    visibility        TEXT NOT NULL DEFAULT 'players',
    voter_eligibility TEXT NOT NULL DEFAULT 'players',
    created_by        TEXT NOT NULL DEFAULT '',
    created_at        INTEGER NOT NULL
  )
`);
{
  const _pollCols = db.prepare('PRAGMA table_info(league_polls)').all().map(c => c.name);
  if (!_pollCols.includes('description')) db.exec(`ALTER TABLE league_polls ADD COLUMN description TEXT NOT NULL DEFAULT ''`);
  // Popup polls (2026-10-19): a second line per option (JSON array parallel to `options`, so
  // every reader of `options` keeps getting plain strings), the sitewide popup switch, whether
  // the popup can be put off ("Ask me later"), an optional closing time (ms; the poll closes
  // itself once it passes) and uploaded art (data: URI, shown whole, never cropped).
  if (!_pollCols.includes('option_details')) db.exec(`ALTER TABLE league_polls ADD COLUMN option_details TEXT NOT NULL DEFAULT '[]'`);
  if (!_pollCols.includes('popup'))          db.exec(`ALTER TABLE league_polls ADD COLUMN popup INTEGER NOT NULL DEFAULT 0`);
  if (!_pollCols.includes('popup_later'))    db.exec(`ALTER TABLE league_polls ADD COLUMN popup_later INTEGER NOT NULL DEFAULT 1`);
  if (!_pollCols.includes('closes_at'))      db.exec(`ALTER TABLE league_polls ADD COLUMN closes_at INTEGER`);
  if (!_pollCols.includes('art'))            db.exec(`ALTER TABLE league_polls ADD COLUMN art TEXT NOT NULL DEFAULT ''`);
  if (!_pollCols.includes('art_w'))          db.exec(`ALTER TABLE league_polls ADD COLUMN art_w INTEGER NOT NULL DEFAULT 0`);
  if (!_pollCols.includes('art_h'))          db.exec(`ALTER TABLE league_polls ADD COLUMN art_h INTEGER NOT NULL DEFAULT 0`);
  if (!_pollCols.includes('art_ver'))        db.exec(`ALTER TABLE league_polls ADD COLUMN art_ver INTEGER NOT NULL DEFAULT 0`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS league_poll_votes (
    id            TEXT PRIMARY KEY,
    poll_id       TEXT NOT NULL,
    voter_id      TEXT NOT NULL,
    voter_name    TEXT NOT NULL DEFAULT '',
    option_index  INTEGER NOT NULL,
    created_at    INTEGER NOT NULL,
    UNIQUE(poll_id, voter_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_league_poll_votes_poll ON league_poll_votes(poll_id)`);

const stmtInsertPoll   = db.prepare(`
  INSERT INTO league_polls (id, question, description, options, status, visibility, voter_eligibility, created_by, created_at)
  VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?)
`);
// The art column can be large, so list reads leave it out (has_art says whether there is one).
const POLL_COLS = `id, question, description, options, option_details, status, visibility, voter_eligibility, created_by, created_at,
  popup, popup_later, closes_at, art_w, art_h, art_ver, (art != '') AS has_art`;
const stmtAllPolls     = db.prepare(`SELECT ${POLL_COLS} FROM league_polls ORDER BY created_at DESC`);
const stmtPollById     = db.prepare(`SELECT ${POLL_COLS} FROM league_polls WHERE id = ?`);
const stmtClosePastDue = db.prepare(`UPDATE league_polls SET status = 'closed' WHERE status = 'open' AND closes_at IS NOT NULL AND closes_at <= ?`);
const stmtUpdatePoll   = db.prepare(`
  UPDATE league_polls SET question = ?, description = ?, options = ?, option_details = ?, visibility = ?, voter_eligibility = ?, closes_at = ?
  WHERE id = ?
`);
const stmtPollArt      = db.prepare(`SELECT art FROM league_polls WHERE id = ?`);
const stmtSetPollArt   = db.prepare(`UPDATE league_polls SET art = ?, art_w = ?, art_h = ?, art_ver = ? WHERE id = ?`);
const POLL_FLAGS = { popup: db.prepare(`UPDATE league_polls SET popup = ? WHERE id = ?`), popup_later: db.prepare(`UPDATE league_polls SET popup_later = ? WHERE id = ?`) };
const stmtDeletePollVotes = db.prepare(`DELETE FROM league_poll_votes WHERE poll_id = ?`);
const stmtDeletePoll   = db.prepare(`DELETE FROM league_polls WHERE id = ?`);
function parsePoll(p) {
  if (!p) return null;
  let details = [];
  try { details = JSON.parse(p.option_details || '[]'); } catch {}
  const options = JSON.parse(p.options);
  return { ...p, options, option_details: options.map((_, i) => String(details[i] || '')), has_art: !!p.has_art };
}
// A poll whose closing time has passed is closed for real (not just shown as closed), so the
// vote route, the popup and every list agree without each checking the time.
function closePastDuePolls() { stmtClosePastDue.run(Date.now()); }
const stmtSetPollStatus = db.prepare(`UPDATE league_polls SET status = ? WHERE id = ?`);
const stmtPollVotes    = db.prepare(`SELECT * FROM league_poll_votes WHERE poll_id = ? ORDER BY created_at ASC`);
const stmtMyPollVote   = db.prepare(`SELECT * FROM league_poll_votes WHERE poll_id = ? AND voter_id = ?`);
const stmtCastVote     = db.prepare(`
  INSERT INTO league_poll_votes (id, poll_id, voter_id, voter_name, option_index, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(poll_id, voter_id) DO UPDATE SET option_index = excluded.option_index, voter_name = excluded.voter_name, created_at = excluded.created_at
`);

export function createLeaguePoll({ question, description = '', options, optionDetails = [], visibility = 'players', voterEligibility = 'players', createdBy = '' }) {
  const id = `poll_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtInsertPoll.run(id, question.trim(), (description || '').trim(), JSON.stringify(options), visibility, voterEligibility, createdBy, Date.now());
  if (optionDetails.some(Boolean)) db.prepare(`UPDATE league_polls SET option_details = ? WHERE id = ?`).run(JSON.stringify(optionDetails), id);
  return id;
}
export function getAllLeaguePolls()            { closePastDuePolls(); return stmtAllPolls.all().map(parsePoll); }
export function getLeaguePollById(id)          { closePastDuePolls(); return parsePoll(stmtPollById.get(id)); }
export function updateLeaguePoll(id, { question, description = '', options, optionDetails = [], visibility, voterEligibility, closesAt = null }) {
  stmtUpdatePoll.run(question.trim(), (description || '').trim(), JSON.stringify(options), JSON.stringify(optionDetails), visibility, voterEligibility, closesAt, id);
}
export function setLeaguePollFlag(id, key, on) { POLL_FLAGS[key]?.run(on ? 1 : 0, id); }
export function getLeaguePollArt(id)           { return stmtPollArt.get(id)?.art || ''; }
export function setLeaguePollArt(id, dataUrl, w = 0, h = 0) { stmtSetPollArt.run(dataUrl || '', dataUrl ? w : 0, dataUrl ? h : 0, dataUrl ? Date.now() : 0, id); }
export function deleteLeaguePoll(id)           { db.transaction(() => { stmtDeletePollVotes.run(id); stmtDeletePoll.run(id); })(); }
export function setLeaguePollStatus(id, status) { stmtSetPollStatus.run(status, id); }
export function getLeaguePollVotes(pollId)      { return stmtPollVotes.all(pollId); }
export function getMyLeaguePollVote(pollId, voterId) { return stmtMyPollVote.get(pollId, voterId) || null; }
// Upsert keyed on (poll_id, voter_id) — casting again just changes the existing vote, same
// "you can change it below" behavior as fine-case voting.
export function castLeaguePollVote(pollId, voterId, voterName, optionIndex) {
  const existing = stmtMyPollVote.get(pollId, voterId);
  const id = existing?.id || `plv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtCastVote.run(id, pollId, voterId, voterName, optionIndex, Date.now());
}

// ── Fine categories (admin-editable conduct policy) ────────────────────────────
// Seeded once below from the league's existing conduct policy — editable afterward via
// /admin/fines/categories, never hardcoded into the report/vote flow itself.
db.exec(`
  CREATE TABLE IF NOT EXISTS fine_categories (
    id         TEXT PRIMARY KEY,
    label      TEXT NOT NULL,
    amount     REAL NOT NULL,
    examples   TEXT NOT NULL DEFAULT '',
    active     INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  )
`);
// description added after ship — the one-sentence category summary, kept separate from
// examples (see parseFineExamples below) so the admin UI can render/edit them as two
// distinct fields instead of one freeform blob.
{
  const _fcCols = db.prepare('PRAGMA table_info(fine_categories)').all().map(c => c.name);
  if (!_fcCols.includes('description')) db.exec(`ALTER TABLE fine_categories ADD COLUMN description TEXT NOT NULL DEFAULT ''`);
}
// points + min_suspension_games added for the league's conduct-points policy — ALTERed
// here (columns must exist before any INSERT/SELECT against them below), but the actual
// one-time backfill of values runs further down, after createFineCategory is defined.
const _fcJustAddedPoints = (() => {
  const cols = db.prepare('PRAGMA table_info(fine_categories)').all().map(c => c.name);
  const justAdded = !cols.includes('points');
  if (justAdded) db.exec(`ALTER TABLE fine_categories ADD COLUMN points INTEGER NOT NULL DEFAULT 0`);
  if (!cols.includes('min_suspension_games')) db.exec(`ALTER TABLE fine_categories ADD COLUMN min_suspension_games INTEGER NOT NULL DEFAULT 0`);
  return justAdded;
})();

// examples is stored as a JSON array string (one string per pill) — parsed back into a
// real array on every read so callers never see the raw JSON. Rows written before pills
// existed hold freeform prose instead of JSON; those come back as a single one-item array
// (the whole old blob as one pill) rather than silently dropped, so nothing's lost — the
// admin just re-splits it into real pills via the edit UI once.
function parseFineExamples(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim());
  } catch {}
  return [String(raw).trim()];
}
function normalizeFineCategory(c) {
  return c ? { ...c, examples: parseFineExamples(c.examples) } : c;
}

const stmtActiveFineCategories = db.prepare(`SELECT * FROM fine_categories WHERE active = 1 ORDER BY sort_order ASC`);
const stmtAllFineCategories    = db.prepare(`SELECT * FROM fine_categories ORDER BY sort_order ASC`);
export function getActiveFineCategories() { return stmtActiveFineCategories.all().map(normalizeFineCategory); }
export function getAllFineCategories()    { return stmtAllFineCategories.all().map(normalizeFineCategory); }
export function getFineCategory(id)       { return normalizeFineCategory(db.prepare('SELECT * FROM fine_categories WHERE id = ?').get(id)); }
const stmtInsertFineCategory = db.prepare(`
  INSERT INTO fine_categories (id, label, amount, description, examples, sort_order, points, min_suspension_games) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
export function createFineCategory({ label, amount, description = '', examples = [], points = 0, minSuspensionGames = 0 }) {
  const id = `fc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM fine_categories').get().m;
  stmtInsertFineCategory.run(id, label, amount, description, JSON.stringify(examples || []), maxOrder + 1, points, minSuspensionGames);
  return id;
}
const stmtUpdateFineCategory = db.prepare(`UPDATE fine_categories SET label = ?, amount = ?, description = ?, examples = ?, points = ?, min_suspension_games = ? WHERE id = ?`);
export function updateFineCategory(id, { label, amount, description = '', examples = [], points = 0, minSuspensionGames = 0 }) {
  stmtUpdateFineCategory.run(label, amount, description, JSON.stringify(examples || []), points, minSuspensionGames, id);
}
const stmtSetFineCategoryActive = db.prepare(`UPDATE fine_categories SET active = ? WHERE id = ?`);
export function setFineCategoryActive(id, active) { stmtSetFineCategoryActive.run(active ? 1 : 0, id); }

// Only runs once, ever (no-ops the moment any category exists) — a category an admin
// already created or edited for real, including a manually-added $0 "not fined" reference
// entry, is never touched by this.
function seedDefaultFineCategories() {
  if (db.prepare('SELECT COUNT(*) AS n FROM fine_categories').get().n > 0) return;
  createFineCategory({
    label: 'Standard Unsportsmanlike Conduct', amount: 500,
    description: 'Unsportsmanlike conduct that disrupts game flow or shows disrespect toward referees or opponents.',
    examples: ['Taunting or mocking referees', 'Excessive arguing after a call', 'Disrespectful gestures or language', 'Verbal provocation of opponents', 'Repeated complaining after a warning'],
  });
  createFineCategory({
    label: 'Serious or Repeated Violations', amount: 1000,
    description: 'Severe, aggressive, or repeated conduct — including fighting or attempted fighting — that endangers participants or disrespects league authority.',
    examples: ['Attempting to fight or physically confront another player', 'Threats toward referees, players, or officials', 'Aggressive confrontations (getting in faces, chest bumping)', 'Continued misconduct after prior fines', 'Inciting bench players or spectators', 'Refusal to leave the court after ejection'],
  });
}
seedDefaultFineCategories();

// One-time backfill for the conduct-points policy: assigns point values to the two
// categories that predate the `points` column and seeds the two new tiers the updated
// policy added (Minor/Admin, Physical Altercation — the latter carries a mandatory
// suspension floor independent of accumulated points). Guarded by _fcJustAddedPoints
// (set above, at ALTER time) so this runs exactly once, ever — an admin's later edits to
// any category, including these two, are never overwritten by a future deploy.
if (_fcJustAddedPoints) {
  db.prepare(`UPDATE fine_categories SET points = 2 WHERE label = 'Standard Unsportsmanlike Conduct'`).run();
  db.prepare(`UPDATE fine_categories SET points = 3 WHERE label = 'Serious or Repeated Violations'`).run();
  if (!db.prepare(`SELECT 1 FROM fine_categories WHERE label = 'Minor / Admin'`).get()) {
    createFineCategory({
      label: 'Minor / Admin', amount: 200,
      description: 'Small, low-severity administrative or conduct issues.',
      examples: ['Late arrival without notice', 'Uniform/jersey violation', 'Minor delay-of-game'],
      points: 1,
    });
  }
  if (!db.prepare(`SELECT 1 FROM fine_categories WHERE label = 'Physical Altercation'`).get()) {
    createFineCategory({
      label: 'Physical Altercation', amount: 2200,
      description: 'Actual physical contact in anger, or fighting — carries a mandatory minimum suspension regardless of accumulated points.',
      examples: ['Throwing a punch or shoving in anger', 'Fighting on or off the court'],
      points: 4, minSuspensionGames: 2,
    });
  }
}

// A dedicated catch-all category for the player-facing report flow's top-level "Something
// else" option (see reportPlayerSection in views/player.js) — every report needs a real
// category row (createFineCase looks amount/label up from it), so rather than special-case
// a fake category-less report everywhere it's charged/displayed, "something else" reports
// just point at this ordinary, admin-editable $0 reference category like any other. Seeded
// idempotently by label (unlike seedDefaultFineCategories, which only checks "does ANY
// category exist" — this needs its own check so it still seeds even after other categories
// already exist) and excluded from the player-facing category list itself (getReportableFineCategories)
// so it isn't shown twice — once as a normal tile, once as the dedicated bottom action.
const OTHER_FINE_CATEGORY_LABEL = 'Something Else / Other';
function seedOtherFineCategory() {
  if (db.prepare('SELECT 1 FROM fine_categories WHERE label = ?').get(OTHER_FINE_CATEGORY_LABEL)) return;
  createFineCategory({
    label: OTHER_FINE_CATEGORY_LABEL, amount: 0,
    description: 'Does not fit any specific category — an admin will review and re-categorize if a fine applies.',
    examples: [],
  });
}
seedOtherFineCategory();
const stmtOtherFineCategory = db.prepare('SELECT * FROM fine_categories WHERE label = ?');
export function getOtherFineCategory() { return normalizeFineCategory(stmtOtherFineCategory.get(OTHER_FINE_CATEGORY_LABEL)); }
// Active categories minus the catch-all above — what the player-facing report flow's main
// category list shows; the catch-all is only reachable via its own dedicated "Something
// else" action, not as a regular tile in this list.
export function getReportableFineCategories() {
  return getActiveFineCategories().filter(c => c.label !== OTHER_FINE_CATEGORY_LABEL);
}

// ── Fine cases & votes ──────────────────────────────────────────────────────────
// A technical foul does NOT automatically create a case — see league conduct policy.
// Cases are always filed manually by an admin or team head describing what happened;
// resolution (approve/reject) is always a deliberate admin action informed by the vote
// tally, not an automatic majority — "voting is for admin to decide," not for the vote to
// decide by itself.
db.exec(`
  CREATE TABLE IF NOT EXISTS fine_cases (
    id                TEXT PRIMARY KEY,
    player_id         TEXT NOT NULL,
    player_name       TEXT NOT NULL DEFAULT '',
    game_id           TEXT NOT NULL DEFAULT '',
    category_id       TEXT NOT NULL DEFAULT '',
    category_label    TEXT NOT NULL DEFAULT '',
    amount            REAL NOT NULL DEFAULT 0,
    description       TEXT NOT NULL DEFAULT '',
    reported_by_type  TEXT NOT NULL,
    reported_by_id    TEXT NOT NULL,
    reported_by_name  TEXT NOT NULL DEFAULT '',
    status            TEXT NOT NULL DEFAULT 'open',
    resolved_by_name  TEXT NOT NULL DEFAULT '',
    resolution_note   TEXT NOT NULL DEFAULT '',
    transaction_id    TEXT NOT NULL DEFAULT '',
    created_at        INTEGER NOT NULL,
    resolved_at       INTEGER
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_fine_cases_status ON fine_cases(status, created_at DESC)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_fine_cases_player ON fine_cases(player_id)`);
// Whether the player has actually settled an approved fine — the shared ledger only tracks
// a player's overall running balance, not which specific charge a later payment covers (a
// player with a fine AND an unrelated season-fee balance can't be disambiguated from
// current_balance alone). Same fix Papawis used for the identical problem: an explicit
// admin-set marker, paid_tx_id linking to the exact payment transaction it created so
// un-marking can void that transaction precisely instead of guessing which one to reverse.
const _fineCaseCols = db.prepare('PRAGMA table_info(fine_cases)').all().map(c => c.name);
if (!_fineCaseCols.includes('paid_at'))    db.exec(`ALTER TABLE fine_cases ADD COLUMN paid_at INTEGER`);
if (!_fineCaseCols.includes('paid_tx_id')) db.exec(`ALTER TABLE fine_cases ADD COLUMN paid_tx_id TEXT NOT NULL DEFAULT ''`);

// points/min_suspension_games are snapshotted onto the case at creation time, same as
// amount already is — so a later edit to a category's point value never rewrites the
// history of what applied when a past case was actually charged. season is stamped from
// getPortalCurrentSeason() at creation so active-points math (getPlayerSuspensionStatus)
// can scope "active" to the current season, per the league's per-season reset policy.
// Cases created before these columns existed backfill once below: points/suspension floor
// from whatever their category currently holds, season set to the current portal season
// since every case so far was filed within it.
const _fineCaseJustAddedPoints = !_fineCaseCols.includes('points');
if (_fineCaseJustAddedPoints) db.exec(`ALTER TABLE fine_cases ADD COLUMN points INTEGER NOT NULL DEFAULT 0`);
if (!_fineCaseCols.includes('min_suspension_games')) db.exec(`ALTER TABLE fine_cases ADD COLUMN min_suspension_games INTEGER NOT NULL DEFAULT 0`);
if (!_fineCaseCols.includes('season')) db.exec(`ALTER TABLE fine_cases ADD COLUMN season TEXT NOT NULL DEFAULT ''`);
if (_fineCaseJustAddedPoints) {
  const currentSeason = getPortalCurrentSeason();
  for (const kase of db.prepare(`SELECT id, category_id FROM fine_cases`).all()) {
    const cat = kase.category_id ? db.prepare('SELECT points, min_suspension_games FROM fine_categories WHERE id = ?').get(kase.category_id) : null;
    db.prepare(`UPDATE fine_cases SET points = ?, min_suspension_games = ?, season = ? WHERE id = ?`)
      .run(cat?.points || 0, cat?.min_suspension_games || 0, currentSeason, kase.id);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS fine_votes (
    id         TEXT PRIMARY KEY,
    case_id    TEXT NOT NULL,
    voter_type TEXT NOT NULL,
    voter_id   TEXT NOT NULL,
    voter_name TEXT NOT NULL DEFAULT '',
    vote       TEXT NOT NULL,
    comment    TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE(case_id, voter_type, voter_id)
  )
`);

const stmtInsertFineCase = db.prepare(`
  INSERT INTO fine_cases (id, player_id, player_name, game_id, category_id, category_label, amount, points, min_suspension_games, season, description, reported_by_type, reported_by_id, reported_by_name, status, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
// status defaults to 'open' (head-reported cases skip straight to head-voting, as
// always) — a player-submitted report passes status: 'pending_admin' instead, so it
// sits behind the admin-escalation gate before any head ever sees it. points/
// min_suspension_games/season are snapshotted from the category + current portal season
// at report time, same reasoning as amount already being snapshotted (see the ALTER
// block above) — a later category edit never rewrites what a past case was actually
// charged/counted as.
// season: the incident's (lib/conduct.js caseSeasonFor); the extra fields are the conduct rules'
// (see the columns under "Conduct rules" below).
export function createFineCase({ playerId, gameId = '', categoryId, description, reportedByType, reportedById, reportedByName, status = 'open', season = '', incidentAt = null, incidentContext = 'league', late = false, autoKey = '' }) {
  const player = getPlayerById(playerId);
  const category = getFineCategory(categoryId);
  if (!player || !category) return { error: 'invalid' };
  const id = `case_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  db.transaction(() => {
    stmtInsertFineCase.run(id, playerId, player.name, gameId, categoryId, category.label, category.amount, category.points || 0, category.min_suspension_games || 0, season || getPortalCurrentSeason(), description, reportedByType, reportedById, reportedByName, status, now);
    db.prepare('UPDATE fine_cases SET level = ?, incident_at = ?, incident_context = ?, late = ?, auto_key = ? WHERE id = ?')
      .run(category.level || 0, incidentAt || now, incidentContext, late ? 1 : 0, autoKey, id);
  })();
  return { ok: true, id };
}
// Blocks a player from piling on a second report against the same target while an
// earlier one of theirs is still live (pending_admin or open) — the simplest possible
// spam guard, no separate cooldown table needed.
const stmtOpenReportExists = db.prepare(`
  SELECT 1 FROM fine_cases
  WHERE player_id = ? AND reported_by_type = 'player' AND reported_by_id = ? AND status IN ('pending_admin', 'open')
  LIMIT 1
`);
export function hasOpenPlayerReport(targetPlayerId, reporterPlayerId) {
  return !!stmtOpenReportExists.get(targetPlayerId, reporterPlayerId);
}

const stmtFineCaseById = db.prepare(`SELECT * FROM fine_cases WHERE id = ?`);
export function getFineCase(id) { return stmtFineCaseById.get(id); }
const stmtFineCasesByStatus = db.prepare(`SELECT * FROM fine_cases WHERE status = ? ORDER BY created_at DESC`);
export function getFineCasesByStatus(status) { return stmtFineCasesByStatus.all(status); }
const stmtAllFineCases = db.prepare(`SELECT * FROM fine_cases ORDER BY created_at DESC`);
export function getAllFineCases() { return stmtAllFineCases.all(); }
const stmtFineCasesForPlayer = db.prepare(`SELECT * FROM fine_cases WHERE player_id = ? ORDER BY created_at DESC`);
export function getFineCasesForPlayer(playerId) { return stmtFineCasesForPlayer.all(playerId); }

const stmtFineVotesForCase = db.prepare(`SELECT * FROM fine_votes WHERE case_id = ? ORDER BY created_at ASC`);
export function getFineVotesForCase(caseId) { return stmtFineVotesForCase.all(caseId); }
const stmtUpsertFineVote = db.prepare(`
  INSERT INTO fine_votes (id, case_id, voter_type, voter_id, voter_name, vote, comment, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(case_id, voter_type, voter_id) DO UPDATE SET vote = excluded.vote, comment = excluded.comment, created_at = excluded.created_at
`);
// Upsert, not insert-only — a voter changing their mind while the case is still open
// overwrites their previous vote rather than creating a second row (the UNIQUE constraint
// on case_id+voter_type+voter_id is what makes this an update instead of a duplicate).
export function castFineVote({ caseId, voterType, voterId, voterName, vote, comment = '' }) {
  const kase = stmtFineCaseById.get(caseId);
  if (!kase || kase.status !== 'open') return { error: 'not_open' };
  const id = `vote_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtUpsertFineVote.run(id, caseId, voterType, voterId, voterName, vote, comment, Date.now());
  return { ok: true };
}

const stmtResolveFineCase = db.prepare(`
  UPDATE fine_cases SET status = ?, resolved_by_name = ?, resolution_note = ?, transaction_id = ?, resolved_at = ? WHERE id = ? AND status = 'open'
`);
// The actual charge + notification are the caller's responsibility (server.js /admin/fines
// resolve route) — this just flips the case status and records what happened, same
// separation as papawis' completePapawisGame (status flip) vs. the caller looping charges.
export function resolveFineCase(id, { approved, resolvedByName, note = '', transactionId = '' }) {
  const result = stmtResolveFineCase.run(approved ? 'approved' : 'rejected', resolvedByName, note, transactionId, Date.now(), id);
  return { ok: result.changes > 0 };
}

const stmtMarkFineCasePaid   = db.prepare(`UPDATE fine_cases SET paid_at = ?, paid_tx_id = ? WHERE id = ?`);
const stmtMarkFineCaseUnpaid = db.prepare(`UPDATE fine_cases SET paid_at = NULL, paid_tx_id = '' WHERE id = ?`);
export function markFineCasePaid(id, txId = '') { stmtMarkFineCasePaid.run(Date.now(), txId, id); }
export function markFineCaseUnpaid(id)          { stmtMarkFineCaseUnpaid.run(id); }

// Collection totals across every approved (i.e. actually charged) fine — outstanding is
// simply fined minus paid, since a rejected/dismissed/still-open case never charged anyone.
const stmtFineCollectionRows = db.prepare(`SELECT amount, paid_at FROM fine_cases WHERE status = 'approved'`);
export function getFineCollectionSummary() {
  const rows = stmtFineCollectionRows.all();
  const totalFined = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const paidRows   = rows.filter(r => r.paid_at != null);
  const totalPaid  = paidRows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  return {
    caseCount: rows.length,
    paidCount: paidRows.length,
    totalFined,
    totalPaid,
    totalOutstanding: totalFined - totalPaid,
  };
}

// ── Conduct points / suspension tiers ────────────────────────────────────────────
// Maps a player's cumulative *active* conduct points (approved fines only, scoped to a
// single season — see getPlayerSuspensionStatus) to the league's suspension tier. 10+ is
// "League Review" rather than a fixed game count — deliberately open-ended, since the
// league treats that volume of points as needing a human decision, not an auto-suspension.
export function getSuspensionTierForPoints(points) {
  const p = Number(points) || 0;
  if (p >= 10) return { games: null, label: 'League Review', needsReview: true };
  if (p >= 8)  return { games: 3, label: '3 games', needsReview: false };
  if (p >= 6)  return { games: 2, label: '2 games', needsReview: false };
  if (p >= 4)  return { games: 1, label: '1 game', needsReview: false };
  return { games: 0, label: 'None', needsReview: false };
}

// Informational only — nothing in the app currently blocks a suspended player from
// signing up/playing on this alone; it surfaces the tier for an admin to act on manually,
// same "admin has final say" spirit as the rest of this feature. Active points reset each
// season (the league's chosen policy) rather than rolling or decaying, so this only sums
// approved cases whose stamped `season` matches the one asked for. A category's own
// min_suspension_games (e.g. Physical Altercation's mandatory 2-game floor) applies
// per-incident regardless of point total, so the final figure is whichever is higher.
const stmtApprovedCasesForPlayerSeason = db.prepare(`
  SELECT points, min_suspension_games FROM fine_cases WHERE player_id = ? AND season = ? AND status = 'approved'
`);
export function getPlayerSuspensionStatus(playerId, season) {
  const rows = stmtApprovedCasesForPlayerSeason.all(playerId, String(season));
  const activePoints  = rows.reduce((sum, r) => sum + Number(r.points || 0), 0);
  const categoryFloor = rows.reduce((max, r) => Math.max(max, Number(r.min_suspension_games || 0)), 0);
  const tier = getSuspensionTierForPoints(activePoints);
  const gamesSuspended = tier.games === null ? null : Math.max(tier.games, categoryFloor);
  return { activePoints, categoryFloor, tier, gamesSuspended, needsReview: tier.needsReview };
}

// ── Admin escalation votes (player-submitted reports only) ──────────────────────
// A separate table from fine_votes on purpose — admins already cast voter_type='admin'
// votes on OPEN cases via the existing head-style vote (see castFineVote/currentAdminActor
// in server.js). Reusing that same table+voter_type for escalate/dismiss votes on
// pending_admin cases would collide: the upsert key is (case_id, voter_type, voter_id), so
// the same admin's later real vote would silently overwrite their earlier escalation vote,
// and every existing reader of fine_votes (myVote lookups, tallies) assumes one vote
// vocabulary per case for its whole life. Keeping escalation votes structurally separate
// avoids all of that instead of retrofitting voter_type-awareness everywhere.
db.exec(`
  CREATE TABLE IF NOT EXISTS fine_escalation_votes (
    id         TEXT PRIMARY KEY,
    case_id    TEXT NOT NULL,
    admin_id   TEXT NOT NULL,
    admin_name TEXT NOT NULL DEFAULT '',
    vote       TEXT NOT NULL,
    comment    TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    UNIQUE(case_id, admin_id)
  )
`);

const stmtEscalationVotesForCase = db.prepare(`SELECT * FROM fine_escalation_votes WHERE case_id = ? ORDER BY created_at ASC`);
export function getEscalationVotesForCase(caseId) { return stmtEscalationVotesForCase.all(caseId); }

const stmtUpsertEscalationVote = db.prepare(`
  INSERT INTO fine_escalation_votes (id, case_id, admin_id, admin_name, vote, comment, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(case_id, admin_id) DO UPDATE SET vote = excluded.vote, comment = excluded.comment, created_at = excluded.created_at
`);
export function castEscalationVote({ caseId, adminId, adminName, vote, comment = '' }) {
  const kase = stmtFineCaseById.get(caseId);
  if (!kase || kase.status !== 'pending_admin') return { error: 'not_pending' };
  const id = `esc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  stmtUpsertEscalationVote.run(id, caseId, adminId, adminName, vote, comment, Date.now());
  return { ok: true };
}

// 1 (the shared PORTAL_ADMIN_USER/PASS login — always exactly one bucket, however many
// humans actually use those credentials, see currentAdminActor in server.js) + every
// individually-identified elevated player-admin still in good standing.
// Only admins who can open Conduct count (unrestricted, or holding the Community section): a
// Marketplace-only admin can't vote, so counting them stalled every player report (Fable audit).
const stmtElevatedAdmins = db.prepare(`SELECT admin_sections FROM registrations WHERE is_admin = 1 AND status = 'approved'`);
// Elevated player-admins in good standing (id, player_id, admin_sections), e.g. to bell the ones who
// can open Money when a payment comes in.
export function getElevatedAdminRegistrations() {
  return db.prepare(`SELECT id, player_id, admin_sections FROM registrations WHERE is_admin = 1 AND status = 'approved'`).all();
}
export function getTotalAdminCount() {
  return 1 + stmtElevatedAdmins.all().filter(r => { const s = getRegistrationAdminSections(r); return !s || s.includes('community'); }).length;
}

const stmtTransitionEscalation = db.prepare(`UPDATE fine_cases SET status = ? WHERE id = ? AND status = 'pending_admin'`);
// Strict majority to escalate (escalateNeeded = floor(N/2)+1); dismiss needs just enough
// votes to make that majority mathematically unreachable (dismissNeeded = N-escalateNeeded+1).
// For an even N this is deliberately asymmetric: a tied split resolves to dismiss, not
// escalate — protecting the accused by default rather than favoring escalation on a
// coin-flip. Whichever side crosses its threshold first wins and the case goes terminal;
// this isn't a guarantee the other side "can't" still happen, just that once one side
// crosses, further votes are rejected (case is no longer 'pending_admin').
export const recomputeEscalation = db.transaction((caseId) => {
  const votes = stmtEscalationVotesForCase.all(caseId);
  const escalateVotes = votes.filter(v => v.vote === 'escalate').length;
  const dismissVotes  = votes.filter(v => v.vote === 'dismiss').length;
  const total = getTotalAdminCount();
  const escalateNeeded = Math.floor(total / 2) + 1;
  const dismissNeeded  = total - escalateNeeded + 1;
  if (escalateVotes >= escalateNeeded) stmtTransitionEscalation.run('open', caseId);
  else if (dismissVotes >= dismissNeeded) stmtTransitionEscalation.run('dismissed', caseId);
});

// Super-admin escape hatch — a pending_admin case with a stalled/incomplete vote count
// would otherwise sit forever. Reuses resolved_by_name/resolution_note purely as a record
// of who forced the call and why; the case never runs through resolveFineCase (no
// approved/rejected/charge), so resolved_at stays null for a force-dismiss and this is NOT
// the same as a real resolution.
const stmtForceEscalation = db.prepare(`
  UPDATE fine_cases SET status = ?, resolved_by_name = ?, resolution_note = ? WHERE id = ? AND status = 'pending_admin'
`);
export function forceEscalationDecision(caseId, { escalate, decidedByName }) {
  const note = escalate ? `Force-escalated by ${decidedByName}` : `Force-dismissed by ${decidedByName}`;
  const result = stmtForceEscalation.run(escalate ? 'open' : 'dismissed', decidedByName, note, caseId);
  return { ok: result.changes > 0 };
}

// ── Conduct rules (/rules/conduct, Paolo 2026-11-06) ────────────────────────────
// The columns the published rules need; the rules themselves live in lib/conduct.js.
// fine_categories.level: 1–4 on the four Level categories, 0 on everything else.
// fine_cases: kind 'fine' | 'warning'; level snapshotted like amount; incident_at (ms) and
// incident_context ('league' | 'papawis' | 'online' | 'other'); late = filed after the report
// window (a warning at most); opened_at / respond_by / response* = the player's 72 hours to
// answer; evidence = what the decider relied on; due_at = when an unpaid fine starts blocking
// play; suspension_games (-1 = the rest of the season) set on approval, suspension_done_at once
// served; appeal_* = the one appeal; auto_key = a scorebook case's game:player, so a republish
// never files it twice; case_log = JSON list of { at, by, what }.
{
  const catCols = db.prepare('PRAGMA table_info(fine_categories)').all().map(c => c.name);
  const levelJustAdded = !catCols.includes('level');
  if (levelJustAdded) db.exec(`ALTER TABLE fine_categories ADD COLUMN level INTEGER NOT NULL DEFAULT 0`);
  const caseCols = db.prepare('PRAGMA table_info(fine_cases)').all().map(c => c.name);
  const add = (name, def) => { if (!caseCols.includes(name)) db.exec(`ALTER TABLE fine_cases ADD COLUMN ${name} ${def}`); };
  add('kind', `TEXT NOT NULL DEFAULT 'fine'`);
  add('level', 'INTEGER NOT NULL DEFAULT 0');
  add('incident_at', 'INTEGER');
  add('incident_context', `TEXT NOT NULL DEFAULT 'league'`);
  add('late', 'INTEGER NOT NULL DEFAULT 0');
  add('opened_at', 'INTEGER');
  add('respond_by', 'INTEGER');
  add('response', `TEXT NOT NULL DEFAULT ''`);
  add('response_at', 'INTEGER');
  add('evidence', `TEXT NOT NULL DEFAULT ''`);
  add('due_at', 'INTEGER');
  add('due_reminded_at', 'INTEGER');
  add('suspension_games', 'INTEGER NOT NULL DEFAULT 0');
  add('suspension_done_at', 'INTEGER');
  add('appeal_text', `TEXT NOT NULL DEFAULT ''`);
  add('appeal_at', 'INTEGER');
  add('appeal_status', `TEXT NOT NULL DEFAULT ''`);
  add('appeal_decided_at', 'INTEGER');
  add('appeal_decided_by', `TEXT NOT NULL DEFAULT ''`);
  add('appeal_note', `TEXT NOT NULL DEFAULT ''`);
  add('voided_at', 'INTEGER');
  add('voided_by', `TEXT NOT NULL DEFAULT ''`);
  add('auto_key', `TEXT NOT NULL DEFAULT ''`);
  add('case_log', `TEXT NOT NULL DEFAULT '[]'`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_fine_cases_auto ON fine_cases(auto_key) WHERE auto_key != ''`);


  // One time, when level arrives: the points backfill above matched the categories' old names
  // and found nothing, so the four Level categories carried 0 points and the two it seeded
  // ("Minor / Admin", "Physical Altercation") duplicated Levels 1 and 4 (Fable audit, 2026-11-05).
  // Points 1–4, Level 3 sits 1 game, Level 4 sits 2; the duplicates go off (cases still point at
  // them); "Disciplinary point - N" leaves the descriptions now the points show. Cases already
  // filed under a Level take its points (Paolo: yes, 2026-11-06) and, if charged and unpaid, are
  // due 14 days from now rather than from their old decision. Their players get a bell.
  if (levelJustAdded) {
    const LEVELS = { 1: [1, 0], 2: [2, 0], 3: [3, 1], 4: [4, 2] };
    const EXTRA = { 2: ['Ejection (2 technicals or unsportsmanlike fouls)'], 3: ['Harassment online'] };
    const cats = db.prepare('SELECT * FROM fine_categories').all();
    db.transaction(() => {
      for (const c of cats) {
        const m = /^Level\s+([1-4])\b/i.exec(c.label);
        const description = String(c.description || '').replace(/\s*Disciplinary point\s*-\s*\S+\s*$/i, '').trim();
        if (!m) { db.prepare('UPDATE fine_categories SET description = ? WHERE id = ?').run(description, c.id); continue; }
        const level = Number(m[1]);
        const [points, floor] = LEVELS[level];
        const examples = parseFineExamples(c.examples);
        for (const e of EXTRA[level] || []) if (!examples.some(x => x.toLowerCase() === e.toLowerCase())) examples.push(e);
        db.prepare('UPDATE fine_categories SET level = ?, points = ?, min_suspension_games = ?, description = ?, examples = ? WHERE id = ?')
          .run(level, points, floor, description, JSON.stringify(examples), c.id);
      }
      db.prepare(`UPDATE fine_categories SET active = 0 WHERE label IN ('Minor / Admin', 'Physical Altercation') AND level = 0`).run();
      db.prepare(`UPDATE fine_cases SET incident_at = created_at, opened_at = CASE WHEN status IN ('open', 'approved', 'rejected') THEN created_at END WHERE incident_at IS NULL`).run();
      const due = Date.now() + 14 * 86400000;
      for (const k of db.prepare(`SELECT k.id, k.player_id, k.status, k.paid_at, c.level, c.points, c.min_suspension_games FROM fine_cases k JOIN fine_categories c ON c.id = k.category_id WHERE c.level > 0`).all()) {
        const raise = k.status === 'approved' ? db.prepare('SELECT points FROM fine_cases WHERE id = ?').get(k.id).points < k.points : false;
        db.prepare('UPDATE fine_cases SET level = ?, points = ?, min_suspension_games = ? WHERE id = ?').run(k.level, k.points, k.min_suspension_games, k.id);
        if (k.status !== 'approved') continue;
        if (!k.paid_at) db.prepare('UPDATE fine_cases SET due_at = ? WHERE id = ?').run(due, k.id);
        if (raise) {
          const dueLabel = new Date(due).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
          createNotification({
            playerId: k.player_id, type: 'fine_points',
            title: `Your Level ${k.level} fine now counts ${k.points} conduct point${k.points === 1 ? '' : 's'}`,
            body: `WKND's conduct rules are published: see them at /rules/conduct. Points reset when the next season starts.${k.paid_at ? '' : ` Your fine is due by ${dueLabel}; after that you can't play until it's paid.`}`,
            link: '/me/conduct',
          });
        }
      }
    })();
  }
}

// level isn't in createFineCategory/updateFineCategory: their statements are prepared before the
// column exists on a first boot.
export function setFineCategoryLevel(id, level) {
  const n = Math.max(0, Math.min(4, Math.floor(Number(level) || 0)));
  db.prepare('UPDATE fine_categories SET level = ? WHERE id = ?').run(n, id);
}

// ── Peer ratings (roast-style player-to-player ratings) ─────────────────────────
// One row per (season, rater, ratee) — the "Rate This Player" card submits all five
// category scores together in one POST, so a single row keeps the once-a-week cooldown
// check (updated_at) unambiguous instead of drifting per category. Public feed, but
// is_anonymous rows are displayed under the rater's persistent alias (players.anon_alias)
// everywhere except to a super admin — see requireSuperAdmin in server.js.
db.exec(`
  CREATE TABLE IF NOT EXISTS peer_ratings (
    id               TEXT PRIMARY KEY,
    season           TEXT NOT NULL,
    rater_player_id  TEXT NOT NULL,
    ratee_player_id  TEXT NOT NULL,
    clutch           INTEGER NOT NULL DEFAULT 0,
    hustle           INTEGER NOT NULL DEFAULT 0,
    sportsmanship    INTEGER NOT NULL DEFAULT 0,
    ball_hog         INTEGER NOT NULL DEFAULT 0,
    flopper          INTEGER NOT NULL DEFAULT 0,
    is_anonymous     INTEGER NOT NULL DEFAULT 1,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL,
    UNIQUE(season, rater_player_id, ratee_player_id)
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_peer_ratings_ratee ON peer_ratings(ratee_player_id, season)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_peer_ratings_rater ON peer_ratings(rater_player_id, season)`);

const stmtPeerRating = db.prepare(`
  SELECT * FROM peer_ratings WHERE season = ? AND rater_player_id = ? AND ratee_player_id = ?
`);
export function getPeerRating(season, raterPlayerId, rateePlayerId) {
  return stmtPeerRating.get(String(season), raterPlayerId, rateePlayerId) || null;
}

const stmtPeerRatingsForRatee = db.prepare(`
  SELECT * FROM peer_ratings WHERE season = ? AND ratee_player_id = ? ORDER BY updated_at DESC
`);
export function getPeerRatingsForRatee(season, rateePlayerId) {
  return stmtPeerRatingsForRatee.all(String(season), rateePlayerId);
}

// Admin-only, cross-player view of the feature — real identities always (the
// anon_alias masking is a display-time thing for other players/the ratee, not
// something baked into the stored row, so admin just reads rater/ratee names
// straight off the players table regardless of is_anonymous).
const stmtAllPeerRatingsForSeason = db.prepare(`
  SELECT pr.*, rater.name AS rater_name, ratee.name AS ratee_name
  FROM peer_ratings pr
  JOIN players rater ON rater.id = pr.rater_player_id
  JOIN players ratee ON ratee.id = pr.ratee_player_id
  WHERE pr.season = ?
  ORDER BY pr.updated_at DESC
`);
export function getAllPeerRatings(season) {
  return stmtAllPeerRatingsForSeason.all(String(season));
}
const stmtPeerRatingSeasons = db.prepare(`SELECT DISTINCT season FROM peer_ratings ORDER BY season DESC`);
export function getPeerRatingSeasons() {
  return stmtPeerRatingSeasons.all().map(r => r.season);
}

const stmtUpsertPeerRating = db.prepare(`
  INSERT INTO peer_ratings (id, season, rater_player_id, ratee_player_id, clutch, hustle, sportsmanship, ball_hog, flopper, is_anonymous, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(season, rater_player_id, ratee_player_id) DO UPDATE SET
    clutch = excluded.clutch, hustle = excluded.hustle, sportsmanship = excluded.sportsmanship,
    ball_hog = excluded.ball_hog, flopper = excluded.flopper,
    is_anonymous = excluded.is_anonymous, updated_at = excluded.updated_at
`);
// Enforces the once-a-week cooldown here, not just in the route — a read-then-write check
// in server.js alone would leave a race between the check and the write.
export function upsertPeerRating({ season, raterPlayerId, rateePlayerId, scores, isAnonymous }) {
  if (raterPlayerId === rateePlayerId) return { error: 'self' };
  const existing = stmtPeerRating.get(String(season), raterPlayerId, rateePlayerId);
  const now = Date.now();
  if (existing && (now - existing.updated_at) < RATING_COOLDOWN_MS) {
    return { error: 'cooldown', retryAt: existing.updated_at + RATING_COOLDOWN_MS };
  }
  const id = existing?.id || `pr_${now}_${Math.random().toString(36).slice(2, 8)}`;
  stmtUpsertPeerRating.run(
    id, String(season), raterPlayerId, rateePlayerId,
    scores.clutch, scores.hustle, scores.sportsmanship, scores.ball_hog, scores.flopper,
    isAnonymous ? 1 : 0, now, now
  );
  return { ok: true, id };
}

const stmtSetPlayerAlias = db.prepare(`UPDATE players SET anon_alias = ? WHERE id = ?`);
// Lazily assigns and persists a player's masked alias the first time they need one
// (their first anonymous rating) — `pick` is the caller-supplied alias source
// (see pickPeerRatingAlias in server.js), kept out of this file since it needs
// getSetting/setSetting + the AI pool, same separation as the banner message pools.
export function getOrAssignPlayerAlias(playerId, pick) {
  const player = getPlayerById(playerId);
  if (player?.anon_alias) return player.anon_alias;
  const alias = pick();
  stmtSetPlayerAlias.run(alias, playerId);
  return alias;
}

// ── Game ratings ("Rate your game", lib/game-ratings.js) ────────────────────────
// One row per (game, rater, ratee): kind 'papawis' | 'league', ref = the run or game id.
// answer yes|maybe|no|skip; tags_json the tag keys; note is admin-only. via 'site' | 'email'
// (opened from a signed email link). ignored: an admin set it aside, it counts for nothing.
// game_rate_asks is the per-game, per-player ask (bell + email) dedupe; game_court_checks
// records that a player rated (or confirmed) the court for that game.
db.exec(`
  CREATE TABLE IF NOT EXISTS game_ratings (
    id               TEXT PRIMARY KEY,
    kind             TEXT NOT NULL,
    ref              TEXT NOT NULL,
    rater_player_id  TEXT NOT NULL,
    ratee_player_id  TEXT NOT NULL,
    answer           TEXT NOT NULL,
    tags_json        TEXT NOT NULL DEFAULT '[]',
    note             TEXT NOT NULL DEFAULT '',
    via              TEXT NOT NULL DEFAULT 'site',
    ignored          INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL,
    UNIQUE (kind, ref, rater_player_id, ratee_player_id)
  );
  CREATE INDEX IF NOT EXISTS idx_game_ratings_ratee ON game_ratings(ratee_player_id);
  CREATE INDEX IF NOT EXISTS idx_game_ratings_rater ON game_ratings(rater_player_id);
  CREATE TABLE IF NOT EXISTS game_rate_asks (
    kind       TEXT NOT NULL,
    ref        TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    asked_at   INTEGER NOT NULL,
    emailed_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, ref, player_id)
  );
  CREATE TABLE IF NOT EXISTS game_court_checks (
    kind       TEXT NOT NULL,
    ref        TEXT NOT NULL,
    player_id  TEXT NOT NULL,
    court_id   TEXT NOT NULL,
    stars      INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (kind, ref, player_id)
  );
`);
// rating_email_optout: the "Rate your game" email's own unsubscribe (the bell still goes).
// rate_links_off: an admin turned off one-tap email links for this player; they log in to rate.
{
  const regCols = db.prepare('PRAGMA table_info(registrations)').all().map(c => c.name);
  if (!regCols.includes('rating_email_optout')) db.exec('ALTER TABLE registrations ADD COLUMN rating_email_optout INTEGER NOT NULL DEFAULT 0');
  const plCols = db.prepare('PRAGMA table_info(players)').all().map(c => c.name);
  if (!plCols.includes('rate_links_off')) db.exec('ALTER TABLE players ADD COLUMN rate_links_off INTEGER NOT NULL DEFAULT 0');
}
// game_rate_asks.channel: how the ask reached them besides the bell. 'email', 'app' (push
// only: they use the app, so no email, lib/push.js appReach) or 'bell' (neither).
// channel_why: for 'email' and 'bell', why the app didn't count (appReach's reason).
{
  const askCols = db.prepare('PRAGMA table_info(game_rate_asks)').all().map(c => c.name);
  if (!askCols.includes('channel'))     db.exec(`ALTER TABLE game_rate_asks ADD COLUMN channel TEXT NOT NULL DEFAULT ''`);
  if (!askCols.includes('channel_why')) db.exec(`ALTER TABLE game_rate_asks ADD COLUMN channel_why TEXT NOT NULL DEFAULT ''`);
}
export function setGameRateChannel(kind, ref, playerId, channel, why = '') {
  db.prepare('UPDATE game_rate_asks SET channel = ?, channel_why = ? WHERE kind = ? AND ref = ? AND player_id = ?').run(channel, why, kind, String(ref), playerId);
}
export function setRatingEmailOptout(regId, optOut) { db.prepare('UPDATE registrations SET rating_email_optout = ? WHERE id = ?').run(optOut ? 1 : 0, regId); }
export function setPlayerRateLinksOff(playerId, off) { db.prepare('UPDATE players SET rate_links_off = ? WHERE id = ?').run(off ? 1 : 0, playerId); }

const stmtUpsertGameRating = db.prepare(`
  INSERT INTO game_ratings (id, kind, ref, rater_player_id, ratee_player_id, answer, tags_json, note, via, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(kind, ref, rater_player_id, ratee_player_id) DO UPDATE SET
    answer = excluded.answer, tags_json = excluded.tags_json, note = excluded.note, via = excluded.via, updated_at = excluded.updated_at
`);
export function upsertGameRating({ kind, ref, raterId, rateeId, answer, tags = [], note = '', via = 'site' }) {
  const now = Date.now();
  stmtUpsertGameRating.run(cid('gr'), kind, String(ref), raterId, rateeId, answer, JSON.stringify(tags), note, ['email', 'app'].includes(via) ? via : 'site', now, now);
}
// What one player has answered for one game: { rateeId: row }.
export function getMyGameRatings(kind, ref, raterId) {
  return Object.fromEntries(db.prepare('SELECT * FROM game_ratings WHERE kind = ? AND ref = ? AND rater_player_id = ?').all(kind, String(ref), raterId).map(r => [r.ratee_player_id, r]));
}
export function getGameRatingsForRatee(rateeId) {
  return db.prepare('SELECT * FROM game_ratings WHERE ratee_player_id = ? AND ignored = 0 ORDER BY updated_at DESC').all(rateeId);
}
// Admin views: everything, newest first, with both names.
const GAME_RATING_ADMIN_SELECT = `
  SELECT gr.*, rater.name AS rater_name, ratee.name AS ratee_name
  FROM game_ratings gr
  LEFT JOIN players rater ON rater.id = gr.rater_player_id
  LEFT JOIN players ratee ON ratee.id = gr.ratee_player_id`;
export function getAllGameRatings() { return db.prepare(`${GAME_RATING_ADMIN_SELECT} ORDER BY gr.updated_at DESC`).all(); }
export function getGameRating(id) { return db.prepare(`${GAME_RATING_ADMIN_SELECT} WHERE gr.id = ?`).get(id) || null; }
export function setGameRatingIgnored(id, ignored) { db.prepare('UPDATE game_ratings SET ignored = ? WHERE id = ?').run(ignored ? 1 : 0, id); }
export function deleteGameRating(id) { db.prepare('DELETE FROM game_ratings WHERE id = ?').run(id); }

// True when this call recorded the ask (false: this player was already asked for this game).
export function markGameRateAsked(kind, ref, playerId) {
  return db.prepare('INSERT OR IGNORE INTO game_rate_asks (kind, ref, player_id, asked_at) VALUES (?, ?, ?, ?)').run(kind, String(ref), playerId, Date.now()).changes > 0;
}
export function markGameRateEmailed(kind, ref, playerId) {
  db.prepare('UPDATE game_rate_asks SET emailed_at = ? WHERE kind = ? AND ref = ? AND player_id = ?').run(Date.now(), kind, String(ref), playerId);
}
// When a game's asks first went out (the rating window runs from the later of the game
// and this), or 0 if nobody has been asked yet.
export function getFirstGameAskAt(kind, ref) {
  return db.prepare('SELECT MIN(asked_at) AS t FROM game_rate_asks WHERE kind = ? AND ref = ?').get(kind, String(ref))?.t || 0;
}
// Every game asked about, newest first, with how many were asked and how many answered.
export function getGameRateRounds() {
  return db.prepare(`
    SELECT a.kind, a.ref, MIN(a.asked_at) AS asked_at, COUNT(*) AS asked, SUM(a.emailed_at > 0) AS emailed, SUM(a.channel = 'app') AS app_only,
      (SELECT COUNT(DISTINCT gr.rater_player_id) FROM game_ratings gr WHERE gr.kind = a.kind AND gr.ref = a.ref) AS responded
    FROM game_rate_asks a GROUP BY a.kind, a.ref ORDER BY asked_at DESC
  `).all();
}
// The latest game both players were asked about since `since` (the profile's "Rate player").
export function getLatestSharedGameAsk(playerA, playerB, since) {
  return db.prepare(`
    SELECT a.kind, a.ref, a.asked_at FROM game_rate_asks a
    JOIN game_rate_asks b ON b.kind = a.kind AND b.ref = a.ref AND b.player_id = ?
    WHERE a.player_id = ? AND a.asked_at >= ? ORDER BY a.asked_at DESC LIMIT 1
  `).get(playerB, playerA, since) || null;
}

// Games a player was asked about since `since`, newest first (the raffle's "games to rate").
export function getRecentGameAsksForPlayer(playerId, since) {
  return db.prepare('SELECT kind, ref, asked_at FROM game_rate_asks WHERE player_id = ? AND asked_at >= ? ORDER BY asked_at DESC').all(playerId, since);
}
// Everyone asked about any game since `since`.
export function getRecentlyAskedPlayerIds(since) {
  return db.prepare('SELECT DISTINCT player_id FROM game_rate_asks WHERE asked_at >= ?').all(since).map(r => r.player_id);
}

export function recordGameCourtCheck({ kind, ref, playerId, courtId, stars }) {
  db.prepare(`INSERT INTO game_court_checks (kind, ref, player_id, court_id, stars, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, ref, player_id) DO UPDATE SET stars = excluded.stars, court_id = excluded.court_id`).run(kind, String(ref), playerId, courtId, stars, Date.now());
}
export function getGameCourtCheck(kind, ref, playerId) {
  return db.prepare('SELECT * FROM game_court_checks WHERE kind = ? AND ref = ? AND player_id = ?').get(kind, String(ref), playerId) || null;
}

// ── Birthday emails ───────────────────────────────────────────────────────────
// One row per player per birthday year: the draft message (AI-written or the fixed
// default) and whether it's been sent. Keyed on (player_id, year) so a player can
// never get two birthday emails in the same year, whatever triggers the send.
db.exec(`
  CREATE TABLE IF NOT EXISTS birthday_emails (
    player_id   TEXT    NOT NULL,
    year        INTEGER NOT NULL,
    opening     TEXT    NOT NULL DEFAULT '',
    closing     TEXT    NOT NULL DEFAULT '',
    source      TEXT    NOT NULL DEFAULT 'default',
    note        TEXT    NOT NULL DEFAULT '',
    status      TEXT    NOT NULL DEFAULT 'draft',
    sent_to     TEXT    NOT NULL DEFAULT '',
    sent_at     INTEGER NOT NULL DEFAULT 0,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (player_id, year)
  )
`);

const stmtGetBirthdayEmail = db.prepare('SELECT * FROM birthday_emails WHERE player_id = ? AND year = ?');
// Never touches a row that's already been sent — the sent copy is the record of what went out.
const stmtUpsertBirthdayDraft = db.prepare(`
  INSERT INTO birthday_emails (player_id, year, opening, closing, source, note, status, updated_at)
  VALUES (@playerId, @year, @opening, @closing, @source, @note, 'draft', @now)
  ON CONFLICT (player_id, year) DO UPDATE SET
    opening = excluded.opening, closing = excluded.closing, source = excluded.source,
    note = excluded.note, updated_at = excluded.updated_at
  WHERE birthday_emails.status = 'draft'
`);
const stmtClaimBirthdaySend = db.prepare(`
  UPDATE birthday_emails SET status = 'sending', updated_at = ?
  WHERE player_id = ? AND year = ? AND status = 'draft'
`);
const stmtFinishBirthdaySend = db.prepare(`
  UPDATE birthday_emails SET status = 'sent', sent_to = ?, sent_at = ?, updated_at = ?
  WHERE player_id = ? AND year = ? AND status = 'sending'
`);
const stmtReleaseBirthdaySend = db.prepare(`
  UPDATE birthday_emails SET status = 'draft', updated_at = ?
  WHERE player_id = ? AND year = ? AND status = 'sending'
`);

export function getBirthdayEmail(playerId, year) { return stmtGetBirthdayEmail.get(playerId, year) ?? null; }
export function saveBirthdayDraft({ playerId, year, opening, closing, source, note = '' }) {
  return stmtUpsertBirthdayDraft.run({ playerId, year, opening, closing, source, note, now: Date.now() }).changes > 0;
}
// Claim → send → finish/release. The claim is an atomic draft→sending flip, so two clicks
// (or a future scheduled job racing a manual send) can't both get past it.
export function claimBirthdaySend(playerId, year)            { return stmtClaimBirthdaySend.run(Date.now(), playerId, year).changes > 0; }
export function finishBirthdaySend(playerId, year, sentTo)   { const now = Date.now(); stmtFinishBirthdaySend.run(sentTo, now, now, playerId, year); }
export function releaseBirthdaySend(playerId, year)          { stmtReleaseBirthdaySend.run(Date.now(), playerId, year); }

const stmtBirthdayEmailsForYear = db.prepare('SELECT * FROM birthday_emails WHERE year = ?');
const stmtSentBirthdayEmails = db.prepare(`
  SELECT b.*, p.first_name, p.last_name FROM birthday_emails b
  LEFT JOIN players p ON p.id = b.player_id
  WHERE b.status = 'sent' AND b.year = ? ORDER BY b.sent_at DESC
`);
export function getBirthdayEmailsForYears(years) {
  const map = new Map();
  for (const y of new Set(years)) for (const r of stmtBirthdayEmailsForYear.all(y)) map.set(`${r.player_id}:${r.year}`, r);
  return map;
}
export function getSentBirthdayEmails(year) { return stmtSentBirthdayEmails.all(year); }

// Latest sign of life for a player, for the birthday-email activity rule (lib/birthday.js):
// last Papawis signup (any status, guests they sponsored included) and last completed
// league game with a stat line. Login time lives on registrations.last_login_at.
const stmtLastPapawisSignup = db.prepare('SELECT MAX(signed_up_at) AS t FROM papawis_signups WHERE player_id = ?');
const stmtLastPlayedGame = db.prepare(`
  SELECT MAX(g.date) AS d FROM game_player_stats s JOIN games g ON g.id = s.game_id
  WHERE s.player_id = ? AND g.status = 'complete'
`);
export function getPlayerLastActivity(playerId) {
  return {
    lastPapawisAt: stmtLastPapawisSignup.get(playerId)?.t || 0,
    lastGameDate: stmtLastPlayedGame.get(playerId)?.d || '',
  };
}

// Auto-drafting (lib/birthday.js autoDraftBirthdays) only writes if the row is still exactly
// what it read before the slow AI call: no row yet (expectedUpdatedAt null), or the same
// untouched draft. An admin clicking "Write with AI" or editing in the meantime wins.
const stmtInsertAutoBirthdayDraft = db.prepare(`
  INSERT INTO birthday_emails (player_id, year, opening, closing, source, note, status, updated_at)
  VALUES (@playerId, @year, @opening, @closing, @source, @note, 'draft', @now)
  ON CONFLICT (player_id, year) DO NOTHING
`);
const stmtReplaceAutoBirthdayDraft = db.prepare(`
  UPDATE birthday_emails SET opening = @opening, closing = @closing, source = @source, note = @note, updated_at = @now
  WHERE player_id = @playerId AND year = @year AND status = 'draft' AND updated_at = @expectedUpdatedAt
`);
export function saveAutoBirthdayDraft({ playerId, year, opening, closing, source, note, expectedUpdatedAt = null }) {
  const row = { playerId, year, opening, closing, source, note, now: Date.now(), expectedUpdatedAt };
  return (expectedUpdatedAt == null ? stmtInsertAutoBirthdayDraft.run(row) : stmtReplaceAutoBirthdayDraft.run(row)).changes > 0;
}

// Everything that happens to a birthday email, automatic or manual, newest first on
// /admin/birthdays: drafted, redrafted, sent, send_failed, test_sent. player_name is
// denormalized at write time, like papawis_activity_log.
db.exec(`
  CREATE TABLE IF NOT EXISTS birthday_email_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id   TEXT    NOT NULL,
    player_name TEXT    NOT NULL DEFAULT '',
    year        INTEGER NOT NULL,
    event       TEXT    NOT NULL,
    actor       TEXT    NOT NULL DEFAULT 'auto',
    detail      TEXT    NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  )
`);
const stmtInsertBirthdayLog = db.prepare(`
  INSERT INTO birthday_email_log (player_id, player_name, year, event, actor, detail, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const stmtGetBirthdayLog = db.prepare('SELECT * FROM birthday_email_log ORDER BY created_at DESC, id DESC LIMIT ?');
export function logBirthdayEvent({ playerId, playerName = '', year, event, actor = 'auto', detail = '' }) {
  stmtInsertBirthdayLog.run(playerId, playerName, year, event, actor, String(detail).slice(0, 500), Date.now());
}
export function getBirthdayLog(limit = 100) { return stmtGetBirthdayLog.all(limit); }

// ── Papawis announcements + slot-opened alerts (lib/papawis-broadcast.js) ─────
{
  const regCols = db.prepare('PRAGMA table_info(registrations)').all().map(c => c.name);
  // Player opted out of Papawis announcement/slot-alert emails (/me toggle or the unsubscribe
  // link). Transactional Papawis emails (reminders, cancellations, receipts) still go out.
  if (!regCols.includes('papawis_email_optout')) db.exec(`ALTER TABLE registrations ADD COLUMN papawis_email_optout INTEGER NOT NULL DEFAULT 0`);
  // "Who wins?" pick reminder emails (lib/picks-email.js) — the bell reminder still arrives.
  if (!regCols.includes('picks_email_optout')) db.exec(`ALTER TABLE registrations ADD COLUMN picks_email_optout INTEGER NOT NULL DEFAULT 0`);
  const gameCols = db.prepare('PRAGMA table_info(papawis_games)').all().map(c => c.name);
  // announce_send_at: when the announcement should go out (now, or the 8 AM sign-up open
  // for a delayed game); NULL = not requested. announced_at: claimed/sent (one-shot until
  // an admin re-announces, which clears it). announced_count: how many were emailed.
  if (!gameCols.includes('announce_send_at')) db.exec(`ALTER TABLE papawis_games ADD COLUMN announce_send_at INTEGER`);
  if (!gameCols.includes('announced_at'))     db.exec(`ALTER TABLE papawis_games ADD COLUMN announced_at INTEGER`);
  if (!gameCols.includes('announced_count'))  db.exec(`ALTER TABLE papawis_games ADD COLUMN announced_count INTEGER NOT NULL DEFAULT 0`);
  // Short runs (Paolo, 2026-11-16): min_players (NULL = PAPAWIS_MIN_PLAYERS_DEFAULT) is what a
  // run needs to go ahead. Under it inside the cut-off, the automatic sends and the lock wait.
  // run_on_at: the run is on (reached the minimum inside the cut-off, or an admin said go ahead);
  // once set it stays, so one drop doesn't unlock everyone. short_alert_at / short_nudge_at:
  // admins were told it's short (once at the cut-off, once the day before).
  if (!gameCols.includes('min_players'))    db.exec(`ALTER TABLE papawis_games ADD COLUMN min_players INTEGER`);
  if (!gameCols.includes('run_on_at'))      db.exec(`ALTER TABLE papawis_games ADD COLUMN run_on_at INTEGER`);
  if (!gameCols.includes('short_alert_at')) db.exec(`ALTER TABLE papawis_games ADD COLUMN short_alert_at INTEGER`);
  if (!gameCols.includes('short_nudge_at')) db.exec(`ALTER TABLE papawis_games ADD COLUMN short_nudge_at INTEGER`);
}
export function setPapawisGameMinPlayers(gameId, n) {
  const v = Math.round(Number(n));
  db.prepare('UPDATE papawis_games SET min_players = ? WHERE id = ?').run(v >= 1 ? v : null, gameId);
}
// Stamps once; returns true if this call set it.
export function markPapawisRunOn(gameId) {
  return db.prepare('UPDATE papawis_games SET run_on_at = ? WHERE id = ? AND run_on_at IS NULL').run(Date.now(), gameId).changes > 0;
}
export function markPapawisShortNotice(gameId, which) {
  const col = which === 'nudge' ? 'short_nudge_at' : 'short_alert_at';
  return db.prepare(`UPDATE papawis_games SET ${col} = ? WHERE id = ? AND ${col} IS NULL`).run(Date.now(), gameId).changes > 0;
}

// One row per "a slot opened on a full game" event. Several cancellations close together
// share one row (one combined alert). group1 = regulars, sent at group1_at; group2 =
// non-regulars who viewed this game's player list, sent 30 min after group 1 if a slot is
// still open. *_sent_at doubles as the claim flag; *_count is how many were emailed (-1 =
// skipped because the slots filled first).
db.exec(`
  CREATE TABLE IF NOT EXISTS papawis_slot_alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id        TEXT    NOT NULL,
    created_at     INTEGER NOT NULL,
    group1_at      INTEGER NOT NULL,
    group1_sent_at INTEGER,
    group1_count   INTEGER NOT NULL DEFAULT 0,
    group2_at      INTEGER,
    group2_sent_at INTEGER,
    group2_count   INTEGER NOT NULL DEFAULT 0,
    open_slots     INTEGER NOT NULL DEFAULT 0
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_papawis_slot_alerts_game ON papawis_slot_alerts(game_id)`);

const stmtRequestAnnounce   = db.prepare('UPDATE papawis_games SET announce_send_at = ?, announced_at = NULL WHERE id = ?');
const stmtCancelAnnounce    = db.prepare('UPDATE papawis_games SET announce_send_at = NULL WHERE id = ? AND announced_at IS NULL');
const stmtClaimAnnounce     = db.prepare('UPDATE papawis_games SET announced_at = ? WHERE id = ? AND announced_at IS NULL AND announce_send_at IS NOT NULL');
const stmtFinishAnnounce    = db.prepare('UPDATE papawis_games SET announced_count = ? WHERE id = ?');
const stmtDueAnnouncements  = db.prepare(`
  SELECT * FROM papawis_games
  WHERE announce_send_at IS NOT NULL AND announce_send_at <= ? AND announced_at IS NULL AND status = 'open'
`);
export function requestPapawisAnnounce(gameId, sendAt) { stmtRequestAnnounce.run(sendAt, gameId); }
export function cancelPapawisAnnounce(gameId)          { return stmtCancelAnnounce.run(gameId).changes > 0; }
export function claimPapawisAnnounce(gameId)           { return stmtClaimAnnounce.run(Date.now(), gameId).changes > 0; }
export function finishPapawisAnnounce(gameId, count)   { stmtFinishAnnounce.run(count, gameId); }
export function getDuePapawisAnnouncements(now = Date.now()) { return stmtDueAnnouncements.all(now); }

const stmtLatestSlotAlert   = db.prepare('SELECT * FROM papawis_slot_alerts WHERE game_id = ? ORDER BY created_at DESC, id DESC LIMIT 1');
const stmtSlotAlertsForGame = db.prepare('SELECT * FROM papawis_slot_alerts WHERE game_id = ? ORDER BY created_at DESC, id DESC');
const stmtInsertSlotAlert   = db.prepare('INSERT INTO papawis_slot_alerts (game_id, created_at, group1_at) VALUES (?, ?, ?)');
const stmtDueSlotAlerts     = db.prepare(`
  SELECT * FROM papawis_slot_alerts
  WHERE (group1_sent_at IS NULL AND group1_at <= @now) OR (group2_sent_at IS NULL AND group2_at IS NOT NULL AND group2_at <= @now)
  ORDER BY created_at
`);
const stmtClaimSlotGroup1   = db.prepare('UPDATE papawis_slot_alerts SET group1_sent_at = ? WHERE id = ? AND group1_sent_at IS NULL');
const stmtFinishSlotGroup1  = db.prepare('UPDATE papawis_slot_alerts SET group1_count = ?, open_slots = ?, group2_at = ? WHERE id = ?');
const stmtClaimSlotGroup2   = db.prepare('UPDATE papawis_slot_alerts SET group2_sent_at = ? WHERE id = ? AND group2_sent_at IS NULL');
const stmtFinishSlotGroup2  = db.prepare('UPDATE papawis_slot_alerts SET group2_count = ? WHERE id = ?');
export function getLatestPapawisSlotAlert(gameId) { return stmtLatestSlotAlert.get(gameId) ?? null; }
export function getPapawisSlotAlerts(gameId)      { return stmtSlotAlertsForGame.all(gameId); }
export function insertPapawisSlotAlert(gameId, group1At) { return stmtInsertSlotAlert.run(gameId, Date.now(), group1At).lastInsertRowid; }
export function getDuePapawisSlotAlerts(now = Date.now()) { return stmtDueSlotAlerts.all({ now }); }
export function claimPapawisSlotGroup1(id)  { return stmtClaimSlotGroup1.run(Date.now(), id).changes > 0; }
export function finishPapawisSlotGroup1(id, count, openSlots, group2At) { stmtFinishSlotGroup1.run(count, openSlots, group2At, id); }
export function claimPapawisSlotGroup2(id)  { return stmtClaimSlotGroup2.run(Date.now(), id).changes > 0; }
export function finishPapawisSlotGroup2(id, count) { stmtFinishSlotGroup2.run(count, id); }

const stmtWaitlistCount = db.prepare(`SELECT COUNT(*) AS n FROM papawis_signups WHERE game_id = ? AND status = 'waitlist'`);
export function getPapawisWaitlistCount(gameId) { return stmtWaitlistCount.get(gameId).n; }
export function isPlayerListedForPapawis(gameId, playerId) { return !!stmtPapawisActiveSignupForPlayer.get(gameId, playerId); }

const stmtPapawisCancelledPlayers = db.prepare(`
  SELECT DISTINCT player_id FROM papawis_signups WHERE game_id = ? AND status = 'cancelled' AND guest_name = ''
`);
const stmtPapawisRosterViewers = db.prepare(`
  SELECT DISTINCT player_id FROM papawis_activity_log WHERE game_id = ? AND event_type = 'viewed_roster' AND player_id != ''
`);
export function getPapawisCancelledPlayerIds(gameId) { return stmtPapawisCancelledPlayers.all(gameId).map(r => r.player_id); }
export function getPapawisRosterViewerIds(gameId)   { return stmtPapawisRosterViewers.all(gameId).map(r => r.player_id); }

// Unpaid confirmed slots on completed games for one player (guest slots they sponsored
// included), for the "settle first" line. Same signal as hasUnpaidCompletedPapawis().
const stmtUnpaidPapawisForPlayer = db.prepare(`
  SELECT g.date AS game_date, g.price_per_player
  FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id
  WHERE s.player_id = ? AND (s.status = 'confirmed' OR s.late_outcome = 'charged') AND g.status = 'completed' AND s.paid_at IS NULL
  ORDER BY g.date
`);
export function getUnpaidPapawisForPlayer(playerId) { return stmtUnpaidPapawisForPlayer.all(playerId); }

// Whether a join by this player would be held as 'pending' until an admin confirms a
// deposit: on probation, and without enough standing credit to cover the deposit floor.
// Shared by the /papawis/:id/join route and the announcement emails so they can't disagree.
export function papawisProbationHold(playerId) {
  const player = getPlayerById(playerId);
  if (!player?.papawis_probation) return { hold: false, minDeposit: null };
  const minDeposit = getMaxPapawisPrice();
  const hasCoveringCredit = minDeposit != null && getPlayerPapawisBalance(playerId) <= -minDeposit;
  return { hold: !hasCoveringCredit, minDeposit };
}

const stmtSetPapawisOptout = db.prepare('UPDATE registrations SET papawis_email_optout = ? WHERE id = ?');
export function setPapawisEmailOptout(regId, optedOut) { stmtSetPapawisOptout.run(optedOut ? 1 : 0, regId); }

const stmtSetPicksOptout = db.prepare('UPDATE registrations SET picks_email_optout = ? WHERE id = ?');
export function setPicksEmailOptout(regId, optedOut) { stmtSetPicksOptout.run(optedOut ? 1 : 0, regId); }

// ── Email delivery log (lib/mailer.js + POST /webhooks/resend) ────────────────
// One row per email Resend accepted, keyed by Resend's own email id so its webhook events
// (delivered/opened/clicked/bounced/complained) can be matched back. to_email is the
// intended recipient, lowercased — outside production sendMail() redirects the actual
// send to the admin, so opens there are the admin's, not the player's. kind/ref_id are
// optional tags (e.g. 'approved' + registration id) for per-feature status badges.
// opened_at is the FIRST open only: Apple Mail Privacy Protection prefetches images, so
// an open on an iPhone may not mean the person read it, and image-blocked clients never
// register one — "opened" is a strong signal, "not opened" isn't proof of anything.
db.exec(`
  CREATE TABLE IF NOT EXISTS email_log (
    id            TEXT    PRIMARY KEY,
    to_email      TEXT    NOT NULL,
    subject       TEXT    NOT NULL DEFAULT '',
    kind          TEXT    NOT NULL DEFAULT '',
    ref_id        TEXT    NOT NULL DEFAULT '',
    sent_at       INTEGER NOT NULL,
    delivered_at  INTEGER,
    delayed_at    INTEGER,
    opened_at     INTEGER,
    open_count    INTEGER NOT NULL DEFAULT 0,
    clicked_at    INTEGER,
    bounced_at    INTEGER,
    bounce_reason TEXT    NOT NULL DEFAULT '',
    complained_at INTEGER,
    failed_at     INTEGER
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_email_log_to  ON email_log(to_email, sent_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_email_log_ref ON email_log(kind, ref_id, sent_at)`);
// The group send (broadcasts table, below) an email belongs to; '' for one-off emails.
if (!db.prepare('PRAGMA table_info(email_log)').all().some(c => c.name === 'broadcast_id')) {
  db.exec(`ALTER TABLE email_log ADD COLUMN broadcast_id TEXT NOT NULL DEFAULT ''`);
}

// Every send attempt gets a row before it goes out, under our own id (em_…), so a failed
// email is on record too (2026-10-15):
//   status       'sending' → 'sent' | 'failed'
//   provider     'resend' | 'smtp' (the Brevo backup), whichever actually sent it
//   provider_id  the provider's message id; Resend webhooks match on this
//   error        why the last attempt failed
//   payload      the full message (JSON), kept only while failed so it can be retried
//   attempts     1 + retries
// Rows from before this keep the provider's id as their id (provider_id backfilled to match).
{
  const cols = db.prepare('PRAGMA table_info(email_log)').all().map(c => c.name);
  if (!cols.includes('status')) {
    db.exec(`
      ALTER TABLE email_log ADD COLUMN status      TEXT    NOT NULL DEFAULT 'sent';
      ALTER TABLE email_log ADD COLUMN provider    TEXT    NOT NULL DEFAULT 'resend';
      ALTER TABLE email_log ADD COLUMN provider_id TEXT    NOT NULL DEFAULT '';
      ALTER TABLE email_log ADD COLUMN error       TEXT    NOT NULL DEFAULT '';
      ALTER TABLE email_log ADD COLUMN payload     TEXT    NOT NULL DEFAULT '';
      ALTER TABLE email_log ADD COLUMN attempts    INTEGER NOT NULL DEFAULT 1;
      UPDATE email_log SET provider_id = id;
      UPDATE email_log SET provider = 'smtp' WHERE id LIKE 'smtp:%';
    `);
  }
}
db.exec(`CREATE INDEX IF NOT EXISTS idx_email_log_provider ON email_log(provider_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_email_log_status   ON email_log(status, broadcast_id)`);

const stmtInsertEmailLog = db.prepare(`
  INSERT OR IGNORE INTO email_log (id, to_email, subject, kind, ref_id, sent_at, broadcast_id, status, provider)
  VALUES (@id, @to, @subject, @kind, @ref, @now, @broadcastId, 'sending', '')
`);
export function logEmailAttempt({ id, to, subject = '', kind = '', ref = '', broadcastId = '' }) {
  if (!id || !to) return;
  stmtInsertEmailLog.run({ id, to: String(to).trim().toLowerCase(), subject, kind, ref: String(ref || ''), now: Date.now(), broadcastId: broadcastId || '' });
}
// sent_at moves to the moment it actually went out (matters for a retry hours later).
const stmtEmailSent = db.prepare(`
  UPDATE email_log SET status = 'sent', provider = @provider, provider_id = @providerId, sent_at = @now,
    failed_at = NULL, error = '', payload = '' WHERE id = @id
`);
export function markEmailSent(id, { provider, providerId = '' }) {
  stmtEmailSent.run({ id, provider, providerId: String(providerId || ''), now: Date.now() });
}
const stmtEmailFailed = db.prepare(`
  UPDATE email_log SET status = 'failed', failed_at = @now, error = @error, payload = @payload WHERE id = @id
`);
export function markEmailFailed(id, { error = '', payload = '' }) {
  stmtEmailFailed.run({ id, error: String(error).slice(0, 500), payload, now: Date.now() });
}
const stmtEmailRetrying = db.prepare("UPDATE email_log SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'failed'");
export function markEmailRetrying(id) { return stmtEmailRetrying.run(id).changes > 0; }
const stmtEmailById = db.prepare('SELECT * FROM email_log WHERE id = ?');
export function getEmailLogById(id) { return stmtEmailById.get(id) ?? null; }
// Failed emails, oldest first, optionally for one campaign (broadcasts.id).
export function getFailedEmails({ broadcastId = null, limit = 500 } = {}) {
  return broadcastId == null
    ? db.prepare("SELECT * FROM email_log WHERE status = 'failed' ORDER BY sent_at LIMIT ?").all(limit)
    : db.prepare("SELECT * FROM email_log WHERE status = 'failed' AND broadcast_id = ? ORDER BY sent_at LIMIT ?").all(broadcastId, limit);
}

// Webhook event type → the column it stamps. COALESCE keeps the first timestamp, so a
// retried or out-of-order delivery of the same event never moves it.
const EMAIL_EVENT_COLUMN = {
  'email.delivered':        'delivered_at',
  'email.delivery_delayed': 'delayed_at',
  'email.opened':           'opened_at',
  'email.clicked':          'clicked_at',
  'email.bounced':          'bounced_at',
  'email.complained':       'complained_at',
  'email.failed':           'failed_at',
};
const stmtEmailEvent = Object.fromEntries(Object.entries(EMAIL_EVENT_COLUMN).map(([type, col]) => [type, db.prepare(
  `UPDATE email_log SET ${col} = COALESCE(${col}, @at)${type === 'email.opened' ? ', open_count = open_count + 1' : ''}${type === 'email.bounced' ? ", bounce_reason = CASE WHEN bounce_reason = '' THEN @reason ELSE bounce_reason END" : ''} WHERE provider_id = @id`
)]));
// Returns false for event types we don't track, or emails sent before this log existed.
export function applyEmailEvent({ type, emailId, at = Date.now(), reason = '' }) {
  const stmt = stmtEmailEvent[type];
  if (!stmt || !emailId) return false;
  return stmt.run({ id: emailId, at, reason: String(reason || '').slice(0, 300) }).changes > 0;
}

// ── Engagement tracking (admin redesign step 0, 2026-10-15) ────────────────────────────────
// Feeds the admin's Engagement Home and Insights. Deliberately small and private:
//  • page_views is an aggregate, one row per Manila day × route pattern (/games/:id, not the
//    URL) × viewer (player id, '' for guests) with a count. No IPs, no user agents, no
//    per-hit rows; pruned after 180 days.
//  • notifications.clicked_at: stamped by GET /n/:id, the redirect every bell link goes
//    through, so we can tell "opened the bell" apart from "clicked this one".
//  • broadcasts: one row per group send (auto-nudges, the Reach composer), with
//    notifications.broadcast_id / email_log.broadcast_id tying each bell and email to it.
db.exec(`
  CREATE TABLE IF NOT EXISTS page_views (
    day       TEXT    NOT NULL,
    path      TEXT    NOT NULL,
    player_id TEXT    NOT NULL DEFAULT '',
    n         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, path, player_id)
  )
`);
const stmtBumpPageView = db.prepare(`
  INSERT INTO page_views (day, path, player_id, n) VALUES (?, ?, ?, 1)
  ON CONFLICT(day, path, player_id) DO UPDATE SET n = n + 1
`);
export function bumpPageView(day, path, playerId = '') { stmtBumpPageView.run(day, String(path).slice(0, 200), playerId || ''); }
// Guest views of one route pattern since a day (e.g. '/players/:ref'), for the CTA rates.
const stmtGuestPageViews = db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM page_views WHERE path = ? AND player_id = '' AND day >= ?");
export function getGuestPageViews(path, sinceDay) { return stmtGuestPageViews.get(path, sinceDay).n; }

// Clicks on the site's calls to action (join card, Messenger, Facebook): one row per Manila
// day × key with a count, like page_views. Logged by POST /api/cta/:key.
db.exec(`
  CREATE TABLE IF NOT EXISTS cta_clicks (
    day TEXT    NOT NULL,
    key TEXT    NOT NULL,
    n   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, key)
  )
`);
const stmtBumpCtaClick = db.prepare(`
  INSERT INTO cta_clicks (day, key, n) VALUES (?, ?, 1)
  ON CONFLICT(day, key) DO UPDATE SET n = n + 1
`);
export function bumpCtaClick(day, key) { stmtBumpCtaClick.run(day, key); }
// Calls to action a signed-in player has already taken (e.g. 'gc': opened the community chat
// link), so /me stops offering them.
db.exec(`
  CREATE TABLE IF NOT EXISTS player_cta_done (
    player_id TEXT    NOT NULL,
    key       TEXT    NOT NULL,
    at        INTEGER NOT NULL,
    PRIMARY KEY (player_id, key)
  )
`);
const stmtMarkPlayerCta = db.prepare('INSERT OR IGNORE INTO player_cta_done (player_id, key, at) VALUES (?, ?, ?)');
export function markPlayerCta(playerId, key) { stmtMarkPlayerCta.run(playerId, key, Date.now()); }
const stmtPlayerCtaDone = db.prepare('SELECT 1 FROM player_cta_done WHERE player_id = ? AND key = ?');
export function playerCtaDone(playerId, key) { return !!stmtPlayerCtaDone.get(playerId, key); }

// The same clicks tied to the player or court page they happened on (ref 'player:<id>' or
// 'court:<id>'), for the per-page tables on /admin/analytics.
db.exec(`
  CREATE TABLE IF NOT EXISTS cta_ref_clicks (
    day TEXT    NOT NULL,
    key TEXT    NOT NULL,
    ref TEXT    NOT NULL,
    n   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, key, ref)
  )
`);
const stmtBumpCtaRefClick = db.prepare(`
  INSERT INTO cta_ref_clicks (day, key, ref, n) VALUES (?, ?, ?, 1)
  ON CONFLICT(day, key, ref) DO UPDATE SET n = n + 1
`);
export function bumpCtaRefClick(day, key, ref) { stmtBumpCtaRefClick.run(day, key, ref); }
const stmtCtaRefClicks = db.prepare('SELECT key, ref, SUM(n) AS n FROM cta_ref_clicks WHERE day >= ? GROUP BY key, ref');
export function getCtaRefClicks(sinceDay) { return stmtCtaRefClicks.all(sinceDay); }
// One page's clicks between two days (inclusive), by key.
const stmtCtaRefClicksFor = db.prepare('SELECT key, SUM(n) AS n FROM cta_ref_clicks WHERE ref = ? AND day >= ? AND day <= ? GROUP BY key');
export function getCtaRefClicksFor(ref, from, to) { return Object.fromEntries(stmtCtaRefClicksFor.all(ref, from, to).map(r => [r.key, r.n])); }

const stmtCtaClickTotals = db.prepare('SELECT key, SUM(n) AS n FROM cta_clicks WHERE day >= ? GROUP BY key');
export function getCtaClickTotals(sinceDay) { return Object.fromEntries(stmtCtaClickTotals.all(sinceDay).map(r => [r.key, r.n])); }

// Views of one player's or court's page (kind 'player' | 'court', ref = its id), split by
// guest/member and where the visitor came from (source: google, facebook, instagram,
// messenger, direct, site, other). Daily counts only, like page_views; pruned with them.
db.exec(`
  CREATE TABLE IF NOT EXISTS entity_views (
    day    TEXT    NOT NULL,
    kind   TEXT    NOT NULL,
    ref    TEXT    NOT NULL,
    source TEXT    NOT NULL,
    member INTEGER NOT NULL DEFAULT 0,
    n      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind, ref, source, member)
  )
`);
const stmtBumpEntityView = db.prepare(`
  INSERT INTO entity_views (day, kind, ref, source, member, n) VALUES (?, ?, ?, ?, ?, 1)
  ON CONFLICT(day, kind, ref, source, member) DO UPDATE SET n = n + 1
`);
export function bumpEntityView(day, kind, ref, source, member) { stmtBumpEntityView.run(day, kind, String(ref).slice(0, 80), source, member ? 1 : 0); }
const stmtEntityViews = db.prepare('SELECT ref, source, member, SUM(n) AS n FROM entity_views WHERE kind = ? AND day >= ? GROUP BY ref, source, member');
export function getEntityViews(kind, sinceDay) { return stmtEntityViews.all(kind, sinceDay); }
// One page's views between two days (inclusive), by source: the monthly court report.
const stmtEntityViewsFor = db.prepare('SELECT source, member, SUM(n) AS n FROM entity_views WHERE kind = ? AND ref = ? AND day >= ? AND day <= ? GROUP BY source, member');
export function getEntityViewsFor(kind, ref, from, to) { return stmtEntityViewsFor.all(kind, String(ref), from, to); }
const stmtPruneEntityViews = db.prepare('DELETE FROM entity_views WHERE day < ?');
export function pruneEntityViews(beforeDay) { return stmtPruneEntityViews.run(beforeDay).changes; }
// Guest views per route pattern (/players/:ref, /games, …), busiest first.
const stmtTopGuestPaths = db.prepare("SELECT path, SUM(n) AS n FROM page_views WHERE player_id = '' AND day >= ? GROUP BY path ORDER BY n DESC LIMIT ?");
export function getTopGuestPaths(sinceDay, limit = 15) { return stmtTopGuestPaths.all(sinceDay, limit); }
const stmtGuestViewsTotal = db.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM page_views WHERE player_id = '' AND day >= ?");
export function getGuestViewsTotal(sinceDay) { return stmtGuestViewsTotal.get(sinceDay).n; }

const stmtPrunePageViews = db.prepare('DELETE FROM page_views WHERE day < ?');
export function prunePageViews(beforeDay) { return stmtPrunePageViews.run(beforeDay).changes; }

const stmtSetLastSeen = db.prepare('UPDATE registrations SET last_seen_at = ? WHERE id = ?');
export function setRegistrationLastSeen(id, at = Date.now()) { stmtSetLastSeen.run(at, id); }

{
  const nCols = db.prepare('PRAGMA table_info(notifications)').all().map(c => c.name);
  if (!nCols.includes('clicked_at'))   db.exec('ALTER TABLE notifications ADD COLUMN clicked_at INTEGER');
  if (!nCols.includes('broadcast_id')) db.exec(`ALTER TABLE notifications ADD COLUMN broadcast_id TEXT NOT NULL DEFAULT ''`);
  // Who it's from: player ids, newest first, comma-separated (up to 3; '' = the app or league).
  if (!nCols.includes('actors'))       db.exec(`ALTER TABLE notifications ADD COLUMN actors TEXT NOT NULL DEFAULT ''`);
}

// The player's own notification only (player_id must match), so one player can't stamp or
// follow another's. Opening it also counts as reading it. Returns its link, or null.
const stmtNotificationOwn = db.prepare('SELECT link FROM notifications WHERE id = ? AND player_id = ?');
const stmtClickNotification = db.prepare(`
  UPDATE notifications SET clicked_at = COALESCE(clicked_at, @at), read_at = COALESCE(read_at, @at)
  WHERE id = @id AND player_id = @pid
`);
export function getOwnNotificationLink(id, playerId) { return stmtNotificationOwn.get(id, playerId)?.link ?? null; }
export function clickNotification(id, playerId) {
  const row = stmtNotificationOwn.get(id, playerId);
  if (!row) return null;
  stmtClickNotification.run({ id, pid: playerId, at: Date.now() });
  return row.link;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS broadcasts (
    id          TEXT    PRIMARY KEY,
    kind        TEXT    NOT NULL,               -- 'pick_reminder', 'podium', 'composer', …
    title       TEXT    NOT NULL DEFAULT '',
    body        TEXT    NOT NULL DEFAULT '',
    link        TEXT    NOT NULL DEFAULT '',
    segment     TEXT    NOT NULL DEFAULT '',    -- who it went to, e.g. 'not_picked:2026-10-18'
    channels    TEXT    NOT NULL DEFAULT 'bell', -- 'bell' | 'email' | 'bell+email'
    dedupe_key  TEXT    NOT NULL DEFAULT '',
    created_by  TEXT    NOT NULL DEFAULT '',    -- admin username, or 'auto'
    created_at  INTEGER NOT NULL,
    bell_count  INTEGER NOT NULL DEFAULT 0,
    email_count INTEGER NOT NULL DEFAULT 0
  )
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_broadcasts_created ON broadcasts(created_at DESC)');
db.exec(`CREATE INDEX IF NOT EXISTS idx_broadcasts_dedupe ON broadcasts(dedupe_key) WHERE dedupe_key != ''`);
// Whether this campaign's emails count toward the per-player caps (lib/broadcast.js). Auto
// nudges and the composer do; sends an admin fires by hand (pick/podium reminders, Papawis
// announcements, season results) are tracked as campaigns but stay outside the caps.
if (!db.prepare('PRAGMA table_info(broadcasts)').all().some(c => c.name === 'counts_toward_cap')) {
  db.exec('ALTER TABLE broadcasts ADD COLUMN counts_toward_cap INTEGER NOT NULL DEFAULT 1');
}

const stmtEmailsForAddress = db.prepare('SELECT * FROM email_log WHERE to_email = ? ORDER BY sent_at DESC LIMIT ?');
export function getEmailsForAddress(email, limit = 50) {
  if (!email) return [];
  return stmtEmailsForAddress.all(String(email).trim().toLowerCase(), limit);
}

// Latest email per ref_id among the given kinds, as { [ref_id]: row } — one query for a
// whole review table instead of one per row.
export function getLatestEmailsByRef(kinds) {
  if (!kinds?.length) return {};
  const rows = db.prepare(`
    SELECT * FROM email_log WHERE kind IN (${kinds.map(() => '?').join(',')}) AND ref_id != ''
    ORDER BY sent_at ASC
  `).all(...kinds);
  const out = {};
  for (const r of rows) out[r.ref_id] = r;
  return out;
}

// Delivery health of one address from the webhook history: `bounced` when its latest
// bounce is newer than its latest successful delivery (a fixed mailbox that's delivered
// since clears it), `complained` once it has ever marked one of our emails as spam.
const stmtEmailHealth = db.prepare(`
  SELECT MAX(bounced_at) AS bounced_at, MAX(delivered_at) AS delivered_at, MAX(complained_at) AS complained_at
  FROM email_log WHERE to_email = ?
`);
export function getEmailHealth(email) {
  const r = email ? stmtEmailHealth.get(String(email).trim().toLowerCase()) : null;
  return {
    bounced: !!r?.bounced_at && (!r.delivered_at || r.bounced_at > r.delivered_at),
    complained: !!r?.complained_at,
  };
}

// The one definition of an "active player" for anything that reaches out to or acts on
// players in bulk (broadcasts in lib/broadcast-recipients.js, Papawis Autofill). In order:
//   1. no_valid_email / bounced: a well-formed email that hasn't hard-bounced since its
//      last delivery.
//   2. inactive: the player record isn't marked inactive.
//   3. not_approved: the registration is approved. A brand-new, still-pending
//      registrant isn't reached until an admin approves them.
//   4. link_expired: they can actually log in — a password or Facebook login, or a
//      set-password link that's still live (newly approved, mid-setup). Approved but the
//      link lapsed unused → nothing we send would get them in.
//   5. dormant: they've logged in within ACTIVE_WITHIN_DAYS. Counted from approval for
//      anyone who hasn't logged in yet, so a new member gets the full window.
// Returns { ok, reason } plus what it looked up, so callers can use player/reg/email/health
// without fetching them again.
// The format check is deliberately loose: it catches blanks and typos like "juan@gmail"
// or "juan gmail.com", not every RFC edge case. The bounce history does the real work.
export const ACTIVE_WITHIN_DAYS = 90;
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const isWellFormedEmail = email => EMAIL_FORMAT.test(String(email || '').trim());
// allowBanKinds: suspensions that don't count here (the season sign-up lets players suspended
// for an unpaid balance or fine sign up, so its promotion and reminders reach them too).
export function checkActivePlayer(playerId, { allowBanKinds = [] } = {}) {
  const reg = getRegistrationByPlayerId(playerId);
  const email = String(reg?.email || '').trim().toLowerCase();
  if (!EMAIL_FORMAT.test(email)) return { ok: false, reason: 'no_valid_email', reg, email };
  const health = getEmailHealth(email);
  if (health.bounced) return { ok: false, reason: 'bounced', reg, email, health };
  const player = getPlayerById(playerId);
  const out = { player, reg, email, health };
  if (!player || player.status === 'inactive') return { ok: false, reason: 'inactive', ...out };
  if (player.banned_at && !allowBanKinds.includes(player.ban_kind)) return { ok: false, reason: 'banned', ...out };
  if (reg.status !== 'approved') return { ok: false, reason: 'not_approved', ...out };
  const now = Date.now();
  const canLogIn = !!reg.password_hash || !!reg.facebook_id || (!!reg.pw_token && reg.pw_token_exp > now);
  if (!canLogIn) return { ok: false, reason: 'link_expired', ...out };
  const lastSeen = Math.max(reg.last_login_at || 0, reg.approved_at || 0);
  if (lastSeen < now - ACTIVE_WITHIN_DAYS * 86400000) return { ok: false, reason: 'dormant', ...out };
  return { ok: true, ...out };
}

const stmtRecentEmails = db.prepare('SELECT * FROM email_log ORDER BY sent_at DESC LIMIT ?');
export function getRecentEmails(limit = 200) { return stmtRecentEmails.all(limit); }
// sentOnly: skip failed/in-flight attempts, for "did they actually get it" checks.
export function getLatestEmailForRef(kinds, ref, { sentOnly = false } = {}) {
  if (!kinds?.length || !ref) return null;
  return db.prepare(`
    SELECT * FROM email_log WHERE kind IN (${kinds.map(() => '?').join(',')}) AND ref_id = ?${sentOnly ? " AND status = 'sent'" : ''}
    ORDER BY sent_at DESC LIMIT 1
  `).get(...kinds, String(ref)) ?? null;
}

// ── Engagement Home (admin redesign step 1, 2026-10-15) ─────────────────────────────────────

// "Later" on a Home to-do item: hidden for that admin until `until_at`. Item keys carry
// their context (e.g. 'picks:2026-10-18'), so snoozing one game day never hides the next.
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_snoozes (
    actor    TEXT    NOT NULL,
    item_key TEXT    NOT NULL,
    until_at INTEGER NOT NULL,
    PRIMARY KEY (actor, item_key)
  )
`);
const stmtSnooze = db.prepare(`
  INSERT INTO admin_snoozes (actor, item_key, until_at) VALUES (?, ?, ?)
  ON CONFLICT(actor, item_key) DO UPDATE SET until_at = excluded.until_at
`);
const stmtUnsnooze = db.prepare('DELETE FROM admin_snoozes WHERE actor = ? AND item_key = ?');
const stmtActiveSnoozes = db.prepare('SELECT item_key FROM admin_snoozes WHERE actor = ? AND until_at > ?');
const stmtPruneSnoozes = db.prepare('DELETE FROM admin_snoozes WHERE until_at <= ?');
export function snoozeAdminItem(actor, key, untilAt) { stmtSnooze.run(String(actor), String(key).slice(0, 120), untilAt); }
export function unsnoozeAdminItem(actor, key) { stmtUnsnooze.run(String(actor), String(key)); }
export function getActiveAdminSnoozes(actor) {
  stmtPruneSnoozes.run(Date.now());
  return new Set(stmtActiveSnoozes.all(String(actor), Date.now()).map(r => r.item_key));
}

// Approved members seen (logged in, or a stay-signed-in visit) since `since` ms.
const stmtActiveSince = db.prepare(`
  SELECT COUNT(*) AS n FROM registrations
  WHERE status = 'approved' AND player_id != '' AND MAX(last_login_at, last_seen_at) >= ?
`);
const stmtApprovedMembers = db.prepare(`SELECT COUNT(*) AS n FROM registrations WHERE status = 'approved' AND player_id != ''`);
export function countActiveMembersSince(since) { return stmtActiveSince.get(since)?.n ?? 0; }
export function countApprovedMembers() { return stmtApprovedMembers.get()?.n ?? 0; }

const stmtRegistrationsBetween = db.prepare('SELECT COUNT(*) AS n FROM registrations WHERE created_at >= ? AND created_at < ?');
export function countRegistrationsBetween(from, to) { return stmtRegistrationsBetween.get(from, to)?.n ?? 0; }

// Distinct signed-in players per day from page_views, for the weekly-active sparkline.
const stmtDailyViewers = db.prepare(`
  SELECT day, player_id FROM page_views WHERE player_id != '' AND day >= ? GROUP BY day, player_id
`);
export function getViewerDaysSince(day) { return stmtDailyViewers.all(day); }

// What players (never admins) did lately, newest first: picks, Papawis sign-ups, comments,
// reactions, share cards and podium ballots. One row per event with the player's team colour.
const stmtPlayerFeed = db.prepare(`
  SELECT f.*, p.name AS player_name, t.color AS team_color, t.name AS team_name FROM (
    SELECT gp.player_id, gp.created_at AS at, 'pick' AS kind,
           CASE gp.side WHEN 'a' THEN g.team_a_name ELSE g.team_b_name END AS a,
           CASE gp.side WHEN 'a' THEN g.team_b_name ELSE g.team_a_name END AS b, '' AS ref
      FROM game_picks gp JOIN games g ON g.id = gp.game_id
    UNION ALL
    SELECT l.player_id, l.created_at, 'papawis_' || l.event_type, COALESCE(pg.title, ''), COALESCE(pg.date, ''), ''
      FROM papawis_activity_log l LEFT JOIN papawis_games pg ON pg.id = l.game_id
      WHERE l.event_type IN ('joined', 'waitlisted') AND l.player_id != ''
    UNION ALL
    SELECT c.player_id, c.created_at, 'comment', g.team_a_name, g.team_b_name, g.id
      FROM game_comments c JOIN games g ON g.id = c.game_id
    UNION ALL
    SELECT r.player_id, r.created_at, 'react', g.team_a_name, g.team_b_name, g.id
      FROM game_reactions r JOIN games g ON g.id = r.game_id
    UNION ALL
    SELECT s.player_id, s.created_at, 'share', s.action, '', s.game_id
      FROM share_card_log s WHERE s.player_id != ''
    UNION ALL
    SELECT b.player_id, b.updated_at, 'ballot', '', '', b.season
      FROM mvp_ballots b WHERE b.p1 != '' AND b.p2 != '' AND b.p3 != ''
  ) f
  JOIN players p ON p.id = f.player_id
  LEFT JOIN teams t ON t.id = p.team_id
  ORDER BY f.at DESC LIMIT ?
`);
export function getPlayerActivityFeed(limit = 10) { return stmtPlayerFeed.all(limit); }

// Members who used to show up and have gone quiet: last activity (login, visit, Papawis
// sign-up, pick or comment) between `quietDays` and the 90-day active window ago, with
// enough history to call them regulars. Strongest habit first.
const stmtQuietRegulars = db.prepare(`
  WITH act AS (
    SELECT r.player_id, MAX(r.last_login_at, r.last_seen_at,
      COALESCE((SELECT MAX(signed_up_at) FROM papawis_signups s WHERE s.player_id = r.player_id), 0),
      COALESCE((SELECT MAX(created_at) FROM game_picks gp WHERE gp.player_id = r.player_id), 0),
      COALESCE((SELECT MAX(created_at) FROM game_comments c WHERE c.player_id = r.player_id), 0)
    ) AS last_at,
    (SELECT COUNT(*) FROM papawis_signups s WHERE s.player_id = r.player_id AND s.status = 'confirmed' AND s.signed_up_at >= @habitSince) AS runs,
    (SELECT COUNT(*) FROM game_picks gp WHERE gp.player_id = r.player_id AND gp.created_at >= @habitSince) AS picks,
    (SELECT COUNT(*) FROM game_comments c WHERE c.player_id = r.player_id AND c.created_at >= @habitSince) AS comments
    FROM registrations r
    WHERE r.status = 'approved' AND r.player_id != ''
  )
  SELECT act.*, p.name AS player_name, t.color AS team_color,
    (SELECT MAX(created_at) FROM notifications n WHERE n.player_id = act.player_id AND n.type = 'quiet_nudge') AS nudged_at
  FROM act JOIN players p ON p.id = act.player_id LEFT JOIN teams t ON t.id = p.team_id
  WHERE p.status != 'inactive' AND act.last_at < @quietBefore AND act.last_at >= @activeSince
    AND (act.runs >= 2 OR act.picks >= 3 OR act.comments >= 1)
  ORDER BY (act.runs * 2 + act.picks + act.comments * 2) DESC, act.last_at DESC
  LIMIT @limit
`);
export function getQuietRegulars({ quietDays = 21, activeDays = 90, habitDays = 120, limit = 6 } = {}) {
  const now = Date.now(), d = 86400000;
  return stmtQuietRegulars.all({ quietBefore: now - quietDays * d, activeSince: now - activeDays * d, habitSince: now - habitDays * d, limit });
}

// ── User detail page (admin redesign, 2026-10-15) ───────────────────────────────────────
// The person's latest season signup, for the person strip's "Season signup" link.
const stmtLatestSignupForReg = db.prepare('SELECT id, season FROM season_signups WHERE reg_id = ? ORDER BY season DESC LIMIT 1');
export function getLatestSeasonSignupForReg(regId) { return stmtLatestSignupForReg.get(regId) || null; }

// ── Broadcasts (group sends: auto-nudges, the Message players composer) ────────────────
// See lib/broadcast.js. One row per send; dedupe_key makes a send happen at most once.
const stmtSetNotificationBroadcast = db.prepare('UPDATE notifications SET broadcast_id = ? WHERE id = ?');
export function setNotificationBroadcast(notificationId, broadcastId) { stmtSetNotificationBroadcast.run(broadcastId, notificationId); }
const stmtNotificationActors = db.prepare('SELECT actors FROM notifications WHERE id = ?');
const stmtSetNotificationActors = db.prepare('UPDATE notifications SET actors = ? WHERE id = ?');
export function addNotificationActor(notificationId, actorId) {
  const now = String(stmtNotificationActors.get(notificationId)?.actors || '').split(',').filter(Boolean);
  const next = [String(actorId), ...now.filter(a => a !== String(actorId))].slice(0, 3);
  stmtSetNotificationActors.run(next.join(','), notificationId);
}
const stmtInsertBroadcast = db.prepare(`
  INSERT INTO broadcasts (id, kind, title, body, link, segment, channels, dedupe_key, created_by, created_at, counts_toward_cap)
  VALUES (@id, @kind, @title, @body, @link, @segment, @channels, @dedupe_key, @created_by, @created_at, @counts_toward_cap)
`);
export function insertBroadcast(b) {
  stmtInsertBroadcast.run({ title: '', body: '', link: '', segment: '', channels: 'bell', dedupe_key: '', created_by: 'auto', created_at: Date.now(), counts_toward_cap: 1, ...b });
}
const stmtBroadcastByDedupe = db.prepare("SELECT * FROM broadcasts WHERE dedupe_key = ? AND dedupe_key != '' LIMIT 1");
export function getBroadcastByDedupe(key) { return key ? stmtBroadcastByDedupe.get(key) || null : null; }
const stmtBroadcastCounts = db.prepare('UPDATE broadcasts SET bell_count = ?, email_count = ? WHERE id = ?');
export function setBroadcastCounts(id, bell, email) { stmtBroadcastCounts.run(bell, email, id); }
const stmtRecentBroadcasts = db.prepare('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT ?');
export function getRecentBroadcasts(limit = 50) { return stmtRecentBroadcasts.all(limit); }
// Per group send: emails that went out / were opened / clicked, and bells / bells tapped
// (admin Sent log, /admin/reach/sent). Keyed by broadcast id.
const stmtBroadcastEmailStats = db.prepare(`
  SELECT broadcast_id AS id, SUM(status != 'failed') AS sent, SUM(opened_at IS NOT NULL) AS opened, SUM(clicked_at IS NOT NULL) AS clicked
  FROM email_log WHERE broadcast_id != '' GROUP BY broadcast_id
`);
const stmtBroadcastBellStats = db.prepare(`
  SELECT broadcast_id AS id, COUNT(*) AS bells, SUM(clicked_at IS NOT NULL) AS taps
  FROM notifications WHERE broadcast_id != '' GROUP BY broadcast_id
`);
export function getBroadcastStats() {
  const out = {};
  for (const r of stmtBroadcastEmailStats.all()) out[r.id] = { sent: r.sent || 0, opened: r.opened || 0, clicked: r.clicked || 0, bells: 0, taps: 0 };
  for (const r of stmtBroadcastBellStats.all()) Object.assign(out[r.id] ||= { sent: 0, opened: 0, clicked: 0 }, { bells: r.bells || 0, taps: r.taps || 0 });
  return out;
}
// How many group-send emails one address got since `since` (for the per-player caps).
// Failed attempts don't count, nor do campaigns outside the caps (counts_toward_cap = 0).
const stmtBroadcastEmailsSince = db.prepare(`
  SELECT COUNT(*) AS n FROM email_log WHERE to_email = ? AND broadcast_id != '' AND sent_at >= ? AND status != 'failed'
    AND broadcast_id NOT IN (SELECT id FROM broadcasts WHERE counts_toward_cap = 0)
`);
export function countBroadcastEmailsSince(email, since) { return stmtBroadcastEmailsSince.get(String(email || '').trim().toLowerCase(), since)?.n ?? 0; }

// "League emails" opt-out: season sign-up nudges and other general league news (not picks,
// not Papawis, which have their own switches).
{
  const cols = db.prepare('PRAGMA table_info(registrations)').all().map(c => c.name);
  if (!cols.includes('league_email_optout')) db.exec('ALTER TABLE registrations ADD COLUMN league_email_optout INTEGER NOT NULL DEFAULT 0');
}
const stmtSetLeagueOptout = db.prepare('UPDATE registrations SET league_email_optout = ? WHERE id = ?');
export function setLeagueEmailOptout(regId, optOut) { stmtSetLeagueOptout.run(optOut ? 1 : 0, regId); }

// ── Barkadahan (2026-10-27): the app's one chat room for everyone, app only. ─────────────
// mockup claude.ai/artifact/Jgcp866jfgbxtXMz3JWAyU. Messages are kept for good (the admin
// archive, super admins read-only); players see the last 30 days (BARKADAHAN_DAYS). A deleted
// message keeps its row (deleted_at/by) so the archive shows what was removed. players:
// online_hidden (Settings → Privacy → Show me as online), last_seen_at (app last open),
// barkadahan_muted_until (an admin's mute).
db.exec(`
  CREATE TABLE IF NOT EXISTS barkadahan_messages (
    id          TEXT PRIMARY KEY,
    player_id   TEXT NOT NULL,
    body        TEXT NOT NULL,
    reply_to    TEXT,
    mentions    TEXT NOT NULL DEFAULT '[]',
    created_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    deleted_by  TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_bk_msgs_time ON barkadahan_messages(created_at);
  CREATE TABLE IF NOT EXISTS barkadahan_reactions (
    message_id  TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    emoji       TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (message_id, player_id, emoji)
  );
  CREATE TABLE IF NOT EXISTS barkadahan_reads (
    player_id   TEXT PRIMARY KEY,
    read_at     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS barkadahan_reports (
    id          TEXT PRIMARY KEY,
    message_id  TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    reason      TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    resolved_at INTEGER,
    UNIQUE (message_id, player_id)
  );
`);
{
  const cols = db.prepare('PRAGMA table_info(players)').all().map(c => c.name);
  if (!cols.includes('online_hidden')) db.exec('ALTER TABLE players ADD COLUMN online_hidden INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('last_seen_at')) db.exec('ALTER TABLE players ADD COLUMN last_seen_at INTEGER');
  if (!cols.includes('barkadahan_muted_until')) db.exec('ALTER TABLE players ADD COLUMN barkadahan_muted_until INTEGER');
  // The phone's own id for a message it sends, so a send retried after a lost answer is
  // stored once (Fable audit, 2026-10-28).
  const mcols = db.prepare('PRAGMA table_info(barkadahan_messages)').all().map(c => c.name);
  if (!mcols.includes('client_id')) db.exec('ALTER TABLE barkadahan_messages ADD COLUMN client_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_bk_msgs_client ON barkadahan_messages(player_id, client_id) WHERE client_id IS NOT NULL');
  // A card an admin shared with the message (2026-10-28): 'pw:<run id>' or 'pick:<game id>'.
  if (!mcols.includes('card')) db.exec('ALTER TABLE barkadahan_messages ADD COLUMN card TEXT');
}
export const BARKADAHAN_DAYS = 30;
const bkSince = () => Date.now() - BARKADAHAN_DAYS * 864e5;
const stmtBkInsert = db.prepare('INSERT INTO barkadahan_messages (id, player_id, body, reply_to, mentions, created_at, client_id, card) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
// The message this player already sent under this phone id, if any (a retried send).
export function getBarkadahanByClientId(playerId, clientId) {
  return clientId ? db.prepare('SELECT * FROM barkadahan_messages WHERE player_id = ? AND client_id = ?').get(playerId, clientId) : undefined;
}
export function addBarkadahanMessage({ id, playerId, body, replyTo = null, mentions = [], clientId = null, card = null }) {
  const at = Date.now();
  stmtBkInsert.run(id, playerId, body, replyTo, JSON.stringify(mentions), at, clientId || null, card || null);
  return getBarkadahanMessage(id);
}
const stmtBkGet = db.prepare('SELECT * FROM barkadahan_messages WHERE id = ?');
export function getBarkadahanMessage(id) { return stmtBkGet.get(id); }
// The room as players see it: the last 30 days, newest `limit` before the message (before =
// its time in ms, beforeId = its id, so two sent in the same millisecond aren't skipped),
// oldest first.
export function getBarkadahanMessages({ before = null, beforeId = '', limit = 50 } = {}) {
  const cut = before ? 'AND (created_at < ? OR (created_at = ? AND id < ?))' : '';
  const rows = db.prepare(`SELECT * FROM barkadahan_messages WHERE created_at >= ? ${cut} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...[bkSince(), ...(before ? [before, before, String(beforeId || '')] : []), limit]);
  return rows.reverse();
}
// The admin archive: everything, deleted ones too, newest first; q = words in the message.
export function getBarkadahanArchive({ q = '', playerId = '', before = null, limit = 200 } = {}) {
  const where = ['1 = 1'], args = [];
  if (q) { where.push('body LIKE ?'); args.push(`%${q}%`); }
  if (playerId) { where.push('player_id = ?'); args.push(playerId); }
  if (before) { where.push('created_at < ?'); args.push(before); }
  return db.prepare(`SELECT * FROM barkadahan_messages WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`).all(...args, limit);
}
export function countBarkadahanArchive() { return db.prepare('SELECT COUNT(*) AS n FROM barkadahan_messages').get().n; }
export function deleteBarkadahanMessage(id, by) { db.prepare('UPDATE barkadahan_messages SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL').run(Date.now(), by, id); }
// Reactions: { messageId: { emoji: [playerId, …] } } for these messages.
export function getBarkadahanReactions(ids) {
  if (!ids.length) return {};
  const out = {};
  for (const r of db.prepare(`SELECT message_id, player_id, emoji FROM barkadahan_reactions WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at`).all(...ids)) {
    ((out[r.message_id] ||= {})[r.emoji] ||= []).push(r.player_id);
  }
  return out;
}
// Toggles one reaction; true when it's now on.
export function toggleBarkadahanReaction(messageId, playerId, emoji) {
  const had = db.prepare('DELETE FROM barkadahan_reactions WHERE message_id = ? AND player_id = ? AND emoji = ?').run(messageId, playerId, emoji).changes;
  if (!had) db.prepare('INSERT INTO barkadahan_reactions (message_id, player_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(messageId, playerId, emoji, Date.now());
  return !had;
}
// Is this card in a message players can still see? (Its changes are only sent out then.)
// Welcomes and birthdays (2026-11-01, mockup claude.ai/artifact/55vBHqHBfJUwk6dznXuQiY): an
// admin posts one card for the day's birthdays or the new members; everyone greets each person
// on it. A greeting counts as posted while its message is up (an admin deleting the card can
// post it again).
db.exec(`
  CREATE TABLE IF NOT EXISTS barkadahan_greetings (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    ymd         TEXT NOT NULL,
    player_ids  TEXT NOT NULL,
    created_by  TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS barkadahan_greets (
    greeting_id TEXT NOT NULL,
    to_id       TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (greeting_id, to_id, player_id)
  );
`);
// The line a one-tap wish sent with the greet (2026-11-06); null for a plain Greet / Greet all.
if (!db.prepare('PRAGMA table_info(barkadahan_greets)').all().some(c => c.name === 'wish')) db.exec('ALTER TABLE barkadahan_greets ADD COLUMN wish TEXT');
export function addBarkadahanGreeting({ id, kind, ymd, playerIds, createdBy = '' }) {
  db.prepare('INSERT INTO barkadahan_greetings (id, kind, ymd, player_ids, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, kind, ymd, JSON.stringify(playerIds), createdBy, Date.now());
}
export function getBarkadahanGreeting(id) {
  const g = db.prepare('SELECT * FROM barkadahan_greetings WHERE id = ?').get(id);
  return g ? { ...g, playerIds: JSON.parse(g.player_ids || '[]') } : null;
}
// Everyone already on a posted card of this kind (birthdays: only today's).
export function getBarkadahanGreetedIds(kind, ymd = null) {
  const rows = db.prepare(`SELECT g.player_ids FROM barkadahan_greetings g WHERE g.kind = ? ${ymd ? 'AND g.ymd = ?' : ''}
    AND EXISTS (SELECT 1 FROM barkadahan_messages m WHERE m.card = 'hi:' || g.id AND m.deleted_at IS NULL)`).all(...(ymd ? [kind, ymd] : [kind]));
  return new Set(rows.flatMap(r => JSON.parse(r.player_ids || '[]')));
}
export function getBarkadahanGreets(greetingId) {
  return db.prepare('SELECT to_id, player_id, created_at, wish FROM barkadahan_greets WHERE greeting_id = ? ORDER BY created_at').all(greetingId);
}
// A wish: greets them with that line, or swaps the line when they're already greeted.
export function setBarkadahanWish(greetingId, toId, playerId, wish) {
  db.prepare(`INSERT INTO barkadahan_greets (greeting_id, to_id, player_id, created_at, wish) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(greeting_id, to_id, player_id) DO UPDATE SET wish = excluded.wish, created_at = excluded.created_at`).run(greetingId, toId, playerId, Date.now(), wish);
}
// One person (toggles), or several at once (adds only).
export function toggleBarkadahanGreet(greetingId, toId, playerId) {
  const had = db.prepare('DELETE FROM barkadahan_greets WHERE greeting_id = ? AND to_id = ? AND player_id = ?').run(greetingId, toId, playerId).changes;
  if (!had) db.prepare('INSERT INTO barkadahan_greets (greeting_id, to_id, player_id, created_at) VALUES (?, ?, ?, ?)').run(greetingId, toId, playerId, Date.now());
  return !had;
}
export function addBarkadahanGreets(greetingId, toIds, playerId) {
  const st = db.prepare('INSERT OR IGNORE INTO barkadahan_greets (greeting_id, to_id, player_id, created_at) VALUES (?, ?, ?, ?)');
  db.transaction(() => { for (const to of toIds) st.run(greetingId, to, playerId, Date.now()); })();
}
export function barkadahanCardShown(card) {
  return !!db.prepare('SELECT 1 FROM barkadahan_messages WHERE card = ? AND deleted_at IS NULL AND created_at >= ? LIMIT 1').get(card, bkSince());
}
// Who reacted to one message, newest first.
export function getBarkadahanReactionRows(messageId) {
  return db.prepare('SELECT player_id, emoji, created_at FROM barkadahan_reactions WHERE message_id = ? ORDER BY created_at DESC').all(messageId);
}
// Who has read the room since this time (their last read), newest first; players hidden from
// the online list stay hidden here too.
export function getBarkadahanSeenSince(at) {
  return db.prepare('SELECT r.player_id, r.read_at FROM barkadahan_reads r JOIN players p ON p.id = r.player_id WHERE r.read_at >= ? AND COALESCE(p.online_hidden, 0) = 0 ORDER BY r.read_at DESC').all(at);
}
// Has this player ever opened the Barkadahan? (Welcomes wait for it: Paolo, 2026-11-01.)
export function hasOpenedBarkadahan(playerId) {
  return !!db.prepare('SELECT 1 FROM barkadahan_reads WHERE player_id = ?').get(playerId);
}
export function markBarkadahanRead(playerId, at = Date.now()) {
  db.prepare('INSERT INTO barkadahan_reads (player_id, read_at) VALUES (?, ?) ON CONFLICT(player_id) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)').run(playerId, at);
}
// New messages since the player last looked (not their own, not deleted, last 30 days). Never
// opened: only the last day's, so a first look isn't "9+" for the whole month.
export function countBarkadahanUnread(playerId) {
  const r = db.prepare('SELECT read_at FROM barkadahan_reads WHERE player_id = ?').get(playerId);
  const since = r ? Math.max(r.read_at, bkSince()) : Date.now() - 864e5;
  return db.prepare('SELECT COUNT(*) AS n FROM barkadahan_messages WHERE created_at > ? AND player_id != ? AND deleted_at IS NULL').get(since, playerId).n;
}
export function reportBarkadahanMessage({ id, messageId, playerId, reason = '' }) {
  return db.prepare('INSERT OR IGNORE INTO barkadahan_reports (id, message_id, player_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(id, messageId, playerId, reason, Date.now()).changes > 0;
}
export function getBarkadahanReports({ open = true } = {}) {
  return db.prepare(`SELECT r.*, m.body, m.player_id AS author_id, m.created_at AS message_at, m.deleted_at FROM barkadahan_reports r JOIN barkadahan_messages m ON m.id = r.message_id ${open ? 'WHERE r.resolved_at IS NULL' : ''} ORDER BY r.created_at DESC`).all();
}
export function resolveBarkadahanReports(messageId) { db.prepare('UPDATE barkadahan_reports SET resolved_at = ? WHERE message_id = ? AND resolved_at IS NULL').run(Date.now(), messageId); }
export function setPlayerOnlineHidden(id, hidden) { db.prepare('UPDATE players SET online_hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id); }
export function setPlayerLastSeen(id, at = Date.now()) { db.prepare('UPDATE players SET last_seen_at = ? WHERE id = ?').run(at, id); }
export function setBarkadahanMute(id, until) { db.prepare('UPDATE players SET barkadahan_muted_until = ? WHERE id = ?').run(until || null, id); }
// Seen since `since` (ms), for "Earlier today": [{ id, last_seen_at }] of players not hidden.
export function getPlayersSeenSince(since) { return db.prepare('SELECT id, last_seen_at FROM players WHERE last_seen_at >= ? AND online_hidden = 0 ORDER BY last_seen_at DESC').all(since); }

// ── Player cover photos (the app's profile, 2026-10-29) ──
// A player's own cover, kept apart from players so the player lists stay light. No row: the
// profile uses their latest game's photo, else their team colour.
db.exec(`CREATE TABLE IF NOT EXISTS player_covers (
  player_id  TEXT PRIMARY KEY,
  data_url   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`);
export function getPlayerCover(playerId) { return db.prepare('SELECT data_url, updated_at FROM player_covers WHERE player_id = ?').get(playerId); }
// When it was set (the URL's version), without loading the picture.
export function getPlayerCoverAt(playerId) { return db.prepare('SELECT updated_at FROM player_covers WHERE player_id = ?').get(playerId)?.updated_at || 0; }
// Recent uploads (Admin → Players): profile photos (from when they were first recorded) and
// covers, newest first. No image data, just who, what, when and how.
export function getRecentPlayerUploads(limit = 300) {
  const photos = db.prepare(`SELECT id AS player_id, name, team_id, status, photo_updated_at AS at, photo_updated_by AS by, 'photo' AS kind FROM players WHERE photo_updated_at IS NOT NULL AND COALESCE(picture_url, '') <> '' ORDER BY photo_updated_at DESC LIMIT ?`).all(limit);
  const covers = db.prepare(`SELECT c.player_id, p.name, p.team_id, p.status, c.updated_at AS at, 'self' AS by, 'cover' AS kind FROM player_covers c JOIN players p ON p.id = c.player_id ORDER BY c.updated_at DESC LIMIT ?`).all(limit);
  return [...photos, ...covers].sort((a, b) => b.at - a.at).slice(0, limit);
}
export function setPlayerCover(playerId, dataUrl) {
  db.prepare('INSERT INTO player_covers (player_id, data_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(player_id) DO UPDATE SET data_url = excluded.data_url, updated_at = excluded.updated_at').run(playerId, dataUrl, Date.now());
}
export function deletePlayerCover(playerId) { db.prepare('DELETE FROM player_covers WHERE player_id = ?').run(playerId); }

// The sizes from a registration's latest earlier sign-up, to fill in the next one's kit step.
export function lastSignupKit(regId, season) {
  return db.prepare(`SELECT jersey_top, jersey_shorts, pockets FROM season_signups
    WHERE reg_id = ? AND season != ? AND jersey_top != '' ORDER BY CAST(season AS INTEGER) DESC LIMIT 1`).get(regId, String(season)) || null;
}

// ── Season 5 payments (lib/season-signup.js planSchedule / paymentStatus) ─────────
// pay_reminders: the reminder keys already sent ('<due>:<stage>'), JSON.
// charge_tx_ids: the jersey and fee charges posted at confirmation, voided if the spot is released.
for (const [col, def] of [['pay_reminders', "TEXT NOT NULL DEFAULT '[]'"], ['charge_tx_ids', "TEXT NOT NULL DEFAULT '[]'"]]) {
  if (!db.prepare('PRAGMA table_info(season_signups)').all().some(c => c.name === col)) db.exec(`ALTER TABLE season_signups ADD COLUMN ${col} ${def}`);
}
// Confirmation: the clock starts, the plan's dates are locked.
// → false when it was already confirmed (two clicks), so nothing is charged twice.
export function setSignupConfirmation(signupId, { confirmedAt, payDates }) {
  return db.prepare('UPDATE season_signups SET confirmed_at = ?, pay_dates = ? WHERE id = ? AND confirmed_at = 0').run(confirmedAt, JSON.stringify(payDates), signupId).changes > 0;
}
export function setSignupChargeIds(signupId, ids) {
  db.prepare('UPDATE season_signups SET charge_tx_ids = ? WHERE id = ?').run(JSON.stringify(ids), signupId);
}
export function addPayReminderKey(signupId, key) {
  const s = db.prepare('SELECT pay_reminders FROM season_signups WHERE id = ?').get(signupId);
  const keys = parseJsonOr(s?.pay_reminders, []) || [];
  if (!keys.includes(key)) keys.push(key);
  db.prepare('UPDATE season_signups SET pay_reminders = ? WHERE id = ?').run(JSON.stringify(keys), signupId);
}
// After confirmation, only when a sign-up's role changes (member ↔ reserve).
export function setSignupPayDates(signupId, payDates) {
  db.prepare('UPDATE season_signups SET pay_dates = ? WHERE id = ?').run(JSON.stringify(payDates), signupId);
}
export function setPaymentOverdue(signupId, at) {
  db.prepare('UPDATE season_signups SET payment_overdue_at = ? WHERE id = ?').run(at, signupId);
}
// Confirmed sign-ups whose payment clock has started, with who they are.
export function getSignupsOnPlan(season) {
  return db.prepare(`
    SELECT ss.*, r.full_name, r.email, r.player_id FROM season_signups ss JOIN registrations r ON r.id = ss.reg_id
    WHERE ss.season = ? AND ss.status = 'confirmed' AND ss.confirmed_at > 0 AND ss.pay_dates != ''`).all(String(season));
}
// Pesos a player has paid toward a season fee since a day (confirmed payments): what those payments
// put on Season Fee charges (phase 4), plus what they left unapplied, unless that was money never
// meant for a season (Papawis, deposits, marketplace, fines).
// chargeIds: the sign-up's own confirmation charges (charge_tx_ids). The first payment includes
// the jersey, and the allocator pays the jersey's Equipment charge before the fee, so money that
// landed on it counts here too; without it a player who paid in full read as a missed payment.
// untilDay: only payments dated on or before it (the pay-in-full free run counts money paid by
// the due date, whenever an admin confirmed it).
export function paidTowardSeasonSince(playerId, sinceDay, chargeIds = [], untilDay = '9999-12-31') {
  return db.prepare(`
    SELECT COALESCE(SUM(n), 0) AS n FROM (
      SELECT a.amount AS n FROM ledger_allocations a
        JOIN transaction_ledger p ON p.id = a.payment_id
        JOIN transaction_ledger c ON c.id = a.charge_id
        WHERE a.player_id = @player AND p.date >= @since AND p.date <= @until
          AND (c.category = 'Season Fee' OR c.id IN (SELECT value FROM json_each(@ids)))
      UNION ALL
      SELECT p.amount - COALESCE((SELECT SUM(amount) FROM ledger_allocations WHERE payment_id = p.id), 0)
        FROM transaction_ledger p
        WHERE p.player_id = @player AND p.type = 'payment' AND p.status = 'confirmed' AND p.date >= @since AND p.date <= @until
          AND COALESCE(p.category, '') NOT IN ('Papawis', 'Papawis Deposit', 'Marketplace', 'Penalty')
    )`).get({ player: playerId, since: sinceDay, until: untilDay, ids: JSON.stringify((chargeIds || []).map(String)) }).n;
}

// ── SEO tracking (2026-11-11, lib/seo-jobs.js) ───────────────────────────────────────────
// seo_daily: Google Search Console rows, one per day × page × query (query '' = the page's
// total for that day). seo_checks: our own daily check of each tracked page (status, title,
// canonical, noindex, structured data) and Google's URL Inspection verdict. seo_changes:
// every change to what Google reads on a tracked page (admin edits, the weekly note), with
// the date, so the report can say "days since change". seo_runs: one row per job run.
db.exec(`
  CREATE TABLE IF NOT EXISTS seo_daily (
    date TEXT NOT NULL, page TEXT NOT NULL, query TEXT NOT NULL DEFAULT '',
    clicks INTEGER NOT NULL DEFAULT 0, impressions INTEGER NOT NULL DEFAULT 0, position REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (date, page, query)
  );
  CREATE INDEX IF NOT EXISTS idx_seo_daily_query ON seo_daily (query, date);
  -- The same rows for phones in the Philippines only (2026-12-17): what our players see. The
  -- target-search positions read these; clicks and page totals stay on seo_daily (all searches).
  CREATE TABLE IF NOT EXISTS seo_daily_phm (
    date TEXT NOT NULL, page TEXT NOT NULL, query TEXT NOT NULL DEFAULT '',
    clicks INTEGER NOT NULL DEFAULT 0, impressions INTEGER NOT NULL DEFAULT 0, position REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (date, page, query)
  );
  CREATE INDEX IF NOT EXISTS idx_seo_daily_phm_query ON seo_daily_phm (query, date);
  CREATE TABLE IF NOT EXISTS seo_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL,
    ok INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_seo_checks_url ON seo_checks (kind, url, at);
  CREATE TABLE IF NOT EXISTS seo_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, page TEXT NOT NULL, field TEXT NOT NULL,
    before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS seo_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL,
    ok INTEGER NOT NULL DEFAULT 1, summary TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}'
  );
`);
const stmtSeoDailyUpsert = db.prepare(`INSERT INTO seo_daily (date, page, query, clicks, impressions, position) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(date, page, query) DO UPDATE SET clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position`);
export const saveSeoDaily = db.transaction(rows => {
  for (const r of rows) stmtSeoDailyUpsert.run(r.date, r.page, r.query || '', Math.round(r.clicks || 0), Math.round(r.impressions || 0), Number(r.position) || 0);
});
export function getSeoLatestDate() { return db.prepare('SELECT MAX(date) AS d FROM seo_daily').get().d || ''; }
export function getSeoEarliestDate() { return db.prepare('SELECT MIN(date) AS d FROM seo_daily').get().d || ''; }
// seo_daily or seo_daily_phm (phones in the Philippines). Table names are fixed, never input.
export const seoDailyTable = segment => (segment === 'phm' ? 'seo_daily_phm' : 'seo_daily');
const stmtSeoPhmUpsert = db.prepare(`INSERT INTO seo_daily_phm (date, page, query, clicks, impressions, position) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(date, page, query) DO UPDATE SET clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position`);
export const saveSeoDailyPhm = db.transaction(rows => {
  for (const r of rows) stmtSeoPhmUpsert.run(r.date, r.page, r.query || '', Math.round(r.clicks || 0), Math.round(r.impressions || 0), Number(r.position) || 0);
});
export function getSeoPhmLatestDate() { return db.prepare('SELECT MAX(date) AS d FROM seo_daily_phm').get().d || ''; }
// Impression-weighted totals between two dates (inclusive). by: 'query' (rows with a query,
// optionally for one page) or 'page' (the page totals).
export function getSeoTotals({ from, to, by = 'query', page = '', queries = null }) {
  const where = ['date >= ?', 'date <= ?', by === 'page' ? "query = ''" : "query != ''"];
  const args = [from, to];
  if (page) { where.push('page = ?'); args.push(page); }
  if (queries?.length) { where.push(`query IN (${queries.map(() => '?').join(',')})`); args.push(...queries); }
  const key = by === 'page' ? 'page' : 'query';
  return db.prepare(`SELECT ${key} AS k, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
      CASE WHEN SUM(impressions) > 0 THEN SUM(position * impressions) / SUM(impressions) ELSE 0 END AS position,
      MIN(date) AS first_date
    FROM seo_daily WHERE ${where.join(' AND ')} GROUP BY ${key} ORDER BY impressions DESC`).all(...args);
}
// First date each query was ever seen (for "new this week").
export function getSeoFirstSeen(queries) {
  if (!queries.length) return {};
  return Object.fromEntries(db.prepare(`SELECT query, MIN(date) AS d FROM seo_daily WHERE query IN (${queries.map(() => '?').join(',')}) GROUP BY query`).all(...queries).map(r => [r.query, r.d]));
}
// Weekly position for a few queries (for the trend chart): [{ week, query, position, impressions }].
export function getSeoWeekly({ queries, since, segment = 'all' }) {
  if (!queries.length) return [];
  return db.prepare(`SELECT strftime('%Y-%W', date) AS week, MIN(date) AS start, query, SUM(impressions) AS impressions, SUM(clicks) AS clicks,
      CASE WHEN SUM(impressions) > 0 THEN SUM(position * impressions) / SUM(impressions) ELSE 0 END AS position
    FROM ${seoDailyTable(segment)} WHERE date >= ? AND query IN (${queries.map(() => '?').join(',')}) GROUP BY week, query ORDER BY week`).all(since, ...queries);
}
export function addSeoCheck({ kind, url, ok, detail = '', data = {} }) {
  db.prepare('INSERT INTO seo_checks (at, kind, url, ok, detail, data_json) VALUES (?, ?, ?, ?, ?, ?)').run(Date.now(), kind, url, ok ? 1 : 0, String(detail).slice(0, 500), JSON.stringify(data));
}
// The newest check per url for one kind.
export function getLatestSeoChecks(kind) {
  return db.prepare(`SELECT c.* FROM seo_checks c JOIN (SELECT url, MAX(id) AS id FROM seo_checks WHERE kind = ? GROUP BY url) m ON m.id = c.id ORDER BY c.url`).all(kind);
}
export function addSeoChange({ page, field, before = '', after = '', by = '' }) {
  if (String(before) === String(after)) return;
  db.prepare('INSERT INTO seo_changes (at, page, field, before, after, by) VALUES (?, ?, ?, ?, ?, ?)').run(Date.now(), page, field, String(before).slice(0, 4000), String(after).slice(0, 4000), by);
}
export function getSeoChanges({ since = 0, limit = 200 } = {}) {
  return db.prepare('SELECT * FROM seo_changes WHERE at >= ? ORDER BY at DESC LIMIT ?').all(since, limit);
}
export function addSeoRun({ kind, ok = true, summary = '', data = {} }) {
  db.prepare('INSERT INTO seo_runs (at, kind, ok, summary, data_json) VALUES (?, ?, ?, ?, ?)').run(Date.now(), kind, ok ? 1 : 0, String(summary).slice(0, 1000), JSON.stringify(data));
}
export function getSeoRuns({ limit = 60 } = {}) {
  return db.prepare('SELECT * FROM seo_runs ORDER BY at DESC LIMIT ?').all(limit);
}
export function getLastSeoRun(kind) {
  return db.prepare('SELECT * FROM seo_runs WHERE kind = ? ORDER BY at DESC LIMIT 1').get(kind) || null;
}

// ── New faces: welcomes ──────────────────────────────────────────────────────────
// The app's New faces bar (Home): a player taps Welcome on a first-season player's story.
// One welcome per pair per season; the welcomed player gets a bell (server.js).
db.exec(`
  CREATE TABLE IF NOT EXISTS new_face_welcomes (
    season      TEXT NOT NULL,
    player_id   TEXT NOT NULL,
    from_id     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (season, player_id, from_id)
  )
`);
const stmtAddNewFaceWelcome = db.prepare('INSERT OR IGNORE INTO new_face_welcomes (season, player_id, from_id, created_at) VALUES (?, ?, ?, ?)');
// true when it's a new welcome (false: already sent).
export function addNewFaceWelcome(season, playerId, fromId) {
  return stmtAddNewFaceWelcome.run(String(season), playerId, fromId, Date.now()).changes > 0;
}
const stmtNewFaceWelcomesFrom = db.prepare('SELECT player_id FROM new_face_welcomes WHERE season = ? AND from_id = ?');
export function getNewFaceWelcomesFrom(season, fromId) {
  return new Set(stmtNewFaceWelcomesFrom.all(String(season), fromId).map(r => r.player_id));
}
const stmtNewFaceWelcomeCount = db.prepare('SELECT COUNT(*) AS n FROM new_face_welcomes WHERE season = ? AND player_id = ?');
export function countNewFaceWelcomes(season, playerId) {
  return stmtNewFaceWelcomeCount.get(String(season), playerId).n;
}
// Each player's team in their latest season before `season`: the team they played the most
// games for that season (New faces' "New team"). Map player_id → team_id.
const stmtLastTeamGames = db.prepare(`
  SELECT gps.player_id, CAST(g.season AS INTEGER) AS season, gps.team_id, COUNT(*) AS n
  FROM game_player_stats gps JOIN games g ON g.id = gps.game_id
  WHERE CAST(g.season AS INTEGER) < ? AND g.under_review = 0 AND gps.team_id IS NOT NULL AND gps.team_id <> ''
  GROUP BY gps.player_id, CAST(g.season AS INTEGER), gps.team_id
`);
export function getLastTeamsBefore(season) {
  const best = new Map();
  for (const r of stmtLastTeamGames.all(Number(season))) {
    const b = best.get(r.player_id);
    if (!b || r.season > b.season || (r.season === b.season && r.n > b.n)) best.set(r.player_id, r);
  }
  return new Map([...best].map(([pid, r]) => [pid, r.team_id]));
}
