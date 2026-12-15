// Player compare in the app (/app/compare/:id; mockup claude.ai/artifact/B1DA87kbwrubqHZifnUiZH,
// 3a–3b): you against another player, per game, a season or the career (regular season, the
// numbers the site's /api/compare take is written from), then the games you've met. The take
// is the site's own /api/compare, fetched only on a tap (public/app.js initCompare), never
// by opening the screen. The picker (/app/compare) lists who you've faced most, your team and
// everyone, with a search.
import { esc, appAvatar, backChev, chev, icons } from './layout.js';

const navbar = (back, title) => `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">${esc(title)}</span><span></span></div>`;
const face = p => appAvatar({ playerId: p.id, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl });

// d: { back, me, other: person, seg: [{ label, href, on }], season ('4' | 'career'),
//      rows: [{ label, a, b, wa, wb, win: 'a' | 'b' | '' }] | null, gp: { a, b }, empty: '',
//      met: { n, lead, avgA, avgB, last: { label, res, line, href } } | null, metEmpty, pickHref, takeUrl }
// person: { id, name, initials, ring, photoUrl, meta }
export function appComparePage(d) {
  const bar = (w, on, side) => `<span class="cp-bar cp-bar--${side}"><i style="width:${Math.round(w)}%"${on ? ' class="is-on"' : ''}></i></span>`;
  const row = r => `<div class="cp-row"><b class="num${r.win === 'a' ? '' : ' is-dim'}">${esc(r.a)}</b>${bar(r.wa, r.win === 'a', 'l')}<span class="cp-lab">${esc(r.label)}</span>${bar(r.wb, r.win === 'b', 'r')}<b class="num cp-r${r.win === 'b' ? '' : ' is-dim'}">${esc(r.b)}</b></div>`;
  const first = d.other.name.split(' ')[0];
  return `${navbar(d.back, 'Compare')}
  <div class="cp">
    <div class="cp-who">
      <div class="cp-p">${face(d.me)}<b>You</b><small>${esc(d.me.meta)}</small></div>
      <span class="cp-vs num">VS</span>
      <a class="cp-p" href="${esc(d.pickHref)}" aria-label="Compare with someone else">${face(d.other)}<b>${esc(d.other.name)} <span class="cp-caret" aria-hidden="true">⌄</span></b><small>${esc(d.other.meta)}</small></a>
    </div>
    <nav class="seg cp-seg" aria-label="Range">${d.seg.map(s => `<a class="seg__b${s.on ? ' is-on' : ''}" href="${esc(s.href)}"${s.on ? ' aria-current="page"' : ''}>${esc(s.label)}</a>`).join('')}</nav>
    ${d.rows ? `<div class="sec">Per game<span class="sec__r">${d.gp.a === d.gp.b ? `${d.gp.a} game${d.gp.a === 1 ? '' : 's'} each` : `${d.gp.a} games · ${d.gp.b} games`}</span></div>
    <div class="card cp-card">${d.rows.map(row).join('')}</div>
    <p class="foot-note">Amber is who’s ahead. Fewer turnovers wins TO. Regular season.</p>` : `<div class="empty cp-empty">${esc(d.empty)}</div>`}
    <div class="sec">When you’ve met${d.met ? ` · ${d.met.n} game${d.met.n === 1 ? '' : 's'}<span class="sec__r">${esc(d.met.lead)}</span>` : ''}</div>
    ${d.met ? `<div class="card cp-met">
      <span><b class="num">${esc(d.met.avgA)}</b><small>Your pts</small></span>
      <a class="cp-met__last" href="${esc(d.met.last.href)}">Last: ${esc(d.met.last.label)}<span>${esc(d.met.last.res)} · ${esc(d.met.last.line)} ›</span></a>
      <span class="cp-met__r"><b class="num">${esc(d.met.avgB)}</b><small>${esc(first)}’s pts</small></span>
    </div>` : `<div class="empty cp-empty">${esc(d.metEmpty)}</div>`}
    ${d.takeUrl ? `<button type="button" class="card cp-take" data-cp-take="${esc(d.takeUrl)}"><span class="cp-take__ico">${icons.comment}</span><span class="cell__t">Get the take<small>A short read on the matchup, like on the site</small></span>${chev}</button>
    <div class="card cp-take__out" data-cp-out hidden></div>` : ''}
  </div>
  <div style="height:12px"></div>`;
}

// d: { back, faced: [person + sub], team: [person + sub], all: [person + sub], hrefFor: id → url }
export function appComparePickPage(d) {
  const row = p => `<a class="cell cp-pick" href="${esc(p.href)}" data-cp-name="${esc(p.name.toLowerCase())}">${face(p)}<span class="cell__t">${esc(p.name)}<small>${esc(p.sub)}</small></span>${chev}</a>`;
  const group = (title, list, attr = '') => (list.length ? `<div class="sec"${attr}>${esc(title)}</div><div class="group group--icons"${attr}>${list.map(row).join('')}</div>` : '');
  return `${navbar(d.back, 'Compare you with')}
  <div class="cp-find"><label class="cp-search">${icons.search || ''}<input type="search" placeholder="Search any player" aria-label="Search any player" autocomplete="off" data-cp-search></label></div>
  <div data-cp-lists>
    ${group('Faced most', d.faced)}
    ${group('Your team', d.team)}
  </div>
  <div data-cp-all hidden>${group('Everyone', d.all)}<div class="empty cp-empty" data-cp-none hidden>Nobody by that name.</div></div>
  <div style="height:12px"></div>`;
}
