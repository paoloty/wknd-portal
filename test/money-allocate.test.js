// node --test test/money-allocate.test.js — which payment paid which charge (lib/money-allocate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../lib/money-allocate.js';

const c = (id, amount, date, category, season = '') => ({ id, type: 'charge', amount, date, created_at: 0, category, season });
const p = (id, amount, date, category = '', extra = {}) => ({ id, type: 'payment', amount, date, created_at: 0, category, season: extra.season || '', target: extra.target || [] });
const pairs = r => r.allocations.map(a => `${a.payment_id}>${a.charge_id}:${a.amount}`).sort();

test('a category payment pays its own kind first, oldest first', () => {
  const r = allocate(
    [c('fee', 5000, '2026-10-01', 'Season Fee', '5'), c('run1', 350, '2026-10-05', 'Papawis'), c('run2', 350, '2026-10-12', 'Papawis')],
    [p('pay', 350, '2026-10-13', 'Papawis')],
  );
  assert.deepEqual(pairs(r), ['pay>run1:350']);
  assert.equal(r.open.run2, 350);
  assert.equal(r.open.fee, 5000);
});

test('unaimed money pays runs and fines before the season fee', () => {
  const r = allocate(
    [c('fee', 5000, '2026-10-01', 'Season Fee', '5'), c('run', 350, '2026-10-05', 'Papawis'), c('fine', 500, '2026-10-06', 'Penalty')],
    [p('pay', 1000, '2026-10-13', '')],
  );
  assert.deepEqual(pairs(r), ['pay>fee:150', 'pay>fine:500', 'pay>run:350']);
});

test('a named charge is paid even when an earlier payment aimed by category could take it', () => {
  const r = allocate(
    [c('run1', 350, '2026-10-05', 'Papawis'), c('run2', 350, '2026-10-12', 'Papawis')],
    [p('early', 350, '2026-10-06', 'Papawis'), p('late', 350, '2026-10-13', 'Papawis', { target: ['run1'] })],
  );
  assert.deepEqual(pairs(r), ['early>run2:350', 'late>run1:350']);
});

test('a season fee payment pays its own season, the rest goes on to other charges', () => {
  const r = allocate(
    [c('fee4', 3000, '2026-06-01', 'Season Fee', '4'), c('fee5', 5000, '2026-10-01', 'Season Fee', '5'), c('run', 350, '2026-10-05', 'Papawis')],
    [p('pay', 5500, '2026-10-02', 'Season Fee', { season: '5' })],
  );
  assert.deepEqual(pairs(r), ['pay>fee4:150', 'pay>fee5:5000', 'pay>run:350']);
});

test('a deposit only ever pays runs; what is left stays as credit', () => {
  const r = allocate(
    [c('fee', 5000, '2026-10-01', 'Season Fee', '5'), c('run', 350, '2026-10-05', 'Papawis')],
    [p('dep', 700, '2026-10-01', 'Papawis Deposit')],
  );
  assert.deepEqual(pairs(r), ['dep>run:350']);
  assert.equal(r.left.dep, 350);
  assert.equal(r.open.fee, 5000);
});

test('centavos add up exactly', () => {
  const r = allocate([c('a', 0.1, '2026-10-01', 'Other'), c('b', 0.2, '2026-10-02', 'Other')], [p('x', 0.3, '2026-10-03')]);
  assert.equal(r.open.a, 0);
  assert.equal(r.open.b, 0);
  assert.equal(r.left.x, 0);
});
