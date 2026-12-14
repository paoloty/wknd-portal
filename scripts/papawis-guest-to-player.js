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
// Steps 2 to 4 are lib/papawis-after.js (the run page's "This guest is a player" uses the same);
// step 1 is only here.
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
import { randomUUID } from 'crypto';
import {
  db, getPapawisGame, getPapawisSignups,
  getRegistration, createPlayer, relinkRegistrationPlayer, mergeRegistrationIntoPlayer,
  settlePlayerMoney, getPlayerPapawisBalance,
} from '../lib/portal-db.js';
import { runGuests, checkGuestToPlayer, applyGuestToPlayer, guestLines, guestPlays } from '../lib/papawis-after.js';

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
const RUN = run.id;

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
const all = runGuests(RUN);
const listed = pickOne(all.filter(x => x.kind === 'listed'), x => x.name);
const atCourt = pickOne(all.filter(x => x.kind === 'court'), x => x.name);
if (listed.length + atCourt.length !== 1) {
  console.log('Guests on the list:'); console.table(signups.filter(s => s.guest_name).map(s => ({ id: s.id, guest: s.guest_name, sponsor: s.player_name, status: s.status })));
  console.log('Guests added at the court:'); console.table(all.filter(x => x.kind === 'court').map(x => ({ key: x.key, name: x.name, side: x.side })));
  stop(`Expected one guest named "${GUEST}", found ${listed.length} on the list and ${atCourt.length} added at the court.`);
}
const guest = listed[0] || atCourt[0];
const lines = key => guestLines(RUN, key);
const plays = key => guestPlays(RUN, key);
const scored = db.prepare(`SELECT potd_key FROM papawis_scored WHERE run_id = ?`).get(RUN);
const guestLinesNow = lines(guest.key);
// Step 4's plan, and every refusal (lib/papawis-after.js).
const check = checkGuestToPlayer({ run, guest, playerId: target.id, charge: CHARGE, needStats: true });
if (check.error) stop(check.error);
const { price, closed, sponsorCharge } = check;

console.log(`Mode: ${apply ? 'APPLY' : 'DRY RUN (pass --apply to write)'}`);
console.log(`Run: ${RUN} ${run.title || 'Papawis'} ${run.date} (${run.status}, ₱${price} a player)`);
console.log(createFrom ? `1. Create player ${target.id} for ${target.name} from approved registration ${createFrom.id} and link it` : `1. Player: ${target.id} ("${target.name}")`);
console.log(guest.kind === 'listed'
  ? `2. Guest "${guest.name}" (sponsor ${guest.sponsorName}) becomes ${target.name}'s own signup, no sponsor (side "${guest.side || '-'}", attendance "${guest.signup.attendance || 'played'}")`
  : `2. Guest "${guest.name}" was added at the court (no sponsor): add ${target.name} as confirmed, side "${guest.side || '-'}"`);
console.log(`3. Move ${guestLinesNow.length} stat lines and ${plays(guest.key)} scorer plays${scored?.potd_key === guest.key ? ' and the Player of the Day pick' : ''}:`);
if (guestLinesNow.length) console.table(guestLinesNow);
if (CHARGE) console.log(!closed
  ? `4. Run not closed out yet: nothing to charge now; its close-out will charge ${target.name}`
  : sponsorCharge
    ? `4. Move ${guest.sponsorName}'s charge ₱${sponsorCharge.amount} ("${sponsorCharge.notes}") to ${target.name}${guest.signup.paid_at ? ` (${guest.sponsorName} had paid for the slot: that stays on their account as credit)` : ''}. ${target.name}'s Papawis balance now ₱${getPlayerPapawisBalance(target.id)}`
    : `4. Charge ${target.name} ₱${price} for the run (Papawis balance now ₱${getPlayerPapawisBalance(target.id)})`);
else if (closed) console.log(`4. (no --charge) nobody new is charged`);
if (!apply) { console.log('\nNothing written. Run again with --apply.'); process.exit(0); }

const backup = `${db.name}.before-guest-to-player-${RUN}-${Date.now()}`;
await db.backup(backup);
console.log(`Backup: ${backup}`);

let signupId = guest.signup?.id || '';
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
  // 2 to 4: the spot, the stats, the charge.
  const out = applyGuestToPlayer({ run, guest, playerId: target.id, charge: CHARGE, check, actor: 'script' });
  signupId = out.signupId;
  console.log(`Moved ${out.lines} stat lines and ${out.plays} plays.${out.charged ? ` Charged ${target.name} ₱${out.charged}${sponsorCharge ? ` (moved from ${guest.sponsorName})` : ''}.` : ''}`);
})();
// Paid follows the ledger (settlePlayerMoney) for both of them.
settlePlayerMoney(target.id);
if (guest.sponsorId) settlePlayerMoney(guest.sponsorId);

console.log('\nDone. After:');
console.table(getPapawisSignups(RUN).filter(s => s.id === signupId || s.player_id === target.id).map(s => ({ name: s.player_name, guest: s.guest_name, status: s.status, team: s.team, attendance: s.attendance, paid: !!s.paid_at })));
console.log(`${target.name}: ${lines(target.id).length} lines, ${plays(target.id)} plays, Papawis balance ₱${getPlayerPapawisBalance(target.id)}`);
if (sponsorCharge) console.log(`${guest.sponsorName}: Papawis balance ₱${getPlayerPapawisBalance(guest.sponsorId)}`);
process.exit(0);
