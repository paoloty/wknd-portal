// A player's profile (/app/players/:id) and the Season screen (/app/season: standings, the
// bracket, every game). mockup claude.ai/artifact/3hM6uYrLqkXKNnweruMFx7 (2026-10-29). Read-only
// views of what the site's /players/:id, /standings and /playoffs show (server.js "Profiles and
// the Season screen"), so the app can't disagree with the site.
import { esc, appAvatar, chev, icons, backChev, BELL_SLOT } from './layout.js';
import { AWARD_META } from '../player.js';
import { papawisStatsBlock } from './papawis.js';

// back: { href, label } — the screen it came from; data-hist-back lets app.js go back in
// history when there is an app screen behind it (a face tapped in the chat goes back there).
const navbar = (back, title = '') => `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">${esc(title)}</span><span></span></div>`;
const resCell = g => `<span class="res ${g.won ? 'res--w' : 'res--l'}">${g.won ? 'W' : 'L'} ${g.my}–${g.oppScore}</span>`;

// A badge's medallion: its glyph (lib/badges.js BADGE_ICONS), ringed in its tier.
const medal = b => `<span class="pp-md${b.tier ? ` is-${esc(b.tier)}` : ''}" aria-hidden="true"><svg viewBox="0 0 24 24">${b.icon}</svg></span>`;

// p: { id, name, initials, ring, photoUrl, team, number, positions, writeup }
// cover: { img, srcset, own } | null (null: the team colour) · season: this season's number
// stats: { label, gp, tiles: [[value, label] x4], foot } | null · games: [{ date, opp, kind, won, my, oppScore, line, href }]
// badges: [{ name, tier: 'gold'|'silver'|'bronze'|'legendary'|'', meta, icon }] (this season, best first)
// career: [{ season, gp, ppg, rpg, apg, current }] · awards: [{ icon, label, season, top }] (top: the big
// ones, also chips under the name; plain surface, not medal gold: CLAUDE.md keeps that for podiums) ·
// papawis: runs played
// Scrolling (public/app.js initProfile): the cover drifts at half speed (parallax) and stretches on
// a pull down; once the name has gone under the nav, the sticky bar below it shows the photo and
// first name, then chips that jump to each section (the one in view lit).
// No cover photo: one drawn in the team's colour (a deep shade of it, faint half-court lines,
// the team name), part of the page, nothing to load.
function teamCover(p) {
  const name = esc(String(p.team || 'WKND').toUpperCase());
  return `<svg class="pp-cover__art" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="1600" height="900" fill="currentColor"/>
    <g fill="none" stroke="#fff" stroke-opacity=".13" stroke-width="6">
      <path d="M0 880H1600"/><path d="M560 880V470H1040V880"/><circle cx="800" cy="470" r="150"/>
      <path d="M220 880V700A580 580 0 0 1 1380 700V880"/><path d="M0 120H1600" stroke-opacity=".07"/><circle cx="800" cy="-60" r="230" stroke-opacity=".08"/>
    </g>
    <text x="1560" y="400" text-anchor="end" font-family="Archivo, system-ui, sans-serif" font-weight="900" font-style="italic" font-size="300" fill="#fff" fill-opacity=".07" letter-spacing="-8">${name}</text>
  </svg>`;
}

// mine: your own profile — a camera on the photo changes it (the cover is changed in Settings).
// feats: server.js appCareerFeats — { sub, counts: [{ n, label }], nights: [{ mon, day, line, sub, href, chips: [{ t, hi }] }], highs: [{ v, label, date, href }] } | null
// compareHref: "Compare with me" (another player's profile with league games), or ''.
export function appPlayerPage({ back, p, cover, mine = false, season, stats, games, badges = [], career, awards, papawis, pwStats = null, feats = null, compareHref = '' }) {
  const first = p.name.split(' ')[0];
  const parts = [stats && ['pp-stats', 'Stats'], ['pp-games', 'Games'], feats && ['pp-feats', 'Highlights'], badges.length && ['pp-badges', 'Badges'], career.length && ['pp-career', 'Career'], pwStats && ['pp-papawis', 'Papawis'], awards.length && ['pp-awards', 'Awards']].filter(Boolean);
  const shown = badges.slice(0, 8), more = badges.slice(8);
  const badgeTile = b => `<div class="pp-bdg">${medal(b)}<span>${esc(b.name)}<small>${esc([b.tier && b.tier !== 'legendary' ? b.tier.charAt(0).toUpperCase() + b.tier.slice(1) : '', b.meta].filter(Boolean).join(' · '))}</small></span></div>`;
  return `<div class="pp" data-pp>
  ${navbar(back).replace('class="navbar"', 'class="navbar pp-nav"')}
  <div class="pp-jump" data-pp-jump aria-hidden="true">
    <button type="button" class="pp-jump__who" data-pp-top aria-label="Back to the top">${appAvatar({ playerId: p.id, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl })}<b>${esc(first)}</b></button>
    <nav class="pp-jump__chips" aria-label="Sections">${parts.map(([id, label], i) => `<a href="#${id}" data-pp-go="${id}"${i ? '' : ' class="is-on"'}>${label}</a>`).join('')}</nav>
  </div>
  <div class="pp-cover" data-pp-cover style="--team:${esc(p.ring)}">${cover ? `<img src="${esc(cover.img)}" srcset="${esc(cover.srcset)}" sizes="(min-width: 560px) 560px, 100vw" alt="" decoding="async">` : teamCover(p)}
  </div>
  <div class="pp-hero">
    <span class="pp-av"${mine ? ' data-photo-preview' : ''}>${appAvatar({ playerId: p.id, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl, size: 'xxl' }).replace(' data-pid=', ' data-self=')}${mine ? `<button type="button" class="pp-av__edit" data-photo-pick aria-label="Change your photo">${icons.camera}</button><input type="file" accept="image/*" data-photo-input hidden>` : ''}</span>
    ${mine ? '<div class="msg pp-photo-msg" data-photo-msg hidden></div>' : ''}
    <h1 class="pp-hero__name" data-pp-name>${esc(p.name)}</h1>
    <div class="pp-hero__meta"><span class="dot" style="--c:${esc(p.ring)}"></span>${esc([p.team || 'No team', p.number !== '' ? `#${p.number}` : '', p.positions].filter(Boolean).join(' · '))}</div>
    ${awards.some(a => a.top) ? `<div class="pp-chips">${awards.filter(a => a.top).slice(0, 3).map(a => `<span class="pp-chip">${esc(a.icon)} ${esc(a.label)} S${esc(a.season)}</span>`).join('')}</div>` : ''}
    ${compareHref ? `<a class="btn btn--outline pp-compare" href="${esc(compareHref)}">Compare with me</a>` : ''}
    ${badges.length ? `<a class="pp-hero__bdg" href="#pp-badges" data-pp-go="pp-badges" aria-label="${badges.length} badge${badges.length === 1 ? '' : 's'} this season">${badges.slice(0, 5).map(medal).join('')}${badges.length > 5 ? `<em class="num">+${badges.length - 5}</em>` : ''}</a>` : ''}
  </div>
  ${stats ? `<div class="sec" id="pp-stats">${esc(stats.label)}</div>
  <div class="tiles" style="margin-top:0">${stats.tiles.map(([v, l]) => `<div><b>${esc(v)}</b><small>${esc(l)}</small></div>`).join('')}</div>
  ${stats.foot ? `<p class="foot-note">${esc(stats.foot)}</p>` : ''}` : ''}
  <div class="sec" id="pp-games">Last games</div>
  ${games.length ? `<div class="group">${games.map(g => `
    <a class="cell" href="${esc(g.href)}"><span class="date">${esc(g.date)}</span><span class="cell__t">vs ${esc(g.opp)}${g.kind ? `<small>${esc(g.kind)}</small>` : ''}</span>
      ${resCell(g)}<span class="line">${esc(g.line)}</span>${chev}</a>`).join('')}</div>
  <p class="foot-note">Points · rebounds · assists</p>` : '<div class="empty">No games played yet.</div>'}
  ${featsBlock(feats)}
  ${badges.length ? `<div class="sec" id="pp-badges">Badges · Season ${esc(season)} · ${badges.length}</div>
  <div class="pp-bdgs">${shown.map(badgeTile).join('')}</div>
  ${more.length ? `<details class="pp-more"><summary>See all ${badges.length}</summary><div class="pp-bdgs">${more.map(badgeTile).join('')}</div></details>` : ''}` : ''}
  ${career.length ? `<div class="sec" id="pp-career">Career · regular season</div>
  <div class="group"><table class="pp-tbl">
    <thead><tr><th>Season</th><th>GP</th><th>PTS</th><th>REB</th><th>AST</th></tr></thead>
    <tbody>${career.map(c => `<tr${c.current ? ' class="is-cur"' : ''}><td>Season ${esc(c.season)}</td><td class="num">${c.gp}</td><td class="num">${c.ppg}</td><td class="num">${c.rpg}</td><td class="num">${c.apg}</td></tr>`).join('')}</tbody>
  </table></div>` : ''}
  ${papawisStatsBlock(pwStats, { id: 'pp-papawis', from: 'player', pid: p.id, max: 5 })}
  ${awards.length ? `<div class="sec" id="pp-awards">Awards</div>
  <div class="group group--icons">${awards.map(a => `<div class="cell"><span class="ico">${esc(a.icon)}</span><span class="cell__t">${esc(a.label)}<small>Season ${esc(a.season)}</small></span></div>`).join('')}</div>` : ''}
  ${p.writeup ? `<div class="sec" id="pp-about">About${mine ? '<a class="pill pp-edit" href="/app/me/intro?from=profile">Edit</a>' : ''}</div><div class="card pp-about">${esc(p.writeup).replace(/\n+/g, '<br>')}</div>`
    : mine ? `<div class="sec" id="pp-about">About</div><div class="card pp-about pp-about--empty"><b>Tell people about your game</b><span>Only you see this until you write it.</span><a class="btn" href="/app/me/intro?from=profile">Write your intro</a></div>` : ''}
  ${papawis && !pwStats ? `<div class="sec">Papawis</div><div class="group"><div class="cell"><span class="ico">${icons.ball}</span><span class="cell__t">${papawis} run${papawis === 1 ? '' : 's'} played</span></div></div>` : ''}
  <div style="height:12px"></div>
  </div>`;
}

// Career highlights (mockup 2a): feat counts, best nights (4, the rest folded), career highs.
const nightRow = n => `<a class="cell ch-night" href="${esc(n.href)}"><span class="ch-date num">${esc(n.mon)}<b>${n.day}</b></span><span class="cell__t"><b class="num ch-line">${esc(n.line)}</b><small>${esc(n.sub)}</small><span class="ch-chips">${n.chips.map(c => `<span class="ch-chip${c.hi ? ' is-hi' : ''}">${esc(c.t)}</span>`).join('')}</span></span>${chev}</a>`;
function featsBlock(f) {
  if (!f) return '';
  const shown = f.nights.slice(0, 4), more = f.nights.slice(4);
  return `<div class="sec" id="pp-feats">Career highlights<span class="sec__r">${esc(f.sub)}</span></div>
  ${f.counts.length ? `<div class="ch-counts">${f.counts.map(c => `<div class="ch-count"><b class="num">${c.n}</b><small>${esc(c.label)}</small></div>`).join('')}</div>` : ''}
  ${shown.length ? `<div class="sec">Best nights</div>
  <div class="group">${shown.map(nightRow).join('')}${more.length ? `<details class="ch-more"><summary class="cell">See all ${f.nights.length} nights</summary>${more.map(nightRow).join('')}</details>` : ''}</div>` : ''}
  ${f.highs.length ? `<div class="sec">Career highs</div>
  <div class="ch-highs" style="--n:${f.highs.length}">${f.highs.map(h => `<a class="ch-high" href="${esc(h.href)}"><b class="num">${h.v}</b><small>${esc(h.label)} · ${esc(h.date)}</small></a>`).join('')}</div>` : ''}
  <p class="foot-note">League games, playoffs included. Kept for good: they don’t reset with the season like badges do.</p>`;
}

export function appPlayerMissing(back) {
  return `${navbar(back)}<div class="empty">That player isn't here any more.</div>`;
}

// ── The League tab (Fable nav audit, 2026-12-17): My Team · Standings · Games · Leaders, one
// switch at the top of each. The bracket is a card on Standings once the playoffs are on.
// No team: no My Team (/app/team sends them to Standings). ──
const TABS = [['team', 'My Team', '/app/team'], ['standings', 'Standings', '/app/season'], ['games', 'Games', '/app/season/games'], ['leaders', 'Leaders', '/app/season/leaders']];
export const leagueHead = (tab, { season = '', hasTeam = true } = {}) => `<header class="lt"><div><h1>League</h1>${season ? `<div class="lt__sub">Season ${esc(season)}</div>` : ''}</div><span class="lt__icons">${BELL_SLOT}</span></header>
  <nav class="seg ss-seg" aria-label="League">${TABS.filter(([k]) => hasTeam || k !== 'team').map(([k, label, href]) => `<a class="seg__b${k === tab ? ' is-on' : ''}" href="${href}"${k === tab ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
const marked = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const dotOf = c => `<span class="dot" style="--c:${esc(c)}"></span>`;

// standings: [{ seed, name, color, wl, diff, last5: 'WLWWL', tag, mine, href (the team's page) }] · read: { headline, body } | null
function standingsTab({ standings, read, label, series = [], champ = null, note = '' }) {
  const noteHtml = note ? `<div class="card ss-note">${esc(note)}</div>` : '';
  // The playoffs: the bracket, one card on top (its own screen, /app/season/bracket).
  const bracket = series.length ? `<a class="card ss-bk" href="/app/season/bracket"><span class="ico ico--amber">${icons.trophy}</span><span class="cell__t">${champ ? `Champions: ${esc(champ.name)}` : 'Playoff bracket'}<small>${esc(series.find(s => s.live)?.title || series[series.length - 1].title)}</small></span>${chev}</a>` : '';
  if (!standings.length) return `${noteHtml}${bracket}<div class="empty">The table fills in after the first game.</div>`;
  return `${noteHtml}${bracket}<div class="sec">${esc(label)}</div>
  <div class="group"><table class="ss-tbl">
    <thead><tr><th></th><th class="l">Team</th><th>W–L</th><th>Diff</th><th>Last 5</th></tr></thead>
    <tbody>${standings.map(r => `<tr${r.mine ? ' class="is-mine"' : ''}>
      <td class="ss-seed num">${r.seed || ''}</td>
      <td class="l"><a class="ss-team" href="${esc(r.href)}">${dotOf(r.color)}${esc(r.name)}${r.tag ? ` <span class="ss-tag${r.tag === 'OUT' ? '' : ' is-in'}">${esc(r.tag)}</span>` : ''}</a></td>
      <td class="num">${esc(r.wl)}</td><td class="num ${r.diff > 0 ? 'pos' : r.diff < 0 ? 'neg' : ''}">${r.diff > 0 ? '+' : r.diff < 0 ? '−' : ''}${Math.abs(r.diff)}</td>
      <td><span class="ss-form" aria-label="Last five: ${esc(r.last5.split('').join(' '))}">${r.last5.split('').map(x => `<i class="${x === 'W' ? 'w' : 'l'}"></i>`).join('')}</span></td></tr>`).join('')}</tbody>
  </table></div>
  <p class="foot-note">Regular season. Ties: head-to-head first, then points quotient.</p>
  ${read ? `<div class="sec">Playoff picture</div><div class="card ss-read"><b class="ss-read__h">${marked(read.headline)}</b>${read.body ? `<p>${marked(read.body)}</p>` : ''}</div>` : ''}`;
}

// series: [{ title, sub, rows: [{ seed, name, color, wins, need, out, tbd }], games: [{ label, text, href, pick }], status, live, done }]
function bracketTab({ series, champ }) {
  if (!series.length) return '<div class="empty">The bracket shows up once the regular season is done.</div>';
  return `${champ ? `<div class="card glow ss-champ"><span class="kick">Champions</span><b>${dotOf(champ.color)}${esc(champ.name)}</b></div>` : ''}
  ${series.map(s => `<div class="sec">${esc(s.title)}<span class="sec__r">${esc(s.sub)}</span></div>
  <div class="group ss-series${s.live ? ' is-live' : ''}">
    ${s.rows.map(r => r.tbd ? `<div class="ss-row is-tbd"><span class="ss-seed num"></span><span class="ss-row__n">${esc(r.name)}</span></div>`
      : `<div class="ss-row${r.out ? ' is-out' : ''}"><span class="ss-seed num">${r.seed || ''}</span>${dotOf(r.color)}<span class="ss-row__n">${esc(r.name)}</span><span class="ss-pips" aria-label="${r.wins} of ${r.need} wins">${Array.from({ length: r.need }, (_, i) => `<i${i < r.wins ? ' class="on"' : ''}></i>`).join('')}</span></div>`).join('')}
    ${s.games.map(g => g.href ? `<a class="ss-g" href="${esc(g.href)}"><span class="ss-g__l num">${esc(g.label)}</span><span class="ss-g__t">${esc(g.text)}</span>${g.pick ? '<span class="pill">Pick</span>' : chev}</a>`
      : `<div class="ss-g"><span class="ss-g__l num">${esc(g.label)}</span><span class="ss-g__t muted">${esc(g.text)}</span></div>`).join('')}
    ${s.status ? `<div class="ss-foot">${marked(s.status)}${s.done ? '<span class="pill pill--ok">Done</span>' : ''}</div>` : ''}
  </div>`).join('')}
  <p class="foot-note">Semifinals: the higher seed needs one win, the lower seed two. Finals: best of 3.</p>`;
}

// days: [{ head, date, games: [{ a: { name, color, score, won }, b, side, sideSub, href, next, pick }] }]
function gamesTab({ days, mineOnly, myTeam }) {
  const chips = myTeam ? `<div class="ss-chips"><a class="ss-chip${mineOnly ? '' : ' is-on'}" href="/app/season/games">All games</a><a class="ss-chip${mineOnly ? ' is-on' : ''}" href="/app/season/games?team=mine">${dotOf(myTeam.color)}${esc(myTeam.name)} only</a></div>` : '';
  if (!days.length) return `${chips}<div class="empty">No games yet this season.</div>`;
  const side = (t, played) => `<span class="ss-gt${played && !t.won ? ' is-lost' : ''}">${dotOf(t.color)}<span>${esc(t.name)}</span><b class="num">${t.score ?? ''}</b></span>`;
  return `${chips}${days.map(d => `<div class="sec">${esc(d.head)}<span class="sec__r">${esc(d.date)}</span></div>
  <div class="group">${d.games.map(g => {
    const inner = `<span class="ss-gm__teams">${side(g.a, g.played)}${side(g.b, g.played)}${g.potg ? `<small class="ss-gm__potg"><b>POTG</b>${esc(g.potg)}</small>` : ''}</span><span class="ss-gm__side"><b${g.next ? ' class="up"' : ''}>${esc(g.side)}</b>${g.pick ? '<span class="pill">Pick</span>' : g.sideSub ? `<small>${esc(g.sideSub)}</small>` : ''}</span>`;
    return g.href ? `<a class="ss-gm" href="${esc(g.href)}">${inner}</a>` : `<div class="ss-gm">${inner}</div>`;
  }).join('')}</div>`).join('')}`;
}

// Leaders (mockup Main.dc.html; data: server.js appLeadersData).
// races: [{ key, label, href, locked } | { …, leader: { id, first, last, initials, ring, photoUrl }, gap, you }]
// ranks: [{ k, rank, label, value, gap }] (boards where you're top 10) · boards: [{ k, label }] · board: the one shown
// rows: [{ id, rank, name, initials, ring, photoUrl, sub, value, me }] (top 5) · mine: your own row below them, or null
const lbFace = r => appAvatar({ playerId: r.id, initials: r.initials, ring: r.ring, photoUrl: r.photoUrl });
const lbRow = r => `<a class="cell board${r.me ? ' is-me' : ''}" href="/app/players/${esc(encodeURIComponent(r.id))}?from=leaders"><span class="board__rk num">${r.rank ?? '–'}</span>${lbFace(r)}<span class="cell__t">${r.me ? 'You' : esc(r.name)}<small>${esc(r.sub)}</small></span><b class="num lb-v">${esc(r.value)}</b></a>`;
function raceCard(c) {
  const head = `<span class="lb-race__k">${esc(c.label)}${c.href ? chev : ''}</span>`;
  const body = c.locked
    ? `<span class="lb-race__who"><span class="ico">${icons.lock}</span><b>Ranks hidden</b></span><small>Until awards night</small>`
    : `<span class="lb-race__who">${appAvatar({ playerId: c.leader.id, initials: c.leader.initials, ring: c.leader.ring, photoUrl: c.leader.photoUrl })}<b>${esc(c.leader.first)}<br>${esc(c.leader.last)}</b></span><small>${c.gap ? `Leads by <b class="num">${esc(c.gap)}</b>` : 'Leads'}${c.you ? ` · ${esc(c.you)}` : ''}</small>`;
  return c.href ? `<a class="card lb-race" href="${esc(c.href)}">${head}${body}</a>` : `<div class="card lb-race">${head}${body}</div>`;
}
function leadersTab({ races, ranks, boards, board, rows, mine, minGp, anyGames, feats = null }) {
  if (!anyGames) return '<div class="empty">Leaders show up once the first game’s stats are published.</div>';
  return `${races.length ? `<div class="sec">Races</div><div class="lb-races">${races.map(raceCard).join('')}</div>` : ''}
  <div class="sec">Where you rank</div>
  ${ranks.length ? `<div class="group">${ranks.map(r => `<a class="cell" href="/app/season/leaders?board=${esc(r.k)}"><b class="num lb-rk${r.rank <= 3 ? ' is-top' : ''}">${esc(ordinalOf(r.rank))}</b><span class="cell__t">${esc(r.label)}<small>${esc(r.gap)}</small></span><b class="num lb-v">${esc(r.value)}</b></a>`).join('')}</div>`
    : '<div class="empty">Not in a top 10 yet. The boards move after every game.</div>'}
  ${seasonFeatsBlock(feats)}
  <div class="sec">Leaderboards${minGp > 1 ? `<span class="sec__r">Min. ${minGp} games</span>` : ''}</div>
  <nav class="ss-chips lb-chips" aria-label="Leaderboards">${boards.map(b => `<a class="ss-chip${b.k === board ? ' is-on' : ''}" href="/app/season/leaders?board=${esc(b.k)}" data-keep-scroll${b.k === board ? ' aria-current="page"' : ''}>${esc(b.label)}</a>`).join('')}</nav>
  ${rows.length ? `<div class="group lb-board">${rows.map(lbRow).join('')}${mine ? `<div class="cell board__gap">···</div>${lbRow(mine)}` : ''}</div>` : '<div class="empty">Nobody on this board yet.</div>'}
  <p class="foot-note">Regular season. Per game, except threes (made). Updates when a game’s stats are published.</p>`;
}
// Feats this season (mockup 2c): triple-doubles first, then 30-point games, most double-doubles
// (you added under the top 3) and the rest as counts. Regular season and playoffs.
const featFace = r => appAvatar({ playerId: r.playerId, initials: r.initials, ring: r.ring, photoUrl: r.photoUrl });
function seasonFeatsBlock(f) {
  if (!f) return '';
  const td = t => `<a class="card lf-td" href="${esc(t.href)}"><span class="lf-td__top"><span class="kick">Triple-double</span>${t.firstEver ? '<span class="pill">First in WKND history</span>' : ''}</span>
    <span class="lf-td__who">${appAvatar({ playerId: t.playerId, initials: t.initials, ring: t.ring, photoUrl: t.photoUrl })}<span class="cell__t"><b>${esc(t.name)}</b><small>${esc(t.sub)}</small></span></span>
    <span class="lf-td__stats">${t.stats.map(s => `<span><b class="num">${s.v}</b> <small>${esc(s.label)}</small></span>`).join('')}</span></a>`;
  const row = (r, sub) => `<${r.href ? `a href="${esc(r.href)}"` : 'div'} class="cell lf-row${r.me ? ' is-me' : ''}">${featFace(r)}<span class="cell__t">${r.me ? 'You' : esc(r.name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><b class="num lb-v">${r.v}</b>${r.href ? chev : ''}</${r.href ? 'a' : 'div'}>`;
  const any = f.tds.length || f.p30.n || f.dd.total || f.counts.some(c => c.n);
  if (!any) return '';
  return `<div class="sec">Feats this season<span class="sec__r">Playoffs included</span></div>
  ${f.tds.map(td).join('')}
  ${f.p30.n ? `<div class="sec">30-point games · ${f.p30.n}</div><div class="group">${f.p30.rows.map(r => row(r, r.sub)).join('')}</div>` : ''}
  ${f.dd.total ? `<div class="sec">Most double-doubles · ${f.dd.total} in all</div><div class="group">${f.dd.rows.map(r => row({ ...r, href: `/app/players/${encodeURIComponent(r.playerId)}?from=leaders` }, r.rank > 3 ? `${ordinalOf(r.rank)} in the league` : '')).join('')}</div>` : ''}
  <div class="ch-counts lf-counts">${f.counts.map(c => `<div class="ch-count"><b class="num">${c.n}</b><small>${esc(c.label)}</small></div>`).join('')}</div>`;
}
const ordinalOf = n => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : (n % 10 < 4 ? n % 10 : 0)]}`;

// tab: 'standings' | 'bracket' | 'games' | 'leaders' · back: { href, label }
// The bracket has a back link to Standings; the other three are the League tab's own screens.
export function appSeasonPage({ tab, season, standings, read, label, series, champ, days, mineOnly, myTeam, leaders, hasTeam = true, note = '' }) {
  if (tab === 'bracket') return `${navbar({ href: '/app/season', label: 'Standings' }, `Season ${season} playoffs`)}${bracketTab({ series, champ })}<div style="height:12px"></div>`;
  const body = tab === 'leaders' ? leadersTab(leaders) : tab === 'games' ? gamesTab({ days, mineOnly, myTeam }) : standingsTab({ standings, read, label, series, champ, note });
  return `${leagueHead(tab, { season, hasTeam })}${body}<div style="height:12px"></div>`;
}
