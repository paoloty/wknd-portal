// What a player sees about their own money (Fable money plan, phase 2), one function for the
// site's /settle-balance and the app's /app/settle so the two never disagree:
//   balance  live ledger sum (charges − payments, confirmed only)
//   owed     what makes up the balance: unpaid Papawis runs, unpaid fines, the rest as one line
//   pending  payments sent in, waiting for an admin
//   history  every confirmed or waiting entry, newest first, with the balance after it
// Labels are generated (Paolo's decision 4: never the admin's typed notes, method, reference
// or screenshot).
import { db, getPlayerFinancials, getPlayerTransactions, getUnpaidPapawisForPlayer } from './portal-db.js';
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

const unpaidFines = playerId => (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fine_cases'").get()
  ? db.prepare("SELECT category_label, amount, due_at FROM fine_cases WHERE player_id = ? AND status = 'approved' AND kind = 'fine' AND transaction_id != '' AND paid_at IS NULL ORDER BY created_at").all(playerId)
  : []);

// Open (charged − paid) amounts by category and season, outside fines, biggest first.
const openOther = playerId => db.prepare(`SELECT category, season, SUM(CASE WHEN type = 'charge' THEN amount ELSE -amount END) AS amount
  FROM transaction_ledger WHERE player_id = ? AND status = 'confirmed' AND category != 'Penalty'
  GROUP BY category, season HAVING amount > 0.005 ORDER BY amount DESC`).all(playerId);

export function playerMoneyView(playerId) {
  const balance = Number(getPlayerFinancials(playerId)?.current_balance || 0);
  const runs = getUnpaidPapawisForPlayer(playerId).map(r => ({ kind: 'run', label: `Papawis · ${moneyDay(r.game_date)}`, amount: Number(r.price_per_player) || 0 }));
  const fines = unpaidFines(playerId).map(k => ({ kind: 'fine', label: `Fine · ${k.category_label}`, amount: Number(k.amount) || 0, dueAt: k.due_at || null }));
  const owed = balance > 0 ? [...runs, ...fines] : [];
  const listed = owed.reduce((s, l) => s + l.amount, 0);
  // Whatever the runs and fines don't explain (a season fee, a marketplace order, a charge typed
  // in by an admin) is one line, so the lines always add up to the balance.
  // Named after the biggest open item ("Season 4 fee") when that alone covers it, else "Other
  // charges". Categories are only as good as what was picked when each row was entered.
  if (balance > 0 && balance - listed > 0.005) {
    const rest = Math.round((balance - listed) * 100) / 100;
    const top = openOther(playerId)[0];
    const label = top && top.amount >= rest - 0.005 ? moneyLabel({ type: 'charge', category: top.category, season: top.season }) : '';
    owed.push({ kind: 'other', label: !label || label === 'Charge' ? 'Other charges' : label === 'Papawis' ? 'Papawis runs' : label, amount: rest });
  }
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

// The category a payment a player sends is filed under (phase 2: players aren't asked): Papawis
// when unpaid runs cover the amount, Penalty when fines do (and no runs are open), Papawis or
// Season Fee when that one open item covers it, else Other. A deposit stays a deposit. The admin
// can still change it at confirm.
export function suggestPaymentCategory(playerId, amount, asked = '') {
  if (asked === 'Papawis Deposit') return asked;
  const v = playerMoneyView(playerId);
  const runs = v.runs.reduce((s, l) => s + l.amount, 0);
  const fines = v.fines.reduce((s, l) => s + l.amount, 0);
  if (v.runs.length && runs >= amount) return 'Papawis';
  if (!v.runs.length && v.fines.length && fines >= amount) return 'Penalty';
  // Otherwise the one open item that covers it (all-Papawis or all-fee balances).
  const top = v.balance > 0 && !v.fines.length ? openOther(playerId)[0] : null;
  if (top && top.amount >= Math.min(amount, v.balance) - 0.005 && (top.category === 'Season Fee' || top.category === 'Papawis')) return top.category;
  return 'Other';
}
