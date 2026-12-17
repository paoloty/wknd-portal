// SEO autopilot (Paolo, 2026-12-17: "works without me, adjusts all strategies, fixes errors").
// The pure parts of what runs on top of the monthly review (lib/seo-strategy.js); the jobs
// that use them are in server.js "SEO autopilot".
//   - Tuning: the review's own numbers (how targets rotate, how often a page may change) are
//     settings, not code. Once a quarter Claude reads how past targets and page changes did
//     and moves them, each one inside fixed bounds and by a limited step (TUNING).
//   - Diagnosis: a problem the server can't fix by itself (a page check failing, a step that
//     threw) goes to Claude with the evidence; the cause and the fix land in the email.
//   - Self-healing helpers: a venue fact seen the same on two Mondays applies itself, a venue
//     link that fails two checks in a row is hidden until it loads again, and the email only
//     goes out mid-week when something new needs a look.
import { db } from './portal-db.js';
import { ROTATION, CHANGE_LOCK_DAYS, REVIEW_LIMITS } from './seo-strategy.js';

// ── Tuning ───────────────────────────────────────────────────────────────────────────────
// key → { min, max, step (the most it moves in one quarter), def, what (for Claude and admin) }
export const TUNING = {
  minViews: { min: 8, max: 40, step: 10, def: ROTATION.minViews, what: 'Views in 28 days a search needs before the rules make it a target' },
  minPos: { min: 3, max: 6, step: 1, def: ROTATION.minPos, what: 'Best (lowest) position the rules promote from' },
  maxPos: { min: 8, max: 15, step: 3, def: ROTATION.maxPos, what: 'Worst position the rules promote from' },
  maxAdds: { min: 0, max: 6, step: 2, def: ROTATION.maxAdds, what: 'Targets the rules may add in one month' },
  cap: { min: 10, max: 25, step: 5, def: ROTATION.cap, what: 'Most goal targets at once' },
  weeks: { min: 8, max: 20, step: 4, def: ROTATION.weeks, what: 'Weeks a new rules target gets to reach its goal' },
  retireDays: { min: 42, max: 112, step: 28, def: ROTATION.retireDays, what: 'Days before a target that is not moving gets retired' },
  lockDays: { min: 21, max: 56, step: 14, def: CHANGE_LOCK_DAYS, what: 'Days a page waits between two title/description changes' },
  pages: { min: 1, max: 5, step: 1, def: REVIEW_LIMITS.pages, what: 'Pages whose title or description may change in any 28 days' },
};
const parse = s => { try { const v = typeof s === 'string' ? JSON.parse(s || '{}') : s; return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const clamp = (k, v) => Math.min(TUNING[k].max, Math.max(TUNING[k].min, Math.round(Number(v))));
// The numbers in force: the saved ones where valid, the defaults otherwise.
// raw: the setting's JSON. → { rotation: {...ROTATION}, lockDays, pages, values: { key: n } }
export function effectiveRules(raw) {
  const saved = parse(raw);
  const values = {};
  for (const k of Object.keys(TUNING)) values[k] = Number.isFinite(Number(saved[k])) && saved[k] !== '' && saved[k] != null ? clamp(k, saved[k]) : TUNING[k].def;
  if (values.minPos >= values.maxPos) { values.minPos = TUNING.minPos.def; values.maxPos = TUNING.maxPos.def; }
  const { lockDays, pages, ...rot } = values;
  return { rotation: { ...ROTATION, ...rot }, lockDays, pages, values };
}
// Claude's proposed changes against the bounds. current: effectiveRules().values.
// → { next: values, applied: [{ key, from, to, reason }], rejected: [{ key, value, why }] }
export function applyTuning(current, changes = []) {
  const next = { ...current }, applied = [], rejected = [];
  for (const c of Array.isArray(changes) ? changes : []) {
    const key = String(c?.key || ''), t = TUNING[key], v = Number(c?.value);
    if (!t) { rejected.push({ key, value: c?.value, why: 'not a setting it may change' }); continue; }
    if (!Number.isFinite(v)) { rejected.push({ key, value: c?.value, why: 'not a number' }); continue; }
    if (applied.some(a => a.key === key)) { rejected.push({ key, value: v, why: 'changed twice' }); continue; }
    // One step per quarter at most, then the bounds.
    const from = next[key];
    const to = clamp(key, Math.max(from - t.step, Math.min(from + t.step, v)));
    if (to === from) { rejected.push({ key, value: v, why: v === from ? 'same as now' : `outside ${t.min}-${t.max}` }); continue; }
    next[key] = to;
    applied.push({ key, from, to, reason: String(c?.reason || '').trim().slice(0, 300), capped: to !== Math.round(v) });
  }
  if (next.minPos >= next.maxPos) return { next: current, applied: [], rejected: [...rejected, ...applied.map(a => ({ key: a.key, value: a.to, why: 'best position would not be above the worst' }))] };
  return { next, applied, rejected };
}

export const TUNING_TOOL = {
  name: 'submit_tuning',
  description: 'Hand in the quarterly tuning: a short summary for the owner and the settings to change. Call this once.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['summary', 'changes'],
    properties: {
      summary: { type: 'string', description: 'For the owner, not an SEO person: what the last months showed about how the plan works and what you changed, in plain words. 40 to 100 words.' },
      changes: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['key', 'value', 'reason'],
          properties: {
            key: { type: 'string', enum: Object.keys(TUNING) },
            value: { type: 'integer' },
            reason: { type: 'string', description: 'One sentence with the numbers behind it.' },
          },
        },
      },
    },
  },
};
export const TUNING_SYSTEM = `You tune the rules behind the monthly SEO review of WKND Basketball (wkndbasketball.com), a weekend basketball community in Metro Manila. Each month, rules add search targets and retire stuck ones, then a review rewrites a few page titles and descriptions; each rewrite is judged 28 days later and undone if views fell. Once a quarter you look at how that went and adjust the rules' numbers.

The site gets about 50-100 clicks a month, so every signal is weak. Move a number only when the record shows a pattern, for example: most rules targets retired without moving (be stricter about which searches get promoted, or give them longer), rewrites kept and clicks rising (allow a little more change), rewrites undone (change less often). Leaving everything as it is is a good answer when the record is thin. The server keeps each value inside its bounds and moves it one step at most.

Call submit_tuning once.`;
// packet: { today, values, months: [{ month, clicks, brand }], targets: [...], actions: [...], reviews: [{ day, summary }] }
export function buildTuningPrompt(p) {
  const out = [`Today is ${p.today}.`, '\nSETTINGS NOW (key = value · allowed range · biggest step · what it is)'];
  for (const [k, t] of Object.entries(TUNING)) out.push(`- ${k} = ${p.values[k]} · ${t.min}-${t.max} · ${t.step} · ${t.what}`);
  out.push('\nCLICKS FROM SEARCHES WITHOUT OUR NAME, BY MONTH');
  for (const m of p.months || []) out.push(`- ${m.month}: ${m.clicks} (plus ${m.brand} from our name)`);
  out.push('\nTARGETS (search | added by | set on | state | goal | now | began at | note)');
  for (const t of p.targets || []) out.push(`- ${t.query} | ${t.source} | ${t.from} | ${t.state}${t.status ? ` (${t.status})` : ''} | ${t.watch ? 'watch' : `top ${t.goal}`} | ${t.position ?? '—'} | ${t.started ?? '—'} | ${t.note || ''}`);
  out.push('\nTITLE AND DESCRIPTION CHANGES (day | page | kind | state | outcome)');
  for (const a of p.actions || []) out.push(`- ${a.day} | ${a.page} | ${a.kind} | ${a.state} | ${a.outcome || ''}`);
  if (p.reviews?.length) {
    out.push('\nWHAT THE MONTHLY REVIEWS SAID');
    for (const r of p.reviews) out.push(`- ${r.day}: ${r.summary}`);
  }
  out.push('\nThen call submit_tuning.');
  return out.join('\n');
}

// ── Diagnosis ────────────────────────────────────────────────────────────────────────────
export const DIAGNOSE_TOOL = {
  name: 'submit_diagnosis',
  description: 'Hand in the diagnosis of one problem. Call this once.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['cause', 'fix', 'who', 'confidence'],
    properties: {
      cause: { type: 'string', description: 'What most likely went wrong, in one or two plain sentences.' },
      fix: { type: 'string', description: 'What should be done, in one or two plain sentences. Name the file or function when it is a code fix.' },
      who: { type: 'string', enum: ['wait', 'code', 'owner', 'google'], description: 'wait: it is temporary and should clear by itself; code: a developer must change code; owner: the owner must do something in admin or Search Console; google: only Google can resolve it.' },
      confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    },
  },
};
export const DIAGNOSE_SYSTEM = `You diagnose problems found by the daily SEO checks of WKND Basketball (wkndbasketball.com), a Node.js + Express site with server-rendered pages. You get one problem with its evidence: what the check saw, what changed on the page lately, and for a job step the code that failed. Work out the most likely cause and the fix. Be concrete and brief; the owner reads it in an email and a developer acts on it. Say when the evidence isn't enough. Call submit_diagnosis once.`;
// p: { kind: 'page' | 'step', what, detail, url?, head?, changes?: [string], code?: string, history?: [string] }
export function buildDiagnosePrompt(p) {
  const out = [`PROBLEM (${p.kind === 'page' ? 'a page check' : 'a job step'}): ${p.what}`, `DETAIL: ${p.detail}`];
  if (p.url) out.push(`URL: ${p.url}`);
  if (p.history?.length) out.push(`\nTHE SAME CHECK, MOST RECENT FIRST\n${p.history.join('\n')}`);
  if (p.changes?.length) out.push(`\nCHANGES TO THIS PAGE, LAST 14 DAYS\n${p.changes.join('\n')}`);
  if (p.head) out.push(`\nTHE PAGE AS SERVED NOW (status line and <head>, cut)\n${p.head}`);
  if (p.code) out.push(`\nTHE CODE OF THE STEP\n${p.code}`);
  return out.join('\n');
}
// One problem's identity across days, numbers masked so "3 of 15 pages" and "4 of 15" match.
export const problemKey = (...parts) => parts.map(s => String(s || '').toLowerCase().replace(/\d[\d,.]*/g, '#').replace(/\s+/g, ' ').trim()).join('|').slice(0, 300);

// ── The email: weekly, plus any day something new needs a look ───────────────────────────
export const alertKey = a => problemKey(typeof a === 'string' ? a : a?.text);
// alerts: today's "Needs a look" lines; seen: the keys stored yesterday. → the new ones.
export function newAlerts(alerts, seen) {
  const had = new Set(Array.isArray(seen) ? seen : []);
  return (alerts || []).filter(a => !had.has(alertKey(a)));
}

// ── Venue facts seen twice ───────────────────────────────────────────────────────────────
// old: last Monday's pending change for the same court and field (or undefined); c: today's.
// Same value read on two Mondays (5+ days apart) applies by itself; a big rate jump still waits.
export function factSeenTwice(old, c, now = Date.now()) {
  return !!old && String(old.after) === String(c.after) && now - (old.firstAt || old.at || now) >= 5 * 864e5 && !c.big;
}

// ── Venue links: hidden after two failed checks, back when they load ──────────────────────
// prev: { url, fails, hidden } or undefined; ok: this check; url: the link now on file.
// → { url, fails, hidden, change: 'hide' | 'restore' | '' }
export function nextLinkState(prev, ok, url) {
  const p = prev && prev.url === url ? prev : { url, fails: 0, hidden: false };
  if (ok) return { url, fails: 0, hidden: false, change: p.hidden ? 'restore' : '' };
  const fails = p.fails + 1, hidden = fails >= 2;
  return { url, fails, hidden, change: hidden && !p.hidden ? 'hide' : '' };
}

// ── An early review mid-month ────────────────────────────────────────────────────────────
// Once between two monthly reviews, 14+ days after the last one, when two or more goal
// targets are slipping (a place or more worse than 4 weeks before, on 20+ views). A page that
// isn't on Google doesn't trigger it: a review can't fix that, it can only flag it again.
export function earlyReviewReason({ targets = [], lastReviewDay = '', today, earlyMonth = '' }) {
  if (!lastReviewDay || earlyMonth === today.slice(0, 7)) return '';
  if ((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastReviewDay}T00:00:00Z`)) / 864e5 < 14) return '';
  const slip = targets.filter(t => !t.watch && t.status?.key === 'slipping');
  return slip.length >= 2 ? `${slip.length} targets are slipping (${slip.slice(0, 3).map(t => t.query).join(', ')})` : '';
}

// The newest runs of one kind with their data parsed (the review's own history).
export function seoRunsOfKind(kind, n = 5) {
  return db.prepare('SELECT * FROM seo_runs WHERE kind = ? ORDER BY at DESC LIMIT ?').all(kind, n).map(r => ({ ...r, data: parse(r.data_json) }));
}
// Recent checks of one URL, newest first (for diagnosis and "two days in a row").
export function recentSeoChecks(url, kind = 'page', n = 5) {
  return db.prepare('SELECT * FROM seo_checks WHERE url = ? AND kind = ? ORDER BY at DESC LIMIT ?').all(url, kind, n);
}
