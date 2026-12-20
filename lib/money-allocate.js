// Which payment paid which charge (Fable money plan, phase 4). Pure: no database here, so it can be
// tested on its own; lib/portal-db.js reallocatePlayer() feeds it one player's confirmed ledger and
// stores the result in ledger_allocations.
//
// Two passes, every payment in date order:
//   1. A payment pays what it was aimed at, named charges before category aims. Aimed = the charges it names (a player ticked them on
//      Settle balance, an admin pressed Record payment / Mark paid on a run slot or a fine), else
//      its category: Papawis and Papawis Deposit pay runs, Penalty pays fines, Season Fee pays that
//      season's fee, any other category (Other, Equipment) pays charges of that category. A payment
//      with no category has no aim.
//   2. Whatever is left pays the oldest open charges: runs and fines first, then other charges,
//      then season fees (Paolo, 2026-12-14). A deposit is only ever for runs. Season Fee money
//      never pays a run or a fine (Paolo, 2026-12-19: Season 5 money filed as Season 4 was paying
//      Papawis runs).
// A run is paid only by money sent on or after the run's day (charge.run_date), unless the payment
// names that run (Record payment, ticked on Settle balance) or is a Papawis Deposit (Paolo,
// 2026-12-19: old leftovers were paying new runs).
// Run money (Papawis, deposit) sent from RULES_FROM on pays those new runs before older ones.
// Both 2026-12-19 rules cover runs and fines from RULES_FROM on only: older ones keep how they were
// settled (credit sent ahead, runs paid inside a Season Fee payment), Paolo 2026-12-19.
// Money no charge is open for stays unallocated: it is credit, and the balance still counts it.

export const RUN = 'Papawis';
export const FINE = 'Penalty';
export const FEE = 'Season Fee';
export const DEPOSIT = 'Papawis Deposit';
export const KIT = 'Equipment';
export const RULES_FROM = '2026-12-19';

const cents = n => Math.round((Number(n) || 0) * 100);
const order = (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (a.created_at || 0) - (b.created_at || 0) || String(a.id).localeCompare(String(b.id));

// Pass-2 rank: runs and fines, then other charges, then season fees.
function rank(c) {
  if (c.category === RUN || c.category === FINE) return 0;
  if (c.category === FEE) return 2;
  return 1;
}

// What a payment's category aims at (pass 1), as a charge filter.
function aimOf(p) {
  if (p.category === RUN || p.category === DEPOSIT) return c => c.category === RUN;
  if (p.category === FINE) return c => c.category === FINE;
  if (p.category === FEE) return c => c.category === FEE && (!p.season || !c.season || String(c.season) === String(p.season));
  if (p.category) return c => c.category === p.category; // Other pays Other (a jersey), Equipment pays Equipment

  return null;
}

// charges: [{ id, amount, date, created_at, category, season, run_date? }] (run_date: a run charge's run day)
// payments: [{ id, amount, date, created_at, category, season, target: [chargeId, ...] }]
// → { allocations: [{ payment_id, charge_id, amount }], open: { chargeId: pesos left }, left: { paymentId: pesos left } }
export function allocate(charges, payments) {
  const cs = [...charges].sort(order);
  const ps = [...payments].sort(order);
  const open = new Map(cs.map(c => [c.id, cents(c.amount)]));
  const left = new Map(ps.map(p => [p.id, cents(p.amount)]));
  const byPair = new Map();
  const pay = (p, list) => {
    for (const c of list) {
      const room = open.get(c.id) || 0, have = left.get(p.id) || 0;
      if (have <= 0) return;
      if (room <= 0) continue;
      const n = Math.min(room, have);
      open.set(c.id, room - n);
      left.set(p.id, have - n);
      const key = p.id + '\u0000' + c.id;
      byPair.set(key, (byPair.get(key) || 0) + n);
    }
  };
  // Runs (by run day) and fines (by charge day) under the 2026-12-19 rules.
  const newRun = c => c.category === RUN && !!c.run_date && String(c.run_date) >= RULES_FROM;
  const newFine = c => c.category === FINE && String(c.date || '') >= RULES_FROM;
  // A run sent for before its day can't be paid by that money (named runs are paid by pass 1 first).
  const inTime = p => c => !(newRun(c) && p.category !== DEPOSIT && String(p.date || '') < String(c.run_date));
  // Pass 1: named charges first (every payment's, so a later payment that names a run is not beaten
  // to it by an earlier one aimed only by category), then each category's aim.
  for (const p of ps) {
    const named = new Set((p.target || []).filter(Boolean));
    if (named.size) pay(p, cs.filter(c => named.has(c.id)));
  }
  for (const p of ps) {
    const aim = aimOf(p);
    if (!aim) continue;
    let list = cs.filter(aim).filter(inTime(p));
    // Run money sent from RULES_FROM on pays the new runs first: older money can't pay those, so
    // taking an old run instead left the new one unpaid and pushed the old money onto a fee
    // (Paolo, 2026-12-21: JM's Dec 20 ₱320 took his Nov 14 run, the Dec 19 run stayed unpaid).
    if ((p.category === RUN || p.category === DEPOSIT) && String(p.date || '') >= RULES_FROM) list = [...list.filter(newRun), ...list.filter(c => !newRun(c))];
    pay(p, list);
  }
  // Pass 2: leftovers, oldest open charge first within each rank.
  const ranked = [...cs].sort((a, b) => rank(a) - rank(b) || order(a, b));
  for (const p of ps) {
    if ((left.get(p.id) || 0) <= 0) continue;
    // Season Fee money: never a run or fine under the new rules (older ones as before).
    const list = p.category === DEPOSIT ? ranked.filter(c => c.category === RUN)
      : p.category === FEE ? ranked.filter(c => !newRun(c) && !newFine(c))
      : ranked;
    pay(p, list.filter(inTime(p)));
  }
  const allocations = [];
  for (const [key, n] of byPair) {
    const [payment_id, charge_id] = key.split('\u0000');
    allocations.push({ payment_id, charge_id, amount: n / 100 });
  }
  return {
    allocations,
    open: Object.fromEntries([...open].map(([k, v]) => [k, v / 100])),
    left: Object.fromEntries([...left].map(([k, v]) => [k, v / 100])),
  };
}
