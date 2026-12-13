// Removes double registrations: the same person signed up twice, usually after mistyping their
// email (gmail.con) or using a second address (Paolo, 2026-12-13). Pairs are found with the
// same rules POST /register now blocks with (lib/registration-dupes.js).
//
// For each pair it keeps the real account (approved, linked to a player, has logged in, has the
// most history) and deletes the other one only when that is safe:
//   - it has never logged in and isn't an admin
//   - it isn't linked to a different player
//   - nothing else in the database points at it (sign-ups, passkeys, push, nominations...);
//     log tables (email_log, papawis_activity_log...) are history and don't count
//   - both have the same name (a different name, e.g. two test accounts, is for a person to judge)
// Anything else is listed under "Check by hand" and left alone.
//
//   node scripts/dedupe-registrations.js           lists what it would delete, writes nothing
//   node scripts/dedupe-registrations.js --apply   backs up the database, then deletes them
import { db } from '../lib/portal-db.js';
import { findDuplicates, nameKey } from '../lib/registration-dupes.js';

const apply = process.argv.includes('--apply');
const regs = db.prepare('SELECT * FROM registrations ORDER BY created_at').all();

// Every text column in every other table, so a reference is found wherever it lives.
const refColumns = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'registrations'")
  .all()
  .flatMap(({ name }) => db.prepare(`PRAGMA table_info("${name}")`).all()
    .filter(c => !c.type || /TEXT|CHAR|CLOB/i.test(c.type))
    .map(c => ({ table: name, col: c.name })));
const isLog = t => /(^|_)logs?$|_log_/.test(t);
function references(id, { logs = false } = {}) {
  const hits = [];
  for (const { table, col } of refColumns) {
    if (!logs && isLog(table)) continue;
    const n = db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${col}" = ?`).get(id).n;
    if (n) hits.push(`${table}.${col} ×${n}`);
  }
  return hits;
}

const refCache = new Map();
const refsOf = id => (refCache.has(id) ? refCache.get(id) : refCache.set(id, references(id)).get(id));

// Higher = more clearly the account to keep.
const score = r => (r.status === 'approved' ? 1000 : r.status === 'pending' ? 100 : 0)
  + (r.player_id ? 500 : 0) + (r.is_admin ? 5000 : 0)
  + (r.last_login_at ? 300 : 0) + (r.password_hash ? 50 : 0)
  + refsOf(r.id).length * 20
  + (Number(r.last_seen_at) || Number(r.last_login_at) || 0) / 1e13;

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

const toDelete = [];
const byHand = [];
for (const group of clusters.values()) {
  if (group.length < 2) continue;
  const [keep, ...rest] = [...group].sort((a, b) => score(b) - score(a));
  for (const dup of rest) {
    const why = [];
    if (dup.last_login_at) why.push('has logged in');
    if (dup.is_admin) why.push('is an admin');
    if (nameKey(dup.full_name) !== nameKey(keep.full_name)) why.push('different name');
    if (dup.player_id && dup.player_id !== keep.player_id) why.push('linked to a different player');
    const refs = refsOf(dup.id);
    if (refs.length) why.push(`referenced by ${refs.join(', ')}`);
    (why.length ? byHand : toDelete).push({ keep, dup, reason: reasonsFor.get(dup.id), why });
  }
}

console.log(`${regs.length} registrations, ${toDelete.length + byHand.length} duplicates found.\n`);
console.log(`Delete (${toDelete.length}):`);
for (const { keep, dup, reason } of toDelete) {
  console.log(`  ✗ ${fmt(dup)}\n    keep ${fmt(keep)}\n    (${reason})`);
}
console.log(`\nCheck by hand (${byHand.length}):`);
for (const { keep, dup, reason, why } of byHand) {
  console.log(`  ? ${fmt(dup)}\n    keep ${fmt(keep)}\n    (${reason}; left alone: ${why.join('; ')})`);
}

if (!apply) { console.log('\nNothing written. Run again with --apply.'); process.exit(0); }
if (!toDelete.length) { console.log('\nNothing to delete.'); process.exit(0); }

const backup = `${db.name}.before-dedupe-registrations-${new Date().toISOString().slice(0, 10)}`;
await db.backup(backup);
console.log(`\nBackup: ${backup}`);

const del = db.prepare('DELETE FROM registrations WHERE id = ?');
db.transaction(() => {
  for (const { dup } of toDelete) {
    if (references(dup.id).length) throw new Error(`${dup.full_name} gained a reference while running; nothing deleted.`);
    del.run(dup.id);
  }
})();
console.log(`Deleted ${toDelete.length} duplicate registration${toDelete.length === 1 ? '' : 's'}.`);
