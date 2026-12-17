// My Team, Me and Settings, plus the notifications list. My Team and Me are read-only
// views of data the site already has. Nothing here links out to the site except "Open full
// site" in Settings (layout.js isAppHref): site-only things show as information.
import { esc, appAvatar, chev, icons, backChev, isAppHref, soonTag, lazyList, ballSvg, BELL_SLOT } from './layout.js';
import { upNextCard, todoCard } from './home.js';
import { availAsk, availChip } from './availability.js';
import { leagueHead } from './season.js';
import { jerseyBack } from '../jersey-back.js';
import { shortsArt } from '../shorts-art.js';

// Large title; right: optional HTML on the right (Me's gear).
// Every tab's title row ends with the bell (server.js sendTab fills BELL_SLOT).
const lt = (title, right = '') => `<header class="lt"><h1>${esc(title)}</h1><span class="lt__icons">${right}${BELL_SLOT}</span></header>`;
const resCell = g => `<span class="res ${g.won ? 'res--w' : 'res--l'}">${g.won ? 'W' : 'L'} ${g.my}–${g.oppScore}</span>`;

// team: { name, color, record, standing } · upNext: views/app/home.js upNextCard data
// schedule: [{ date, opp, oppColor, played, won, my, oppScore, when, href }]
// roster: [{ id, name, number, positions, photoUrl, initials, isMe, isHead }]
// links: { standing, bracket, games } — the Season screen's tiles, each with one fact (or null).
// other: { back: { href, label } } for another team's page (/app/teams/:id): a back bar over the
// same layout, its name in place of "My Team" (missing: that team isn't there any more).
// from: the APP_BACK key profiles opened from the roster go back to.
// play: Can you play? for the next game (server.js availabilityFor), own team only, or null.
// resultsWith: your own tab, when you played that season for another team: its name.
export function appTeamPage({ me, team, roster = [], upNext = null, schedule = [], season = '', links = null, other = null, missing = false, from = 'team', play = null, resultsWith = '' }) {
  if (other && (missing || !team)) return `<div class="navbar"><a class="navbar__back" href="${esc(other.back.href)}" data-hist-back>${backChev}${esc(other.back.label)}</a><span class="navbar__title">Team</span><span></span></div><div class="empty">That team isn't here any more.</div>`;
  if (!team) {
    return `${lt('My Team')}<div class="empty">You're not on a team yet. Teams show up here once rosters are out.</div>`;
  }
  // Upcoming games soonest first, then results newest first.
  const rows = list => list.map(g => {
    const inner = `<span class="date">${esc(g.date)}</span><span class="dot" style="--c:${esc(g.oppColor)}"></span><span class="cell__t">vs ${esc(g.opp)}${g.played ? '' : `<small>${esc(g.when)}</small>`}</span>${g.played ? resCell(g) : g.asks ? availChip(g.answer) : ''}`;
    return g.href ? `<a class="cell" href="${esc(g.href)}">${inner}${chev}</a>` : `<div class="cell">${inner}</div>`;
  }).join('');
  const upcoming = schedule.filter(g => !g.played), results = schedule.filter(g => g.played).reverse();
  // No team card: Up next already names the team, so the record and standing sit under the title.
  const head = other ? `<div class="navbar"><a class="navbar__back" href="${esc(other.back.href)}" data-hist-back>${backChev}${esc(other.back.label)}</a><span class="navbar__title"></span><span></span></div>` : '';
  const title = other ? String(team.name).toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : 'My Team';
  // Your own team: the League tab's header and switch, then the team's line (Fable nav audit).
  const teamLine = `<span class="dot" style="--c:${esc(team.color)}"></span>${esc([team.name, team.record, team.standing].filter(Boolean).join(' · '))}`;
  return `${other ? `${head}<header class="lt"><div><h1>${esc(title)}</h1><div class="lt__sub">${teamLine}</div></div></header>` : `${leagueHead('team', { season })}<div class="lg-team">${teamLine}</div>`}
  ${other && !upNext ? '' : upNextCard(upNext)}
  ${other ? '' : availAsk(play)}
  ${upcoming.length ? `<div class="sec">Coming up</div><div class="group">${rows(upcoming)}</div>` : ''}
  ${results.length ? `<div class="sec">Season ${esc(season)} results${resultsWith ? ` · with ${esc(String(resultsWith).toLowerCase().replace(/\b\w/g, c => c.toUpperCase()))}` : ''}</div><div class="group">${rows(results)}</div>` : ''}
  <div class="sec">Roster · ${roster.filter(p => !p.isReserve).length}${roster.some(p => p.isReserve) ? ' + reserve' : ''}</div>
  <div class="group">${roster.map(p => `
    <a class="cell" href="${p.isMe ? '/app/me' : `/app/players/${encodeURIComponent(p.id)}?from=${esc(from)}`}">
      ${appAvatar({ playerId: p.id, initials: p.initials, ring: team.color, photoUrl: p.photoUrl })}
      <span class="cell__t">${esc(p.name)}${p.isMe ? ' <span class="muted" style="font-weight:400">· You</span>' : ''}<small>${esc([p.isReserve ? 'Reserve' : '', p.positions, p.isHead ? 'Team head' : ''].filter(Boolean).join(' · ') || ' ')}</small></span>
      <span class="num roster__no">${p.number !== '' ? `#${esc(p.number)}` : ''}</span>${chev}
    </a>`).join('')}</div>`;
}

// todos: views/app/home.js todoCard items · season: { label, gp, ppg, rpg, apg }
// games: [{ date, opp, won, my, oppScore, line, href }]
// scoring: { games } for scorers, anyone picked to score, and admins (server.js scoringMenuFor), else null.
// cover: { own } — the profile's cover is the player's own photo (else their team's colours).
// Its buttons sit under Change photo (Paolo, 2026-10-29: not over the cover, too big there).
// Me, today first (Paolo, 2026-11-01, mockup claude.ai/artifact/79gtR9oxJh42xnh29PLn7d, B): a
// greeting, the one thing that needs you now, your week, the rest of the to-dos, how you're
// doing (season and Papawis, each with a points line), recent games and runs, Scoring, then
// the profile rows. Data: server.js /app/me.
// now: { kick, title, sub, red, actions: [{ label, href, ghost }] } | null
// week: [{ dow, day, today, game, run }] (7 days from today)
// doing: { season: { label, gp, ppg, sub, spark, href }, papawis: same | null }
// recent: [{ date, title, res, won, line, href, share? }]
// scoring: server.js appScoringMenu, or null (one row; the Scoring screen has the rest).
const spark = (pts, color) => {
  if (pts.length < 2) return '<span class="me-spark me-spark--none"></span>';
  const max = Math.max(...pts, 1), w = 100, h = 26;
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`);
  const last = xy[xy.length - 1].split(',');
  return `<svg class="me-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${xy.join(' ')}"/><circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="${color}"/></svg>`;
};
// feedAdmin: an admin, so Me has the Feed posts row (/app/admin/feed).
// conduct: { sub, alert } for the Conduct row (server.js appConductRow), or null.
// payments: { toConfirm, owe, owed } for admins who can open Money (the Payments row), or null.
// coach: the stored coach's note (server.js /app/me; mockup Coach.dc.html) or null:
// { text, focus (FOCUS_LABELS), date, video: { id (YouTube), title } | null }. The drill video
// plays in the app (public/app.js mountPlayer) once its row is opened.
function coachCard(c) {
  if (!c) return '';
  return `<section class="card me-coach" aria-label="Coach’s note">
    <div class="me-coach__hd"><span class="ico ico--amber">${icons.comment}</span><span class="cell__t">Coach’s note${c.date ? `<small>Written ${esc(c.date)}</small>` : ''}</span></div>
    <p class="me-coach__t">${esc(c.text)}</p>
    ${c.focus ? `<div class="me-coach__chips"><span class="me-coach__chip">Focus: ${esc(c.focus)}</span></div>` : ''}
    ${c.video ? `<details class="me-coach__vid"><summary><span class="ico">${icons.play}</span><span class="cell__t">${esc(c.video.title)}<small>Plays in the app</small></span>${chev}</summary>
      <div class="media player" data-yt="${esc(c.video.id)}"><img src="https://i.ytimg.com/vi/${esc(c.video.id)}/hqdefault.jpg" alt="" decoding="async"><i class="media__play">${icons.play}</i></div></details>` : ''}
  </section>
  <p class="foot-note">Written by the coach AI from your career stats. Only you see it.</p>`;
}
// Me › "Your Season N kit" (server.js appKitCard): the jersey and the shorts as they'll be made,
// under the avatar. Amber border, "N to do" and one button while something's due.
function kitCard(kit) {
  if (!kit) return '';
  const pic = it => (it.kind === 'jersey' ? jerseyBack({ team: it.teamKey, name: it.name, number: it.number }) : shortsArt({ number: it.number, showNumber: it.showNumber, pockets: it.pockets }));
  const tick = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
  return `<section class="me-kit${kit.due ? ' is-due' : ''}" aria-label="Your Season ${esc(kit.season)} kit">
    <div class="me-kit__h"><span class="me-kit__k">Your Season ${esc(kit.season)} kit</span><span class="me-kit__pill">${kit.due ? `${kit.due} to do` : `${tick}All set`}</span></div>
    <div class="me-kit__tiles${kit.items.length === 1 ? ' is-one' : ''}">${kit.items.map(it => `<a class="me-kit__tile" href="${esc(it.href)}"><span class="me-kit__pic me-kit__pic--${it.kind}">${pic(it)}${it.overlay ? `<span class="me-kit__over">${esc(it.overlay)}</span>` : ''}</span><span class="me-kit__t">${esc(it.title)}<small${it.due ? ' class="is-due"' : ''}>${esc(it.sub)}</small></span></a>`).join('')}</div>
    ${kit.action ? `<a class="me-kit__btn" href="${esc(kit.action.href)}">${esc(kit.action.label)}</a>${kit.action.note ? `<p class="me-kit__note">${esc(kit.action.note)}</p>` : ''}` : ''}
  </section>`;
}

export function appMePage({ me, positions, todos = [], nowIsTodo = false, scoring = null, now = null, week = [], doing = null, recent = [], feedAdmin = false, conduct = null, jersey = null, shorts = null, kit = null, payments = null, coach = null, polls = null, money = null, waitlist = null, gameFace = '' }) {
  // Given names ("Jose Paolo TY" → "Jose Paolo"); the team in title case.
  const words = String(me.name || '').split(' ').filter(Boolean);
  const first = (words.length > 1 ? words.slice(0, -1).join(' ') : words[0]) || 'there';
  const teamName = String(me.teamName || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  const mini = (k, c, color) => c ? `<a class="me-mini" href="${esc(c.href)}"><span class="me-mini__k">${esc(k)}</span><span class="me-mini__v"><b class="num">${esc(c.ppg)}</b><small>PPG</small></span>${spark(c.spark || [], color)}<span class="me-mini__s">${esc(c.sub)}</span></a>` : '';
  const recentRow = r => {
    // The line under the name ("16 PTS · 6 REB · 5 AST"), not a column of its own.
    const [pts, reb, ast] = String(r.line || '').split('·');
    const main = `<a class="me-rec__a" href="${esc(r.href)}"><span class="date">${esc(r.date)}</span><span class="cell__t">${esc(r.sub ? `${r.title} · ${r.sub}` : r.title)}<small>${esc(`${pts || 0} PTS · ${reb || 0} REB · ${ast || 0} AST`)}</small></span><span class="res ${r.won ? 'res--w' : r.even ? 'res--e' : 'res--l'}">${esc(r.res)}</span>${r.share ? '' : `<span class="me-rec__end">${chev}</span>`}</a>`;
    return `<div class="cell me-rec">${main}${r.share ? `<a class="pwp-share" href="${esc(r.share)}" aria-label="Share my stats from ${r.title.startsWith('Papawis') ? 'this run' : 'this game'}">${icons.share}</a>` : ''}</div>`;
  };
  // This week (Paolo 2026-12-17 "keep it and improve"): the strip, then a row for each day with
  // something on (your games, runs, a payment due), each opening it. Games in your team's colour.
  const agenda = week.filter(d => d.items?.length);
  const weekHtml = week.length ? `<div class="sec">This week</div>
  <div class="me-week" role="list">${week.map(d => `<div class="me-day${d.today ? ' is-today' : ''}" role="listitem" aria-label="${esc(d.dow)} ${d.day}${d.game ? ', a game' : ''}${d.run ? ', a Papawis run' : ''}${d.pay ? ', a payment due' : ''}"><span>${esc(d.dow)}</span><b class="num">${d.day}</b><span class="me-day__dots">${d.game ? `<i class="is-game" style="--c:${esc(me.ring || '#3b82f6')}"></i>` : ''}${d.run ? '<i class="is-run"></i>' : ''}${d.pay ? '<i class="is-pay"></i>' : ''}</span></div>`).join('')}</div>
  ${agenda.length ? `<div class="group me-agenda">${agenda.map(d => d.items.map(it => `<a class="cell" href="${esc(it.href)}"><span class="me-agenda__d">${esc(d.today ? 'Today' : d.dow)}</span><span class="me-agenda__dot ${it.kind}"${it.kind === 'game' ? ` style="--c:${esc(me.ring || '#3b82f6')}"` : ''}></span><span class="cell__t">${esc(it.title)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${chev}</a>`).join('')).join('')}</div>`
    : '<p class="foot-note">Nothing on this week.</p>'}` : '';
  // More: everything else, one row each (Fable nav audit).
  const more = [
    jersey ? `<a class="cell" href="/app/jersey?from=me"><span class="ico${jersey.due ? ' ico--amber' : ''}">${icons.shirt}</span><span class="cell__t">${jersey.due ? 'Confirm your jersey' : esc(`Your jersey · #${jersey.number} ${jersey.name}`)}<small>${esc(jersey.sub)}</small></span>${chev}</a>` : '',
    shorts ? `<a class="cell" href="/app/shorts?from=me"><span class="ico${shorts.due ? ' ico--amber' : ''}">${icons.shirt}</span><span class="cell__t">${esc(shorts.title)}<small>${esc(shorts.sub)}</small></span>${chev}</a>` : '',
    polls ? `<a class="cell" href="/app/polls"><span class="ico${polls.open ? ' ico--amber' : ''}">${icons.form}</span><span class="cell__t">Polls<small>${polls.open ? `${polls.open} to vote in` : 'Results of the latest polls'}</small></span>${chev}</a>` : '',
    gameFace ? `<a class="cell" href="/app/game-face"><span class="ico">${icons.camera}</span><span class="cell__t">Game Face contest<small>${esc(gameFace)}</small></span>${chev}</a>` : '',
    `<a class="cell" href="/app/compare"><span class="ico">${icons.chart || icons.trophy}</span><span class="cell__t">Compare with a player<small>Your numbers side by side</small></span>${chev}</a>`,
    conduct ? `<a class="cell" href="/app/conduct"><span class="ico${conduct.alert ? ' ico--amber' : ''}">${icons.scale}</span><span class="cell__t">My conduct<small>${esc(conduct.sub)}</small></span>${chev}</a>` : '',
    `<a class="cell" href="/app/rules/conduct"><span class="ico">${icons.form}</span><span class="cell__t">Conduct rules<small>The ladder, points, appeals</small></span>${chev}</a>`,
    scoring && !scoring.league && !scoring.admin ? `<a class="cell" href="/app/scoring"><span class="ico">${icons.ball}</span><span class="cell__t">Learn to score Papawis<small>A practice run and the guide</small></span>${chev}</a>` : '',
  ].filter(Boolean);
  // Tools: only for people who have them, last.
  const tools = [
    scoring && (scoring.league || scoring.admin) ? `<a class="cell" href="/app/scoring"><span class="ico ico--amber">${icons.ball}</span><span class="cell__t">Scoring<small>${scoring.games ? `${scoring.games} to score now` : 'Games to score, practice, guides'}</small></span>${scoring.games ? `<span class="count">${scoring.games}</span>` : ''}${chev}</a>` : '',
    payments ? `<a class="cell" href="/app/admin/payments${payments.toConfirm ? '' : '?tab=owe'}"><span class="ico${payments.toConfirm ? ' ico--amber' : ''}">${icons.wallet || icons.megaphone}</span><span class="cell__t">Payments<small>${esc(payments.toConfirm ? `${payments.toConfirm} to confirm` : 'Nothing to confirm')}</small></span>${payments.toConfirm ? `<span class="count">${payments.toConfirm}</span>` : ''}${chev}</a>` : '',
    feedAdmin ? `<a class="cell" href="/app/admin/feed"><span class="ico">${icons.megaphone}</span><span class="cell__t">Feed posts<small>Highlights, photos, announcements</small></span>${chev}</a>` : '',
  ].filter(Boolean);
  return `${lt('Me', `<a class="lt__icon" href="/app/settings" aria-label="Settings">${icons.gear}</a>`)}
  <div class="me-hi">
    <a class="me-hi__av" href="/app/players/${encodeURIComponent(me.playerId)}?from=me" aria-label="My profile">${appAvatar({ ...me, size: 'lg' })}</a>
    <span class="me-hi__t"><b>Hey ${esc(first)}</b><small><span class="dot" style="--c:${esc(me.ring)}"></span>${esc([teamName || 'No team', me.number !== '' ? `#${me.number}` : '', positions].filter(Boolean).join(' · '))}</small></span>
    <a class="prof__edit" href="/app/me/edit">Edit profile</a>
  </div>
  ${kitCard(kit)}
  ${now ? `<section class="me-now${now.red ? ' me-now--red' : ''}" aria-label="${esc(now.kick)}">
    <span class="me-now__k">${esc(now.kick)}</span>
    <b class="me-now__t">${esc(now.title)}</b>
    ${now.sub ? `<span class="me-now__s">${esc(now.sub)}</span>` : ''}
    <div class="me-now__b">${now.actions.map(a => `<a class="me-now__btn${a.ghost ? ' me-now__btn--ghost' : ''}" href="${esc(a.href)}">${esc(a.label)}</a>`).join('')}</div>
  </section>` : ''}
  ${weekHtml}
  <div id="todo"></div>
  ${todos.length ? `<div class="sec">To do<span class="sec__r">${todos.length + (nowIsTodo ? 1 : 0)} in all</span></div>${todoCard(todos)}` : ''}
  ${waitlist ? `<div class="group group--icons me-info"><a class="cell" href="${esc(waitlist.href)}"><span class="ico">${icons.form}</span><span class="cell__t">${esc(waitlist.title)}<small>${esc(waitlist.sub)}</small></span>${chev}</a></div>` : ''}
  ${doing ? `<div class="sec">How you’re doing</div>
  <div class="me-minis${doing.papawis ? '' : ' me-minis--one'}">${mini(doing.season.label, doing.season, `${me.ring || '#3b82f6'}`)}${mini('Papawis', doing.papawis, 'var(--amber)')}</div>` : ''}
  ${coachCard(coach)}
  ${recent.length ? `<div class="sec">Recent</div>
  <div class="group">${recent.map(recentRow).join('')}</div>` : ''}
  <div class="sec">Money</div>
  <div class="me-money" data-block-src="/app/me/money">${meMoneyBlock(money)}</div>
  ${more.length ? `<div class="sec">More</div><div class="group group--icons">${more.join('')}</div>` : ''}
  ${tools.length ? `<div class="sec">Tools</div><div class="group group--icons">${tools.join('')}</div>` : ''}
  <div style="height:16px"></div>`;
}

// Me's Money (server.js appMeMoney; /app/me/money keeps it fresh): the whole amount with Pay,
// then what makes it up. Nothing owed: "₱0 · all paid" (or the credit).
// m: { owe, credit, lines: [{ label, sub, amount, late, credit }], note, late, planLine, pending }
export function meMoneyBlock(m) {
  if (!m) return '';
  const lines = m.lines?.length ? `<div class="me-money__lines">${m.lines.map(l => `<div class="me-money__l${l.late ? ' is-late' : ''}"><span class="cell__t">${esc(l.label)}${l.sub ? `<small>${esc(l.sub)}</small>` : ''}</span><b class="num${l.credit ? ' is-credit' : ''}">${esc(l.amount)}</b></div>`).join('')}</div>` : '';
  const head = m.owe
    ? `<div class="me-money__hd"><span class="cell__t">You owe<b class="num me-money__amt">${esc(m.owe)}</b>${m.note ? `<small class="${m.late ? 'is-late' : ''}">${esc(m.note)}</small>` : ''}</span><a class="btn me-money__pay" href="/app/settle?from=me">Pay</a></div>`
    : `<div class="me-money__hd"><span class="cell__t">${m.credit ? 'Credit' : 'Balance'}<b class="num me-money__amt">${esc(m.credit || '₱0')}</b><small>${m.credit ? 'Goes to your next run' : 'All paid'}</small></span></div>`;
  return `<div class="card me-money__card${m.late ? ' is-late' : ''}">${head}${lines}
    ${m.planLine ? `<p class="me-money__plan">${esc(m.planLine)}</p>` : ''}
    ${m.pending ? `<p class="me-money__plan">${esc(m.pending)} sent, waiting for an admin to confirm</p>` : ''}
    <a class="me-money__hist" href="/app/settle?from=me#history">Payment history${chev}</a>
  </div>`;
}

// Edit profile (Fable nav audit, 2026-12-17): photo, cover, intro and details on one screen, in
// place of Me's six profile rows. cover: { own } · saved: just back from saving details.
export function appEditProfilePage({ me, cover, detailsDone = true, saved = false }) {
  const intro = String(me.player?.writeup || '').trim();
  return `<div class="navbar"><a class="navbar__back" href="/app/me" data-hist-back>${backChev}Me</a><span class="navbar__title">Edit profile</span><span></span></div>
  ${saved ? '<div class="msg msg--ok" role="status">Details saved.</div>' : ''}
  <div class="ep-top"><a href="/app/setup/photo?edit=1" aria-label="Change photo">${appAvatar({ ...me, size: 'xl' })}</a><a class="link" href="/app/setup/photo?edit=1">${me.hasPhoto ? 'Change photo' : 'Add a photo'}</a></div>
  <div class="group group--icons">
    <button type="button" class="cell" data-cover-pick><span class="ico">${icons.image}</span><span class="cell__t">${cover.own ? 'Change cover photo' : 'Add a cover photo'}<small>${cover.own ? 'The wide photo at the top of your profile' : 'For now it’s your team’s colours'}</small></span>${chev}</button>
    ${cover.own ? `<button type="button" class="cell" data-cover-remove><span class="ico">${icons.close}</span><span class="cell__t">Remove cover photo<small>Go back to your team’s colours</small></span></button>` : ''}
    <input type="file" accept="image/*" data-cover-input hidden>
    <a class="cell" href="/app/me/intro?from=edit"><span class="ico">${icons.pen}</span><span class="cell__t">${intro ? 'Your intro' : 'Write your intro'}<small>${esc(intro ? (intro.length > 60 ? `${intro.slice(0, 60)}…` : intro) : 'A few lines about your game, on your profile')}</small></span>${chev}</a>
    <a class="cell" href="/app/setup/details?edit=1"><span class="ico">${icons.user}</span><span class="cell__t">Your details<small>Positions, height, shooting hand, emergency contact</small></span>${detailsDone ? '' : '<span class="pill">Add</span>'}${chev}</a>
  </div>
  <div class="group group--icons" style="margin-top:12px">
    <a class="cell" href="/app/players/${encodeURIComponent(me.playerId)}?from=me"><span class="ico">${icons.me || icons.user}</span><span class="cell__t">View my profile<small>As other players see it</small></span>${chev}</a>
  </div>
  <div style="height:16px"></div>`;
}

// Under Me (gear). rows: [{ icon, title, value, href, count, soon }] — a row without an
// /app href is information only.
// push: [{ key, label, sub, on }] — the kinds of notification (lib/push.js PUSH_KINDS).
// The on/off for this phone is the browser's, so public/app.js (initPush) fills that part in.
// online: Show me as online (Barkadahan), or null when the Barkadahan is off.
export function appSettingsPage({ me, rows, push = [], analytics = true, online = null }) {
  const row = r => {
    const inner = `<span class="ico">${icons[r.icon]}</span><span class="cell__t">${esc(r.title)}</span>${r.count ? `<span class="count">${r.count}</span>` : ''}${r.value ? `<span class="cell__v">${esc(r.value)}</span>` : ''}`;
    return isAppHref(r.href) ? `<a class="cell" href="${esc(r.href)}">${inner}${chev}</a>` : `<div class="cell">${inner}${r.soon ? soonTag : ''}</div>`;
  };
  return `
  <div class="navbar"><a class="navbar__back" href="/app/me">${backChev}Me</a><span class="navbar__title">Settings</span><span></span></div>
  <div class="group group--icons">${rows.map(row).join('')}</div>
  <div class="sec">Notifications</div>
  <div class="group" data-push>
    <div class="cell"><span class="ico ico--amber">${icons.bell}</span><span class="cell__t">On this phone<small data-push-status>Checking…</small></span>
      <button type="button" class="pill pill--solid" data-push-toggle hidden>Turn on</button></div>
    ${push.map(k => `<label class="cell push-kind"><span class="cell__t">${esc(k.label)}<small>${esc(k.sub)}</small></span>
      <input type="checkbox" class="switch" data-push-kind="${esc(k.key)}"${k.on ? ' checked' : ''}></label>`).join('')}
  </div>
  <p class="foot-note">Account messages (balance, Rate &amp; Win) always come through. <button type="button" class="link" data-push-test hidden>Send a test</button></p>
  <div class="sec">Appearance</div>
  <div class="group"><div class="cell"><div class="seg" style="flex:1" data-theme-switch>
    ${[['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<label><input type="radio" name="theme" value="${v}"><span>${l}</span></label>`).join('')}
  </div></div></div>
  <div class="sec">Privacy</div>
  <div class="group"><label class="cell"><span class="cell__t">Analytics<small>Google Analytics sees which screens you open, so we know what to improve. No ads.</small></span>
    <input type="checkbox" class="switch" data-analytics${analytics ? ' checked' : ''}></label>${online === null ? '' : `
    <label class="cell"><span class="cell__t">Show me as online<small>In the Barkadahan’s online list while the app is open.</small></span>
    <input type="checkbox" class="switch" data-online-visible${online ? ' checked' : ''}></label>`}</div>
  <p class="foot-note">More in the <a class="link" href="/privacy">Privacy Policy</a>.</p>
  <div class="group group--icons" style="margin-top:16px">
    <a class="cell" href="/?from=app"><span class="ico">${icons.globe}</span><span class="cell__t">Open full site</span>${icons.ext}</a>
  </div>
  <form method="post" action="/app/logout" style="margin-top:16px">
    <div class="group"><button class="cell cell--danger" type="submit">Log out</button></div>
  </form>
  <p class="foot-note" style="text-align:center;margin-top:14px">Signed in as ${esc(me.email)}</p>`;
}

// The screen is just the shell; the rows load through /app/notifications/items.
// Back to the tab whose bell opened it (?from=, server.js appBack).
export function appNotificationsPage(back = { href: '/app', label: 'Home' }) {
  return `
  <div class="navbar"><a class="navbar__back" href="${esc(back.href)}" data-hist-back>${backChev}${esc(back.label)}</a><span class="navbar__title">Notifications</span><span></span></div>
  <div class="nf-list">${lazyList({ src: '/app/notifications/items', empty: 'Nothing yet.', plain: true })}</div>`;
}

// The face on a notification row (app notice faces mockup, 2026-10-24): a person did it →
// their photo (two stacked when several did), with a corner badge for what they did; it's
// about you → your photo; a run → its cover; the app or the league → an icon tile.
const NF_BADGE = [
  [/^comment_mention/, icons.at], [/^comment_reaction/, icons.flame], [/comment/, icons.comment],
  [/^stat_card/, icons.me],
];
const NF_TILE = [
  [/^(pick_reminder|app_pick_closing)/, icons.clock], [/^(pick_|app_pick)/, icons.target],
  [/^mvp_podium$/, icons.trophy, 'gold'], [/^mvp_/, icons.trophy],
  [/^(app_announcement|admin_message|quiet_nudge|post)/, 'logo'],
  [/^(ledger_|balance_|banned|ban_lifted|papawis_completed|raffle_won)/, icons.wallet],
  [/^(papawis_|court_)/, icons.ball], [/^(game_rate|court_rate)/, icons.picks],
  [/^poll_/, icons.form], [/^jersey_/, icons.shirt], [/^(fine_|report_)/, icons.scale],
];
const pick = (list, type) => (list.find(([re]) => re.test(type)) || [])[1] || '';
function notificationFace(n) {
  const people = n.people || [];
  if (people.length) {
    const b = pick(NF_BADGE, n.type);
    const badge = b ? `<span class="nf__kind">${b}</span>` : '';
    if (people.length > 1) return `<span class="nf nf--stack">${people.slice(0, 2).map(p => appAvatar(p)).join('')}${badge}</span>`;
    return `<span class="nf">${appAvatar(people[0])}${badge}</span>`;
  }
  if (n.cover) return `<span class="nf"><span class="nf__tile nf__tile--cover"><img src="${esc(n.cover)}" alt="" loading="lazy" onerror="this.remove()">${icons.ball}</span></span>`;
  const [, icon, tone] = NF_TILE.find(([re]) => re.test(n.type)) || [null, icons.bell];
  if (icon === 'logo') return `<span class="nf"><span class="nf__tile nf__tile--logo">${ballSvg}</span></span>`;
  return `<span class="nf"><span class="nf__tile${tone ? ` nf__tile--${tone}` : ''}">${icon}</span></span>`;
}

// items: [{ type, title, body, when, unread, href, people, cover, day }] — one page of the
// lazy list. people: [{ playerId, initials, ring, photoUrl }] (appAvatar), cover: a run's
// picture. day: Today / Yesterday / This week / Earlier; a heading starts each new one, and
// prevDay (the last row of the page before) lets a page carry on the group it ended in.
export function appNotificationRows(items, { prevDay = '' } = {}) {
  // href: the app screen it's about (server.js appLinkFor); tapping opens it.
  let out = '', day = prevDay, open = false;
  for (const n of items) {
    if (n.day !== day || !open) {
      if (open) out += '</div>';
      if (n.day !== day) out += `<div class="sec nf-day">${esc(n.day)}</div>`;
      out += '<div class="group group--nf">'; open = true; day = n.day;
    }
    const inner = `${notificationFace(n)}
      <span class="cell__t${n.unread ? ' is-new' : ''}">${esc(n.title)}${n.body ? `<small>${esc(n.body)}</small>` : ''}</span>
      <span class="nf__r"><span class="nf__when">${esc(n.when)}</span>${n.unread ? '<span class="nf__dot" aria-label="New"></span>' : ''}</span>`;
    out += n.href && n.href !== '/app/notifications' ? `<a class="cell cell--nf" href="${esc(n.href)}">${inner}</a>` : `<div class="cell cell--nf">${inner}</div>`;
  }
  return open ? `${out}</div>` : out;
}

// The Scoring screen (Me → Scoring, 2026-11-01): what was a long list on Me, grouped. Each
// group shows only to who can use it. s: server.js appScoringMenu
// ({ league, games, pw, admin: { games, papawis } | null }).
export function appScoringPage(s) {
  const row = (href, icon, title, sub, extra = '', attrs = '') => `<a class="cell" href="${href}"${attrs}><span class="ico${icon === 'ball' ? ' ico--amber' : ''}">${icons[icon]}</span><span class="cell__t">${title}<small>${sub}</small></span>${extra}${chev}</a>`;
  const group = (label, rows) => (rows.filter(Boolean).length ? `<div class="sec">${label}</div><div class="group group--icons">${rows.filter(Boolean).join('')}</div>` : '');
  return `<div class="navbar"><a class="navbar__back" href="/app/me">${backChev}Me</a><span class="navbar__title">Scoring</span><span></span></div>
  ${s.league ? group('To score', [row('/app/score', 'ball', 'Games to score', s.games ? `${s.games} you can score` : 'None right now', s.games ? `<span class="count">${s.games}</span>` : '')]) : ''}
  ${s.league ? group('League games', [row('/app/practice', 'play', 'Practice game', 'Real teams, only on this phone'), row('/app/help/scoring', 'book', 'How to score', 'The guide, with pictures')]) : ''}
  ${s.pw ? group('Papawis', [row('/app/papawis/practice', 'play', 'Practice a run', 'A past run’s players, only on this phone'), row('/app/help/papawis', 'book', 'How to score Papawis', 'Light and Dark, switching sides, Finish the run')]) : ''}
  ${s.league ? group('Tools', [row('/app/table', 'tablet', 'Table display', 'Show the live score on a big screen', '', ' data-reload')]) : ''}
  ${s.admin ? group('Admin', [row('/app/admin/scorers', 'user', 'Scorers', `Who scores ${s.admin.games && s.admin.papawis ? 'games and Papawis' : s.admin.games ? 'the games' : 'Papawis'}`)]) : ''}
  ${s.pw && !s.league ? '<p class="foot-note">Scoring real runs is for Papawis scorers. Ask an admin if you’d like to be one.</p>' : ''}`;
}

// Me → Feed posts (admins): the site's Feed posts screen (views/feed-admin.js) in the app.
export function appFeedAdminPage({ body }) {
  return `<div class="navbar"><a class="navbar__back" href="/app/me">${backChev}Me</a><span class="navbar__title">Feed posts</span><span></span></div>
  <div class="fa-app">${body}</div>`;
}
