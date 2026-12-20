// node --test test/money-allocate.test.js — which payment paid which charge (lib/money-allocate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../lib/money-allocate.js';

const c = (id, amount, date, category, season = '', run_date = '') => ({ id, type: 'charge', amount, date, created_at: 0, category, season, run_date });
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

test('a season fee payment pays its own season, then kit and other fees, never a run from Dec 19 on', () => {
  const r = allocate(
    [c('fee4', 1500, '2026-06-01', 'Season Fee', '4'), c('fee5', 5000, '2026-12-01', 'Season Fee', '5'), c('run', 350, '2026-12-20', 'Papawis', '', '2026-12-20'), c('kit', 1200, '2026-12-01', 'Equipment', '5')],
    [p('pay', 6700, '2026-12-21', 'Season Fee', { season: '5' })],
  );
  assert.deepEqual(pairs(r), ['pay>fee4:500', 'pay>fee5:5000', 'pay>kit:1200']);
  assert.equal(r.open.run, 350);
});

test('runs before Dec 19 keep the old rules: credit sent ahead and Season Fee leftovers still pay them', () => {
  const r = allocate(
    [c('fee', 5000, '2026-08-31', 'Season Fee', '4'), c('run1', 250, '2026-09-05', 'Papawis', '', '2026-09-05'), c('run2', 320, '2026-12-08', 'Papawis', '', '2026-12-08')],
    [p('fee+run', 5250, '2026-09-05', 'Season Fee', { season: '4' }), p('ahead', 3000, '2026-11-15', 'Other')],
  );
  assert.deepEqual(pairs(r), ['ahead>run2:320', 'fee+run>fee:5000', 'fee+run>run1:250']);
});

test('season fee money filed under last season waits for the new fee instead of paying runs', () => {
  const r = allocate(
    [c('fee4', 3000, '2026-06-01', 'Season Fee', '4'), c('run', 320, '2026-12-19', 'Papawis', '', '2026-12-19')],
    [p('old', 3000, '2026-06-02', 'Season Fee', { season: '4' }), p('s5', 4400, '2026-12-19', 'Season Fee', { season: '4' })],
  );
  assert.deepEqual(pairs(r), ['old>fee4:3000']);
  assert.equal(r.left.s5, 4400);
  assert.equal(r.open.run, 320);
});

test('money sent before a run day does not pay that run', () => {
  const r = allocate(
    [c('run', 320, '2026-12-19', 'Papawis', '', '2026-12-19')],
    [p('old', 1000, '2026-09-07', 'Other'), p('ahead', 320, '2026-12-13', 'Papawis'), p('none', 500, '2026-11-14')],
  );
  assert.deepEqual(pairs(r), []);
  assert.equal(r.open.run, 320);
});

test('money sent on or after the run day pays it; a named run or a deposit pays it whenever sent', () => {
  const runs = [c('r1', 320, '2026-12-19', 'Papawis', '', '2026-12-19'), c('r2', 320, '2026-12-19', 'Papawis', '', '2026-12-19'), c('r3', 320, '2026-12-19', 'Papawis', '', '2026-12-19')];
  const r = allocate(runs, [
    p('same', 320, '2026-12-19', 'Papawis'),
    p('early', 320, '2026-12-10', '', { target: ['r2'] }),
    p('dep', 320, '2026-12-01', 'Papawis Deposit'),
  ]);
  assert.deepEqual(pairs(r), ['dep>r1:320', 'early>r2:320', 'same>r3:320']);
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

test('run money sent from Dec 19 pays the new run first, not an old run older money covers (JM, 2026-12-21)', () => {
  const r = allocate(
    [c('jersey', 600, '2026-07-08', 'Other'), c('nov14', 320, '2026-11-14', 'Papawis', '4', '2026-11-14'), c('fee', 3400, '2026-12-16', 'Season Fee', '5'), c('dec19', 320, '2026-12-19', 'Papawis', '4', '2026-12-19')],
    [p('july', 920, '2026-07-08'), p('dec20', 320, '2026-12-20', 'Papawis')],
  );
  assert.equal(r.open.dec19, 0, 'the Dec 19 run is paid');
  assert.equal(r.open.nov14, 0, 'the Nov 14 run stays paid by the older money');
  assert.ok(pairs(r).includes('dec20>dec19:320'));
});
