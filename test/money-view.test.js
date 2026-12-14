// node --test test/money-view.test.js — what a player sees about their money (lib/money-view.js).
// Rows are written inside a transaction that is always rolled back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../lib/portal-db.js';
import { playerMoneyView, moneyLabel, suggestPaymentCategory } from '../lib/money-view.js';

const PID = 'test-money-view-player';
const add = (id, type, amount, date, category = '', extra = {}) => db.prepare(`INSERT INTO transaction_ledger
  (id, player_id, amount, type, payment_method, date, status, notes, reference_no, season, category, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'typed note', '', ?, ?, ?)`)
  .run(id, PID, amount, type, extra.method || '', date, extra.status || 'confirmed', extra.season || '', category, Date.parse(date));
const inRollback = fn => { try { db.transaction(() => { fn(); throw new Error('rollback'); })(); } catch (e) { if (e.message !== 'rollback') throw e; } };

test('labels are generated, never the typed notes', () => {
  assert.equal(moneyLabel({ type: 'charge', category: 'Season Fee', season: '5' }), 'Season 5 fee');
  assert.equal(moneyLabel({ type: 'charge', category: 'Penalty' }), 'Fine');
  assert.equal(moneyLabel({ type: 'charge', category: '', notes: 'secret' }), 'Charge');
  assert.equal(moneyLabel({ type: 'payment', category: 'Other', payment_method: 'GCash' }), 'Payment · GCash');
  assert.equal(moneyLabel({ type: 'payment', category: 'Papawis Deposit' }), 'Papawis deposit');
});

test('history runs the balance oldest first and shows newest first; pending and voided never count', () => {
  inRollback(() => {
    add('mv1', 'charge', 5000, '2026-11-01', 'Season Fee', { season: '5' });
    add('mv2', 'payment', 2000, '2026-11-05', 'Season Fee', { method: 'GCash' });
    add('mv3', 'payment', 1000, '2026-11-06', 'Other', { status: 'pending' });
    add('mv4', 'payment', 9999, '2026-11-07', 'Other', { status: 'voided' });
    const v = playerMoneyView(PID);
    assert.equal(v.balance, 3000);
    assert.deepEqual(v.history.map(h => [h.label, h.after, h.pending]), [
      ['Payment', 3000, true],
      ['Payment · GCash', 3000, false],
      ['Season 5 fee', 5000, false],
    ]);
    assert.deepEqual(v.pending.map(p => p.amount), [1000]);
    assert.deepEqual(v.owed.map(l => [l.id, l.kind, l.label, l.amount]), [['mv1', 'fee', 'Season 5 fee (rest)', 3000]]);
    assert.equal(suggestPaymentCategory(PID, 1500), 'Season Fee');
    assert.equal(suggestPaymentCategory(PID, 500, 'Papawis Deposit'), 'Papawis Deposit');
  });
});

test('credit shows as nothing owed', () => {
  inRollback(() => {
    add('mv5', 'payment', 700, '2026-11-01', 'Papawis Deposit');
    const v = playerMoneyView(PID);
    assert.equal(v.balance, -700);
    assert.deepEqual(v.owed, []);
    assert.equal(v.history[0].after, -700);
  });
});
