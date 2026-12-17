// Admin → Site settings → SEO report (/admin/seo/report): the court SEO project. Settings
// (on/off, who gets the email, city page intros), the report itself (same data as the daily
// email), every change made to tracked pages and every job run. Built on ui.js.
import { escHtml } from '../layout.js';
import { pageHeader, section, badge, button, field, fieldGrid, toggleRow, banner, ago, emptyState, sparkline } from './ui.js';

const attr = s => escHtml(String(s ?? ''));
const fmtDay = ymd => (ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');
const TONE = { reached: 'green', ontrack: 'green', behind: 'amber', stalled: 'amber', slipping: 'red', waiting: 'gray', watch: 'gray' };

export function adminSeoReportBody({ report, settings, gscReady, cities, runs, changes, trendByQuery = {}, running = false, facts = [], factsRun = null, strategy = null, tuning = null }) {
  const r = report;
  const head = pageHeader({
    eyebrow: 'Search results',
    title: 'SEO report',
    sub: 'Court SEO project: Activate Hoop Arena first, then the Mandaluyong and Pasig city pages. Runs by itself every day; the email is the summary.',
    actionsHtml: running ? `<span class="aseo-running" data-seo-running>Running the SEO jobs… this page updates when they finish.</span>`
      : `${button('Send today’s email now', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/report/send" data-done="Sent."' })}
      ${button('Run all jobs now', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/report/run" data-done="Started." data-confirm data-confirm-title="Run the SEO jobs now?" data-confirm-body="Pulls Search Console, checks every court and city page, checks the court rates and Claude, asks Google about each page and rewrites the weekly court notes from the last 7 days. Sends the email. Runs in the background; this page updates when it’s done." data-confirm-send="Run"' })}
      ${button('Run with monthly steps', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/report/run" data-body=\'{"monthly":true}\' data-done="Started." data-confirm data-confirm-title="Run everything, monthly steps too?" data-confirm-body="Everything “Run all jobs now” does, plus the venue link check, which venue sites link to us, and AI title suggestions for up to 3 pages. Sends the email." data-confirm-send="Run"' })}`,
  });

  const setup = gscReady ? '' : banner('warn', 'Search Console isn’t connected yet, so there are no rankings. The page checks and weekly notes still run. Setup: a Google service account with read access to the wkndbasketball.com property, then GSC_SERVICE_ACCOUNT_FILE and GSC_SITE_URL in .env (steps at the top of lib/seo-gsc.js).');

  const alertLine = a => (typeof a === 'string' ? { text: a } : a);
  const alerts = r.alerts.length
    ? `<div class="aui-panel">${r.alerts.map(alertLine).map(a => `<p class="aseo-alert">${a.href ? `<a href="${attr(a.href)}" target="_blank" rel="noopener">${escHtml(a.text)}</a>` : escHtml(a.text)}</p>`).join('')}</div>`
    : `<div class="aui-panel"><p class="aui-muted aseo-ok">All tracked pages up, nothing broken.</p></div>`;

  const list = (items, fn) => `<div class="aui-panel"><ul class="aseo-list">${items.map(x => `<li>${fn(x)}</li>`).join('')}</ul></div>`;
  const nearWins = r.nearWins.length
    ? list(r.nearWins, q => `<b>${escHtml(q.query)}</b> <span class="aui-muted">#${q.position} · ${q.impressions}× · ${escHtml(q.page)}</span>${q.missing.length ? `<br><span class="aseo-miss">Title and description don’t say: ${escHtml(q.missing.join(', '))}</span>` : ''}`)
    : emptyState({ title: 'No searches at positions 8–20 yet', sub: 'Needs 10+ times shown in 28 days.' });
  const competing = r.competing.length
    ? list(r.competing, c => `<b>${escHtml(c.query)}</b> ${c.isNew ? badge('New', 'amber') : ''}<br><span class="aui-muted">${escHtml(c.note)}</span>`)
    : emptyState({ title: 'No two pages competing', sub: 'Brand searches are left out.', done: true });
  const watch = r.watch.length
    ? `<div class="aui-panel aseo-scroll"><table class="aseo-table"><thead><tr><th>Page</th><th>Searches</th><th>Seen</th><th>Clicks</th><th>Best kind</th><th>Top search</th></tr></thead><tbody>${r.watch.map(w => `<tr><td><a href="${attr(w.path)}" target="_blank" rel="noopener">${escHtml(w.label)}</a></td><td>${w.searches}</td><td>${w.impressions}</td><td>${w.clicks}</td><td>${w.best ? `${escHtml(w.best.bucket)} <span class="aseo-num">#${w.best.position}</span>` : '—'}</td><td>${w.top ? `${escHtml(w.top.query)} <span class="aui-muted">#${w.top.position}</span>` : '—'}</td></tr>`).join('')}</tbody></table>
      <p class="aui-muted aseo-foot">Last 28 days. “Best kind” is the kind of search (rates, parking, reviews, hours, location, name) where the court page ranks highest, with 3+ times shown.</p></div>`
    : emptyState({ title: 'No watched pages yet' });
  const suggestions = r.suggestions.length
    ? list(r.suggestions, s => `<b>${escHtml(s.page)}</b>${s.options.map(o => `<br>· ${escHtml(o.title)}<br><span class="aui-muted">${escHtml(o.description)}</span>`).join('')}`)
      + `<p class="aui-muted aseo-foot">From ${r.suggestionsAt ? fmtDay(new Date(r.suggestionsAt + 8 * 3600e3).toISOString().slice(0, 10)) : 'the last monthly run'}. Nothing changes until you apply one (court admin → Search results).</p>`
    : emptyState({ title: 'No suggestions yet', sub: 'Written on the 1st of the month, or with “Run with monthly steps”.' });
  const extras = [
    r.outreach ? `<p class="aseo-alert"><b>Venue sites:</b> ${escHtml(r.outreach)}</p>` : '',
    r.caption ? `<p class="aseo-alert"><b>This week’s Facebook caption:</b><br>${escHtml(r.caption)}</p>` : '',
  ].filter(Boolean).join('');

  // Goal searches, then the venue names we only watch. The numbers are the last 28 days, the
  // same days the status is judged on (lib/seo-report.js); the last week is one small column.
  const targetRow = t => {
    const tr = trendByQuery[t.query] || [];
    return `<tr><td>${escHtml(t.query)}${t.shownPage ? `<br><span class="aui-muted aseo-sub">Google shows ${escHtml(t.shownPage)}</span>` : t.other ? `<br><span class="aui-muted aseo-sub">also ${escHtml(t.other.path)} #${t.other.position}</span>` : ''}</td><td class="aseo-num">${t.position28 ?? '—'}</td><td>${t.change28 && t.views28 >= 10 ? `<span class="aseo-${t.change28 > 0 ? 'up' : 'down'}">${t.change28 > 0 ? '▲' : '▼'}${Math.abs(t.change28)}</span>` : ''}</td><td>${t.views28}</td><td>${t.clicks28}</td><td class="aui-muted">${t.position != null ? `${t.position} <span class="aseo-sub">(${t.impressions})</span>` : '—'}</td><td>${t.started ?? '—'}</td><td>${t.watch ? '—' : `Top ${t.goal} by ${fmtDay(t.by)}`}</td><td>${badge(t.status.label, TONE[t.status.key])}</td><td>${tr.length > 1 ? sparkline(tr.map(x => -x)) : ''}</td></tr>`;
  };
  const targetTable = rows => `<table class="aseo-table"><thead><tr><th>Search</th><th>Position</th><th>Change</th><th>Seen</th><th>Clicks</th><th>Last 7 days</th><th>Began at</th><th>Goal</th><th>Status</th><th>12 weeks</th></tr></thead><tbody>${rows.map(targetRow).join('')}</tbody></table>`;
  const goalRows = r.targets.filter(t => !t.watch), nameRows = r.targets.filter(t => t.watch);
  const targets = r.targets.length
    ? `<div class="aui-panel aseo-scroll">${targetTable(goalRows)}
      <p class="aui-muted aseo-foot">Position, change, seen and clicks are the last 28 days of Google data${r.segment === 'phm' ? ' from phones in the Philippines' : ''}, through ${fmtDay(r.through)} (1 is the top); each is an average over everyone’s searches, so your own search can differ by a place or two; change is against the 28 days before. “Last 7 days” is the week’s position with its views in brackets: a handful of views, so it jumps around. The status compares with where the search began: “No movement” = under half a place better than 4 weeks ago, “Slipping” = a place or more worse (both need 20+ views), “Just set” = a target under 2 weeks old, “Too few views” = under 10 in the 28 days. The trend line goes up when we climb.</p></div>`
    : emptyState({ title: 'No ranking data yet', sub: 'Shows up the day after Search Console is connected (Google’s numbers run 2–3 days behind).' });
  const names = nameRows.length && r.through ? `<div class="aui-panel aseo-scroll">${targetTable(nameRows)}</div>` : '';
  const k = r.clicks;
  const clicks = k ? `<div class="aui-panel"><p class="aseo-alert"><b class="aseo-big">${k.cur.search}</b> clicks from Google searches in the last 28 days <span class="aui-muted">(${k.prev.search} in the 28 days before)</span></p><p class="aui-muted aseo-foot">Not counting ${k.cur.brand} from people searching our name.${k.goal ? ` Goal: ${k.goal} by ${fmtDay(k.by)}, twice the ${k.start} when the project began.` : ''}</p></div>` : '';

  const pages = `<div class="aui-panel aseo-scroll"><table class="aseo-table"><thead><tr><th>Page</th><th>Seen (7 days)</th><th>Week before</th><th>Clicks</th><th>Position</th><th>Our check</th><th>Google index</th></tr></thead><tbody>${r.pages.length ? r.pages.map(p => {
    const url = `${r.origin}${p.path === '/' ? '/' : p.path}`;
    const c = r.checks.find(x => x.url === url), g = r.inspect.find(x => x.url === url);
    return `<tr><td><a href="${attr(p.path)}" target="_blank" rel="noopener">${escHtml(p.path)}</a></td><td>${p.impressions}</td><td>${p.prevImpressions}</td><td>${p.clicks}</td><td class="aseo-num">${p.position ?? '—'}</td><td>${c ? (c.ok ? badge('OK', 'green') : badge(c.detail, 'red')) : '—'}</td><td>${g ? (g.ok ? badge('Indexed', 'green') : badge(g.detail || 'Not indexed', 'amber')) : '—'}</td></tr>`;
  }).join('') : r.checks.map(c => `<tr><td>${escHtml(c.url.replace(r.origin, '') || '/')}</td><td>—</td><td>—</td><td>—</td><td>—</td><td>${c.ok ? badge('OK', 'green') : badge(c.detail, 'red')}</td><td>—</td></tr>`).join('')}</tbody></table></div>`;

  const changeList = changes.length
    ? `<div class="aui-panel aseo-scroll"><table class="aseo-table"><thead><tr><th>When</th><th>Page</th><th>What</th><th>By</th><th>Before → after</th></tr></thead><tbody>${changes.map(c => `<tr><td>${ago(c.at)}</td><td>${escHtml(c.page)}</td><td>${escHtml(c.field)}</td><td>${escHtml(c.by)}</td><td><details><summary>Show</summary><p class="aseo-before">${escHtml(c.before) || '<i>empty</i>'}</p><p class="aseo-after">${escHtml(c.after) || '<i>empty</i>'}</p></details></td></tr>`).join('')}</tbody></table></div>`
    : emptyState({ title: 'No changes logged yet', sub: 'Every edit to a tracked page’s title, description, About text or weekly note lands here with its date.' });

  const runList = runs.length
    ? `<div class="aui-panel aseo-scroll"><table class="aseo-table"><thead><tr><th>When</th><th>Job</th><th></th><th>Result</th></tr></thead><tbody>${runs.map(x => `<tr><td>${ago(x.at)}</td><td>${escHtml(x.kind)}</td><td>${x.ok ? badge('OK', 'green') : badge('Failed', 'red')}</td><td>${escHtml(x.summary)}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState({ title: 'No runs yet', sub: 'The jobs run on the live site only, every morning from 7am Manila.' });

  const settingsForm = `<form id="seo-settings" class="aui-panel" data-json-action="/admin/seo/report/settings" data-done="Saved." data-dirty-watch>
    ${toggleRow({ label: 'Run the SEO jobs', help: 'Daily at 7am Manila on the live site: Search Console pull, page checks, fixing what it can. Mondays: weekly court notes, Google index check, venue facts and links. A step that fails runs again later the same day.', name: 'seo_jobs_enabled', on: settings.enabled })}
    ${toggleRow({ label: 'Monthly review that adjusts the plan', help: 'First SEO run of each month (tried again the next days if Claude doesn’t answer; once more mid-month if targets slip): rules add and retire target searches, then Claude reviews the numbers and may rewrite the search title or description of a court page, a city page or /papawis (from facts on file, a few pages a month, undone by itself if views fall). The email lists every change. Off: targets stay as they are and you get title suggestions on the 1st instead.', name: 'seo_strategy_enabled', on: settings.strategy })}
    ${toggleRow({ label: 'Let the review look at Google results', help: 'Up to 8 web searches a month so Claude can see who ranks above us for a stalled search.', name: 'seo_strategy_web', on: settings.strategyWeb })}
    ${toggleRow({ label: 'Quarterly tuning', help: 'January, April, July, October: Claude reads how past targets and page changes did and adjusts the review’s own numbers, each within fixed limits. Reset below.', name: 'seo_tuning_enabled', on: settings.tuning })}
    ${toggleRow({ label: 'Claude diagnoses problems', help: 'When a page check or a job step fails and it can’t fix it itself, Claude looks at the evidence and the email says the likely cause and fix. Once per problem.', name: 'seo_diagnose_enabled', on: settings.diagnose })}
    ${toggleRow({ label: 'Daily email', help: 'Off: Mondays, review days, and any day something new needs a look or got fixed.', name: 'seo_email_daily', on: settings.daily })}
    ${toggleRow({ label: 'Weekly court notes', help: 'A dated “Lately at <court>” paragraph on each court page with games in the last 7 days, written from the scores and fact-checked. Never touches the About text.', name: 'seo_weekly_notes', on: settings.notes })}
    ${fieldGrid(field({ label: 'Send the report to', name: 'seo_report_email', type: 'email', value: settings.email, placeholder: settings.defaultEmail, help: `Blank = ${settings.defaultEmail}.` }))}
    ${fieldGrid(cities.map(c => field({ label: `Intro on /courts/${c.slug}`, name: `seo_city_intro_${c.slug}`, type: 'textarea', rows: 4, wide: true, value: c.intro, placeholder: `A few sentences about playing basketball in ${c.city}, written by a person. Blank = the page shows only the line built from the numbers.`, help: c.live ? `Live: ${c.n} court page${c.n === 1 ? '' : 's'} in ${c.city}.` : `No live court in ${c.city} yet, so the page doesn’t exist.` })).join(''))}
    <div class="aseo-actions">${button('Save', { kind: 'primary', size: 'sm', type: 'submit' })}</div>
  </form>`;

  // Venue facts (fact watcher, Mondays): what the venues' own pages say that differs from ours.
  const peso = n => `₱${Number(n).toLocaleString('en-US')}`;
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const factRows = facts.map(c => `<li><b>${escHtml(c.court)}</b> · ${c.field === 'rate' ? `rental ${c.before ? `${escHtml(peso(c.before))} → ` : ''}<b>${escHtml(peso(c.after))}</b>${c.big ? ' <span class="aseo-miss">big change, double-check</span>' : ''}` : `phone <b>${escHtml(c.after)}</b>`}
      <br><span class="aui-muted">“${escHtml(c.quote || '')}” on <a href="${attr(c.source)}" target="_blank" rel="noopener">${escHtml(host(c.source))}</a> · found ${escHtml(ago(c.at) === 'now' ? 'just now' : `${ago(c.at)} ago`)}</span>
      <div class="aseo-actions">${button('Apply', { kind: 'primary', size: 'sm', attrs: `data-post-json="/admin/seo/facts/apply" data-body='${attr(JSON.stringify({ id: c.id }))}' data-done="Applied."` })}${button('Dismiss', { kind: 'secondary', size: 'sm', attrs: `data-post-json="/admin/seo/facts/dismiss" data-body='${attr(JSON.stringify({ id: c.id }))}' data-done="Dismissed."` })}</div></li>`).join('');
  const factsBody = `<div class="aui-panel">${facts.length ? `<ul class="aseo-list">${factRows}</ul>` : `<p class="aui-muted aseo-ok">Nothing to review.</p>`}
    <p class="aui-muted">${escHtml(factsRun ? `Last check ${ago(factsRun.at) === 'now' ? 'just now' : `${ago(factsRun.at)} ago`}: ${factsRun.summary}` : 'Runs every Monday: reads each court’s own website and booking page. A matching rate moves the “checked” date by itself; anything different waits here.')}</p></div>`;

  // The strategy that adjusts itself (lib/seo-strategy.js): the last monthly review, the
  // titles and descriptions it wrote (with Undo), and what the checks turned down.
  const STATE = { applied: ['Live', 'green'], kept: ['Live, kept after 28 days', 'green'], reverted: ['Taken off: views fell', 'amber'], expired: ['Taken off: facts changed', 'gray'], superseded: ['Replaced in admin', 'gray'], replaced: ['Replaced by a newer one', 'gray'], undone: ['Undone', 'gray'] };
  const st = strategy?.run?.data?.day ? strategy.run.data : null;
  const dayOf = at => fmtDay(new Date(at + 8 * 3600e3).toISOString().slice(0, 10));
  const goalText = a => `top ${a.goal} by ${fmtDay(a.by)}`;
  const moves = st ? [
    ...st.rules.add.map(a => `Now a target: <b>${escHtml(a.query)}</b> <span class="aui-muted">${escHtml(goalText(a))} · ${escHtml(a.note)} (rules)</span>`),
    ...st.rules.retire.map(a => `Dropped as a target: <b>${escHtml(a.query)}</b> <span class="aui-muted">${escHtml(a.note)} (rules)</span>`),
    ...st.applied.filter(a => a.type === 'add_target').map(a => `Now a target: <b>${escHtml(a.query)}</b> <span class="aui-muted">${escHtml(goalText(a))} · ${escHtml(a.reason)}</span>`),
    ...st.applied.filter(a => a.type === 'retire_target').map(a => `Dropped as a target: <b>${escHtml(a.query)}</b> <span class="aui-muted">${escHtml(a.reason)}</span>`),
    ...st.applied.filter(a => a.type === 'set_goal').map(a => `New goal: <b>${escHtml(a.query)}</b> <span class="aui-muted">${escHtml(goalText(a))} · ${escHtml(a.reason)}</span>`),
  ] : [];
  const ul = items => `<ul class="aseo-list">${items.map(x => `<li>${x}</li>`).join('')}</ul>`;
  const part = (label, html) => `<p class="aseo-part">${label}</p>${html}`;
  const copyActions = strategy?.actions || [];
  const strategyBody = strategy ? `<div class="aui-panel">
    ${strategy.run && !strategy.run.ok ? `<p class="aseo-alert">${escHtml(strategy.run.summary)}</p>` : ''}
    ${st?.summary ? `<p class="aseo-alert">${escHtml(st.summary)}</p>` : !st ? `<p class="aui-muted aseo-ok">${strategy.on ? 'No review yet. The first one runs with the next morning’s SEO jobs, then on the first run of each month.' : 'Switched off in Settings below.'}</p>` : ''}
    ${st?.flags.length ? part('Only you can do these', ul(st.flags.map(f => `${escHtml(f.text)}${f.page ? ` <span class="aui-muted">${escHtml(f.page)}</span>` : ''}`))) : ''}
    ${moves.length ? part('Target searches', ul(moves)) : ''}
    ${st?.findings.length ? part('What it saw', ul(st.findings.map(x => escHtml(x)))) : ''}
    ${st?.rejected.length ? part('Turned down by the checks', ul(st.rejected.map(x => `${escHtml(x.type.replace('_', ' '))}${x.page ? ` · ${escHtml(x.page)}` : ''}${x.query ? ` · ${escHtml(x.query)}` : ''}${x.text ? `<br>${escHtml(x.text)}` : ''}<br><span class="aseo-miss">${escHtml(x.why)}</span>`))) : ''}
    ${st ? `<p class="aui-muted aseo-foot">Reviewed ${fmtDay(st.day)}${st.model ? ` by ${escHtml(st.model)}, ${st.searches} web search${st.searches === 1 ? '' : 'es'}` : ''}. Next one: the first SEO run of next month.</p>` : ''}
    <div class="aseo-actions">${running ? '' : button('Run the review now', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/strategy/run" data-done="Started." data-confirm data-confirm-title="Run the monthly review now?" data-confirm-body="Runs the usual SEO jobs, then the rules and Claude’s review. Targets, court titles and descriptions can change on the live site right away. You get the email when it’s done." data-confirm-send="Run"' })}</div>
  </div>` : '';
  const copyBody = copyActions.length
    ? `<div class="aui-panel aseo-scroll"><table class="aseo-table"><thead><tr><th>When</th><th>Page</th><th>What</th><th>Text</th><th>Status</th><th></th></tr></thead><tbody>${copyActions.map(a => `<tr><td>${dayOf(a.at)}</td><td><a href="${attr(a.page)}" target="_blank" rel="noopener">${escHtml(a.page.replace('/courts/', ''))}</a></td><td>${escHtml(a.kind)}</td><td class="aseo-wrap">${escHtml(a.after)}${a.reason ? `<br><span class="aui-muted aseo-sub">Why: ${escHtml(a.reason)}</span>` : ''}${a.outcome?.why ? `<br><span class="aui-muted aseo-sub">${escHtml(a.outcome.why)}</span>` : ''}</td><td>${badge(...(STATE[a.state] || [a.state, 'gray']))}</td><td>${a.state === 'applied' || a.state === 'kept' ? button('Undo', { kind: 'secondary', size: 'sm', attrs: `data-post-json="/admin/seo/strategy/undo" data-body='${attr(JSON.stringify({ id: a.id }))}' data-done="Undone."` }) : ''}</td></tr>`).join('')}</tbody></table>
      <p class="aui-muted aseo-foot">Written by the monthly review from the court’s facts on file. Each is taken off by itself when those facts change, when you type your own on the court’s admin page, or when 28 days of Google data show views fell.</p></div>`
    : '';

  // Autopilot (2026-12-17): what it fixed by itself, Claude's diagnoses, and the numbers the
  // review goes by (tuned each quarter, within limits).
  const tr = tuning?.run?.data?.day ? tuning.run.data : null;
  const autopilotBody = tuning ? `<div class="aui-panel">
    ${tuning.healed.length ? part('Fixed by itself on the last run', ul(tuning.healed.map(x => escHtml(x)))) : '<p class="aui-muted aseo-ok">Nothing needed fixing on the last run.</p>'}
    ${tuning.diagnose.length ? part('Claude’s diagnosis', ul(tuning.diagnose.map(a => escHtml(a.text)))) : ''}
    ${part('The numbers the review goes by', `<table class="aseo-table"><thead><tr><th>Setting</th><th>Now</th><th>Limits</th></tr></thead><tbody>${Object.entries(tuning.bounds).map(([k, b]) => `<tr><td>${escHtml(b.what)}</td><td class="aseo-num">${tuning.values[k]}${tuning.values[k] !== b.def ? ` <span class="aui-muted">(default ${b.def})</span>` : ''}</td><td class="aui-muted">${b.min}–${b.max}</td></tr>`).join('')}</tbody></table>`)}
    ${tr?.summary ? part(`Last tuning, ${fmtDay(tr.day)}`, `<p class="aseo-alert">${escHtml(tr.summary)}</p>${tr.applied?.length ? ul(tr.applied.map(a => `${escHtml(a.key)}: ${a.from} → ${a.to} <span class="aui-muted">${escHtml(a.reason)}</span>`)) : ''}`) : tuning.run && !tuning.run.ok ? `<p class="aseo-alert">${escHtml(tuning.run.summary)}</p>` : '<p class="aui-muted aseo-foot">No tuning yet. The first one runs in January, after the month’s review.</p>'}
    <div class="aseo-actions">${running ? '' : `${button('Tune now', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/tuning/run" data-done="Started." data-confirm data-confirm-title="Tune the numbers now?" data-confirm-body="Runs the usual SEO jobs, then Claude reads how past targets and page changes did and may adjust the numbers above, each within its limits. You get the email when it’s done." data-confirm-send="Run"' })} ${button('Reset to defaults', { kind: 'secondary', size: 'sm', attrs: 'data-post-json="/admin/seo/tuning/reset" data-done="Reset." data-confirm data-confirm-title="Back to the default numbers?" data-confirm-body="Every number above goes back to its default. The next tuning starts from there." data-confirm-send="Reset"' })}`}</div>
  </div>` : '';

  return `${head}${setup}
    ${section({ title: 'Needs a look', bodyHtml: alerts })}
    ${autopilotBody ? section({ title: 'Autopilot', id: 'autopilot', note: 'Fixes what it can by itself, asks Claude about what it can’t, and tunes its own numbers each quarter.', bodyHtml: autopilotBody }) : ''}
    ${strategyBody ? section({ title: 'Monthly review', id: 'strategy', note: 'The plan adjusts itself: rules rotate the targets, then Claude reviews the numbers and the live Google results. What it changes is in the email.', bodyHtml: strategyBody }) : ''}
    ${copyBody ? section({ title: 'Titles and descriptions it wrote', bodyHtml: copyBody }) : ''}
    ${section({ title: 'Venue facts', id: 'facts', note: 'From the venues’ own pages. A change read the same on two Mondays applies itself (a big rate jump still waits for you); apply or dismiss one sooner here.', bodyHtml: factsBody })}
    ${clicks ? section({ title: 'Clicks from search', note: 'The number the targets serve.', bodyHtml: clicks }) : ''}
    ${section({ title: 'Target searches', note: 'Searches that say what the person is after, each with a goal and a date. “Seen” is how often Google showed us for that search.', bodyHtml: targets })}
    ${names ? section({ title: 'Venue names', note: 'Watch only, no goal: people typing a venue’s name want the venue, so these rarely click. Listed to catch a drop.', bodyHtml: names }) : ''}
    ${section({ title: 'Tracked pages', bodyHtml: pages })}
    ${section({ title: 'Close to page 1', note: 'Positions 8–20 over 28 days, with the page that ranks and the search words its title and description lack.', bodyHtml: nearWins })}
    ${section({ title: 'Our pages competing', note: 'Two of our pages showing for the same search. “New” = not in last Monday’s email. Fix: the right page’s title says it, the other page links to it.', bodyHtml: competing })}
    ${section({ title: 'Every court and city page', bodyHtml: watch })}
    ${section({ title: 'Title suggestions', bodyHtml: suggestions })}
    ${extras ? section({ title: 'Outreach', bodyHtml: `<div class="aui-panel">${extras}</div>` }) : ''}
    ${section({ title: 'Change log', note: 'So a ranking move can be matched to what changed. Google takes 1–3 weeks to react.', bodyHtml: changeList })}
    ${section({ title: 'Job runs', bodyHtml: runList })}
    ${section({ title: 'Settings', bodyHtml: settingsForm })}
    <style>
      .aseo-scroll { overflow-x: auto; }
      .aseo-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .aseo-table th { text-align: left; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--text-muted); padding: 8px 10px; border-bottom: 1px solid var(--border); white-space: nowrap; }
      .aseo-table td { padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
      .aseo-table td:first-child { white-space: nowrap; }
      .aseo-num { font-weight: 600; }
      .aseo-big { font-family: 'Saira Condensed', sans-serif; font-size: 22px; font-weight: 700; }
      .aseo-up { color: #22c55e; } .aseo-down { color: #ef4444; }
      .aseo-alert { margin: 0 0 6px; font-size: 13px; color: var(--text); }
      .aseo-alert:last-child, .aseo-ok { margin: 0; }
      .aseo-foot { margin: 10px 0 0; font-size: 12px; }
      .aseo-before, .aseo-after { margin: 6px 0 0; font-size: 12px; max-width: 520px; white-space: pre-wrap; }
      .aseo-before { color: var(--text-muted); text-decoration: line-through; }
      .aseo-actions { display: flex; justify-content: flex-end; margin-top: 12px; }
      .aseo-list { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.6; }
      .aseo-list li + li { margin-top: 8px; }
      .aseo-miss { font-size: 12px; color: #f59332; }
      .aseo-sub { font-size: 11px; }
      .aseo-part { margin: 14px 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--text-muted); }
      .aseo-table td.aseo-wrap { white-space: normal; min-width: 260px; max-width: 460px; }
      .aseo-running { font-size: 13px; color: var(--text-muted); }
    </style>
    <script>
    // A background run: ask every 5 seconds and update the page in place when it's done. Inline
    // scripts don't re-run on an in-place update, so this listens for one (admin:updated).
    (function () {
      if (window.__seoPollInit) return;
      window.__seoPollInit = true;
      var timer = null;
      function stop() { clearInterval(timer); timer = null; }
      function tick() {
        if (!document.querySelector('[data-seo-running]')) return stop();
        fetch('/admin/seo/report/status', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (d) {
          if (d.running) return;
          stop();
          if (window.adminUi && window.adminUi.refresh) window.adminUi.refresh('SEO jobs done.'); else location.reload();
        }).catch(function () {});
      }
      function start() { if (!timer && document.querySelector('[data-seo-running]')) timer = setInterval(tick, 5000); }
      start();
      document.addEventListener('admin:updated', start);
    })();
    </script>`;
}
