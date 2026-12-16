// "Can you play?" for league games (2026-12-16, mockup https://claude.ai/artifact/4ajEfhoExv193kg7AJQZJb,
// boards 2 · Can you play? and 2 · Who's playing). Each player on a team answers In, Maybe or
// Out for each of their team's scheduled games; Out takes a reason and an optional note.
// Seen by the player's own team only (the app's My Team and Who's playing, the site's /my-team).
// Never fed to picks or the AI writers.
//
// Storage only. server.js builds the screens (availabilityFor), the routes, the reminders
// (runAvailabilityReminders) and the heads' Nudge.
import { db } from './portal-db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS game_availability (
    game_id TEXT NOT NULL, player_id TEXT NOT NULL, team_id TEXT NOT NULL,
    answer TEXT NOT NULL CHECK (answer IN ('in', 'maybe', 'out')),
    reason TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id)
  );
  CREATE INDEX IF NOT EXISTS idx_game_availability_team ON game_availability (game_id, team_id);
  -- What was sent about a game, so nothing goes twice: kind 'ask' (3 days out, no answer yet),
  -- 'maybe' (the evening before, still a Maybe), 'nudge' (a head's Nudge, once a day).
  CREATE TABLE IF NOT EXISTS game_availability_sent (
    game_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, sent_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, player_id, kind)
  );
  -- A head's Nudge for one team and game: once a day.
  CREATE TABLE IF NOT EXISTS game_availability_nudges (
    game_id TEXT NOT NULL, team_id TEXT NOT NULL, by_player_id TEXT NOT NULL, sent_at INTEGER NOT NULL
  );
`);

export const AVAILABILITY_ANSWERS = ['in', 'maybe', 'out'];
export const OUT_REASONS = ['Injured', 'Work', 'Travel', 'Family', 'Other'];
export const NUDGE_EVERY_MS = 24 * 3600e3;

const stmtSet = db.prepare(`
  INSERT INTO game_availability (game_id, player_id, team_id, answer, reason, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (game_id, player_id) DO UPDATE SET team_id = excluded.team_id, answer = excluded.answer, reason = excluded.reason, note = excluded.note, updated_at = excluded.updated_at
`);
// answer: 'in' | 'maybe' | 'out'; reason and note only count for Out.
export function setAvailability({ gameId, playerId, teamId, answer, reason = '', note = '' }) {
  if (!AVAILABILITY_ANSWERS.includes(answer)) throw new Error('bad answer');
  const out = answer === 'out';
  const r = out && OUT_REASONS.includes(reason) ? reason : '';
  const n = out ? String(note || '').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  stmtSet.run(String(gameId), String(playerId), String(teamId), answer, r, n, Date.now());
}

const stmtForGame = db.prepare(`SELECT player_id, answer, reason, note, updated_at FROM game_availability WHERE game_id = ? AND team_id = ?`);
// One team's answers for one game: { [playerId]: { answer, reason, note, updatedAt } }.
export function getTeamAvailability(gameId, teamId) {
  return Object.fromEntries(stmtForGame.all(String(gameId), String(teamId)).map(r => [r.player_id, { answer: r.answer, reason: r.reason, note: r.note, updatedAt: r.updated_at }]));
}

// A player's answers for several games: { [gameId]: answer }.
export function getMyAvailability(playerId, gameIds) {
  if (!gameIds.length) return {};
  const rows = db.prepare(`SELECT game_id, answer FROM game_availability WHERE player_id = ? AND game_id IN (${gameIds.map(() => '?').join(',')})`).all(String(playerId), ...gameIds.map(String));
  return Object.fromEntries(rows.map(r => [r.game_id, r.answer]));
}

const stmtWasSent = db.prepare(`SELECT 1 FROM game_availability_sent WHERE game_id = ? AND player_id = ? AND kind = ?`);
const stmtMarkSent = db.prepare(`INSERT OR REPLACE INTO game_availability_sent (game_id, player_id, kind, sent_at) VALUES (?, ?, ?, ?)`);
export const availabilitySent = (gameId, playerId, kind) => !!stmtWasSent.get(String(gameId), String(playerId), kind);
export const markAvailabilitySent = (gameId, playerId, kind) => stmtMarkSent.run(String(gameId), String(playerId), kind, Date.now());

const stmtLastNudge = db.prepare(`SELECT MAX(sent_at) AS at FROM game_availability_nudges WHERE game_id = ? AND team_id = ?`);
const stmtAddNudge = db.prepare(`INSERT INTO game_availability_nudges (game_id, team_id, by_player_id, sent_at) VALUES (?, ?, ?, ?)`);
// When this team's last Nudge for the game went out (0 = never).
export const lastNudgeAt = (gameId, teamId) => stmtLastNudge.get(String(gameId), String(teamId))?.at || 0;
export const recordNudge = (gameId, teamId, byPlayerId) => stmtAddNudge.run(String(gameId), String(teamId), String(byPlayerId), Date.now());
