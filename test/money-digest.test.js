// node --test test/money-digest.test.js — when the weekly money digest and the ban quiet hours apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../lib/portal-db.js';
import { moneyDigestDue } from '../lib/money-digest.js';
import { inQuietHours } from '../lib/balance-reminders.js';

const manila = s => Date.parse(`${s}+08:00`);

test('ban quiet hours: 9 PM to 8 AM Manila', () => {
  assert.equal(inQuietHours(manila('2026-12-14T20:59:00')), false);
  assert.equal(inQuietHours(manila('2026-12-14T21:00:00')), true);
  assert.equal(inQuietHours(manila('2026-12-15T07:59:00')), true);
  assert.equal(inQuietHours(manila('2026-12-15T08:00:00')), false);
});

test('digest: Mondays from 9 AM, once a week', () => {
  const keep = db.prepare("SELECT value FROM site_settings WHERE key = 'money_digest_week'").get();
  try {
    db.prepare("DELETE FROM site_settings WHERE key = 'money_digest_week'").run();
    assert.equal(moneyDigestDue(manila('2026-12-14T08:59:00')), null);
    assert.equal(moneyDigestDue(manila('2026-12-14T09:00:00')), '2026-12-14');
    assert.equal(moneyDigestDue(manila('2026-12-15T10:00:00')), null);
    db.prepare("INSERT INTO site_settings (key, value, updated_at) VALUES ('money_digest_week', '2026-12-14', 0)").run();
    assert.equal(moneyDigestDue(manila('2026-12-14T15:00:00')), null);
    assert.equal(moneyDigestDue(manila('2026-12-21T09:30:00')), '2026-12-21');
  } finally {
    db.prepare("DELETE FROM site_settings WHERE key = 'money_digest_week'").run();
    if (keep) db.prepare("INSERT INTO site_settings (key, value, updated_at) VALUES ('money_digest_week', ?, 0)").run(keep.value);
  }
});
