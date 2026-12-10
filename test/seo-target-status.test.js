// node --test test/seo-target-status.test.js — where a target search stands (lib/seo-report.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetStatus } from '../lib/seo-report.js';

const t = { query: 'x basketball court', goal: 4, by: '2027-01-13', from: '2026-11-11' };
const at = (position, impressions = 40) => ({ position, impressions });
const key = (...a) => targetStatus(...a).key;

test('flat at the starting position is not on track', () => {
  // Began at 8.5, still 8.6 four weeks in: the old line from position 50 called this on track.
  assert.equal(targetStatus(t, { cur: at(8.6), prev: at(8.7), base: at(8.5) }, '2026-12-08').label, 'No movement');
});
test('a place or more worse than 4 weeks ago is slipping', () => {
  assert.equal(key(t, { cur: at(10.2), prev: at(8.6), base: at(8.5) }, '2026-12-08'), 'slipping');
});
test('on the line from the start to the goal is on track', () => {
  assert.equal(key(t, { cur: at(6.8), prev: at(8.4), base: at(8.5) }, '2026-12-08'), 'ontrack');
});
test('off the line but climbing is behind', () => {
  assert.equal(key(t, { cur: at(8.0), prev: at(9.5), base: at(8.5) }, '2027-01-05'), 'behind');
});
test('reached needs 10 views in 28 days, not 30 in a week', () => {
  assert.equal(key({ ...t, goal: 1 }, { cur: at(1.04, 12), base: at(1) }, '2027-02-01'), 'reached');
  assert.notEqual(key({ ...t, goal: 1 }, { cur: at(1, 4), base: at(1) }, '2026-12-08'), 'reached');
});
test('a search we never showed for starts from nowhere', () => {
  assert.equal(key(t, { cur: at(30, 12), prev: null, base: null }, '2026-12-08'), 'ontrack');
  assert.equal(key(t, {}, '2026-11-20'), 'waiting');
  assert.equal(targetStatus(t, {}, '2026-12-25').label, 'Not showing yet');
});
test('a target page Google has not indexed says so', () => {
  assert.equal(targetStatus(t, { cur: at(24, 3), indexed: false }, '2026-12-08').label, 'Page not on Google');
});
test('past the date is behind', () => {
  assert.equal(targetStatus(t, { cur: at(6), prev: at(6), base: at(8.5) }, '2027-01-14').label, 'Past the date');
});
test('watch-only searches have no goal but still flag a slide', () => {
  const w = { query: 'venue name', watch: true };
  assert.equal(key(w, { cur: at(8.6), prev: at(8.5) }, '2026-12-08'), 'watch');
  assert.equal(key(w, { cur: at(11.7), prev: at(9.4) }, '2026-12-08'), 'slipping');
});
test('a short climb gets less leeway than a long one', () => {
  // 4.6 → goal 3: sitting at 4.7 six weeks in is not on track.
  const s = { query: 'y', goal: 3, by: '2027-01-13', from: '2026-11-11' };
  assert.equal(key(s, { cur: at(4.7), prev: at(4.6), base: at(4.6) }, '2026-12-23'), 'stalled');
});
test('too few views 4 weeks ago: no slipping or no-movement call', () => {
  assert.equal(key({ query: 'v', watch: true }, { cur: at(7.9, 60), prev: at(6.5, 4) }, '2026-12-08'), 'watch');
  assert.equal(key(t, { cur: at(8.6), prev: at(8.6, 3), base: at(8.5) }, '2026-12-08'), 'behind');
  // 12 views with one far down the results reads a place worse: not a slide.
  assert.equal(key({ query: 'brand', goal: 1, by: '2027-02-03', from: '2026-11-11' }, { cur: at(4.3, 12), prev: at(1.1, 30), base: at(1.1) }, '2026-12-10'), 'behind');
});
test('a target set under two weeks ago is not judged yet', () => {
  const n = { ...t, from: '2026-12-08', by: '2027-03-08' };
  assert.equal(targetStatus(n, { cur: at(9.4), prev: at(7.5), base: at(7.6) }, '2026-12-10').label, 'Just set');
  assert.notEqual(key(n, { cur: at(9.4), prev: at(7.5), base: at(7.6) }, '2026-12-23'), 'waiting');
});
test('under 10 views in 28 days is too few to judge', () => {
  assert.equal(targetStatus(t, { cur: at(12, 6), prev: at(5.5, 30), base: at(5.5) }, '2026-12-10').label, 'Too few views');
});
