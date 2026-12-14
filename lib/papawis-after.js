// Fixing a Papawis run's roster after close-out (Fable money plan, phase 5), from the run page
// (site and app) instead of one-off scripts:
//   addPlayedPlayer    someone played who wasn't on the list: on the run, charged the run's price
//   removeUncharged    someone on the list didn't play: off the run, their charge voided (reason kept)
//   guestToPlayer      a guest is one of our players: the spot, stats and charge become theirs
//                      (scripts/papawis-guest-to-player.js uses the same core, plus making a player
//                      from a registration, which stays a by-hand job)
// Paid follows the ledger (settlePlayerMoney) for everyone touched. Every refusal writes nothing.
import { randomBytes } from 'crypto';
import {
  db, getPapawisGame, getPapawisSignups, getPapawisSignupById, adminAddPapawisSignup, setPapawisSignupTeam,
  recordTransaction, voidTransaction, settlePlayerMoney, createNotification, getPlayerById, logPapawisActivity,
} from './portal-db.js';

const peso = n => `₱${Number(n || 0).toLocaleString()}`;
const runNotes = (run, guestName = '') => `Papawis — ${run.title || 'Pickup game'} (${run.date})${guestName ? ` — guest: ${guestName}` : ''}`;
const closedRun = runId => {
  const run = getPapawisGame(runId);
  if (!run) return { error: 'No such run.' };
  if (run.status !== 'completed') return { error: 'This is for runs that are closed out. Before that, change the list as usual.' };
  return { run };
};

// The live charge for one slot: the player's own (no "guest:" in the notes) or the one for this
// guest. Several matches (charged twice) → the newest.
export function slotCharge(run, signup) {
  const rows = db.prepare(`SELECT * FROM transaction_ledger WHERE player_id = ? AND reference_no = ? AND type = 'charge' AND status = 'confirmed' ORDER BY created_at DESC`).all(signup.player_id, run.id);
  const guest = String(signup.guest_name || '').toLowerCase();
  return rows.find(r => (guest ? r.notes.toLowerCase().endsWith(`guest: ${guest}`) || r.notes.toLowerCase().endsWith(`(guest: ${guest})`) : !/guest:/i.test(r.notes))) || null;
}

export function addPlayedPlayer({ runId, playerId, actor = '' }) {
  const { run, error } = closedRun(runId);
  if (error) return { error };
  const player = getPlayerById(playerId);
  if (!player) return { error: 'Pick a player.' };
  const price = Number(run.price_per_player) || 0;
  if (!(price > 0)) return { error: 'The run has no price to charge.' };
  const id = randomBytes(6).toString('hex');
  let out;
  db.transaction(() => {
    const added = adminAddPapawisSignup({ id, gameId: run.id, playerId, status: 'confirmed' });
    if (added.error) { out = { error: `${player.name.split(',').reverse().join(' ').trim()} is already on this run.` }; return; }
    const notes = runNotes(run);
    recordTransaction({ id: randomBytes(6).toString('hex'), player_id: playerId, amount: price, type: 'charge', payment_method: '', date: run.date, status: 'confirmed', notes, reference_no: run.id, season: '', category: 'Papawis' });
    createNotification({ playerId, type: 'ledger_charge', title: `You were charged ${peso(price)}`, body: notes, link: '/settle-balance' });
    logPapawisActivity({ gameId: run.id, eventType: 'joined', playerId, playerName: player.name, notes: `added after close-out by ${actor || 'an admin'}, charged ${peso(price)}` });
    out = { ok: true, signupId: id, charged: price };
  })();
  if (out.ok) settlePlayerMoney(playerId);
  return out;
}

export function removeUncharged({ runId, signupId, reason = '', actor = '' }) {
  const { run, error } = closedRun(runId);
  if (error) return { error };
  const s = getPapawisSignupById(signupId);
  if (!s || s.game_id !== run.id || s.status !== 'confirmed') return { error: 'They’re not on this run any more. Refresh the page.' };
  reason = String(reason || '').trim().slice(0, 300);
  if (!reason) return { error: 'Say why they’re coming off. It’s kept with the voided charge.' };
  const charge = slotCharge(run, s);
  const who = s.guest_name || getPlayerById(s.player_id)?.name || '';
  db.transaction(() => {
    if (charge) voidTransaction(charge.id, { reason: `Off the run after close-out: ${reason}`, by: actor });
    db.prepare(`UPDATE papawis_signups SET status = 'cancelled', cancelled_at = ?, paid_at = NULL, paid_tx_id = '' WHERE id = ?`).run(Date.now(), s.id);
    logPapawisActivity({ gameId: run.id, eventType: 'cancelled', playerId: s.player_id, playerName: who, notes: `removed after close-out by ${actor || 'an admin'}${charge ? `, ${peso(charge.amount)} charge voided` : ''}: ${reason}` });
  })();
  settlePlayerMoney(s.player_id);
  if (charge) createNotification({ playerId: s.player_id, type: 'ledger_charge_removed', title: `${peso(charge.amount)} taken off your balance`, body: `${run.title || 'Papawis'} (${run.date})${s.guest_name ? `, for ${s.guest_name}` : ''}: ${reason}`, link: '/settle-balance' });
  return { ok: true, voided: charge ? Number(charge.amount) : 0 };
}

// ── Guest → player ────────────────────────────────────────────────────────────────
const scoreId = runId => `pw_${runId}`;
const LINE_COLS = 'game_n, side, pts, reb, ast, stl, blk, turnover, pf, fg2m, fg2m_miss, fg3m, fg3m_miss, ftm, ft_miss';
export const guestLines = (runId, key) => db.prepare(`SELECT ${LINE_COLS} FROM papawis_stat_lines WHERE run_id = ? AND player_key = ? ORDER BY game_n`).all(runId, key);
// Plays name people by id inside the JSON payload; match the quoted id so nothing else is touched.
export const guestPlays = (runId, key) => db.prepare(`SELECT COUNT(*) AS n FROM score_events WHERE game_id = ? AND payload_json LIKE ?`).get(scoreId(runId), `%"${key}"%`).n;

// Every guest on a run: on the list under a sponsor (key 'g<signupId>'), or added by the scorer at
// the court with no sponsor (key 'x…', sides a = Light, b = Dark).
export function runGuests(runId) {
  const listed = getPapawisSignups(runId).filter(s => s.guest_name && s.status === 'confirmed').map(s => ({
    kind: 'listed', key: `g${s.id}`, name: s.guest_name, signup: s, sponsorId: s.player_id, sponsorName: s.player_name, side: s.team,
  }));
  const court = new Map();
  for (const r of db.prepare(`SELECT payload_json FROM score_events WHERE game_id = ? AND payload_json LIKE '%"guests"%'`).all(scoreId(runId))) {
    let e; try { e = JSON.parse(r.payload_json); } catch { continue; }
    for (const x of Array.isArray(e.guests) ? e.guests : []) {
      if (!x || !/^x/.test(String(x.id))) continue;
      const side = (e.sides?.a || []).includes(x.id) ? 'light' : (e.sides?.b || []).includes(x.id) ? 'dark' : '';
      const had = court.get(x.id);
      court.set(x.id, { kind: 'court', key: x.id, name: x.name, signup: null, sponsorId: null, sponsorName: null, side: had?.side || side });
    }
  }
  for (const l of db.prepare(`SELECT DISTINCT player_key, guest_name, side FROM papawis_stat_lines WHERE run_id = ? AND player_key LIKE 'x%'`).all(runId)) {
    if (!court.has(l.player_key)) court.set(l.player_key, { kind: 'court', key: l.player_key, name: l.guest_name, signup: null, sponsorId: null, sponsorName: null, side: l.side });
  }
  return [...listed, ...court.values()];
}

// What would happen, or why it can't. needStats: the script insists the guest has stats or plays
// (that's how it finds them); the run page lets a listed guest with no stats through too.
export function checkGuestToPlayer({ run, guest, playerId, charge = true, needStats = false }) {
  const signups = getPapawisSignups(run.id);
  if (signups.some(s => s.player_id === playerId && !s.guest_name && s.status !== 'cancelled')) return { error: 'That player already has their own spot on this run.' };
  const lines = guestLines(run.id, guest.key), plays = guestPlays(run.id, guest.key);
  if (needStats && !lines.length && !plays) return { error: `The guest (${guest.key}) has no stat lines or plays on the run.` };
  if (guest.kind === 'court' && !lines.length && !plays) return { error: 'That guest has nothing on the run to move.' };
  if (guestLines(run.id, playerId).length || guestPlays(run.id, playerId)) return { error: 'That player already has stats on this run.' };
  const price = Number(run.price_per_player) || 0;
  const closed = run.status === 'completed';
  let sponsorCharge = null;
  if (charge && closed) {
    if (guest.kind === 'listed') sponsorCharge = slotCharge(run, guest.signup);
    if (!sponsorCharge && !(price > 0)) return { error: 'Nothing to move and the run has no price.' };
    if (db.prepare(`SELECT COUNT(*) AS n FROM transaction_ledger WHERE player_id = ? AND reference_no = ? AND type = 'charge' AND status = 'confirmed'`).get(playerId, run.id).n) return { error: 'That player is already charged for this run.' };
  }
  return { ok: true, lines, plays, sponsorCharge, price, closed };
}

// The writes, inside the caller's transaction: the spot, the stats, and (charge) the charge. Paid
// is settled by the caller after the transaction (settlePlayerMoney for the player and sponsor).
export function applyGuestToPlayer({ run, guest, playerId, charge = true, check, actor = '' }) {
  let signupId = guest.signup?.id || randomBytes(6).toString('hex');
  // 1. The player's own spot on the run.
  if (guest.kind === 'listed') {
    const conv = db.prepare(`UPDATE papawis_signups SET player_id = ?, guest_name = '' WHERE id = ? AND game_id = ?`).run(playerId, signupId, run.id).changes;
    if (conv !== 1) throw new Error('could not convert the guest signup');
  } else {
    const added = adminAddPapawisSignup({ id: signupId, gameId: run.id, playerId, status: 'confirmed' });
    if (added.error) throw new Error(`add: ${added.error}`);
    if (guest.side === 'light' || guest.side === 'dark') {
      const t = setPapawisSignupTeam(signupId, guest.side);
      if (t.error) throw new Error(`team: ${t.error}`);
    }
  }
  // 2. The guest's stats are the player's.
  const lines = db.prepare(`UPDATE papawis_stat_lines SET player_key = ?, player_id = ?, guest_name = NULL WHERE run_id = ? AND player_key = ?`).run(playerId, playerId, run.id, guest.key).changes;
  const plays = db.prepare(`UPDATE score_events SET payload_json = replace(payload_json, ?, ?) WHERE game_id = ? AND payload_json LIKE ?`).run(`"${guest.key}"`, `"${playerId}"`, scoreId(run.id), `%"${guest.key}"%`).changes;
  db.prepare(`UPDATE papawis_scored SET potd_key = ? WHERE run_id = ? AND potd_key = ?`).run(playerId, run.id, guest.key);
  if (guestLines(run.id, guest.key).length || guestPlays(run.id, guest.key)) throw new Error('stats did not all move');
  // 3. The player pays for the spot: the sponsor's charge moves (void and charge anew, so both
  // balances stay right; money the sponsor paid stays with them as credit), or a new charge.
  let charged = 0;
  if (charge && check.closed) {
    charged = check.sponsorCharge ? Number(check.sponsorCharge.amount) : check.price;
    if (check.sponsorCharge && !voidTransaction(check.sponsorCharge.id, { reason: `Guest ${guest.name} is a player: the charge moved to them`, by: actor })) throw new Error('could not void the sponsor charge');
    const notes = runNotes(run);
    recordTransaction({ id: randomBytes(6).toString('hex'), player_id: playerId, amount: charged, type: 'charge', payment_method: '', date: run.date, status: 'confirmed', notes, reference_no: run.id, season: '', category: 'Papawis' });
    createNotification({ playerId, type: 'ledger_charge', title: `You were charged ${peso(charged)}`, body: notes, link: '/settle-balance' });
    db.prepare(`UPDATE papawis_signups SET paid_at = NULL, paid_tx_id = '' WHERE id = ?`).run(signupId);
  }
  logPapawisActivity({ gameId: run.id, eventType: 'joined', playerId, playerName: getPlayerById(playerId)?.name || '', notes: `was guest ${guest.name}${guest.sponsorName ? ` (of ${guest.sponsorName})` : ''}, changed by ${actor || 'an admin'}` });
  return { signupId, lines, plays, charged };
}

// The run page's "This guest is a player": one call, all or nothing.
export function guestToPlayer({ runId, guestKey, playerId, charge = true, actor = '' }) {
  const run = getPapawisGame(runId);
  if (!run) return { error: 'No such run.' };
  if (!getPlayerById(playerId)) return { error: 'Pick a player.' };
  const guest = runGuests(run.id).find(g => g.key === guestKey);
  if (!guest) return { error: 'That guest isn’t on the run any more. Refresh the page.' };
  const check = checkGuestToPlayer({ run, guest, playerId, charge });
  if (check.error) return check;
  let out;
  db.transaction(() => { out = applyGuestToPlayer({ run, guest, playerId, charge, check, actor }); })();
  settlePlayerMoney(playerId);
  if (guest.sponsorId) settlePlayerMoney(guest.sponsorId);
  return { ok: true, ...out, guest: guest.name };
}
