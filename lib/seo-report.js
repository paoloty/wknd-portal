// The SEO report: what the daily email and /admin/seo/report show, built from the stored
// Search Console rows (seo_daily), our page checks (seo_checks) and the change log
// (seo_changes). Reads only; the jobs that fill those tables are in server.js (SEO jobs).
import { getSeoLatestDate, getSeoPhmLatestDate, getSeoTotals, getSeoFirstSeen, getSeoWeekly, getLatestSeoChecks, getSeoChanges, getLastSeoRun } from './portal-db.js';
import { getSeoTargets, SEO_PROJECT_START } from './seo-targets.js';
import { seoTargetNumbers, seoNearWins, seoCannibalisation, seoWatchRollup, seoRecentFailedRuns } from './seo-insights.js';

// The searches we're trying to win live in the database (lib/seo-targets.js, seeded from the
// 2026-12-08 list) so the monthly strategy run can change them; getSeoTargets() is the list.
const GV = '/courts/gameville-central-park', AC = '/courts/activate-hoop-arena', DL = '/courts/delta-sports-arena';
// The main pages (paths on the live site), the four main pages first. These get goals, the
// weekly AI court notes, the venue link check and title suggestions. Every other live court
// page, city page, /courts and /join are watched (server.js seoWatchPages): checked daily,
// rolled up on Mondays, no goals.
export const SEO_PAGES = ['/', GV, AC, DL, '/courts/mandaluyong', '/courts/pasig', '/courts', '/join', '/papawis'];
// The goal the targets serve (2026-12-08): clicks from searches that aren't our own name, per
// 28 days, at CLICK_GOAL.times the 28 days before the project started, by CLICK_GOAL.by.
export const SEO_CLICK_GOAL = { times: 2, by: '2027-03-15' };
const BRAND = /wknd/i;

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const round1 = n => Math.round(n * 10) / 10;

// Where a target stands, judged on 28 days (a week of our traffic is too few views to trust)
// against where the search really started, not against position 50:
//   cur / prev: its numbers in the last 28 days and the 28 before; base: around the day the
//   target was set (null = we had never shown for it, so it does start from nowhere);
//   indexed: false when Google's index check says the target page isn't on Google.
// reached (at or under the goal on 10+ views) · on track (on the straight line from the start
// to the goal, with a little leeway) · slipping (a place or more worse than 4 weeks ago) · no
// movement (off the line and under half a place better) · behind · past the date.
// Not judged yet: a target set under 2 weeks ago ("Just set": its starting position still
// includes these days) and one with under 10 views in the 28 days ("Too few views").
// Watch-only searches have no goal: "Watch only", or "Slipping".
export function targetStatus(t, { cur = null, prev = null, base = null, indexed = true } = {}, today) {
  const seen = x => !!(x && x.impressions);
  // 4 weeks ago only counts with 20+ views on both sides: under that, one view far down the
  // results moves the average by a place or more (the brand search read 14 on 3 views).
  const both = seen(cur) && seen(prev) && cur.impressions >= 20 && prev.impressions >= 20;
  const slid = both && cur.position - prev.position >= 1;
  if (t.watch) return slid ? { key: 'slipping', label: 'Slipping' } : { key: 'watch', label: 'Watch only' };
  const start = t.from || SEO_PROJECT_START;
  const elapsed = Math.min(1, Math.max(0, daysBetween(start, today) / Math.max(1, daysBetween(start, t.by))));
  if (seen(cur) && cur.impressions >= 10 && round1(cur.position) <= t.goal) return { key: 'reached', label: 'Reached' };
  if (today > t.by) return { key: 'behind', label: 'Past the date' };
  if (!indexed) return { key: 'behind', label: 'Page not on Google' };
  if (!seen(cur)) return elapsed > 0.5 ? { key: 'behind', label: 'Not showing yet' } : { key: 'waiting', label: 'Not showing yet' };
  if (daysBetween(start, today) < 14) return { key: 'waiting', label: 'Just set' };
  if (cur.impressions < 10) return { key: 'waiting', label: 'Too few views' };
  const from = seen(base) ? base.position : 50;
  const expected = from - (from - t.goal) * elapsed;
  // Leeway: a quarter of the climb, at most a place (a full place would hide a 1.5-place goal).
  const leeway = Math.max(0.3, Math.min(1, Math.abs(from - t.goal) * 0.25));
  if (cur.position <= expected + leeway) return { key: 'ontrack', label: 'On track' };
  if (slid) return { key: 'slipping', label: 'Slipping' };
  if (both && prev.position - cur.position < 0.5) return { key: 'stalled', label: 'No movement' };
  return { key: 'behind', label: 'Behind' };
}

// Clicks between two dates: all of them (the page rows, which also count searches Google keeps
// private), the ones from searches with our name in them, and the rest.
export function seoClicks({ from, to }) {
  const sum = rows => rows.reduce((a, r) => a + r.clicks, 0);
  const total = sum(getSeoTotals({ from, to, by: 'page' }));
  const brand = Math.min(total, sum(getSeoTotals({ from, to }).filter(r => BRAND.test(r.k))));
  return { total, brand, search: total - brand };
}

// origin: the live site (https://wkndbasketball.com). today: Manila 'YYYY-MM-DD'.
// weekly: Monday extras (28 days, new searches, near wins, competing pages, the watch roll-up).
// watch: [{ path, label, court }] the watched pages (server.js seoWatchPages). seenCompeting:
// the competing-page keys already reported (only new ones are flagged as new). Extras from
// the jobs: weeklyNotes, suggestions, caption, outreach. Returns plain data for the email and
// the admin page. Alerts are { text, href? }.
// indexReminded: { url: when its "Request indexing" reminder last went out } (server.js).
export function buildSeoReport({ origin, today, weekly = false, weeklyNotes = [], suggestions = [], watch = [], seenCompeting = null, caption = '', outreach = null, strategy = null, indexReminded = {} }) {
  const SEO_TARGETS = getSeoTargets();
  const through = getSeoLatestDate();
  const report = { today, through, weekly, origin, segment: 'all', clicks: null, targets: [], pages: [], changes: [], alerts: [], checks: [], inspect: [], newQueries: [], nearWins: [], competing: [], watch: [], weeklyNotes, suggestions, caption, outreach, strategy };
  const alert = (text, href = '') => report.alerts.push(href ? { text, href } : { text });
  const gsc = getLastSeoRun('gsc');
  if (gsc && !gsc.ok) alert(`Search Console pull failed: ${gsc.summary}`);
  if (!through) alert('No Search Console data yet. Check the setup (GSC_SERVICE_ACCOUNT_FILE, GSC_SITE_URL) if this lasts more than a day.');
  // Any other job step that failed in the last day (a broken venue link, old prices, Claude not
  // answering, a step that threw). Page checks and Google's index add their own lines below.
  // 20 hours: today's run only, not yesterday's (the job runs once a day).
  for (const a of seoRecentFailedRuns({ since: Date.now() - 20 * 3600e3, skipKinds: ['gsc', 'checks', 'inspect', 'note', 'email'] })) report.alerts.push(a);

  if (through) {
    const w = { from: addDays(through, -6), to: through }, prev = { from: addDays(through, -13), to: addDays(through, -7) };
    const m28 = { from: addDays(through, -27), to: through }, p28 = { from: addDays(through, -55), to: addDays(through, -28) };
    // On the page that should rank (lib/seo-insights.js), not summed across our pages. Read on
    // phones in the Philippines once that pull has run (2026-12-17): overseas and desktop
    // searches made the average swing and aren't what our players see. Clicks stay all searches.
    const segment = getSeoPhmLatestDate() >= addDays(through, -7) ? 'phm' : 'all';
    report.segment = segment;
    const numbers = range => seoTargetNumbers({ origin, ...range, targets: SEO_TARGETS, segment });
    const cur = numbers(w), old = numbers(prev), cur28 = numbers(m28), old28 = numbers(p28);
    // Where each search started: the 4 weeks before its target was set and the 2 after.
    const baseBy = {};
    const startOf = t => t.from || SEO_PROJECT_START;
    for (const start of new Set(SEO_TARGETS.map(startOf))) baseBy[start] = numbers({ from: addDays(start, -28), to: addDays(start, 13) });
    // Google's index check (Mondays): a target whose page Google doesn't have can't rank.
    const notIndexed = new Set(getLatestSeoChecks('inspect').filter(c => c.at >= Date.now() - 9 * 864e5 && !c.ok).map(c => c.url));
    report.targets = SEO_TARGETS.map(t => {
      const c = cur[t.query], o = old[t.query], c28 = cur28[t.query], o28 = old28[t.query], base = baseBy[startOf(t)][t.query] || null;
      return {
        ...t, impressions: c?.impressions || 0, clicks: c?.clicks || 0, position: c?.impressions ? round1(c.position) : null,
        // Lower position is better: a positive change means we moved up.
        change: c?.impressions && o?.impressions ? round1(o.position - c.position) : null,
        position28: cur28[t.query]?.impressions ? round1(cur28[t.query].position) : null, clicks28: cur28[t.query]?.clicks || 0, views28: cur28[t.query]?.impressions || 0,
        prev28: old28[t.query]?.impressions ? round1(old28[t.query].position) : null,
        change28: c28?.impressions && o28?.impressions ? round1(o28.position - c28.position) : null,
        started: base?.impressions ? round1(base.position) : null,
        status: targetStatus(t, { cur: cur28[t.query], prev: old28[t.query], base, indexed: !notIndexed.has(`${origin}${t.page === '/' ? '/' : t.page}`) }, today),
        // Google shows another of our pages for it (instead of, or as well as, the target page).
        // Read over the 28 days, like the numbers the email leads with.
        shownPage: c28 && !c28.ownPage ? c28.shownPage : '', other: c28?.other || null,
      };
    });
    // The number the targets serve: clicks from searches that aren't our name, 28 days.
    const baseClicks = seoClicks({ from: addDays(SEO_PROJECT_START, -28), to: addDays(SEO_PROJECT_START, -1) });
    report.clicks = { cur: seoClicks(m28), prev: seoClicks(p28), start: baseClicks.search, goal: baseClicks.search * SEO_CLICK_GOAL.times, by: SEO_CLICK_GOAL.by };
    // Mondays: one line for the searches going nowhere, so a flat month can't hide behind green.
    if (weekly) {
      const names = key => report.targets.filter(t => t.status.key === key).map(t => t.query);
      const flat = names('stalled'), slip = names('slipping');
      const some = l => `${l.slice(0, 4).join(', ')}${l.length > 4 ? ` and ${l.length - 4} more` : ''}`;
      if (slip.length) alert(`Slipping, a place or more worse than 4 weeks ago: ${some(slip)}.`);
      if (flat.length) alert(`No movement in 4 weeks: ${some(flat)}.`);
    }
    const pageUrl = p => `${origin}${p === '/' ? '/' : p}`;
    const pc = Object.fromEntries(getSeoTotals({ ...w, by: 'page' }).map(r => [r.k, r]));
    const po = Object.fromEntries(getSeoTotals({ ...prev, by: 'page' }).map(r => [r.k, r]));
    report.pages = SEO_PAGES.map(p => {
      const c = pc[pageUrl(p)], o = po[pageUrl(p)];
      const drop = o?.impressions >= 50 && (c?.impressions || 0) < o.impressions * 0.7;
      if (drop) alert(`${p}: impressions down ${Math.round((1 - (c?.impressions || 0) / o.impressions) * 100)}% on the week before.`);
      return { path: p, clicks: c?.clicks || 0, impressions: c?.impressions || 0, position: c?.impressions ? round1(c.position) : null, prevImpressions: o?.impressions || 0 };
    });
    if (weekly) {
      const m = { from: addDays(through, -27), to: through };
      report.month = getSeoTotals({ ...m, by: 'page' }).reduce((a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions }), { clicks: 0, impressions: 0 });
      const weekRows = getSeoTotals(w);
      const first = getSeoFirstSeen(weekRows.map(r => r.k));
      report.newQueries = weekRows.filter(r => first[r.k] >= w.from).slice(0, 10).map(r => ({ query: r.k, impressions: r.impressions, position: round1(r.position) }));
      // Close but not there: page 1 bottom and page 2, with the page that ranks and the search
      // words its title and description lack.
      report.nearWins = seoNearWins({ origin, ...m, checks: getLatestSeoChecks('page') });
      report.trend = getSeoWeekly({ queries: SEO_TARGETS.map(t => t.query), since: addDays(through, -84), segment });
      // Two of our pages competing for one search; new = not in last Monday's list.
      report.competing = seoCannibalisation({ origin, ...m, targets: SEO_TARGETS }).map(c => ({ ...c, isNew: !seenCompeting || !seenCompeting.includes(c.key) }));
      report.watch = seoWatchRollup({ origin, ...m, pages: watch });
    }
  }

  // Our own checks (today's) and Google's index status (Mondays).
  // Only pages still on the lists (checked in the last 3 days / inspected in the last 9).
  report.checks = getLatestSeoChecks('page').filter(c => c.at >= Date.now() - 3 * 864e5);
  for (const c of report.checks) if (!c.ok) alert(`${c.url.replace(origin, '') || '/'}: ${c.detail}`, c.url);
  report.inspect = getLatestSeoChecks('inspect').filter(c => c.at >= Date.now() - 9 * 864e5);
  // Not on Google: there is no API to ask Google to index a page, so it's a job for Paolo. The
  // reminder comes once every 28 days per page (2026-12-17), not on every Monday it's still out.
  report.indexReminders = [];
  for (const c of report.inspect) {
    if (c.ok) continue;
    const path = c.url.replace(origin, '') || '/';
    if (/unknown to google|discovered - currently not indexed|crawled - currently not indexed/i.test(c.detail)) {
      if (Date.now() - (indexReminded[c.url] || 0) < 28 * 864e5) continue;
      report.indexReminders.push(c.url);
      alert(`Google hasn’t indexed ${path} yet (${c.detail}), so it can’t rank. Nothing on our side is blocking it. In Search Console, paste the address into the top bar and press Request indexing. (This reminder comes once a month per page.)`, c.url);
    } else alert(`Google: ${path} ${c.detail}`, c.url);
  }
  report.changes = getSeoChanges({ since: Date.now() - 7 * 864e5 });
  report.subject = seoSubject(report);
  return report;
}

function seoSubject(r) {
  const k = r.clicks;
  const pos = k ? `${k.cur.search} search click${k.cur.search === 1 ? '' : 's'} in 28 days (${k.prev.search} before)` : 'no ranking data yet';
  const ok = r.checks.length ? (r.checks.every(c => c.ok) ? 'all pages OK' : `${r.checks.filter(c => !c.ok).length} page problem(s)`) : '';
  const day = new Date(`${r.today}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `SEO${r.weekly ? ' weekly' : ''} · ${day} · ${pos}${ok ? ` · ${ok}` : ''}`;
}

// Our own check of a page as Google would read it: status, title, canonical, robots, and
// that each JSON-LD block parses. html: the response body. expect: [{ marker, label }] pieces
// the page should have today (server.js seoPageExpect), e.g. a city page's rate table.
export function checkPageHtml({ url, status, html, expectCanonical, expect = [] }) {
  const problems = [];
  if (status !== 200) problems.push(`returns ${status}`);
  if (status === 200) for (const x of expect) if (!html.includes(x.marker)) problems.push(x.label);
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  if (status === 200 && !title.trim()) problems.push('no title');
  if (/<meta name="robots" content="[^"]*noindex/i.test(html)) problems.push('noindex');
  const canon = (html.match(/<link rel="canonical" href="([^"]+)"/i) || [])[1] || '';
  if (status === 200 && expectCanonical && canon && canon !== expectCanonical) problems.push(`canonical points to ${canon}`);
  let blocks = 0;
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
    blocks++;
    try { JSON.parse(m[1]); } catch { problems.push('broken structured data'); break; }
  }
  const desc = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1] || '';
  return { url, ok: !problems.length, detail: problems.join(', '), data: { status, title, canonical: canon, description: desc, jsonLd: blocks, bytes: html.length } };
}
