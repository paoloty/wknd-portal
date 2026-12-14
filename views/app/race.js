// The race screens: /app/season/mvp and /app/season/dpoy (mockups Race.dc.html and
// Ballot.dc.html, 2026-12-14). Data: server.js appRaceData, built on raceModel, the one place
// the MVP reveal lock is worked out, so a locked race never gets a score, rank or movement here.
// Open: the top 3 (medal colours: 1st/2nd/3rd only), the stored race summary, the chase
// (#4–10 with movement vs last week) and your row. Locked: the ten A–Z and, on MVP, the podium
// ballot (public/app.js initBallot → the site's POST /api/mvp/ballot).
import { esc, appAvatar, chev, icons, backChev } from './layout.js';

const marked = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const navbar = (back, title) => `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">${esc(title)}</span><span></span></div>`;
const chips = (key, from) => `<nav class="ss-chips rc-chips" aria-label="Races">${[['mvp', 'MVP'], ['dpoy', 'Best Defender']].map(([k, l]) => `<a class="ss-chip${k === key ? ' is-on' : ''}" href="/app/season/${k}${from ? `?from=${esc(from)}` : ''}"${k === key ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
const face = (p, size = '') => appAvatar({ playerId: p.id, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl, size });
const profile = p => `/app/players/${esc(encodeURIComponent(p.id))}?from=leaders`;

// Movement vs last week: up / down by n, same, or new to the top 10 (an icon and a word, not colour alone).
const tri = d => `<svg viewBox="0 0 10 8" aria-hidden="true"><path d="${d}" fill="currentColor"/></svg>`;
function moveTag(m) {
  if (!m) return '<span class="rc-mv"></span>';
  if (m.kind === 'new') return '<span class="rc-mv is-new">New</span>';
  if (m.kind === 'same') return '<span class="rc-mv" aria-label="Same place as last week">–</span>';
  const up = m.kind === 'up';
  return `<span class="rc-mv ${up ? 'is-up' : 'is-down'}" aria-label="${up ? 'Up' : 'Down'} ${m.n} from last week">${tri(up ? 'M5 0l5 8H0z' : 'M5 8L0 0h10z')}<b class="num">${m.n}</b></span>`;
}
const chaseRow = r => `<a class="cell board rc-row${r.me ? ' is-me' : ''}" href="${profile(r)}"><span class="board__rk num">${r.rank}</span>${moveTag(r.move)}${face(r)}<span class="cell__t">${r.me ? 'You' : esc(r.name)}<small>${esc([r.team, r.line].filter(Boolean).join(' · '))}</small></span><b class="num lb-v">${esc(r.score)}</b></a>`;

function openRace(d) {
  if (d.empty) return '<div class="empty">The race starts once players have a game in.</div>';
  const [one, two, three] = d.top3;
  const medal = (r, size) => `<span class="rc-face">${face(r, size)}<span class="rc-medal is-${r.rank} num">${r.rank}</span></span>`;
  const small = r => r ? `<a class="card rc-top is-${r.rank}${r.me ? ' is-me' : ''}" href="${profile(r)}"><span class="rc-top__hd">${medal(r)}<b class="num rc-score">${esc(r.score)}</b></span><b class="rc-top__n">${r.me ? 'You' : esc(r.name)}</b><small>${esc([r.team, r.line].filter(Boolean).join(' · '))}</small></a>` : '';
  return `<p class="foot-note rc-sub">${esc(d.sub)}</p>
  <div class="sec">Top 3</div>
  <a class="card rc-lead is-1${one.me ? ' is-me' : ''}" href="${profile(one)}">${medal(one, 'lg')}
    <span class="rc-lead__t"><b>${one.me ? 'You' : esc(one.name)}</b><small>${esc([one.team, one.line].filter(Boolean).join(' · '))}</small>${one.foot.length ? `<small>${esc(one.foot.join(' · '))}</small>` : ''}</span>
    <b class="num rc-lead__s">${esc(one.score)}</b></a>
  ${two ? `<div class="rc-two">${small(two)}${small(three)}</div>` : ''}
  ${d.summary ? `<div class="card rc-sum"><span class="kick muted-kick">The race</span><b>${marked(d.summary.headline)}</b>${d.summary.body ? `<p>${marked(d.summary.body)}</p>` : ''}</div>` : ''}
  ${d.chase.length ? `<div class="sec">The chase<span class="sec__r">vs last week</span></div>
  <div class="group">${d.chase.map(chaseRow).join('')}${d.mine ? `<div class="cell board__gap">···</div>${chaseRow(d.mine)}` : ''}</div>` : ''}
  ${d.note ? `<div class="msg msg--info rc-note">${esc(d.note)}</div>` : ''}`;
}

// The ballot: three slots (tap to clear), the ten (tap to fill the next slot), Save.
// ballot: { closed, picks: [id|null x3], bonusOpen, bonusAt, closeAt, until } | null (DPOY, or the ballot is off)
function lockedRace(d) {
  const b = d.ballot, open = !!b && !b.closed;
  const byId = Object.fromEntries(d.cands.map(c => [c.id, c]));
  const spot = ['1st', '2nd', '3rd'];
  const slot = (id, i) => {
    const c = id ? byId[id] : null;
    const inner = `<span class="rc-slot__n num is-${i + 1}">${i + 1}</span><span class="rc-slot__face" data-bl-face>${c ? face(c) : `<span class="rc-slot__plus">${icons.plus}</span>`}</span><span class="rc-slot__name" data-bl-name>${c ? esc(c.name) : `Pick ${spot[i]}`}</span>`;
    return open ? `<button type="button" class="rc-slot${c ? ' is-set' : ''}" data-bl-slot="${i}" aria-label="${c ? `Clear ${esc(c.name)} from ${i + 1}` : `Empty spot ${i + 1}`}">${inner}</button>` : `<div class="rc-slot${c ? ' is-set' : ''}">${inner}</div>`;
  };
  const cand = c => {
    const at = b ? b.picks.indexOf(c.id) : -1;
    const inner = `${face(c)}<span class="cell__t">${c.me ? `${esc(c.name)} · You` : esc(c.name)}<small>${esc(c.sub)}</small></span>`;
    return open ? `<button type="button" class="cell rc-cand${at >= 0 ? ' is-picked' : ''}" data-bl-pick="${esc(c.id)}" data-name="${esc(c.name)}" aria-pressed="${at >= 0}">${inner}<span class="rc-tag num${at >= 0 ? ` is-${at + 1}` : ''}" data-bl-tag>${at >= 0 ? at + 1 : ''}</span></button>`
      : `<a class="cell" href="${profile(c)}">${inner}${chev}</a>`;
  };
  const cases = d.cands.filter(c => c.job);
  const list = `<div class="sec">Top 10${open ? ' · tap to pick' : ' · A to Z'}<span class="sec__r">Season line</span></div>
  <div class="group">${d.cands.map(cand).join('')}</div>`;
  return `<div class="msg msg--info rc-lock"><span class="rc-lock__i">${icons.lock}</span><span>Final week. Ranks are hidden until awards night, so this is everyone in the top 10, A to Z.</span></div>
  ${open ? `<div data-ballot data-picks="${esc(JSON.stringify(b.picks))}" data-until="${esc(b.until || '')}">
    <template data-bl-empty><span class="rc-slot__plus">${icons.plus}</span></template>
    <div class="sec">Call the podium</div>
    <div class="rc-slots">${b.picks.map(slot).join('')}</div>
    <p class="foot-note">${b.bonusOpen ? `${b.bonusAt ? `Bonus closes ${esc(b.bonusAt)}. ` : ''}+1 Pickmaster point for each spot you get exactly right.` : `The bonus has closed. Your call still counts for Who called it${b.closeAt ? ` until ${esc(b.closeAt)}` : ''}.`} Tap a pick to clear it.</p>
    <div class="rc-save"><button type="button" class="btn" data-bl-save disabled>${b.picks.every(Boolean) ? 'Podium saved' : 'Pick all three to save'}</button></div>
    <p class="msg msg--err" data-bl-msg role="alert" hidden></p>
    ${list}
  </div>` : `${b && b.picks.some(Boolean) ? `<div class="sec">Your podium<span class="sec__r">Ballots closed</span></div><div class="rc-slots">${b.picks.map(slot).join('')}</div>` : b ? '<p class="foot-note rc-sub">Ballots are closed.</p>' : ''}
  ${list}`}
  ${cases.length ? `<details class="pp-more rc-cases"><summary>Read their cases</summary><div class="sec">Their cases</div><div class="group">${cases.map(c => `<div class="cell rc-case">${face(c)}<span class="cell__t">${esc(c.name)}<small>${esc(c.job)}${c.question ? ` <i>${esc(c.question)}</i>` : ''}</small></span></div>`).join('')}</div></details>` : ''}`;
}

// d: server.js appRaceData · back: { href, label } · from: 'picks' when opened from Picks
export function appRacePage(d) {
  return `${navbar(d.back, d.label)}${chips(d.key, d.from)}${d.locked ? lockedRace(d) : openRace(d)}<div style="height:12px"></div>`;
}
