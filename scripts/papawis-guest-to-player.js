// A Papawis guest turns out to be (or has since registered as) one of our players: give the
// player the guest's spot and stats (Paolo, 2026-12-13: Mitsubishi → AJ Loyd NARCISO, Ken →
// Ken DE GUZMAN). Works for both kinds of guest:
//   - a guest on the list under a sponsor (signup with guest_name; stats keyed 'g<signupId>')
//   - a guest the scorer added at the court, no sponsor (id 'x…' in the setup play)
// This:
//   1. makes the player from their approved registration if they have none yet (approved with
//      "Don't link a player"; the old Create player steps, no approval email)
//   2. puts the player on the run as their own confirmed signup, on the guest's side: a sponsor's
//      guest slot becomes the player's (same side, attendance); a court guest gets a new signup
//   3. moves the guest's stat lines, scorer plays and Player of the Day pick to the player, so
//      finishing the run again keeps them there
//   4. with --charge, the player pays for the spot: a sponsor's charge for the guest moves to the
//      player (if the sponsor had paid, that money stays on their account as credit); with no
//      sponsor charge, the player is charged the run's price. Usual bell notice. A run not closed
//      out yet needs nothing: its close-out charges the player.
// It stops, writing nothing, if anything is unclear (no such run, two guests or two players
// that match, the player already on the run or with stats on it).
//
//   node scripts/papawis-guest-to-player.js --run 2026-12-12 --guest "Ken" --player "DE GUZMAN, Ken" --charge
//   ...same with --apply   backs up the database, then applies it
//   --run     run id, or a date (YYYY-MM-DD) with one run on it
//   --guest   the guest's name as it was entered (case doesn't matter)
//   --player  a player id, a registration/account id, or "SURNAME, First" (spaces in the
//             surname don't matter: DE GUZMAN = DEGUZMAN)
//   --charge  the player pays for the spot (step 4)
import { randomBytes, randomUUID } from 'crypto';
import {
  db, getPapawisGame, getPapawisSignups, adminAddPapawisSignup, setPapawisSignupTeam,
  getRegistration, createPlayer, relinkRegistrationPlayer, mergeRegistrationIntoPlayer,
  recordTransaction, voidTransaction, settlePapawisSlots, createNotification, getPlayerPapawisBalance,
} from '../lib/portal-db.js';

const arg = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? String(process.argv[i + 1] || '').trim() : ''; };
const apply = process.argv.includes('--apply');
const CHARGE = process.argv.includes('--charge');
const stop = msg => { console.log(`STOP: ${msg} Nothing written.`); process.exit(1); };
const RUN_ARG = arg('run'), GUEST = arg('guest'), WHO = arg('player');
if (!RUN_ARG || !GUEST || !WHO) stop('Give --run, --guest and --player.');

// The run.
let run = getPapawisGame(RUN_ARG);
if (!run && /^\d{4}-\d{2}-\d{2}$/.test(RUN_ARG)) {
  const runs = db.prepare(`SELECT id FROM papawis_games WHERE date = ?`).all(RUN_ARG);
  if (runs.length !== 1) { console.table(runs.map(r => getPapawisGame(r.id)).map(r => ({ id: r.id, title: r.title, status: r.status }))); stop(`${runs.length} runs on ${RUN_ARG}; pass the run id.`); }
  run = getPapawisGame(runs[0].id);
}
if (!run) stop(`No run "${RUN_ARG}".`);
const RUN = run.id, SCORE_ID = `pw_${RUN}`;

// The player: an id (player, registration or account), or "SURNAME, First".
const player = id => (id ? db.prepare(`SELECT id, name FROM players WHERE id = ?`).get(id) : null);
const nz = s => String(s || '').toUpperCase().replace(/\s+/g, '');
const [SUR, FIRST = ''] = WHO.includes(',') ? WHO.split(',').map(nz) : ['', ''];
const fits = name => { const [l, f = ''] = String(name || '').split(',').map(nz); return l === SUR && f.includes(FIRST); };
const bySurname = (table, col) => db.prepare(`SELECT * FROM ${table} WHERE REPLACE(UPPER(${col}), ' ', '') LIKE ?`).all(`${SUR},%`).filter(r => fits(r[col]));
let target = player(WHO), createFrom = null;
if (!target && SUR) {
  const ps = bySurname('players', 'name').map(p => ({ id: p.id, name: p.name }));
  if (ps.length > 1) { console.table(ps); stop(`${ps.length} players match "${WHO}"; pass the player id.`); }
  target = ps[0] || null;
}
if (!target) {
  const regs = (SUR ? bySurname('registrations', 'full_name') : db.prepare(`SELECT * FROM registrations WHERE id = ? OR user_id = ?`).all(WHO, WHO))
    .map(r => ({ id: r.id, full_name: r.full_name, status: r.status, player_id: r.player_id }));
  const approved = regs.filter(r => r.status === 'approved');
  const pick = approved.length === 1 ? approved[0] : null;
  if (!pick) {
    console.log('Registrations:'); console.table(regs);
    const near = db.prepare(`SELECT id, name FROM players WHERE REPLACE(UPPER(name), ' ', '') LIKE ?`).all(`%${SUR || nz(WHO)}%`);
    if (near.length) { console.log('Players with a similar name:'); console.table(near); }
    stop(regs.length ? `No single approved registration for "${WHO}" (approve it first, or pass an id).` : `No player or registration matches "${WHO}".`);
  }
  target = player(pick.player_id);
  if (!target) {
    const sur = nz(pick.full_name.split(',')[0]);
    const others = db.prepare(`SELECT id, name FROM players WHERE REPLACE(UPPER(name), ' ', '') LIKE ?`).all(`${sur},%`);
    if (others.length) { console.table(others); stop(`A ${sur} player exists but isn't linked to registration ${pick.id}; link it by hand first.`); }
    createFrom = getRegistration(pick.id);
    target = { id: randomUUID(), name: pick.full_name };
  }
}

// The guest: on the list under a sponsor, or added at the court.
const signups = getPapawisSignups(RUN);
if (signups.some(s => s.player_id === target.id && !s.guest_name && s.status !== 'cancelled')) stop(`${target.name} already has their own signup on the run (already applied?).`);
const g = GUEST.trim().toLowerCase();
const nameIs = n => String(n || '').trim().toLowerCase() === g;
const nameHas = n => String(n || '').toLowerCase().includes(g);
const pickOne = (list, nameOf) => { const exact = list.filter(x => nameIs(nameOf(x))); return exact.length ? exact : list.filter(x => nameHas(nameOf(x))); };
const listed = pickOne(signups.filter(s => s.guest_name && s.status === 'confirmed'), s => s.guest_name);
// Court guests: declared in the setup plays ({ id: 'x…', name }), sides a = Light, b = Dark.
const court = new Map();
for (const r of db.prepare(`SELECT payload_json FROM score_events WHERE game_id = ? AND payload_json LIKE '%"guests"%'`).all(SCORE_ID)) {
  let e; try { e = JSON.parse(r.payload_json); } catch { continue; }
  for (const x of Array.isArray(e.guests) ? e.guests : []) {
    if (!x || !/^x/.test(String(x.id))) continue;
    const side = (e.sides?.a || []).includes(x.id) ? 'light' : (e.sides?.b || []).includes(x.id) ? 'dark' : '';
    const had = court.get(x.id);
    court.set(x.id, { key: x.id, name: x.name, side: had?.side || side });
  }
}
for (const l of db.prepare(`SELECT DISTINCT player_key, guest_name, side FROM papawis_stat_lines WHERE run_id = ? AND player_key LIKE 'x%'`).all(RUN)) {
  if (!court.has(l.player_key)) court.set(l.player_key, { key: l.player_key, name: l.guest_name, side: l.side });
}
const atCourt = pickOne([...court.values()], c => c.name);
if (listed.length + atCourt.length !== 1) {
  console.log('Guests on the list:'); console.table(signups.filter(s => s.guest_name).map(s => ({ id: s.id, guest: s.guest_name, sponsor: s.player_name, status: s.status })));
  console.log('Guests added at the court:'); console.table([...court.values()]);
  stop(`Expected one guest named "${GUEST}", found ${listed.length} on the list and ${atCourt.length} added at the court.`);
}
const guest = listed.length
  ? { kind: 'listed', key: `g${listed[0].id}`, name: listed[0].guest_name, signup: listed[0], sponsorId: listed[0].player_id, sponsorName: listed[0].player_name, side: listed[0].team }
  : { kind: 'court', key: atCourt[0].key, name: atCourt[0].name, signup: null, sponsorId: null, sponsorName: null, side: atCourt[0].side };

const LINE_COLS = 'game_n, side, pts, reb, ast, stl, blk, turnover, pf, fg2m, fg2m_miss, fg3m, fg3m_miss, ftm, ft_miss';
const lines = key => db.prepare(`SELECT ${LINE_COLS} FROM papawis_stat_lines WHERE run_id = ? AND player_key = ? ORDER BY game_n`).all(RUN, key);
// Plays name people by id inside the JSON payload; match the quoted id so nothing else is touched.
const plays = key => db.prepare(`SELECT COUNT(*) AS n FROM score_events WHERE game_id = ? AND payload_json LIKE ?`).get(SCORE_ID, `%"${key}"%`).n;
const scored = db.prepare(`SELECT potd_key FROM papawis_scored WHERE run_id = ?`).get(RUN);
const guestLines = lines(guest.key);
if (!guestLines.length && !plays(guest.key)) stop(`The guest (${guest.key}) has no stat lines or plays on the run.`);
if (lines(target.id).length || plays(target.id)) stop(`${target.name} already has stats or plays on the run.`);

// Step 4's plan.
const price = Number(run.price_per_player) || 0;
const closed = run.status === 'completed';
let sponsorCharge = null;
if (CHARGE && closed) {
  if (guest.kind === 'listed') {
    const rows = db.prepare(`SELECT * FROM transaction_ledger WHERE player_id = ? AND reference_no = ? AND type = 'charge' AND notes LIKE ?`).all(guest.sponsorId, RUN, '%guest:%');
    const mine = rows.filter(r => r.notes.toLowerCase().endsWith(`guest: ${guest.name.toLowerCase()}`));
    if (mine.length > 1) { console.table(mine); stop('More than one charge for this guest on the sponsor; sort it out by hand.'); }
    sponsorCharge = mine[0] || null;
  }
  if (!sponsorCharge && !(price > 0)) stop('Nothing to move and the run has no price.');
  if (db.prepare(`SELECT COUNT(*) AS n FROM transaction_ledger WHERE player_id = ? AND reference_no = ? AND type = 'charge'`).get(target.id, RUN).n) stop(`${target.name} is already charged for the run.`);
}
const chargeNotes = `Papawis — ${run.title || 'Pickup game'} (${run.date})`;

console.log(`Mode: ${apply ? 'APPLY' : 'DRY RUN (pass --apply to write)'}`);
console.log(`Run: ${RUN} ${run.title || 'Papawis'} ${run.date} (${run.status}, ₱${price} a player)`);
console.log(createFrom ? `1. Create player ${target.id} for ${target.name} from approved registration ${createFrom.id} and link it` : `1. Player: ${target.id} ("${target.name}")`);
console.log(guest.kind === 'listed'
  ? `2. Guest "${guest.name}" (sponsor ${guest.sponsorName}) becomes ${target.name}'s own signup, no sponsor (side "${guest.side || '-'}", attendance "${guest.signup.attendance || 'played'}")`
  : `2. Guest "${guest.name}" was added at the court (no sponsor): add ${target.name} as confirmed, side "${guest.side || '-'}"`);
console.log(`3. Move ${guestLines.length} stat lines and ${plays(guest.key)} scorer plays${scored?.potd_key === guest.key ? ' and the Player of the Day pick' : ''}:`);
if (guestLines.length) console.table(guestLines);
if (CHARGE) console.log(!closed
  ? `4. Run not closed out yet: nothing to charge now; its close-out will charge ${target.name}`
  : sponsorCharge
    ? `4. Move ${guest.sponsorName}'s charge ₱${sponsorCharge.amount} ("${sponsorCharge.notes}") to ${target.name}${guest.signup.paid_at ? ` (${guest.sponsorName} had paid for the slot: that stays on their account as credit)` : ''}. ${target.name}'s Papawis balance now ₱${getPlayerPapawisBalance(target.id)}`
    : `4. Charge ${target.name} ₱${price}: "${chargeNotes}" (Papawis balance now ₱${getPlayerPapawisBalance(target.id)})`);
else if (closed) console.log(`4. (no --charge) nobody new is charged`);
if (!apply) { console.log('\nNothing written. Run again with --apply.'); process.exit(0); }

const backup = `${db.name}.before-guest-to-player-${RUN}-${Date.now()}`;
await db.backup(backup);
console.log(`Backup: ${backup}`);

let signupId = guest.signup?.id || randomBytes(6).toString('hex');
db.transaction(() => {
  // 1. The player (the /admin/users/:id/create steps, no email).
  if (createFrom) {
    const [last_name, first_name = ''] = createFrom.full_name.split(',').map(x => x.trim());
    let positions = []; try { positions = JSON.parse(createFrom.positions || '[]'); } catch {}
    createPlayer({ id: target.id, first_name, last_name, birthday: createFrom.birthday || '', positions, number: createFrom.jersey_pref || '' });
    relinkRegistrationPlayer(createFrom.id, target.id);
    mergeRegistrationIntoPlayer(target.id, createFrom);
    if (!player(target.id)) throw new Error('player was not created');
  }
  // 2. The player's own spot on the run.
  if (guest.kind === 'listed') {
    const conv = db.prepare(`UPDATE papawis_signups SET player_id = ?, guest_name = '' WHERE id = ? AND game_id = ?`).run(target.id, signupId, RUN).changes;
    if (conv !== 1) throw new Error('could not convert the guest signup');
  } else {
    const added = adminAddPapawisSignup({ id: signupId, gameId: RUN, playerId: target.id, status: 'confirmed' });
    if (added.error) throw new Error(`add: ${added.error}`);
    if (added.id) signupId = added.id;
    if (guest.side === 'light' || guest.side === 'dark') {
      const t = setPapawisSignupTeam(signupId, guest.side);
      if (t.error) throw new Error(`team: ${t.error}`);
    }
  }
  // 3. The guest's stats are the player's.
  const n = db.prepare(`UPDATE papawis_stat_lines SET player_key = ?, player_id = ?, guest_name = NULL WHERE run_id = ? AND player_key = ?`).run(target.id, target.id, RUN, guest.key).changes;
  const p = db.prepare(`UPDATE score_events SET payload_json = replace(payload_json, ?, ?) WHERE game_id = ? AND payload_json LIKE ?`).run(`"${guest.key}"`, `"${target.id}"`, SCORE_ID, `%"${guest.key}"%`).changes;
  db.prepare(`UPDATE papawis_scored SET potd_key = ? WHERE run_id = ? AND potd_key = ?`).run(target.id, RUN, guest.key);
  if (lines(guest.key).length || plays(guest.key)) throw new Error('stats did not all move');
  console.log(`Moved ${n} stat lines and ${p} plays.`);
  // 4. The player pays for the spot.
  if (CHARGE && closed) {
    let amount = price;
    // Moving a charge = void the sponsor's and charge the player anew. An UPDATE of player_id
    // left both players' cached balances (player_financials) wrong.
    if (sponsorCharge) {
      amount = Number(sponsorCharge.amount);
      if (!voidTransaction(sponsorCharge.id)) throw new Error('could not void the sponsor charge');
    }
    recordTransaction({
      id: randomBytes(6).toString('hex'), player_id: target.id, amount, type: 'charge',
      payment_method: '', date: run.date, status: 'confirmed', notes: chargeNotes,
      reference_no: RUN, season: '', category: 'Papawis',
    });
    createNotification({ playerId: target.id, type: 'ledger_charge', title: `You were charged ₱${amount.toLocaleString()}`, body: chargeNotes, link: '/settle-balance' });
    // Paid follows the ledger (settlePapawisSlots) for both of them.
    db.prepare(`UPDATE papawis_signups SET paid_at = NULL, paid_tx_id = '' WHERE id = ?`).run(signupId);
    settlePapawisSlots(target.id);
    if (guest.sponsorId) settlePapawisSlots(guest.sponsorId);
    console.log(`Charged ${target.name} ₱${amount}${sponsorCharge ? ` (moved from ${guest.sponsorName})` : ''}.`);
  }
})();

console.log('\nDone. After:');
console.table(getPapawisSignups(RUN).filter(s => s.id === signupId || s.player_id === target.id).map(s => ({ name: s.player_name, guest: s.guest_name, status: s.status, team: s.team, attendance: s.attendance, paid: !!s.paid_at })));
console.log(`${target.name}: ${lines(target.id).length} lines, ${plays(target.id)} plays, Papawis balance ₱${getPlayerPapawisBalance(target.id)}`);
if (sponsorCharge) console.log(`${guest.sponsorName}: Papawis balance ₱${getPlayerPapawisBalance(guest.sponsorId)}`);
process.exit(0);
