// Money check (money audit, Paolo 2026-12-13). Finds the drift the old flows left behind and,
// with --apply, fixes it:
//   1. cached balances (player_financials) that differ from the ledger: rebuilt from the ledger
//      (scripts/papawis-guest-to-player.js --charge used to move charges with a bare UPDATE)
//   2. Papawis runs whose paid / unpaid doesn't follow the ledger: re-settled for every player
//      (settlePapawisSlots, the rule the site now uses)
//   3. charged fines whose paid / unpaid doesn't follow the ledger (settleFines, money plan
//      phase 1): a fine ban lifts at the server's next hourly sweep
// Reported only: Season Fee rows with no season.
//
//   node scripts/money-check.js           reports, writes nothing
//   node scripts/money-check.js --apply   backs up the database, then fixes 1 to 3
import { db, settleAllPapawisSlots, settleAllFines } from '../lib/portal-db.js';

const apply = process.argv.includes('--apply');
const peso = n => `₱${Number(n || 0).toLocaleString()}`;
const name = id => db.prepare('SELECT name FROM players WHERE id = ?').get(id)?.name || id;

const ledger = db.prepare(`
  SELECT player_id,
    SUM(CASE WHEN type = 'charge'  AND status = 'confirmed' THEN amount ELSE 0 END) AS charged,
    SUM(CASE WHEN type = 'payment' AND status = 'confirmed' THEN amount ELSE 0 END) AS paid
  FROM transaction_ledger GROUP BY player_id`).all();
const cached = Object.fromEntries(db.prepare('SELECT * FROM player_financials').all().map(r => [r.player_id, r]));
const drift = ledger.map(r => ({ ...r, balance: r.charged - r.paid, c: cached[r.player_id] }))
  .filter(r => !r.c || Math.abs((r.c.current_balance || 0) - r.balance) > 0.005 || Math.abs((r.c.total_paid || 0) - r.paid) > 0.005 || Math.abs((r.c.total_outstanding || 0) - r.charged) > 0.005);
console.log(`1. Cached balances off from the ledger: ${drift.length}`);
for (const r of drift) console.log(`   ${name(r.player_id)}: shows ${peso(r.c?.current_balance)}, ledger says ${peso(r.balance)}`);

// What settling would change, read-only: run it inside a transaction and roll back.
const slotState = () => Object.fromEntries(db.prepare('SELECT id, paid_at FROM papawis_signups').all().map(r => [r.id, !!r.paid_at]));
const before = slotState();
let after;
try { db.transaction(() => { settleAllPapawisSlots(); after = slotState(); throw new Error('rollback'); })(); } catch (e) { if (e.message !== 'rollback') throw e; }
const flips = Object.keys(before).filter(id => before[id] !== after[id]);
const rows = flips.map(id => db.prepare(`SELECT s.player_id, s.guest_name, g.date, g.title FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id WHERE s.id = ?`).get(id));
console.log(`2. Papawis runs that would change: ${flips.length} (${flips.filter(id => after[id]).length} to paid, ${flips.filter(id => !after[id]).length} to unpaid)`);
flips.forEach((id, i) => console.log(`   ${rows[i].date} ${name(rows[i].player_id)}${rows[i].guest_name ? ` (guest ${rows[i].guest_name})` : ''}: ${after[id] ? 'paid' : 'UNPAID'}`));

const fineState = () => Object.fromEntries(db.prepare("SELECT id, paid_at FROM fine_cases WHERE status = 'approved' AND kind = 'fine'").all().map(r => [r.id, !!r.paid_at]));
const fBefore = fineState();
let fAfter;
try { db.transaction(() => { settleAllFines(); fAfter = fineState(); throw new Error('rollback'); })(); } catch (e) { if (e.message !== 'rollback') throw e; }
const fFlips = Object.keys(fBefore).filter(id => fBefore[id] !== fAfter[id]);
console.log(`3. Fines that would change: ${fFlips.length} (${fFlips.filter(id => fAfter[id]).length} to paid, ${fFlips.filter(id => !fAfter[id]).length} to unpaid)`);
for (const id of fFlips) { const k = db.prepare('SELECT player_id, category_label, amount FROM fine_cases WHERE id = ?').get(id); console.log(`   ${name(k.player_id)} ${k.category_label} ${peso(k.amount)}: ${fAfter[id] ? 'paid' : 'UNPAID'}`); }

const noSeasonFee = db.prepare(`SELECT id, player_id, type, amount, date, status FROM transaction_ledger WHERE category = 'Season Fee' AND season = '' AND status != 'voided'`).all();
console.log(`4. Season Fee rows with no season (fix by hand in the ledger): ${noSeasonFee.length}`);
for (const t of noSeasonFee) console.log(`   ${t.date} ${name(t.player_id)} ${t.type} ${peso(t.amount)} (${t.status}) id ${t.id}`);

if (!apply) { console.log('\nNothing written. Run again with --apply to fix 1 to 3.'); process.exit(0); }
const backup = `${db.name}.before-money-check-${Date.now()}`;
await db.backup(backup);
console.log(`\nBackup: ${backup}`);
db.transaction(() => {
  const now = Date.now();
  const up = db.prepare(`INSERT INTO player_financials (player_id, current_balance, total_paid, total_outstanding, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(player_id) DO UPDATE SET current_balance = excluded.current_balance, total_paid = excluded.total_paid, total_outstanding = excluded.total_outstanding, updated_at = excluded.updated_at`);
  for (const r of drift) up.run(r.player_id, r.balance, r.paid, r.charged, now);
})();
const n = settleAllPapawisSlots();
const nf = settleAllFines();
console.log(`Rebuilt ${drift.length} cached balances; re-settled Papawis runs for ${n} players and fines for ${nf}.`);
