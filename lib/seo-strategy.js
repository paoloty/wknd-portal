// The SEO strategy that adjusts itself (Paolo, 2026-12-08). Once a month, after the usual SEO
// jobs (server.js "SEO strategy"):
//   1. Rules, no AI (planRotation): promote searches that already show at positions 4-12 and
//      say what the person is after; retire goals that went nowhere for 8 weeks.
//   2. Claude reviews the numbers, looks at the live Google results for a few stalled searches,
//      and answers through one tool (REVIEW_TOOL) with a short summary and a list of actions
//      from a fixed set: add / retire / re-goal a target, rewrite a court page's search title or
//      description, or flag something for Paolo.
//   3. The server checks every action (checkReviewActions, copyProblems, an AI fact check) and
//      applies what passes. Titles and descriptions go live by themselves and the email says so
//      (Paolo, 2026-12-08: "you can automate this, just let me know via email").
// Guardrails on a title or description we wrote (seo_actions):
//   - only on court pages, city pages and /papawis (2026-12-17), only from facts already on
//     the page, numbers only from those facts;
//   - a page gets changed at most once in 28 days, 3 pages in any 28 days (both numbers are
//     settings the quarterly tuning may move, lib/seo-autopilot.js TUNING);
//   - it holds only while the automatic text under it is unchanged: when a rate, the hours or
//     the ratings move, ours is dropped and the automatic one (with the new fact) is back;
//   - after 28 days of Google data it is judged: views down 30% with no more clicks = undone;
//   - an admin who types their own title wins, and Undo on the admin page takes ours off.
// This file: the table, the rules and the checks (pure where possible). The job, the Claude
// call and the routes are in server.js; the Claude request itself is lib/ai.js claudeAnalysis.
import { db } from './portal-db.js';
import { queryBucket } from './seo-insights.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS seo_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL,
    before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL DEFAULT '',
    query TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'claude',
    state TEXT NOT NULL DEFAULT 'applied', judged_at INTEGER NOT NULL DEFAULT 0, outcome_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_seo_actions_page ON seo_actions (page, at);
`);
// state: applied (live, not judged yet) · kept (live, passed its 28 days) · reverted (views
// fell) · expired (the facts under it changed) · superseded (an admin typed their own) ·
// replaced (a later one of ours took its place) · undone (Undo on the admin page).
export const LIVE_STATES = ['applied', 'kept'];
const parse = r => { let outcome = {}; try { outcome = JSON.parse(r.outcome_json || '{}'); } catch {} return { ...r, outcome }; };
export function addSeoAction({ page, kind, before = '', after, basis = '', query = '', reason = '', source = 'claude' }) {
  db.prepare("UPDATE seo_actions SET state = 'replaced' WHERE page = ? AND kind = ? AND state IN ('applied', 'kept')").run(page, kind);
  const r = db.prepare('INSERT INTO seo_actions (at, page, kind, before, after, basis, query, reason, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(Date.now(), page, kind, before, after, basis, String(query).slice(0, 120), String(reason).slice(0, 400), source);
  return r.lastInsertRowid;
}
export function getSeoActions({ limit = 60, states = null, since = 0 } = {}) {
  const where = ['at >= ?'], args = [since];
  if (states?.length) { where.push(`state IN (${states.map(() => '?').join(',')})`); args.push(...states); }
  return db.prepare(`SELECT * FROM seo_actions WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ?`).all(...args, limit).map(parse);
}
export function getSeoAction(id) {
  const r = db.prepare('SELECT * FROM seo_actions WHERE id = ?').get(Number(id) || 0);
  return r ? parse(r) : null;
}
export function setSeoActionState(id, state, outcome = null) {
  db.prepare('UPDATE seo_actions SET state = ?, judged_at = ?, outcome_json = COALESCE(?, outcome_json) WHERE id = ?').run(state, Date.now(), outcome ? JSON.stringify(outcome) : null, id);
}
// When a page's title or description was last changed by us (0 = never): the 28-day lock.
export function lastSeoActionAt(page) {
  return db.prepare("SELECT MAX(at) AS at FROM seo_actions WHERE page = ? AND state != 'undone'").get(page)?.at || 0;
}
// How many pages got a title or description of ours since then (the rolling page limit).
export function pagesChangedSince(since) {
  return db.prepare("SELECT COUNT(DISTINCT page) AS n FROM seo_actions WHERE at >= ? AND state != 'undone'").get(since)?.n || 0;
}

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const BRAND = /wknd/i;

// ── 1. The rules ─────────────────────────────────────────────────────────────────────────
export const ROTATION = { minViews: 15, minPos: 4, maxPos: 12, maxAdds: 4, cap: 20, weeks: 12, retireDays: 56 };
export const CHANGE_LOCK_DAYS = 28;
// A search that says what the person is after (a kind of place, rates, parking, photos, a
// pickup game), not just a venue's name.
const INTENT = /\b(basketball|court|courts|photos?|pictures?|pics|booking|book|reserve|reservation|contact|number|pickup|pick up|open play|pa ?laro|near me|for rent)\b/;
export const isIntentSearch = q => !BRAND.test(q) && (queryBucket(q) !== 'name' || INTENT.test(String(q).toLowerCase()));

// targets: the report's target rows (status, position28, started, from, pinned, watch).
// known: every search that was ever a target, retired ones too (the rules never bring one
// back; Claude may). rows: [{ query, page (a path), impressions, position }] over 28 days, one
// per search on the page that shows most. pages: the paths a target may point at.
// → { add: [{ query, page, goal, by, from, group, note }], retire: [{ query, note }] }
export function planRotation({ targets, known = [], rows = [], pages = [], today, rules = ROTATION }) {
  const retire = [];
  for (const t of targets) {
    if (t.watch || t.pinned) continue;
    const key = t.status?.key;
    if (key === 'reached' || key === 'ontrack') continue;
    if (key === 'behind' && today > t.by) { retire.push({ query: t.query, note: `Date passed (${t.by}) at #${t.position28 ?? '—'}, goal was top ${t.goal}.` }); continue; }
    if (daysBetween(t.from, today) < rules.retireDays) continue;
    const moved = t.position28 != null && t.started != null ? t.started - t.position28 : 0;
    if (t.position28 == null) retire.push({ query: t.query, note: `Not shown once in the last 28 days, ${daysBetween(t.from, today)} days in.` });
    else if (moved < 0.5) retire.push({ query: t.query, note: `No movement in ${Math.floor(daysBetween(t.from, today) / 7)} weeks: began at #${t.started ?? '—'}, now #${t.position28}.` });
  }
  const have = new Set([...known, ...targets.map(t => t.query)]);
  const allowed = new Set(pages);
  const open = targets.filter(t => !t.watch && t.status?.key !== 'reached').length - retire.length;
  const room = Math.max(0, Math.min(rules.maxAdds, rules.cap - open));
  const add = rows
    .filter(r => !have.has(r.query) && allowed.has(r.page) && r.impressions >= rules.minViews && r.position >= rules.minPos && r.position <= rules.maxPos && isIntentSearch(r.query))
    .sort((a, b) => b.impressions - a.impressions).slice(0, room)
    .map(r => ({ query: r.query, page: r.page, goal: Math.max(3, Math.floor(r.position) - 2), by: addDays(today, rules.weeks * 7), from: today,
      group: /^\/courts\/[^/]+$/.test(r.page) ? 'venue' : 'general', note: `Shown ${r.impressions} times in 28 days at #${Math.round(r.position * 10) / 10}.` }));
  return { add, retire };
}

// ── 2. Claude's answer ───────────────────────────────────────────────────────────────────
// The pages whose search title and description the review may write. City pages and /papawis
// joined the court pages on 2026-12-17 (written to seo_overrides, server.js).
export const COPY_KINDS = ['court', 'city', 'papawis'];
export const REVIEW_LIMITS = { adds: 5, retires: 5, goals: 6, pages: 3, flags: 5, title: [25, 60], description: [80, 158] };
export const REVIEW_TOOL = {
  name: 'submit_review',
  description: 'Hand in the monthly SEO review: a short summary for the owner and the list of actions for the server to check and apply. Call this once, when the analysis is done.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['summary', 'findings', 'actions'],
    properties: {
      summary: { type: 'string', description: 'For the owner, who is not an SEO person: what moved this month, what you changed and why, in plain words. 60 to 120 words, no jargon, no headings.' },
      findings: { type: 'array', items: { type: 'string' }, description: 'Up to 5 short lines: the facts behind the summary, each with its number (for example what you saw in the Google results for a stalled search).' },
      actions: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['type', 'page', 'query', 'goal', 'weeks', 'text', 'reason'],
          properties: {
            type: { type: 'string', enum: ['add_target', 'retire_target', 'set_goal', 'title', 'description', 'flag'] },
            page: { type: 'string', description: 'The page path, exactly as listed (for example /courts/delta-sports-arena). Empty for retire_target, set_goal and a flag about no one page.' },
            query: { type: 'string', description: 'The search, lower case. For title and description: the search the change is for. Empty for a flag.' },
            goal: { type: 'integer', description: 'add_target and set_goal: the average position to reach. 0 otherwise.' },
            weeks: { type: 'integer', description: 'add_target and set_goal: weeks from today to reach it. 0 otherwise.' },
            text: { type: 'string', description: 'title: the new search title. description: the new search description. flag: what the owner should do, in one or two plain sentences. Empty otherwise.' },
            reason: { type: 'string', description: 'One sentence with the number that justifies it.' },
          },
        },
      },
    },
  },
};

export const REVIEW_SYSTEM = `You are the search analyst for WKND Basketball (wkndbasketball.com), a weekend basketball community in Metro Manila (Makati, Mandaluyong, Pasig) that runs an adult league and pickup runs called Papawis. The site has a page for each court where it plays, city pages listing those courts, and /papawis for pickup runs. Once a month you review the Google Search Console numbers and adjust the plan. The server applies your actions by itself after checking them, and the owner (Paolo, not an SEO person) reads your summary in an email.

What we are after: more clicks from searches that are not our own name. Position is only the means.

What the last months taught us, so you don't repeat it:
- Every court page sits around position 8-9 for its venue's bare name, the pages we worked on and the ones we never touched alike. That position comes from the site's standing (it is young and has few links), not from the page. Venue-name searches also barely click, because the person wants the venue itself. They stay on the list as watch-only.
- Clicks come from searches that say what the person is after: "<venue> basketball court", parking, reviews, photos, rates, where it is, and pickup basketball by city.
- We don't ask venue owners for links, and nothing here can create links. Don't recommend outreach.
- With about 50-100 clicks a month, one page change can't be proven to have worked. Change little, change what the data points at, and leave a page alone when you have no specific reason.

How to work:
- Read the numbers first. Then use web search on a few of the searches that matter most and are stuck (at most the searches you are allowed) to see who ranks above us and what their result offers that ours doesn't: a price in the title, opening hours, photos, a map, reviews. Say what you saw in the findings. The search tool is not Google itself and results differ by place, so treat it as a look at the competition, not as our exact position.
- Each rewrite must serve a search the page already shows for. Put the words those searchers typed into the title or description where they are true, venue name first.
- Your earlier reviews and how their changes did are listed: build on what worked and don't repeat a change that was undone.
- Use only facts given for that page. Every number in your text must appear in that page's facts. Never add a price, hours, a claim or a place that isn't there. If a page lacks a fact searchers want (no rate, no hours, no parking info), don't write around it: flag it, because only a person can get it.
- Our brand is "WKND Basketball" or "WKND". We say "community", not "league", for joining; the league itself can be called a league.
- Plain words, no hype, no ALL CAPS, no emoji, no exclamation marks.

What you may do (anything else is ignored):
- add_target: a search worth a goal, on the page that should rank. Realistic goals: 2-3 places better than now in 8-12 weeks; first page (10) for a search we don't show for yet.
- retire_target: a goal that is not worth chasing any more. Pinned targets can't be retired; flag them instead.
- set_goal: a new goal and date for an active target (for example one that was reached, or one whose date passed but is still moving).
- title / description: a new search title (25-60 characters) or description (80-158 characters) for a page marked open for changes: a court page, a city page or /papawis. The prompt says how many pages may still change and how long a changed page stays locked; one whose title an admin typed is locked too. The home page, /join and /courts stay as they are. A city page title names the city; the /papawis title names Papawis.
- flag: something only the owner can do (get a missing fact, ask Google to index a page, post a link). One or two plain sentences each, at most 5, most useful first.

Doing nothing is a fine answer for a page or a target. An empty actions list is better than a change without a reason. When you are done, call submit_review once.`;

const line = v => String(v ?? '').replace(/\s+/g, ' ').trim();
// The month's numbers as plain text. packet: { today, through, clicks, webSearches, targets,
// pages: [{ path, kind, title, description, autoTitle, autoDescription, open, lockedWhy, facts,
// queries, views, clicks, position, indexed }], rules: { add, retire }, past: [{ at, page, kind,
// after, state, outcome }], changes: [{ day, page, field, by }] }.
export function buildReviewPrompt(p) {
  const out = [`Today is ${p.today}. Google's numbers run through ${p.through}. All numbers are the last 28 days unless they say otherwise.`];
  if (p.limits) out.push(`LIMITS: ${p.limits.pagesLeft} page(s) may still get a new title or description in the 28 days to today (at most ${p.limits.pages} in any 28 days); a changed page is locked for ${p.limits.lockDays} days.`);
  if (p.clicks) out.push(`\nCLICKS\n${p.clicks.cur.search} clicks from searches without our name (${p.clicks.prev.search} in the 28 days before, ${p.clicks.start} when the project began, goal ${p.clicks.goal} by ${p.clicks.by}). ${p.clicks.cur.brand} more from people searching our name.`);
  out.push(`\nTARGETS${p.segment === 'phm' ? ', phones in the Philippines only' : ''} (search | page | now | 4 weeks ago | began at | goal | status | views | clicks)`);
  for (const t of p.targets) out.push(`- ${t.query} | ${t.page} | ${t.position28 ?? 'not shown'} | ${t.prev28 ?? '—'} | ${t.started ?? '—'} | ${t.watch ? 'watch only' : `top ${t.goal} by ${t.by}`}${t.pinned ? ' (pinned)' : ''} | ${t.status} | ${t.views28} | ${t.clicks28}${t.shownPage ? ` | Google shows ${t.shownPage} instead` : ''}`);
  if (p.rules?.add?.length || p.rules?.retire?.length) {
    out.push(`\nTHE RULES ALREADY DID THIS TODAY (you may overrule it)`);
    for (const a of p.rules.add) out.push(`- added "${a.query}" on ${a.page}, goal top ${a.goal} by ${a.by}. ${a.note}`);
    for (const r of p.rules.retire) out.push(`- retired "${r.query}". ${r.note}`);
  }
  out.push(`\nPAGES`);
  for (const g of p.pages) {
    out.push(`\n${g.path} (${g.kind}) · ${g.views} views, ${g.clicks} clicks, average position ${g.position ?? '—'}${g.indexed === false ? ' · NOT INDEXED by Google' : ''}`);
    out.push(`  title now: ${line(g.title) || '(none)'}`);
    out.push(`  description now: ${line(g.description) || '(none)'}`);
    if (COPY_KINDS.includes(g.kind)) out.push(`  title and description: ${g.open ? 'open for changes' : `locked (${g.lockedWhy})`}`);
    else out.push('  title and description: set in code, flag if they should change');
    if (g.facts?.length) out.push(`  facts you may use: ${g.facts.map(line).join(' | ')}`);
    if (g.queries?.length) out.push(`  searches it showed for (views, clicks, position): ${g.queries.map(q => `${q.query} (${q.impressions}, ${q.clicks}, #${q.position})`).join('; ')}`);
  }
  if (p.past?.length) {
    out.push(`\nYOUR EARLIER TITLE AND DESCRIPTION CHANGES (newest first)`);
    for (const a of p.past) out.push(`- ${a.day} ${a.page} ${a.kind}: "${line(a.after)}" → ${a.state}${a.outcome?.why ? ` (${a.outcome.why})` : ''}`);
  }
  if (p.changes?.length) {
    out.push(`\nOTHER CHANGES TO THESE PAGES, LAST 90 DAYS`);
    for (const c of p.changes) out.push(`- ${c.day} ${c.page}: ${c.field} (${c.by})`);
  }
  if (p.reviews?.length) {
    out.push(`\nYOUR EARLIER REVIEWS (newest first)`);
    for (const r of p.reviews) out.push(`- ${r.day}: ${line(r.summary)}${r.findings?.length ? ` Findings: ${r.findings.map(line).join(' / ')}` : ''}`);
  }
  if (p.early) out.push(`\nTHIS IS AN EARLY REVIEW between two monthly ones, because ${p.early}. Look at those searches first.`);
  out.push(`\nYou may run up to ${p.webSearches} web searches. Then call submit_review.`);
  return out.join('\n');
}

// Title or description copy against its page: length, tone, the venue's name, and no number
// that isn't in the page's facts. → a list of problems (empty = fine).
export function copyProblems(kind, text, { name = '', factsText = '' } = {}) {
  const t = String(text || '').trim();
  const [min, max] = REVIEW_LIMITS[kind] || [1, 200];
  const problems = [];
  if (t.length < min || t.length > max) problems.push(`${t.length} characters, needs ${min} to ${max}`);
  if (/[!\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(t)) problems.push('has an exclamation mark or emoji');
  if ((t.match(/\b[A-Z]{5,}\b/g) || []).some(w => !/^(WKND)$/.test(w))) problems.push('has a word in all caps');
  if (/[\n\r<>]/.test(t)) problems.push('has a line break or markup');
  const first = String(name).split(/\s+/)[0];
  if (kind === 'title' && first && !t.toLowerCase().includes(first.toLowerCase())) problems.push(`the title doesn't name ${name}`);
  const digits = s => String(s).replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || [];
  const allowed = new Set(digits(factsText));
  const bad = digits(t).filter(n => !allowed.has(n));
  if (bad.length) problems.push(`uses a number that isn't in the page's facts (${[...new Set(bad)].join(', ')})`);
  return problems;
}

// Claude's actions against the rules above. ctx: { today, targets: active targets, pages:
// { [path]: { kind, name, open, lockedWhy, factsText } } }. → { ok: [action], rejected:
// [{ action, why }] }. Copy that passes here still gets the AI fact check in server.js.
export function checkReviewActions(data, ctx) {
  const ok = [], rejected = [];
  const count = { add_target: 0, retire_target: 0, set_goal: 0, flag: 0 };
  const cap = { add_target: REVIEW_LIMITS.adds, retire_target: REVIEW_LIMITS.retires, set_goal: REVIEW_LIMITS.goals, flag: REVIEW_LIMITS.flags };
  const active = new Map(ctx.targets.map(t => [t.query, t]));
  const changed = new Map(); // page → kinds this run
  // Pages that may still change: the 28-day limit less what changed in that time (an early
  // review mid-month shares the month's allowance).
  const pagesLeft = ctx.pagesLeft ?? REVIEW_LIMITS.pages;
  for (const raw of Array.isArray(data?.actions) ? data.actions : []) {
    const a = { type: String(raw?.type || ''), page: String(raw?.page || '').trim(), query: String(raw?.query || '').toLowerCase().replace(/\s+/g, ' ').trim(),
      goal: Math.round(Number(raw?.goal) || 0), weeks: Math.round(Number(raw?.weeks) || 0), text: String(raw?.text || '').trim(), reason: String(raw?.reason || '').trim().slice(0, 400) };
    const no = why => rejected.push({ action: a, why });
    const page = ctx.pages[a.page];
    if (a.type in cap && count[a.type] >= cap[a.type]) { no(`more than ${cap[a.type]} of these in one month`); continue; }
    const goalOk = a.goal >= 1 && a.goal <= 15 && a.weeks >= 4 && a.weeks <= 26;
    if (a.type === 'add_target') {
      if (!a.query || a.query.length > 80) no('no search given');
      else if (BRAND.test(a.query)) no('a search with our own name');
      else if (!page) no(`${a.page || 'no page'} is not a tracked page`);
      else if (active.has(a.query)) no('already a target');
      else if (!goalOk) no('goal must be 1-15 and 4-26 weeks out');
      else { count.add_target++; ok.push({ ...a, by: addDays(ctx.today, a.weeks * 7) }); }
    } else if (a.type === 'retire_target') {
      const t = active.get(a.query);
      if (!t) no('not an active target');
      else if (t.pinned) no('pinned by the owner');
      else { count.retire_target++; ok.push(a); }
    } else if (a.type === 'set_goal') {
      if (!active.has(a.query)) no('not an active target');
      else if (!goalOk) no('goal must be 1-15 and 4-26 weeks out');
      else { count.set_goal++; ok.push({ ...a, by: addDays(ctx.today, a.weeks * 7) }); }
    } else if (a.type === 'title' || a.type === 'description') {
      const kinds = changed.get(a.page) || new Set();
      if (!page || !COPY_KINDS.includes(page.kind)) no('only court pages, city pages and /papawis can be rewritten');
      else if (!page.open) no(`locked (${page.lockedWhy})`);
      else if (kinds.has(a.type)) no('two of the same change for one page');
      else if (!changed.has(a.page) && changed.size >= pagesLeft) no(pagesLeft ? `more than ${pagesLeft} page(s) this time (the 28-day limit)` : 'no page changes left in the last 28 days');
      else {
        const problems = copyProblems(a.type, a.text, page);
        if (problems.length) no(problems.join('; '));
        else { kinds.add(a.type); changed.set(a.page, kinds); ok.push(a); }
      }
    } else if (a.type === 'flag') {
      if (a.text.length < 10) no('empty flag');
      else { count.flag++; ok.push({ ...a, text: a.text.slice(0, 400) }); }
    } else no('unknown action');
  }
  return { ok, rejected };
}

// ── 3. Judging a change after 28 days of data ────────────────────────────────────────────
// before / after: { impressions, clicks } for the page, 28 days each side of the change.
// Undone only on a clear drop: views down 30% or more (from at least 30) with no more clicks.
export function judgeChange(before, after) {
  const b = { impressions: before?.impressions || 0, clicks: before?.clicks || 0 }, a = { impressions: after?.impressions || 0, clicks: after?.clicks || 0 };
  const drop = b.impressions >= 30 && a.impressions < b.impressions * 0.7 && a.clicks <= b.clicks;
  const why = `views ${b.impressions} → ${a.impressions}, clicks ${b.clicks} → ${a.clicks}`;
  return { verdict: drop ? 'reverted' : 'kept', why, before: b, after: a };
}
// The two 28-day windows around a change made on `day`, and the day Google's data must reach
// before it can be judged (3 days for Google to pick the change up, then 28).
export function judgeWindows(day) {
  return { before: { from: addDays(day, -28), to: addDays(day, -1) }, after: { from: addDays(day, 3), to: addDays(day, 30) }, ready: addDays(day, 30) };
}
