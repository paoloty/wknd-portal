// Money check (money audit, Paolo 2026-12-13). Finds the drift the old flows left behind and,
// with --apply, fixes it:
//   1. cached balances (player_financials) that differ from the ledger: rebuilt from the ledger
//      (scripts/papawis-guest-to-player.js --charge used to move charges with a bare UPDATE)
//   2. Papawis runs whose paid / unpaid doesn't follow the ledger, and
//   3. charged fines the same: payments are applied to charges for every player (reallocateAll,
//      money plan phase 4) and a run or fine is paid when its own charge is. A fine ban lifts at
//      the server's next hourly sweep. (The server also does this at every start.)
// Reported only: Season Fee rows with no season, and (5, 6) how season fee paid and Finance's
// paid-by-category totals change now that they count the money applied to charges.
//
//   node scripts/money-check.js           reports, writes nothing
//   node scripts/money-check.js --apply   backs up the database, then fixes 1 to 3
import { db, reallocateAll, getSeasonFeePaidByPlayer, getCategoryTotals } from '../lib/portal-db.js';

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
const fineState = () => Object.fromEntries(db.prepare("SELECT id, paid_at FROM fine_cases WHERE status = 'approved' AND kind = 'fine'").all().map(r => [r.id, !!r.paid_at]));
const seasons = db.prepare("SELECT DISTINCT season FROM transaction_ledger WHERE category = 'Season Fee' AND season != '' ORDER BY season").all().map(r => r.season);
// The old season-fee rule: Season Fee payments tagged with the season.
const oldFee = s => Object.fromEntries(db.prepare(`SELECT player_id, SUM(amount) AS n FROM transaction_ledger
  WHERE season = ? AND category = 'Season Fee' AND type = 'payment' AND status = 'confirmed' GROUP BY player_id`).all(s).map(r => [r.player_id, r.n]));
const oldCats = Object.fromEntries(db.prepare(`SELECT category, SUM(CASE WHEN type = 'payment' AND status = 'confirmed' THEN amount ELSE 0 END) AS paid
  FROM transaction_ledger GROUP BY category`).all().map(r => [r.category, r.paid]));
const before = slotState(), fBefore = fineState();
const feeBefore = Object.fromEntries(seasons.map(s => [s, oldFee(s)]));
let after, fAfter, feeAfter, newCats;
try {
  db.transaction(() => {
    reallocateAll();
    after = slotState(); fAfter = fineState();
    feeAfter = Object.fromEntries(seasons.map(s => [s, getSeasonFeePaidByPlayer(s)]));
    newCats = Object.fromEntries(getCategoryTotals().map(r => [r.category, r.paid]));
    throw new Error('rollback');
  })();
} catch (e) { if (e.message !== 'rollback') throw e; }
const flips = Object.keys(before).filter(id => before[id] !== after[id]);
const rows = flips.map(id => db.prepare(`SELECT s.player_id, s.guest_name, g.date, g.title FROM papawis_signups s JOIN papawis_games g ON g.id = s.game_id WHERE s.id = ?`).get(id));
console.log(`2. Papawis runs that would change: ${flips.length} (${flips.filter(id => after[id]).length} to paid, ${flips.filter(id => !after[id]).length} to unpaid)`);
flips.forEach((id, i) => console.log(`   ${rows[i].date} ${name(rows[i].player_id)}${rows[i].guest_name ? ` (guest ${rows[i].guest_name})` : ''}: ${after[id] ? 'paid' : 'UNPAID'}`));
const fFlips = Object.keys(fBefore).filter(id => fBefore[id] !== fAfter[id]);
console.log(`3. Fines that would change: ${fFlips.length} (${fFlips.filter(id => fAfter[id]).length} to paid, ${fFlips.filter(id => !fAfter[id]).length} to unpaid)`);
for (const id of fFlips) { const k = db.prepare('SELECT player_id, category_label, amount FROM fine_cases WHERE id = ?').get(id); console.log(`   ${name(k.player_id)} ${k.category_label} ${peso(k.amount)}: ${fAfter[id] ? 'paid' : 'UNPAID'}`); }

const noSeasonFee = db.prepare(`SELECT id, player_id, type, amount, date, status FROM transaction_ledger WHERE category = 'Season Fee' AND season = '' AND status != 'voided'`).all();
console.log(`4. Season Fee rows with no season (fix by hand in the ledger): ${noSeasonFee.length}`);
for (const t of noSeasonFee) console.log(`   ${t.date} ${name(t.player_id)} ${t.type} ${peso(t.amount)} (${t.status}) id ${t.id}`);

console.log("5. Season fee paid that would change (old: Season Fee payments tagged with the season; new: money applied to that season's fee):");
let feeChanges = 0;
for (const s of seasons) {
  const ids = new Set([...Object.keys(feeBefore[s]), ...Object.keys(feeAfter[s])]);
  for (const id of ids) {
    const o = Math.round((feeBefore[s][id] || 0) * 100) / 100, n = Math.round((feeAfter[s][id] || 0) * 100) / 100;
    if (Math.abs(o - n) > 0.005) { feeChanges++; console.log(`   Season ${s} ${name(id)}: ${peso(o)} → ${peso(n)}`); }
  }
  const tO = Object.values(feeBefore[s]).reduce((a, b) => a + b, 0), tN = Object.values(feeAfter[s]).reduce((a, b) => a + b, 0);
  console.log(`   Season ${s} total: ${peso(tO)} → ${peso(tN)}`);
}
if (!feeChanges) console.log('   none');
console.log("6. Finance paid by category, all time (old: by the payment's category; new: by what it paid):");
for (const cat of new Set([...Object.keys(oldCats), ...Object.keys(newCats)])) {
  const o = oldCats[cat] || 0, n = newCats[cat] || 0;
  if (Math.abs(o - n) > 0.005) console.log(`   ${cat || 'No category'}: ${peso(o)} → ${peso(n)}`);
}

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
const n = reallocateAll();
console.log(`Rebuilt ${drift.length} cached balances; applied payments to charges and re-settled runs and fines for ${n} players.`);
