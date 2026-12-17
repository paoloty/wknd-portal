// node --test test/seo-strategy.test.js — the monthly SEO strategy's rules and checks (lib/seo-strategy.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRotation, isIntentSearch, copyProblems, checkReviewActions, judgeChange, judgeWindows, buildReviewPrompt } from '../lib/seo-strategy.js';

const GV = '/courts/gameville-central-park';
const target = (query, over = {}) => ({ query, page: GV, goal: 4, by: '2027-03-08', from: '2026-11-11', watch: false, pinned: false, status: { key: 'ontrack' }, position28: 6, started: 7, ...over });

test('intent searches: what the person is after, not a bare name or our brand', () => {
  assert.equal(isIntentSearch('gameville central park parking'), true);
  assert.equal(isIntentSearch('delta basketball court'), true);
  assert.equal(isIntentSearch('pickup basketball pasig'), true);
  assert.equal(isIntentSearch('the upper deck'), false);
  assert.equal(isIntentSearch('wknd basketball court'), false);
});

test('rules promote a search already showing at 4-12 with enough views', () => {
  const rows = [
    { query: 'upper deck pasig rates', page: '/courts/the-upper-deck-sports-center', impressions: 40, position: 8.2 },
    { query: 'the upper deck', page: '/courts/the-upper-deck-sports-center', impressions: 90, position: 8.8 }, // a bare name
    { query: 'reyes gym photos', page: '/courts/reyes-gym', impressions: 7, position: 7 },                     // too few views
    { query: 'cloverleaf court makati', page: '/players/someone', impressions: 50, position: 6 },            // not a tracked page
    { query: 'gameville basketball court', page: GV, impressions: 30, position: 2.1 },                       // already near the top
  ];
  const { add, retire } = planRotation({ targets: [target('gameville central park parking')], rows, pages: [GV, '/courts/the-upper-deck-sports-center', '/courts/reyes-gym'], today: '2026-12-08' });
  assert.deepEqual(add.map(a => a.query), ['upper deck pasig rates']);
  assert.equal(add[0].goal, 6);
  assert.equal(add[0].by, '2027-03-02');
  assert.equal(retire.length, 0);
});

test('rules never bring back a search that was a target before', () => {
  const rows = [{ query: 'delta basketball court', page: GV, impressions: 40, position: 7 }];
  assert.equal(planRotation({ targets: [], known: ['delta basketball court'], rows, pages: [GV], today: '2026-12-08' }).add.length, 0);
});

test('rules retire a goal that went nowhere for 8 weeks, never a pinned or watch-only one', () => {
  const stalled = { status: { key: 'stalled' }, position28: 7.1, started: 7.2 };
  const targets = [
    target('a parking', stalled),
    target('b parking', { ...stalled, from: '2026-11-20' }),          // only 18 days in
    target('c parking', { ...stalled, pinned: true }),
    target('d name', { ...stalled, watch: true }),
    target('e parking', { status: { key: 'behind' }, position28: 5.5, started: 7.2 }), // off the line but climbing
    target('f parking', { status: { key: 'behind' }, by: '2026-12-01', position28: 6 }), // date passed
    target('g parking', { status: { key: 'behind' }, position28: null, started: null }), // never shown
  ];
  const { retire } = planRotation({ targets, rows: [], pages: [GV], today: '2027-01-10' });
  assert.deepEqual(retire.map(r => r.query), ['a parking', 'f parking', 'g parking']);
});

test('rules stop adding at the cap', () => {
  const targets = Array.from({ length: 19 }, (_, i) => target(`t${i} parking`));
  const rows = ['x', 'y', 'z'].map(q => ({ query: `${q} basketball court`, page: GV, impressions: 30, position: 8 }));
  assert.equal(planRotation({ targets, rows, pages: [GV], today: '2026-12-08' }).add.length, 1);
});

const facts = { name: 'Delta Sports Arena', factsText: 'Name: Delta Sports Arena\nCity: Makati\nFrom ₱2,800 per hour\nOpen 6 AM to 12 midnight\n12 player ratings' };
test('copy: length, tone, the venue name and only numbers from the facts', () => {
  assert.deepEqual(copyProblems('title', 'Delta Sports Arena Makati: ₱2,800 Rates, Photos & Reviews', facts), []);
  assert.match(copyProblems('title', 'Delta Sports Arena Makati: ₱2,500 Rates, Photos & Reviews', facts).join(), /number that isn't in the page's facts \(2500\)/);
  assert.match(copyProblems('title', 'Indoor Basketball Court in Makati: Rates and Photos', facts).join(), /doesn't name/);
  assert.match(copyProblems('title', 'Delta Sports Arena', facts).join(), /characters/);
  assert.match(copyProblems('description', 'Delta Sports Arena in Makati is the BEST indoor basketball court! Photos, rates, parking and how to get there.', facts).join(), /exclamation/);
  assert.deepEqual(copyProblems('description', 'Delta Sports Arena is an indoor basketball court in Makati, open 6 AM to 12 midnight. Rates, photos and 12 player ratings.', facts), []);
});

const ctx = () => ({
  today: '2026-12-08',
  targets: [{ query: 'delta basketball court', page: '/courts/delta-sports-arena', pinned: false }, { query: 'wknd basketball', page: '/', pinned: true }],
  pages: { '/courts/delta-sports-arena': { kind: 'court', open: true, ...facts }, '/courts/locked': { kind: 'court', open: false, lockedWhy: 'changed 9 days ago', ...facts }, '/papawis': { kind: 'page', open: false } },
});
const act = (type, over = {}) => ({ type, page: '', query: '', goal: 0, weeks: 0, text: '', reason: 'because', ...over });
test('review actions: the allowed ones pass with a date worked out', () => {
  const { ok, rejected } = checkReviewActions({ actions: [
    act('add_target', { page: '/papawis', query: 'Pickup Basketball  Pasig', goal: 10, weeks: 12 }),
    act('set_goal', { query: 'delta basketball court', goal: 3, weeks: 8 }),
    act('title', { page: '/courts/delta-sports-arena', query: 'delta sports arena rates', text: 'Delta Sports Arena Makati: ₱2,800 Rates, Photos & Reviews' }),
    act('flag', { page: '/courts/delta-sports-arena', text: 'Delta has no parking info on file. Ask the venue and add it.' }),
  ] }, ctx());
  assert.equal(rejected.length, 0);
  assert.equal(ok[0].query, 'pickup basketball pasig');
  assert.equal(ok[0].by, '2027-03-02');
  assert.equal(ok[1].by, '2027-02-02');
});
test('review actions: everything outside the rules is turned down', () => {
  const { ok, rejected } = checkReviewActions({ actions: [
    act('add_target', { page: '/somewhere-else', query: 'x court', goal: 5, weeks: 8 }),
    act('add_target', { page: '/papawis', query: 'wknd basketball schedule', goal: 1, weeks: 8 }),
    act('add_target', { page: '/papawis', query: 'pickup basketball pasig', goal: 40, weeks: 8 }),
    act('retire_target', { query: 'wknd basketball' }),
    act('retire_target', { query: 'never a target' }),
    act('title', { page: '/courts/locked', text: 'Delta Sports Arena Makati: ₱2,800 Rates, Photos & Reviews' }),
    act('description', { page: '/papawis', text: 'Pickup basketball runs in Makati, Mandaluyong and Pasig every week, with limited slots and a waitlist.' }),
    act('title', { page: '/courts/delta-sports-arena', text: 'Delta Sports Arena Makati: ₱1,999 Rates, Photos & Reviews' }),
    act('delete_page', { page: '/courts/delta-sports-arena' }),
  ] }, ctx());
  assert.equal(ok.length, 0);
  assert.deepEqual(rejected.map(r => r.why.split(' (')[0].split(';')[0]), [
    '/somewhere-else is not a tracked page', 'a search with our own name', 'goal must be 1-15 and 4-26 weeks out', 'pinned by the owner', 'not an active target',
    'locked', 'only court pages, city pages and /papawis can be rewritten', "uses a number that isn't in the page's facts", 'unknown action',
  ]);
});
test('review actions: at most 3 pages rewritten a month', () => {
  const c = ctx();
  for (const n of [1, 2, 3, 4]) c.pages[`/courts/c${n}`] = { kind: 'court', open: true, ...facts };
  const { ok, rejected } = checkReviewActions({ actions: [1, 2, 3, 4].map(n => act('title', { page: `/courts/c${n}`, text: 'Delta Sports Arena Makati: Rates, Photos & Reviews' })) }, c);
  assert.equal(ok.length, 3);
  assert.match(rejected[0].why, /more than 3 page/);
});

test('a change is undone only on a clear drop in views with no more clicks', () => {
  assert.equal(judgeChange({ impressions: 200, clicks: 3 }, { impressions: 120, clicks: 2 }).verdict, 'reverted');
  assert.equal(judgeChange({ impressions: 200, clicks: 3 }, { impressions: 120, clicks: 6 }).verdict, 'kept');
  assert.equal(judgeChange({ impressions: 200, clicks: 3 }, { impressions: 170, clicks: 1 }).verdict, 'kept');
  assert.equal(judgeChange({ impressions: 12, clicks: 0 }, { impressions: 2, clicks: 0 }).verdict, 'kept'); // too few views to call
  assert.deepEqual(judgeWindows('2026-12-10'), { before: { from: '2026-11-12', to: '2026-12-09' }, after: { from: '2026-12-13', to: '2027-01-09' }, ready: '2027-01-09' });
});

test('the review prompt carries the numbers, locks and facts', () => {
  const text = buildReviewPrompt({ today: '2026-12-08', through: '2026-12-05', webSearches: 8, clicks: { cur: { search: 55, brand: 33 }, prev: { search: 45 }, start: 58, goal: 116, by: '2027-03-15' },
    targets: [{ query: 'delta basketball court', page: '/courts/delta-sports-arena', position28: 7.4, prev28: 7.9, started: 7.9, goal: 4, by: '2027-03-08', status: 'On track', views28: 15, clicks28: 0 }],
    rules: { add: [], retire: [] },
    pages: [{ path: '/courts/delta-sports-arena', kind: 'court', title: 'T', description: 'D', open: false, lockedWhy: 'changed 9 days ago', facts: ['Name: Delta Sports Arena'], queries: [{ query: 'delta arena', impressions: 5, clicks: 0, position: 7 }], views: 500, clicks: 2, position: 8.4, indexed: true }] });
  for (const piece of ['55 clicks', 'delta basketball court | /courts/delta-sports-arena | 7.4 | 7.9', 'locked (changed 9 days ago)', 'facts you may use: Name: Delta Sports Arena', 'up to 8 web searches']) assert.ok(text.includes(piece), piece);
});
