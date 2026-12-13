// Silently rejects double registrations: the same person signed up twice, usually after
// mistyping their email (gmail.con) or using a second address (Paolo, 2026-12-13). Pairs are
// found with the same rules POST /register now blocks with (lib/registration-dupes.js).
//
// For each group it keeps the real account (approved, linked to a player, has logged in, has the
// most history). Every other copy that is still pending is set to rejected, with no email (the
// address is usually the mistyped one) and a note saying which account it duplicates. Nothing
// is deleted. Approved copies are never touched, nor ones that have logged in or are admins;
// those are listed under "Left alone" for a person to look at.
//
//   node scripts/dedupe-registrations.js           lists what it would change, writes nothing
//   node scripts/dedupe-registrations.js --apply   backs up the database, then rejects them
import { db } from '../lib/portal-db.js';
import { findDuplicates } from '../lib/registration-dupes.js';

const apply = process.argv.includes('--apply');
const regs = db.prepare('SELECT * FROM registrations ORDER BY created_at').all();

// Higher = more clearly the account to keep.
const score = r => (r.status === 'approved' ? 1000 : r.status === 'pending' ? 100 : 0)
  + (r.player_id ? 500 : 0) + (r.is_admin ? 5000 : 0)
  + (r.last_login_at ? 300 : 0) + (r.password_hash ? 50 : 0)
  + (Number(r.last_seen_at) || Number(r.last_login_at) || Number(r.created_at) || 0) / 1e13;

// Group pairs into clusters (A~B, B~C → one person).
const parent = new Map(regs.map(r => [r.id, r.id]));
const find = id => (parent.get(id) === id ? id : (parent.set(id, find(parent.get(id))), parent.get(id)));
const reasonsFor = new Map();
for (const r of regs) {
  for (const d of findDuplicates(r, regs)) {
    parent.set(find(r.id), find(d.reg.id));
    reasonsFor.set(d.reg.id, d.reason);
    reasonsFor.set(r.id, d.reason);
  }
}
const clusters = new Map();
for (const r of regs) {
  const root = find(r.id);
  if (!clusters.has(root)) clusters.set(root, []);
  clusters.get(root).push(r);
}

const fmt = r => `${r.full_name} <${r.email}> ${r.phone || '-'} · ${r.status}${r.player_id ? ' · player' : ''}${r.last_login_at ? ' · has logged in' : ''}${r.is_admin ? ' · ADMIN' : ''} · ${new Date(r.created_at).toISOString().slice(0, 10)}`;

const toReject = [];
const leftAlone = [];
for (const group of clusters.values()) {
  if (group.length < 2) continue;
  const [keep, ...rest] = [...group].sort((a, b) => score(b) - score(a));
  for (const dup of rest) {
    if (dup.status === 'rejected') continue;              // already out of the way
    const why = [];
    if (dup.status === 'approved') why.push('approved');
    if (dup.last_login_at) why.push('has logged in');
    if (dup.is_admin) why.push('is an admin');
    (why.length ? leftAlone : toReject).push({ keep, dup, reason: reasonsFor.get(dup.id), why });
  }
}

console.log(`${regs.length} registrations.\n`);
console.log(`Reject silently (${toReject.length}):`);
for (const { keep, dup, reason } of toReject) {
  console.log(`  ✗ ${fmt(dup)}\n    keep ${fmt(keep)}\n    (${reason})`);
}
console.log(`\nLeft alone (${leftAlone.length}):`);
for (const { keep, dup, reason, why } of leftAlone) {
  console.log(`  ? ${fmt(dup)}\n    other ${fmt(keep)}\n    (${reason}; ${why.join(', ')})`);
}

if (!apply) { console.log('\nNothing written. Run again with --apply.'); process.exit(0); }
if (!toReject.length) { console.log('\nNothing to reject.'); process.exit(0); }

const backup = `${db.name}.before-dedupe-registrations-${new Date().toISOString().slice(0, 10)}`;
await db.backup(backup);
console.log(`\nBackup: ${backup}`);

// Same columns the admin Reject sets, minus the email. Only a row still pending is changed.
const reject = db.prepare(`UPDATE registrations SET status = 'rejected', notes = ? WHERE id = ? AND status = 'pending'`);
let n = 0;
db.transaction(() => {
  for (const { keep, dup } of toReject) {
    const note = `Duplicate of ${keep.full_name} <${keep.email}>, rejected silently ${new Date().toISOString().slice(0, 10)}.`;
    n += reject.run(dup.notes ? `${dup.notes}\n${note}` : note, dup.id).changes;
  }
})();
console.log(`Rejected ${n} duplicate registration${n === 1 ? '' : 's'}, no emails sent.`);
