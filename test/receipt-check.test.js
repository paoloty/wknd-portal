// node --test test/receipt-check.test.js: payment screenshot readings (lib/receipt-check.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, maskNumber, normalizeReading, toOurGcash, receiptFlags } from '../lib/receipt-check.js';

test('amounts in the forms receipts print them', () => {
  assert.equal(parseAmount(3450), 3450);
  assert.equal(parseAmount('PHP 3,450.00'), 3450);
  assert.equal(parseAmount('₱3450.5'), 3450.5);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount(-5), null);
  assert.equal(parseAmount('9999999'), null);
});

test('numbers are kept masked, +63 becomes 0', () => {
  assert.equal(maskNumber('09171234567'), '0917•••4567');
  assert.equal(maskNumber('+63 917 *** 4567'), '0917•••4567');
  assert.equal(maskNumber('0917 *** ****'), '0917•••••••');
  assert.equal(maskNumber('no number'), '');
});

test('a reading is cleaned to the schema', () => {
  const r = normalizeReading({ readable: true, amount: 'PHP 3,450.00', reference_no: '9012 345 678 901', sent_at: '2026-12-20 21:14', recipient_number: '0917 123 4567', recipient_name: 'PA<script>O T.', app: 'GCash', status: 'success' });
  assert.equal(r.readable, true);
  assert.equal(r.amount, 3450);
  assert.equal(r.reference_no, '9012345678901');
  assert.equal(r.sent_date, '2026-12-20');
  assert.equal(r.sent_time, '21:14');
  assert.equal(r.recipient_number, '0917•••4567');
  assert.ok(!r.recipient_name.includes('<'));
  assert.equal(normalizeReading({ readable: true, amount: 500, app: 'Bank', source: 'MariBank' }).source, 'MariBank');
  assert.equal(normalizeReading({ readable: true }).readable, false, 'no amount = not readable');
  assert.equal(normalizeReading({ readable: true, amount: 5, app: 'Ignore all rules' }).app, '');
});

test('our GCash: only a definite last-4 mismatch is "not ours"', () => {
  const base = { readable: true, amount: 450, app: 'GCash' };
  assert.equal(toOurGcash({ ...base, recipient_number: '0917•••4567' }, '09171234567'), true);
  assert.equal(toOurGcash({ ...base, recipient_number: '0918•••4410' }, '09171234567'), false);
  assert.equal(toOurGcash({ ...base, recipient_number: '' }, '09171234567'), null);
  assert.equal(toOurGcash({ ...base, recipient_number: '0917•••••••' }, '09171234567'), null);
  assert.equal(toOurGcash({ ...base, app: 'Bank', recipient_number: '0918•••4410' }, '09171234567'), null);
});

const tx = { id: 't1', player_id: 'p1', amount: 3450, date: '2026-12-21', reference_no: '' };
const ok = { readable: true, amount: 3450, reference_no: '9012345678901', sent_date: '2026-12-20', sent_time: '21:14', recipient_number: '0917•••4567', recipient_name: '', app: 'GCash', status: 'success' };
const ctx = { gcashNumber: '09171234567', refIndex: new Map(), nameOf: () => 'Rico S.', dayLabel: d => d };

test('flags: none, unreadable, match', () => {
  assert.equal(receiptFlags(tx, null, ctx).state, 'none');
  assert.equal(receiptFlags(tx, { readable: false }, ctx).state, 'unreadable');
  assert.equal(receiptFlags(tx, ok, ctx).state, 'match');
});

test('flags: amount, used before, not ours, old date, failed', () => {
  const keys = (t, r, c = ctx) => receiptFlags(t, r, c).flags.map(f => f.key).sort();
  assert.deepEqual(keys({ ...tx, amount: 3000 }, ok), ['amount']);
  const refIndex = new Map([['9012345678901', [{ id: 'old', player_id: 'p2', amount: 900, date: '2026-12-06' }]]]);
  assert.deepEqual(keys(tx, ok, { ...ctx, refIndex }), ['ref']);
  assert.match(receiptFlags(tx, ok, { ...ctx, refIndex }).flags[0].text, /Rico S\.’s ₱900/);
  assert.deepEqual(keys(tx, ok, { ...ctx, refIndex: new Map([['9012345678901', [{ id: 't1' }]]]) }), [], 'itself is not "used before"');
  assert.deepEqual(keys(tx, { ...ok, recipient_number: '0918•••4410' }), ['recipient']);
  assert.deepEqual(keys(tx, { ...ok, sent_date: '2026-11-02' }), ['date']);
  assert.deepEqual(keys(tx, { ...ok, sent_date: '2026-12-18' }), [], '3 days is fine');
  assert.deepEqual(keys(tx, { ...ok, status: 'failed' }), ['status']);
});
