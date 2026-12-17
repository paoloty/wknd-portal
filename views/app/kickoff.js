// The new season in the app (app nav plan steps 6-9; mockups on the app nav canvas, Paolo
// 2026-12-17, option (a): the team reveal first, then the jersey). Data: server.js "New season".
//   kickoffPage     the Season N kick-off: 4 screens, once, for confirmed players (step 7)
//   preseasonBlock  Home before opening Sunday: countdown, "Ready for Season N", the recap card (6)
//   revealPage      "You're on Blue": the team, then Pick your number (8)
//   recapPage       "Your Season N" in numbers, looking back once (9)
// Flat and amber like the rest of the app; team colours only on dots, rings and the jersey itself.
import { esc, icons, chev, backChev, appAvatar } from './layout.js';
import { jerseyBack, jerseyTeamKey } from '../jersey-back.js';

const check = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const titleCase = s => String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

// One checklist (server.js appKickoffSteps), on the kick-off's last screen and on Home.
// steps: [{ key, title, sub, done, href, pill }]
function stepRows(steps, cls = 'ko-step') {
  return steps.map(s => {
    const inner = `<span class="${s.done ? 'ko-ok' : 'ko-todo'}" aria-hidden="true">${s.done ? check : ''}</span>
      <span class="cell__t">${esc(s.title)}${s.sub ? `<small>${esc(s.sub)}</small>` : ''}</span>${!s.done && s.href && s.pill ? `<span class="pill">${esc(s.pill)}</span>` : ''}`;
    return !s.done && s.href ? `<a class="${cls}" href="${esc(s.href)}">${inner}</a>` : `<div class="${cls}${s.done ? ' is-done' : ''}">${inner}</div>`;
  }).join('');
}
const doneCount = steps => steps.filter(s => s.done).length;

// ── The kick-off (step 7): /app shows screen 1 until it's done; Skip can't pass the standard ──
// k: { season, first, players, teams, games, reserve, standard: [lines], steps }
export function kickoffPage(step, k) {
  const top = (back, skip) => `<div class="navbar ko-nav">${back ? `<a class="navbar__back" href="${esc(back)}">${backChev}Back</a>` : '<span></span>'}<span class="navbar__title">Season ${esc(k.season)}</span>${skip ? `<a class="navbar__act" href="/app/kickoff/standard">Skip</a>` : '<span></span>'}</div>`;
  const dots = i => `<div class="ko-dots" aria-label="Step ${i} of 4">${[1, 2, 3, 4].map(n => `<span${n === i ? ' class="on"' : ''}></span>`).join('')}</div>`;
  if (step === 'welcome') {
    const facts = [k.players && [k.players, 'players'], k.teams && [k.teams, 'teams'], k.games && [k.games, 'games each']].filter(Boolean);
    return `${top('', true)}
    <div class="ko">
      <div class="ko-big num" aria-hidden="true">${esc(k.season)}</div>
      <h1 class="ko-h">Welcome back, ${esc(k.first)}. Season ${esc(k.season)} starts now.</h1>
      <p class="ko-p">New jerseys, new teams, a fresh slate. Here’s what changed and what to do before opening Sunday.</p>
      ${facts.length ? `<div class="ko-facts">${facts.map(([n, l]) => `<div class="card ko-fact"><b class="num">${esc(n)}</b><small>${esc(l)}</small></div>`).join('')}</div>` : ''}
      ${dots(1)}
      <a class="btn ko-btn" href="/app/kickoff/2">What’s new</a>
    </div>`;
  }
  if (step === 'new') {
    const row = (ic, t, d, tag = '') => `<div class="ko-row"><span class="ico">${icons[ic] || icons.home}</span><span class="cell__t">${esc(t)}${tag ? `<span class="ko-new">${esc(tag)}</span>` : ''}<small>${esc(d)}</small></span></div>`;
    return `${top('/app/kickoff', true)}
    <div class="ko">
      <h1 class="ko-h">A cleaner app for the new season</h1>
      <p class="ko-p">Same features, fewer places to look.</p>
      <div class="ko-rows">
        ${row('home', 'Home', 'Your one next thing, live games and the feed')}
        ${row('ball', 'Papawis', 'Runs all year, now second in the bar')}
        ${row('picks', 'Picks', 'Who wins each Sunday, and the Pickmaster race')}
        ${row('trophy', 'League', 'Your team, standings, games and leaders in one place. Was “My Team”.', 'New')}
        ${row('user', 'Me', 'To do, your stats and your money. Polls, Game Face and Compare are under More.', 'Simpler')}
        ${row('bell', 'The bell is on every tab', 'No more going back to Home for notifications')}
      </div>
      ${dots(2)}
      <a class="btn ko-btn" href="/app/kickoff/standard">Next</a>
    </div>`;
  }
  if (step === 'standard') {
    return `${top('/app/kickoff/2', false)}
    <div class="ko">
      <h1 class="ko-h">The Season ${esc(k.season)} standard</h1>
      <p class="ko-p">Same for all of us. It’s what keeps Sundays fun.</p>
      <div class="card ko-std">${k.standard.map((t, i) => `<div class="ko-pt"><span class="ico">${icons[['scale', 'ball', 'calendar'][i]] || icons.scale}</span><span>${esc(t)}</span></div>`).join('')}</div>
      <p class="ko-p ko-p--sm">Warnings, fines and suspensions follow the conduct rules, the same for every player. <a class="link" href="/app/rules/conduct?from=kickoff">Read the conduct rules</a></p>
      ${dots(3)}
      <form method="post" action="/app/kickoff/standard"><button class="btn ko-btn" type="submit">Got it</button></form>
    </div>`;
  }
  // ready: the checklist, then Home.
  return `${top('/app/kickoff/standard', false)}
  <div class="ko">
    <h1 class="ko-h">Get ready for opening Sunday</h1>
    <p class="ko-p">${k.steps.length} things before tip-off. They stay at the top of Home until they’re done.</p>
    <div class="card ko-list"><div class="ko-list__hd"><span>Ready for Season ${esc(k.season)}</span><b class="num">${doneCount(k.steps)} of ${k.steps.length} done</b></div>
      <div class="ko-bar"><i style="width:${Math.round((doneCount(k.steps) / Math.max(1, k.steps.length)) * 100)}%"></i></div>
      ${stepRows(k.steps)}</div>
    ${dots(4)}
    <form method="post" action="/app/kickoff/done"><button class="btn ko-btn" type="submit">Let’s go</button></form>
  </div>`;
}

// ── Home before opening Sunday (step 6): in place of For you ──
// p: { season, countdown: { days, date, tips, revealDay } | null, steps, recap: { season } | null }
export function preseasonBlock(p) {
  if (!p) return '';
  const c = p.countdown;
  const count = c ? `<div class="card ko-cd"><span class="kick">Opening Sunday</span>
    <b class="ko-cd__n">${c.days <= 0 ? 'Tip-off is today' : `<span class="num">${c.days}</span> day${c.days === 1 ? '' : 's'} to tip-off`}</b>
    <small>${esc([c.date, c.tips].filter(Boolean).join(' · '))}</small></div>` : '';
  const left = p.steps.length - doneCount(p.steps);
  const list = p.steps.length && left ? `<div class="card ko-list ko-list--home"><div class="ko-list__hd"><span>Ready for Season ${esc(p.season)}</span><b class="num">${doneCount(p.steps)} of ${p.steps.length}</b></div>${stepRows(p.steps)}</div>` : '';
  const recap = p.recap ? `<a class="card ko-recap" href="/app/recap/${esc(p.recap.season)}"><span class="ko-recap__b num">S${esc(p.recap.season)}</span><span class="cell__t">Your Season ${esc(p.recap.season)} in numbers<small>Best game, points, POTGs, your picks</small></span>${chev}</a>` : '';
  return count || list || recap ? `<section class="ko-home" aria-label="Season ${esc(p.season)}">${count}${list}${recap}</section>` : '';
}

// ── The team reveal (step 8, option a) ──
// r: { season, team: { name, color }, name (back name), deadline, jerseyDue, number,
//      mates: [{ playerId, name, initials, ring, photoUrl }], more, head, firstGame: { when, opp } | null }
export function revealPage(r) {
  const shown = r.mates.slice(0, 5);
  const firsts = shown.slice(0, 2).map(m => m.name.split(' ')[0]);
  const others = r.mates.length - firsts.length;
  return `<div class="navbar"><a class="navbar__back" href="/app" data-hist-back>${backChev}Home</a><span class="navbar__title"></span><span></span></div>
  <div class="ko ko--reveal">
    <span class="kick">Season ${esc(r.season)} · Team reveal</span>
    <h1 class="ko-h">You’re on <span class="ko-team"><span class="dot" style="--c:${esc(r.team.color)}"></span>${esc(titleCase(r.team.name))}</span></h1>
    <div class="ko-jersey">${jerseyBack({ team: jerseyTeamKey(r.team.name), name: r.name, number: r.number || '?' })}</div>
    ${r.jerseyDue ? `<p class="ko-p ko-p--c">Next: pick your number, back name and size${r.deadline ? ` by ${esc(r.deadline)}` : ''}</p>` : ''}
    ${r.mates.length ? `<div class="card ko-mates">
      <div class="av-stack">${shown.map(m => appAvatar({ ...m, size: 'sm' })).join('')}</div>
      <span class="cell__t">${esc(firsts.join(', '))}${others > 0 ? ` and ${others} other${others === 1 ? '' : 's'}` : ''}${r.head ? `<small>Head: ${esc(r.head)}</small>` : ''}</span>
    </div>` : ''}
    ${r.firstGame ? `<div class="card ko-first"><span class="kick">First game</span><b>${esc(r.firstGame.when)}</b><small>vs ${esc(titleCase(r.firstGame.opp))}</small></div>` : ''}
    <a class="btn ko-btn" href="${r.jerseyDue ? '/app/jersey?from=reveal' : '/app'}">${r.jerseyDue ? 'Pick your number' : 'Done'}</a>
  </div>`;
}

// ── Your Season N (step 9): existing numbers only, no AI line ──
// x: { season, team, number, line (team + finish), gp, pts, ppg, best: { pts, opp, date } | null,
//      potg: { n, last } , picks: { wl, rank } | null, photo (appAvatar args) }
export function recapPage(x) {
  const tile = (k, v, s) => `<div class="card ko-tile"><span class="kick">${esc(k)}</span><b class="num">${esc(v)}</b>${s ? `<small>${esc(s)}</small>` : ''}</div>`;
  return `<div class="navbar"><a class="navbar__back" href="/app" data-hist-back>${backChev}Home</a><span class="navbar__title"></span><span></span></div>
  <div class="ko ko--recap">
    <span class="kick">Season ${esc(x.season)} · looking back</span>
    <div class="ko-recap__who">${appAvatar({ ...x.photo, size: 'lg' })}<span class="cell__t"><b>Your Season ${esc(x.season)}</b><small>${esc(x.line)}</small></span></div>
    <div class="ko-tiles">
      ${tile('Points', x.pts, `${x.ppg} a game · ${x.gp} game${x.gp === 1 ? '' : 's'}`)}
      ${x.best ? tile('Best game', x.best.pts, `vs ${titleCase(x.best.opp)} · ${x.best.date}`) : ''}
      ${tile('Player of the game', `${x.potg.n}×`, x.potg.last ? `Last: ${x.potg.last}` : 'Not this season')}
      ${x.picks ? tile('Your picks', x.picks.wl, x.picks.rank ? `${x.picks.rank} on the Pickmaster board` : 'Who wins? picks') : ''}
    </div>
    <a class="btn ko-btn" href="/app">Done</a>
  </div>`;
}
