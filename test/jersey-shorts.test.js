import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortsPhase, shortsPrice, shortsLabel } from '../lib/jersey.js';

const today = '2026-12-20';
const base = { status: 'confirmed', shorts_submitted_at: 0, jersey_shorts: 'L' };

test('shorts are open only to confirmed players with a jersey in, while on and not locked', () => {
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: true, today }).due, true);
  assert.equal(shortsPhase({ signup: base, on: false, jerseyIn: true, today }).open, false);
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: false, today }).open, false);
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: true, locked: true, today }).open, false);
  assert.equal(shortsPhase({ signup: { ...base, status: 'waitlisted' }, on: true, jerseyIn: true, today }).open, false);
});

test('an answer, including no shorts, clears the ask', () => {
  const ph = shortsPhase({ signup: { ...base, shorts_submitted_at: 1, jersey_shorts: '' }, on: true, jerseyIn: true, today });
  assert.equal(ph.due, false);
  assert.equal(ph.none, true);
});

test('the gate starts 2 days before the shorts deadline', () => {
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: true, deadline: '2026-12-23', today }).gate, false);
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: true, deadline: '2026-12-22', today }).gate, true);
  assert.equal(shortsPhase({ signup: base, on: true, jerseyIn: true, deadline: '2026-12-19', today }).gate, true);
});

test('price: base, plus a step per size past XL; nothing for no shorts', () => {
  const p = { shortPrice: 550, step: 50 };
  assert.equal(shortsPrice('L', p), 550);
  assert.equal(shortsPrice('XL', p), 550);
  assert.equal(shortsPrice('2XL', p), 600);
  assert.equal(shortsPrice('5XL', p), 750);
  assert.equal(shortsPrice('', p), 0);
  assert.equal(shortsPrice('L', { ...p, pocketsPrice: 100, pockets: true }), 650);
  assert.equal(shortsPrice('2XL', { ...p, pocketsPrice: 100, pockets: true }), 700);
  assert.equal(shortsPrice('L', { ...p, pocketsPrice: 100, pockets: false }), 550);
  assert.equal(shortsPrice('', { ...p, pocketsPrice: 100, pockets: true }), 0);
});

test('label', () => {
  assert.equal(shortsLabel({ size: 'L', pockets: true, number: true, jerseyNumber: '23' }), 'L, pockets, #23');
  assert.equal(shortsLabel({ size: 'M', number: false }), 'M, no number');
  assert.equal(shortsLabel({}), 'No shorts');
});
