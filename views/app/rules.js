// The conduct rules in the app (/app/rules/conduct; mockup Rules.dc.html, app nav canvas, Paolo
// 2026-12-17: "so they stay in the app"). Same words and numbers as the site's /rules/conduct
// (views/conduct-rules.js conductRuleText, the ladder live from fine_categories). The ladder and
// the points stay open; the rest folds, so the page fits a phone.
import { esc, backChev } from './layout.js';
import { conductRuleText, POINTS, POINT_NOTES, WARNING_EXAMPLES, peso, plural, sitsOut } from '../conduct-rules.js';

const tier = ({ amount, label, examples = [], points = 0, out }) => `<div class="cr-tier">
  <span class="num cr-tier__amt">${esc(amount)}</span>
  <div class="cr-tier__b">
    <div class="cr-tier__n">${esc(label)}</div>
    ${examples.length ? `<div class="cr-tier__ex">${examples.map(e => `<span>${esc(e)}</span>`).join('')}</div>` : ''}
    <div class="cr-tier__m"><span>${esc(plural(points, 'pt', 'pts'))}</span><span>${esc(out)}</span></div>
  </div>
</div>`;

// Rule lines are our own text (conductRuleText), not user input: as written, like the site.
const list = items => `<ul class="cr-ul">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
const fold = (id, { title, items }, open = false) => `<details class="cr-fold" id="${id}"${open ? ' open' : ''}><summary>${esc(title)}<span class="cr-fold__chev" aria-hidden="true"></span></summary>${list(items)}</details>`;

function counts(rows) {
  if (!rows.length) return '<p class="cr-p">No decided cases yet.</p>';
  return `<div class="cr-counts">${rows.map(s => `<div class="cr-counts__r"><b>Season ${esc(s.season)}</b><span>${s.warnings} warning${s.warnings === 1 ? '' : 's'} · ${[1, 2, 3, 4].map(l => `L${l} ${s.levels[l]}`).join(' · ')} · ${s.rejected} rejected · appeals won ${s.appealsWon} of ${s.appeals} · ${s.suspensions} suspension${s.suspensions === 1 ? '' : 's'}</span></div>`).join('')}</div>`;
}

export function appRulesPage({ back, categories = [], counts: rows = [], n }) {
  const R = conductRuleText(n);
  const ladder = categories.filter(c => c.level > 0).sort((a, b) => a.level - b.level);
  return `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">Conduct rules</span><span></span></div>
  <p class="cr-intro">We don’t add teams, we pick people. These rules are how we stay fair to everyone who shows up to play. Same rules for everyone.</p>
  <nav class="cr-chips" aria-label="On this page"><a href="#ladder">The ladder</a><a href="#points">Points</a><a href="#appeal">Appeal</a><a href="#paying">Paying</a><a href="#next-season">Next season</a></nav>

  <div class="sec">${esc(R.where.title)}</div>
  <div class="card cr-card">${list(R.where.items)}</div>

  <div class="sec" id="ladder">The ladder</div>
  <p class="cr-p">The examples are binding: the same act gets the same level for everyone. If an act fits two levels, the lower one applies unless the admin deciding writes down why not.</p>
  <div class="card cr-card cr-card--flush">
    ${tier({ amount: '₱0', label: 'Warning', examples: WARNING_EXAMPLES, points: 0, out: 'No games out' })}
    ${ladder.map(c => tier({ amount: peso(c.amount), label: c.label, examples: c.examples || [], points: c.points || 0, out: sitsOut(c) })).join('')}
  </div>

  <div class="sec" id="points">Points and sitting out</div>
  <div class="card cr-card cr-card--flush">
    <div class="cr-pts cr-pts--h"><span>Points this season</span><span>Sits out</span></div>
    ${POINTS.map(([r, s]) => `<div class="cr-pts"><span class="num">${esc(r)}</span><span>${esc(s)}</span></div>`).join('')}
  </div>
  <div class="card cr-card">${list(POINT_NOTES)}</div>

  <div class="sec">The rest</div>
  <div class="card cr-card cr-card--flush">
    ${fold('warnings', R.warnings)}
    ${fold('on-court', R.onCourt)}
    ${fold('reports', R.reports)}
    ${fold('evidence', R.evidence)}
    ${fold('your-side', R.yourSide)}
    ${fold('appeal', R.appeal)}
    ${fold('paying', R.paying)}
    ${fold('leaving', R.leaving)}
    ${fold('next-season', R.nextSeason)}
    ${fold('honest', R.honest)}
    <details class="cr-fold" id="counts"><summary>Cases by season<span class="cr-fold__chev" aria-hidden="true"></span></summary>${counts(rows)}</details>
  </div>

  <a class="card cr-mine" href="/app/conduct?from=rules"><span>My conduct</span><small>Your record, cases and your side</small></a>
  <div style="height:16px"></div>`;
}
