// node --test test/seo-autopilot.test.js — the SEO autopilot's pure parts (lib/seo-autopilot.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveRules, applyTuning, TUNING, buildTuningPrompt, buildDiagnosePrompt, problemKey, alertKey, newAlerts, factSeenTwice, nextLinkState, earlyReviewReason } from '../lib/seo-autopilot.js';
import { ROTATION, CHANGE_LOCK_DAYS, REVIEW_LIMITS, checkReviewActions } from '../lib/seo-strategy.js';

test('rules: defaults when nothing is saved, saved values clamped to their bounds', () => {
  const d = effectiveRules('');
  assert.deepEqual(d.rotation, ROTATION);
  assert.equal(d.lockDays, CHANGE_LOCK_DAYS);
  assert.equal(d.pages, REVIEW_LIMITS.pages);
  const r = effectiveRules(JSON.stringify({ minViews: 500, lockDays: 2, pages: 4, cap: 'x' }));
  assert.equal(r.rotation.minViews, TUNING.minViews.max);
  assert.equal(r.lockDays, TUNING.lockDays.min);
  assert.equal(r.pages, 4);
  assert.equal(r.rotation.cap, ROTATION.cap); // not a number: the default
  assert.deepEqual(effectiveRules('{broken').values, d.values);
});

test('rules: saved positions are kept when best stays above worst', () => {
  const r = effectiveRules(JSON.stringify({ minPos: 6, maxPos: 8 }));
  assert.equal(r.rotation.minPos, 6);
  assert.equal(r.rotation.maxPos, 8);
  const c = effectiveRules(JSON.stringify({ minPos: 1, maxPos: 99 })); // clamped into the bounds
  assert.deepEqual([c.rotation.minPos, c.rotation.maxPos], [TUNING.minPos.min, TUNING.maxPos.max]);
});

test('tuning: one step per quarter, inside the bounds, unknown keys turned down', () => {
  const cur = effectiveRules('').values;
  const { next, applied, rejected } = applyTuning(cur, [
    { key: 'minViews', value: 40, reason: 'most rules targets went nowhere' },
    { key: 'lockDays', value: 21, reason: 'changes kept' },
    { key: 'pages', value: cur.pages, reason: 'same' },
    { key: 'bogus', value: 3, reason: '' },
    { key: 'minViews', value: 20, reason: 'twice' },
  ]);
  assert.equal(next.minViews, cur.minViews + TUNING.minViews.step); // 15 → 25, not 40
  assert.equal(applied.find(a => a.key === 'minViews').capped, true);
  assert.equal(next.lockDays, Math.max(TUNING.lockDays.min, cur.lockDays - TUNING.lockDays.step));
  assert.deepEqual(rejected.map(r => r.key).sort(), ['bogus', 'minViews', 'pages']);
});

test('tuning: a change that crosses the best and worst positions is refused whole', () => {
  const cur = { ...effectiveRules('').values, minPos: 6, maxPos: 8 };
  const { next, applied, rejected } = applyTuning(cur, [{ key: 'maxPos', value: 5, reason: '' }]);
  assert.deepEqual(next, cur);
  assert.equal(applied.length, 0);
  assert.ok(rejected.length);
});

test('tuning prompt lists every setting with its range, and the record', () => {
  const p = buildTuningPrompt({ today: '2027-01-02', values: effectiveRules('').values, months: [{ month: '2026-12', clicks: 70, brand: 30 }],
    targets: [{ query: 'delta basketball court', source: 'seed', from: '2026-12-08', state: 'active', status: 'No movement', goal: 4, position: 6.1, started: 6.3 }],
    actions: [{ day: '2026-12-09', page: '/courts/delta-sports-arena', kind: 'description', state: 'kept', outcome: 'views 900 → 1000' }], reviews: [{ day: '2026-12-09', summary: 'Delta description rewritten.' }] });
  for (const k of Object.keys(TUNING)) assert.match(p, new RegExp(`- ${k} = `));
  assert.match(p, /2026-12: 70/);
  assert.match(p, /delta basketball court \| seed/);
  assert.match(p, /Delta description rewritten/);
});

test('diagnosis prompt carries the evidence it was given', () => {
  const p = buildDiagnosePrompt({ kind: 'page', what: 'the check of /courts/pasig failed', detail: 'noindex', url: 'https://x/courts/pasig', head: 'HTTP 200\n<head>', history: ['a: OK'], changes: ['b'] });
  assert.match(p, /a page check/);
  assert.match(p, /noindex/);
  assert.match(p, /HTTP 200/);
  assert.match(p, /CHANGES TO THIS PAGE/);
  assert.doesNotMatch(buildDiagnosePrompt({ kind: 'step', what: 's', detail: 'd' }), /URL:/);
});

test('email: only lines that are new since yesterday count, numbers ignored', () => {
  const y = [{ text: '3 of 15 pages not indexed' }, 'Search Console pull failed'].map(alertKey);
  const today = [{ text: '4 of 15 pages not indexed' }, { text: '/courts/pasig: noindex' }];
  assert.deepEqual(newAlerts(today, y).map(a => a.text), ['/courts/pasig: noindex']);
  assert.equal(newAlerts(today, null).length, 2);
  assert.equal(problemKey('page', 'A  B', '12'), problemKey('page', 'a b', '7'));
});

test('venue facts: same value on two Mondays applies, a big jump or a new value waits', () => {
  const now = Date.parse('2026-12-21T00:00:00Z'), week = 7 * 864e5;
  const old = { after: 3000, at: now - week };
  assert.equal(factSeenTwice(old, { after: 3000 }, now), true);
  assert.equal(factSeenTwice(old, { after: 3000, big: true }, now), false);
  assert.equal(factSeenTwice(old, { after: 3200 }, now), false);
  assert.equal(factSeenTwice(undefined, { after: 3000 }, now), false);
  assert.equal(factSeenTwice({ after: 3000, at: now - 864e5 }, { after: 3000 }, now), false); // a rerun the same week
  assert.equal(factSeenTwice({ after: 3000, at: now, firstAt: now - 2 * week }, { after: 3000 }, now), true);
});

test('venue links: hidden on the second failure, back when it loads, a new URL starts over', () => {
  const u = 'https://venue.ph';
  const a = nextLinkState(undefined, false, u);
  assert.deepEqual([a.fails, a.hidden, a.change], [1, false, '']);
  const b = nextLinkState(a, false, u);
  assert.deepEqual([b.hidden, b.change], [true, 'hide']);
  const c = nextLinkState(b, false, u);
  assert.equal(c.change, ''); // already hidden
  assert.equal(nextLinkState(c, true, u).change, 'restore');
  assert.equal(nextLinkState(b, false, 'https://new.ph').fails, 1);
});

test('early review: two slipping goal targets, 14+ days after the last review, once a month', () => {
  const slip = q => ({ query: q, page: '/x', watch: false, status: { key: 'slipping' } });
  const targets = [slip('a'), slip('b'), { ...slip('c'), watch: true }];
  assert.match(earlyReviewReason({ targets, lastReviewDay: '2026-12-01', today: '2026-12-21' }), /2 targets are slipping/);
  assert.equal(earlyReviewReason({ targets, lastReviewDay: '2026-12-10', today: '2026-12-21' }), '');
  assert.equal(earlyReviewReason({ targets, lastReviewDay: '2026-12-01', today: '2026-12-21', earlyMonth: '2026-12' }), '');
  assert.equal(earlyReviewReason({ targets: [slip('a')], lastReviewDay: '2026-12-01', today: '2026-12-21' }), '');
});

test('review: city pages and /papawis can be rewritten, inside the rolling page limit', () => {
  const pages = {
    '/courts/makati': { kind: 'city', name: 'Makati', open: true, factsText: 'City: Makati' },
    '/papawis': { kind: 'papawis', name: 'Papawis', open: true, factsText: 'Cities: Makati, Mandaluyong and Pasig' },
    '/join': { kind: 'page', name: '/join', open: false, lockedWhy: 'set in code' },
  };
  const act = (page, text) => ({ type: 'title', page, query: 'x', goal: 0, weeks: 0, text, reason: 'r' });
  const data = { actions: [act('/courts/makati', 'Basketball Courts in Makati: Rates and Pickup Runs'), act('/papawis', 'Papawis: Pickup Basketball Runs in Makati and Pasig'), act('/join', 'Join WKND Basketball in Metro Manila Today')] };
  const r = checkReviewActions(data, { today: '2026-12-21', targets: [], pages, pagesLeft: 1 });
  assert.deepEqual(r.ok.map(a => a.page), ['/courts/makati']);
  assert.match(r.rejected.find(x => x.action.page === '/papawis').why, /28-day limit/);
  assert.match(r.rejected.find(x => x.action.page === '/join').why, /only court pages, city pages and \/papawis/);
  assert.equal(checkReviewActions(data, { today: '2026-12-21', targets: [], pages, pagesLeft: 0 }).ok.length, 0);
});
