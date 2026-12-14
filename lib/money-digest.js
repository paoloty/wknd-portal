// The weekly money digest (Fable money plan, phase 6): Mondays from 9 AM Manila, once a week, to
// every admin who can open Money: what's waiting to be confirmed, who owes, new bans, what came in
// over the last 7 days. A bell (through createNotification, so phones too) and an email.
// Production only; server.js checks hourly. Sent weeks are kept in settings (money_digest_week).
import { db, getAllBalances, getPendingTransactions, getSetting, setSetting, createNotification, getRegistrationByPlayerId, getPlayerById } from './portal-db.js';

const DAY = 86400000;
const manilaNow = (now = Date.now()) => new Date(now + 8 * 3600e3);
const ymd = d => d.toISOString().slice(0, 10);

// The figures, for the 7 days up to today (Manila).
export function moneyDigestFigures(now = Date.now()) {
  const today = ymd(manilaNow(now)), from = ymd(manilaNow(now - 6 * DAY));
  const pending = getPendingTransactions().filter(t => t.type === 'payment');
  const owing = getAllBalances().filter(b => b.balance > 0.005);
  const collected = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n FROM transaction_ledger
    WHERE type = 'payment' AND status = 'confirmed' AND date BETWEEN ? AND ?`).get(from, today);
  const newBans = db.prepare('SELECT COUNT(*) AS n FROM players WHERE banned_at IS NOT NULL AND banned_at >= ?').get(now - 7 * DAY).n;
  const top = owing.sort((a, b) => b.balance - a.balance).slice(0, 5)
    .map(b => ({ name: String(getPlayerById(b.player_id)?.name || '').split(',').map(s => s.trim()).reverse().join(' ').trim(), balance: b.balance }));
  return {
    from, today,
    toConfirm: pending.length, toConfirmTotal: pending.reduce((s, t) => s + Number(t.amount || 0), 0),
    owing: owing.length, owed: owing.reduce((s, b) => s + b.balance, 0),
    collected: collected.total, payments: collected.n, newBans, top,
  };
}

// Monday on or after 9 AM Manila, and not sent yet this week.
export function moneyDigestDue(now = Date.now()) {
  const m = manilaNow(now);
  if (m.getUTCDay() !== 1 || m.getUTCHours() < 9) return null;
  const week = ymd(m);
  return getSetting('money_digest_week', '') === week ? null : week;
}

// recipients: [{ playerId }] (server.js: admins who can open Money). sendMail and emailFor come
// from server.js (the mailer and its template).
export async function sendMoneyDigest({ recipients, sendMail, emailFor, ledgerUrl, now = Date.now() }) {
  const week = moneyDigestDue(now);
  if (!week) return { sent: 0 };
  setSetting('money_digest_week', week); // first: a crash mid-send never sends twice
  const f = moneyDigestFigures(now);
  const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-PH')}`;
  const line = [f.toConfirm ? `${f.toConfirm} to confirm` : 'nothing to confirm', `${f.owing} owe ${peso(f.owed)}`, `${peso(f.collected)} in this week`, f.newBans ? `${f.newBans} new ban${f.newBans === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  let sent = 0;
  for (const r of recipients) {
    createNotification({ playerId: r.playerId, type: 'admin_money_digest', title: 'Money this week', body: line, link: '/admin/ledger' });
    const email = getRegistrationByPlayerId(r.playerId)?.email;
    if (email) {
      try { await sendMail({ to: email, ...emailFor({ figures: f, url: ledgerUrl }) }); sent++; }
      catch (e) { console.error('[money digest] email failed:', e.message); }
    }
  }
  return { sent, bells: recipients.length, line };
}
