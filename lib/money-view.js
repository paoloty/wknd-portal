// What a player sees about their own money (Fable money plan, phase 2), one function for the
// site's /settle-balance and the app's /app/settle so the two never disagree:
//   balance  live ledger sum (charges − payments, confirmed only)
//   owed     what makes up the balance: every charge not yet paid in full (phase 4: the payments
//            applied to charges, ledger_allocations), each with its charge id so a player can tick
//            what they are paying; deposit money waiting for a run is a credit line
//   pending  payments sent in, waiting for an admin
//   history  every confirmed or waiting entry, newest first, with the balance after it
// Labels are generated (Paolo's decision 4: never the admin's typed notes, method, reference
// or screenshot).
import { db, getPlayerFinancials, getPlayerTransactions, chargeCoverage, reallocatePlayer, allocationInputs } from './portal-db.js';
import { allocate } from './money-allocate.js';
import { isPapawisCategory } from './papawis-season.js';

const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric' });
export const moneyDay = ymd => (ymd ? dayFmt.format(new Date(`${ymd}T12:00:00+08:00`)) : '');

const runDate = id => (id ? db.prepare('SELECT date FROM papawis_games WHERE id = ?').get(id)?.date || '' : '');
const METHOD = { gcash: 'GCash', 'bank transfer': 'bank transfer', bank: 'bank transfer', cash: 'cash' };

// "Papawis · Sat, Sep 5", "Season 4 fee", "Fine", "Payment · GCash", …
export function moneyLabel(t) {
  const cat = String(t.category || '');
  if (t.type === 'charge') {
    if (isPapawisCategory(cat) && cat !== 'Papawis Deposit') { const d = runDate(t.reference_no); return d ? `Papawis · ${moneyDay(d)}` : 'Papawis'; }
    if (cat === 'Season Fee') return t.season ? `Season ${t.season} fee` : 'Season fee';
    if (cat === 'Penalty') return 'Fine';
    if (cat === 'Marketplace') return 'Marketplace order';
    if (cat === 'Equipment') return 'Equipment';
    if (cat === 'Game Fee') return 'Game fee';
    return 'Charge';
  }
  const how = METHOD[String(t.payment_method || '').toLowerCase()];
  const base = cat === 'Papawis Deposit' ? 'Papawis deposit' : 'Payment';
  return how ? `${base} · ${how}` : base;
}

const fineLabels = playerId => (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fine_cases'").get()
  ? Object.fromEntries(db.prepare("SELECT transaction_id, category_label, due_at FROM fine_cases WHERE player_id = ? AND kind = 'fine' AND transaction_id != ''").all(playerId).map(k => [k.transaction_id, k]))
  : {});
const round2 = n => Math.round(n * 100) / 100;

// A player's charges not yet paid in full, oldest first: { id, kind, label, amount (still open), category, season }.
export function openCharges(playerId) {
  const cov = chargeCoverage(playerId);
  const fines = fineLabels(playerId);
  return db.prepare(`SELECT * FROM transaction_ledger WHERE player_id = ? AND type = 'charge' AND status = 'confirmed' ORDER BY date, created_at`).all(playerId)
    .map(t => ({ t, open: round2((Number(t.amount) || 0) - (cov.get(t.id) || 0)) }))
    .filter(x => x.open > 0.005)
    .map(({ t, open }) => {
      const fine = fines[t.id];
      const kind = t.category === 'Papawis' ? 'run' : fine || t.category === 'Penalty' ? 'fine' : t.category === 'Season Fee' ? 'fee' : 'other';
      const label = fine ? `Fine · ${fine.category_label}` : moneyLabel(t);
      return { id: t.id, kind, label: open < (Number(t.amount) || 0) - 0.005 ? `${label} (rest)` : label, amount: open, category: t.category, season: t.season, dueAt: fine?.due_at || null };
    });
}

export function playerMoneyView(playerId) {
  reallocatePlayer(playerId); // cheap for one player, and never shows a stale allocation
  const balance = Number(getPlayerFinancials(playerId)?.current_balance || 0);
  const open = openCharges(playerId);
  const runs = open.filter(l => l.kind === 'run');
  const fines = open.filter(l => l.kind === 'fine');
  const owed = balance > 0 ? [...open] : [];
  // Money no charge could take (a deposit is only for runs) is a credit line, so the lines add up
  // to the balance.
  const listed = owed.reduce((s, l) => s + l.amount, 0);
  if (owed.length && listed - balance > 0.005) owed.push({ id: '', kind: 'credit', label: 'Deposit waiting for a run', amount: -round2(listed - balance) });
  const txs = getPlayerTransactions(playerId).filter(t => t.status !== 'voided');
  const pending = txs.filter(t => t.type === 'payment' && t.status === 'pending').map(t => ({ amount: Number(t.amount) || 0, when: moneyDay(t.date) }));
  // Oldest first to run the balance, then newest first to show.
  const asc = [...txs].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (Number(a.created_at) || 0) - (Number(b.created_at) || 0));
  let run = 0;
  const history = asc.map(t => {
    if (t.status === 'confirmed') run += t.type === 'charge' ? Number(t.amount) : -Number(t.amount);
    return { when: moneyDay(t.date), label: moneyLabel(t), amount: Number(t.amount) || 0, type: t.type, pending: t.status === 'pending', after: Math.round(run * 100) / 100 };
  }).reverse();
  return { balance, owed, runs, fines, pending, history };
}

// "Confirming pays" (2026-12-21): what a payment still waiting to be confirmed would pay if it were
// confirmed now, under its current category, and what the player would owe after. A dry run of
// lib/money-allocate.js on the stored inputs plus this one payment: nothing is written. Other
// payments still waiting are left out (they may never arrive).
// tx: a ledger row (type 'payment', status 'pending') → { pays: [{ label, amount }], owesAfter, credit }
export function previewPayment(tx) {
  if (!tx || tx.type !== 'payment') return null;
  const { charges, payments } = allocationInputs(tx.player_id);
  const me = { ...tx, target: String(tx.target || '').split(',').map(x => x.trim()).filter(Boolean) };
  const before = new Map();
  for (const a of allocate(charges, payments).allocations) before.set(a.charge_id, (before.get(a.charge_id) || 0) + a.amount);
  const after = allocate(charges, [...payments, me]);
  const fines = fineLabels(tx.player_id);
  const byId = new Map(charges.map(c => [c.id, c]));
  // What this payment takes, plus anything it frees up by changing what the others pay.
  const gain = new Map();
  for (const a of after.allocations) gain.set(a.charge_id, (gain.get(a.charge_id) || 0) + a.amount);
  const pays = [];
  for (const c of charges) {
    const n = round2((gain.get(c.id) || 0) - (before.get(c.id) || 0));
    if (n <= 0.005) continue;
    const t = byId.get(c.id);
    const label = fines[c.id] ? `Fine · ${fines[c.id].category_label}` : moneyLabel(t);
    const full = round2(Number(t.amount) || 0);
    pays.push({ label: n < full - 0.005 && (gain.get(c.id) || 0) < full - 0.005 ? `${label} (part)` : label, amount: n, date: t.date });
  }
  const balance = Number(getPlayerFinancials(tx.player_id)?.current_balance || 0);
  const owesAfter = round2(balance - (Number(tx.amount) || 0));
  return { pays, owesAfter: Math.max(0, owesAfter), credit: owesAfter < 0 ? -owesAfter : 0 };
}

// The charge ids a player ticked, kept only if they are that player's open charges.
export function cleanTarget(playerId, raw) {
  const ids = new Set(openCharges(playerId).map(l => l.id));
  return [...new Set(String(raw || '').split(',').map(s => s.trim()).filter(id => ids.has(id)))];
}

// The category a payment a player sends is filed under (phase 2: players aren't asked): Papawis
// when unpaid runs cover the amount, Penalty when fines do (and no runs are open), Papawis or
// Season Fee when that one open item covers it, else Other. A deposit stays a deposit. The admin
// can still change it at confirm.
export function suggestPaymentCategory(playerId, amount, asked = '', target = []) {
  if (asked === 'Papawis Deposit') return asked;
  // Ticked charges all of one category: that category.
  if (target.length) {
    const cats = new Set(openCharges(playerId).filter(l => target.includes(l.id)).map(l => l.category || 'Other'));
    if (cats.size === 1) return [...cats][0];
  }
  const v = playerMoneyView(playerId);
  const runs = v.runs.reduce((s, l) => s + l.amount, 0);
  const fines = v.fines.reduce((s, l) => s + l.amount, 0);
  if (v.runs.length && runs >= amount) return 'Papawis';
  if (!v.runs.length && v.fines.length && fines >= amount) return 'Penalty';
  // Otherwise the one open item that covers it (all-Papawis or all-fee balances).
  const byCat = {};
  for (const l of v.owed) if (l.kind !== 'credit') byCat[l.category] = (byCat[l.category] || 0) + l.amount;
  const top = v.balance > 0 && !v.fines.length ? Object.entries(byCat).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount)[0] : null;
  if (top && top.amount >= Math.min(amount, v.balance) - 0.005 && (top.category === 'Season Fee' || top.category === 'Papawis')) return top.category;
  return 'Other';
}
