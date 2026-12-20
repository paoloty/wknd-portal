// The pure half of reading payment screenshots (lib/receipt-read.js): cleaning Claude's answer and
// working out what to tell the admin. No database here, so it is tested on its own
// (test/receipt-check.test.js).

// "PHP 3,450.00", "₱3450", 3450 → 3450; anything odd → null.
export function parseAmount(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 && v < 1e6 ? Math.round(v * 100) / 100 : null;
  const m = String(v ?? '').replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  return m ? parseAmount(Number(m[1])) : null;
}
// Keep the first 4 and last 4 digits a number shows; the rest becomes •. "09171234567" →
// "0917•••4567"; "+63 917 *** 4567" → "0917•••4567" (country code to 0); unread digits stay •.
export function maskNumber(raw) {
  let s = String(raw || '').replace(/[\s\-()]/g, '').replace(/[*xX•·.]/g, '•');
  if (!/\d/.test(s)) return '';
  s = s.replace(/^\+?63(?=[\d•]{10}$)/, '0');
  const chars = [...s].filter(c => /[\d•]/.test(c));
  if (chars.length < 7) return chars.join('');
  return `${chars.slice(0, 4).join('')}•••${chars.slice(-4).join('')}`;
}
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// The model's answer → the stored reading (pure; tests: test/receipt-check.test.js).
export function normalizeReading(raw = {}) {
  const amount = parseAmount(raw.amount);
  const ref = String(raw.reference_no ?? '').replace(/\D/g, '').slice(0, 30);
  const m = String(raw.sent_at ?? '').match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  const sentDate = m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31 ? `${m[1]}-${m[2]}-${m[3]}` : '';
  const sentTime = sentDate && m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : '';
  const app = ['GCash', 'Maya', 'Bank', 'Other'].includes(raw.app) ? raw.app : '';
  const status = ['success', 'processing', 'failed'].includes(raw.status) ? raw.status : '';
  return {
    readable: raw.readable !== false && amount != null,
    amount, reference_no: ref, sent_date: sentDate, sent_time: sentTime,
    recipient_name: clean(raw.recipient_name, 40), recipient_number: maskNumber(raw.recipient_number),
    app, status,
    // The bank or app by name (2026-12-21: 43 of 52 non-GCash screenshots were banks, MariBank and BPI most).
    source: clean(raw.source, 30),
  };
}

const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
// Who it went to vs our GCash: true (ours), false (definitely not: the last 4 digits both show and
// differ), null (couldn't check: QR receipts, a bank or Maya, no number on it).
export function toOurGcash(reading, gcashNumber) {
  if (!reading || reading.app !== 'GCash') return null;
  const ours = maskNumber(gcashNumber), theirs = reading.recipient_number;
  const tail = s => (s.length >= 4 ? s.slice(-4) : '');
  const a = tail(ours), b = tail(theirs);
  if (!/^\d{4}$/.test(a) || !/^\d{4}$/.test(b)) return null;
  return a === b;
}

// What the admin is told about one waiting payment (pure; tests: test/receipt-check.test.js).
// tx: { id, amount, date, reference_no } · reading: stored reading or null
// ctx: { gcashNumber, refIndex (referenceIndex), nameOf: playerId → name, dayLabel: ymd → text }
// → { state: 'none' | 'unreadable' | 'match' | 'flag', flags: [{ key, tone: 'warn'|'err'|'info', label, text }] }
export function receiptFlags(tx, reading, ctx = {}) {
  if (!reading) return { state: 'none', flags: [] };
  if (!reading.readable) return { state: 'unreadable', flags: [{ key: 'unread', tone: 'info', label: 'Couldn’t read', text: 'Check the receipt yourself.' }] };
  const flags = [];
  const peso = n => `₱${Number(n).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
  if (Math.abs(reading.amount - Number(tx.amount)) > 0.5) {
    flags.push({ key: 'amount', tone: 'warn', label: 'Amount differs', text: `Screenshot says ${peso(reading.amount)}, typed ${peso(tx.amount)}. Check GCash for the real amount.` });
  }
  if (reading.status === 'failed' || reading.status === 'processing') {
    flags.push({ key: 'status', tone: reading.status === 'failed' ? 'err' : 'warn', label: reading.status === 'failed' ? 'Failed' : 'Processing', text: `The receipt says the transfer ${reading.status === 'failed' ? 'failed' : 'is still processing'}.` });
  }
  const refs = new Set([String(tx.reference_no || '').replace(/\D/g, ''), reading.reference_no].filter(r => r && r.length >= 6));
  for (const ref of refs) {
    const other = (ctx.refIndex?.get(ref) || []).filter(r => r.id !== tx.id)[0];
    if (other) {
      const who = other.player_id === tx.player_id ? 'their' : `${ctx.nameOf ? ctx.nameOf(other.player_id) : 'another player'}’s`;
      flags.push({ key: 'ref', tone: 'err', label: 'Used before', text: `Same reference as ${who} ${peso(other.amount)} payment on ${ctx.dayLabel ? ctx.dayLabel(other.date) : other.date}.` });
      break;
    }
  }
  const ours = toOurGcash(reading, ctx.gcashNumber);
  if (ours === false) flags.push({ key: 'recipient', tone: 'err', label: 'Not our GCash', text: `Sent to ${reading.recipient_number}${reading.recipient_name ? ` (${reading.recipient_name})` : ''}, not our number.` });
  if (reading.sent_date && tx.date) {
    const d = dayDiff(tx.date, reading.sent_date);
    if (d > 3) flags.push({ key: 'date', tone: 'warn', label: 'Old date', text: `Screenshot is dated ${ctx.dayLabel ? ctx.dayLabel(reading.sent_date) : reading.sent_date}, sent in ${ctx.dayLabel ? ctx.dayLabel(tx.date) : tx.date}. Check it isn’t an old payment.` });
    else if (d < -1) flags.push({ key: 'date', tone: 'warn', label: 'Future date', text: `Screenshot is dated ${ctx.dayLabel ? ctx.dayLabel(reading.sent_date) : reading.sent_date}, after it was sent in.` });
  }
  return { state: flags.length ? 'flag' : 'match', flags, toUs: ours };
}
