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
//      then season fees (Paolo, 2026-12-14). A deposit is only ever for runs.
// Money no charge is open for stays unallocated: it is credit, and the balance still counts it.

export const RUN = 'Papawis';
export const FINE = 'Penalty';
export const FEE = 'Season Fee';
export const DEPOSIT = 'Papawis Deposit';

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

// charges: [{ id, amount, date, created_at, category, season }]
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
  // Pass 1: named charges first (every payment's, so a later payment that names a run is not beaten
  // to it by an earlier one aimed only by category), then each category's aim.
  for (const p of ps) {
    const named = new Set((p.target || []).filter(Boolean));
    if (named.size) pay(p, cs.filter(c => named.has(c.id)));
  }
  for (const p of ps) {
    const aim = aimOf(p);
    if (aim) pay(p, cs.filter(aim));
  }
  // Pass 2: leftovers, oldest open charge first within each rank.
  const ranked = [...cs].sort((a, b) => rank(a) - rank(b) || order(a, b));
  for (const p of ps) {
    if ((left.get(p.id) || 0) <= 0) continue;
    pay(p, p.category === DEPOSIT ? ranked.filter(c => c.category === RUN) : ranked);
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
