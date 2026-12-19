// The Papawis tab (/app/papawis): a short list you tap into (Paolo, 2026-12-15: getting to a
// run was confusing). Your next run as a card (Claim on it when you're not in), the other
// coming runs as rows with where you stand, "Papawis this week", your totals and the latest
// past runs; See all opens every past run (/app/papawis/runs).
// Every run has its own screen at /app/papawis/:id, and every link to a run opens it: an
// upcoming one (cover, countdown, a seat per slot, the facts, the one action in the bottom
// bar), a past one (who played, the teams, the price and the player's own result). Data and rules: server.js appPapawisRuns / appPapawisPast
// (mirror views/papawis.js). The buttons post to the site's own /papawis/:id/join | cancel |
// voucher (public/app.js initPapawis).
import { esc, appAvatar, backChev, chev, icons, lazyList, BELL_SLOT } from './layout.js';
import { papawisAdminStrip } from './admin-papawis.js';
import { appSocialBar } from './comments.js';
import { voucherSource } from '../utils.js';

const lt = (title, right = '') => `<header class="lt"><h1>${esc(title)}</h1><span class="lt__icons">${right}${BELL_SLOT}</span></header>`;
// "**Blue** is …" → bold names (the stored write-up marks them that way).
const marked = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-PH')}`;

// One seat. f: { ini, first, color, me, photoUrl, playerId, pending } · ring: '' = neutral
// (teams: Light / Dark say the side, so the league ring stays out of it).
// f.att: a no-show or DNP on a past run: greyed, the mark under the name.
function seat(f, { ring = f.color } = {}) {
  return `<div class="pw-seat${f.me ? ' is-me' : ''}${f.att ? ' is-out' : ''}"${f.playerId ? ` data-pid="${esc(f.playerId)}"` : ''}>${appAvatar({ playerId: f.playerId, initials: f.ini, ring: f.me ? 'var(--amber)' : ring, photoUrl: f.photoUrl })}<span class="pw-seat__n">${esc(f.me ? 'You' : f.first)}</span>${f.att ? `<span class="pw-seat__x">${f.att === 'noshow' ? 'No-show' : 'DNP'}</span>` : ''}</div>`;
}
const emptySeat = n => `<div class="pw-seat is-empty"><span class="pw-seat__av" aria-hidden="true"></span><span class="pw-seat__n">${n}</span></div>`;
const youSeat = () => `<div class="pw-seat is-you"><span class="pw-seat__av" aria-hidden="true">${icons.plus}</span><span class="pw-seat__n">You?</span></div>`;

// Who's in: a seat per slot (open seats dashed, the next one "You?" when the player can
// claim it), or Light / Dark blocks once the teams are out.
function seats(r, { you = false } = {}) {
  if (r.teamsOut) {
    const side = (key, label) => {
      const list = r.faces.filter(f => f.team === key);
      return `<div class="pw-team"><div class="pw-team__h"><span class="pw-shirt pw-shirt--${key}" aria-hidden="true"></span>${label}<small>${list.filter(f => !f.att).length}</small></div>
        <div class="pw-seats">${list.map(f => seat(f, { ring: '' })).join('')}</div></div>`;
    };
    const unsorted = r.faces.filter(f => f.team !== 'light' && f.team !== 'dark');
    return `${side('light', 'Light')}${side('dark', 'Dark')}${unsorted.length ? `<div class="pw-team"><div class="pw-team__h">No side yet<small>${unsorted.length}</small></div><div class="pw-seats">${unsorted.map(f => seat(f, { ring: '' })).join('')}</div></div>` : ''}`;
  }
  const out = r.faces.map(f => seat(f));
  for (let i = r.faces.length; i < r.max; i++) out.push(you && i === r.faces.length ? youSeat() : emptySeat(i + 1));
  return `<div class="pw-seats${r.scheduled ? ' is-locked' : ''}">${out.join('')}</div>`;
}

function waitRow(r) {
  if (!r.waitFaces.length) return '';
  const names = r.waitFaces.map(f => (f.me ? 'you' : f.first));
  const mine = r.waitFaces.findIndex(f => f.me);
  const line = mine > 0 ? `${names.slice(0, mine).join(', ')}, then you` : names.join(', ');
  return `<div class="pw-wait">
      <span class="pw-wait__faces" aria-hidden="true">${r.waitFaces.slice(0, 4).map(f => appAvatar({ playerId: f.playerId, initials: f.ini, ring: f.me ? 'var(--amber)' : f.color, photoUrl: f.photoUrl })).join('')}</span>
      <span class="pw-wait__t">Waitlist · ${r.waitFaces.length}<small>${esc(line)}${r.waitFaces.some(f => f.pending) ? ' · deposits pending count here' : ''}</small></span>
    </div>`;
}

// The run's status line, one action and the note under it (also on the feed's Papawis card).
export function papawisAction(r) {
  const s = r.state, id = esc(r.id);
  const btn = (label, act, extra = '') => `<button type="button" class="btn${act === 'cancel' ? ' btn--ghost' : ''}" data-pw-act="${act}" data-pw-run="${id}"${extra}>${label}</button>`;
  const note = (lead, rest = '') => `<p class="pwr__note"><b>${lead}</b>${rest}</p>`;
  const status = (icon, title, sub) => `<div class="pw-status" role="status"><i>${icon}</i><span><b>${title}</b><small>${sub}</small></span></div>`;
  switch (s.kind) {
    case 'scheduled': return `<button type="button" class="btn" disabled>Sign-ups not open yet</button>${note(esc(s.note))}`;
    // Inside the window the slot is locked in: "I can't make it" gives it back (server.js late
    // drops), in a sheet that says what it costs (public/app.js initPapawis).
    case 'in': return `${s.cancellable
        ? status(icons.check, r.myTeam ? `You're on ${r.myTeam === 'light' ? 'Light' : 'Dark'} · slot ${s.slot}` : `You're in · slot ${s.slot}`,
          r.lockAt ? `<span data-countdown-to="${r.lockAt}" data-countdown-label="Free to cancel for"></span>` : 'Free to cancel')
        : `<div class="pw-status pw-status--locked" role="status"><i>${icons.lock}</i><span><b>${r.myTeam ? `On ${r.myTeam === 'light' ? 'Light' : 'Dark'} · ` : ''}Locked in · slot ${s.slot} of ${r.max}</b><small>${s.started ? 'The run has started' : `${esc(r.owe)} is yours to pay unless someone takes your slot`}</small></span></div>`}
      ${s.cancellable ? btn('Cancel my spot', 'cancel') : s.started ? '' : `<button type="button" class="btn btn--danger" data-pw-act="give-back" data-pw-run="${id}" data-pw-waiting="${r.waiting}" data-pw-price="${esc(r.priceData)}">I can’t make it</button>`}
      ${s.cancellable ? `<p class="pwr__note">Free until ${esc(r.freeUntil)}. After that ${esc(r.owe.charAt(0).toLowerCase() + r.owe.slice(1))} is yours to pay unless someone takes your slot.</p>` : ''}
      ${s.freeApplied ? `<p class="pwr__note pwr__free"><b>Free run applied</b> · this run is on us · <button type="button" class="link" data-pw-act="voucher" data-pw-use="0" data-pw-run="${id}">Undo</button></p>`
        : s.freeAvailable ? `<button type="button" class="btn btn--plain" data-pw-act="voucher" data-pw-use="1" data-pw-run="${id}">Use my free run here</button>` : ''}`;
    case 'pending': return `${status(icons.clock, 'You\'re listed', 'Held until an admin confirms your deposit')}<a class="btn" href="/app/settle?category=Papawis%20Deposit&amp;from=papawis">Pay deposit</a>${btn('Cancel my request', 'cancel')}`;
    case 'waitlist': return `${status(icons.clock, `You're #${s.pos} on the waitlist`, r.held ? 'An admin moves you in (late drops or no-shows lately)' : 'You move up on your own if someone drops')}${btn('Leave the waitlist', 'cancel')}`;
    case 'banned': return `<a class="btn" href="/app/settle?from=papawis">Pay my balance</a>${note('Your account is banned', ' · settle your balance and message us to get it lifted')}`;
    case 'suspended': return `<a class="btn btn--ghost" href="/app/conduct?from=papawis">My conduct</a>${note('You’re suspended', ' · no Papawis runs until it’s served')}`;
    case 'unpaid': return `<a class="btn" href="/app/settle?from=papawis">Pay my balance</a>${note('You have an unpaid Papawis game', ' · settle it to join')}`;
    case 'join-waitlist': return `${btn('Join the waitlist', 'join')}${r.held ? note('You join on the waitlist', ' · 3 late drops or no-shows in 60 days, so an admin moves you in') : s.waiting ? note(`${s.waiting} waiting`, ' · you move up if a slot opens') : note('Be first in line', ' · you move up if a slot opens')}`;
    // Every claim confirms first in a sheet: free to cancel until …, then yours to pay for.
    default: return `${btn(`${r.today ? 'Grab' : 'Claim'} slot ${r.filled + 1}`, 'join', ` data-pw-commit="1" data-pw-locked="${s.confirmFirst ? '1' : ''}" data-pw-until="${esc(r.freeUntil)}" data-pw-slot="${r.filled + 1}" data-pw-max="${r.max}" data-pw-price="${esc(r.priceData)}"`)}
      ${note(`${s.open} slot${s.open === 1 ? '' : 's'} left`, s.confirmFirst ? ' · yours to pay for once you claim' : ` · cancel free until ${esc(r.freeUntil)}`)}`;
  }
}

// The cover with the date, the live countdown, the time and the court.
function hero(r, { chip = '', cd = true } = {}) {
  return `<div class="pw-hero">
      ${r.photo ? `<img class="pw-hero__img" src="${esc(r.photo)}" alt="" decoding="async">` : ''}
      <div class="pw-hero__top"><span class="pw-glass">${esc(r.today ? 'Today' : r.day)}</span>${chip || (cd ? `<span class="pw-glass" data-pw-cd="${r.scheduled ? r.opensAt : r.tipAt}"><span class="pw-glass__k">${r.scheduled ? 'Opens in' : 'Tip-off in'}</span><b></b></span>` : '')}</div>
      <div class="pw-hero__body">
        <span class="kick">${esc(r.title)}</span>
        ${r.time ? `<b class="pw-hero__time">${esc(r.time)}</b>` : ''}
        <span class="pw-hero__place">${icons.pin}${esc(r.place)}</span>
      </div>
    </div>`;
}

// Where the player stands on a run, one line (the tab's next-run card, the run screen's
// status when there's no status block) and its chip on the tab's rows.
// tone: '' (muted) | ok | due | amber
function runStanding(r) {
  const s = r.state;
  switch (s.kind) {
    case 'in': return s.cancellable
      ? { t: r.myTeam ? `You're on ${r.myTeam === 'light' ? 'Light' : 'Dark'} · slot ${s.slot}` : `You're in · slot ${s.slot}`, sub: r.cancelBy ? `Free to cancel until ${r.cancelBy}` : 'Free to cancel', chip: "You're in", tone: 'ok' }
      : { t: `${r.myTeam ? `On ${r.myTeam === 'light' ? 'Light' : 'Dark'} · ` : ''}Locked in · slot ${s.slot}`, sub: s.started ? 'The run has started' : `${r.owe} is yours to pay unless someone takes your slot`, chip: 'Locked in', tone: 'due' };
    case 'pending': return { t: "You're listed", sub: 'Send your deposit to confirm', chip: 'Deposit due', tone: 'amber' };
    case 'waitlist': return { t: `You're #${s.pos} on the waitlist`, sub: 'You move up if someone drops', chip: `Waitlist #${s.pos}`, tone: '' };
    case 'scheduled': return { t: `Sign-ups open ${r.opensLabel}`, sub: 'First come, first served', chip: `Opens ${r.opensShort}`, tone: '' };
    case 'join': return { t: `${s.open} slot${s.open === 1 ? '' : 's'} open`, sub: `${r.filled} of ${r.max} in`, chip: `${s.open} open`, tone: 'amber' };
    case 'join-waitlist': return { t: 'Full', sub: s.waiting ? `${s.waiting} on the waitlist` : 'Be first on the waitlist', chip: 'Full', tone: '' };
    case 'banned': return { t: 'Your account is banned', sub: 'Settle your balance and message us', chip: "Can't join", tone: '' };
    case 'suspended': return { t: "You're suspended", sub: 'No Papawis runs until it’s served', chip: "Can't join", tone: '' };
    case 'unpaid': return { t: 'Settle your balance to join', sub: 'You have an unpaid Papawis game', chip: 'Settle first', tone: '' };
    default: return { t: '', sub: '', chip: '', tone: '' };
  }
}
const chip = x => (x.chip ? `<span class="pw-chip${x.tone ? ` pw-chip--${x.tone}` : ''}">${esc(x.chip)}</span>` : '');
// The states with a status block and their own buttons (cancel, leave, I can't make it) stay
// in the card; every other state's one action sits in the bar at the bottom (Fable audit,
// 2026-12-15: the main button by the thumb, never a cancel).
const IN_CARD = new Set(['in', 'pending', 'waitlist']);
const runHref = (r, from = '') => `/app/papawis/${encodeURIComponent(r.id)}${from ? `?from=${from}` : ''}`;

// One upcoming run's screen (/app/papawis/:id): the cover with the countdown, where the player
// stands, the facts, who's in, the scorer bar on the day, the admin strip, comments, and the
// one action in the bar at the bottom. r: server.js appPapawisRuns row (+ social, score, admin).
export function appPapawisUpcomingPage({ r, back = { href: '/app/papawis', label: 'Papawis' } }) {
  const nav = `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">${esc(r.today ? 'Today' : r.day)}</span><span></span></div>`;
  const canClaim = r.state.kind === 'join';
  const inCard = IN_CARD.has(r.state.kind);
  const fact = (k, v, num = false) => `<div class="pw-fact"><span>${k}</span><b${num ? ' class="num"' : ''}>${v}</b></div>`;
  return `${nav}
  <div class="pw-page" data-pw-card="${esc(r.id)}"${r.scheduled ? '' : ' data-pw-roster'}>
  <section class="sx pw-run">
    ${hero(r)}
    <div class="sx__body">
      ${inCard ? `<div class="pw-act pw-act--top">${papawisAction(r)}</div>` : ''}
      <div class="pw-facts${inCard ? '' : ' pw-facts--top'}">
        ${fact('Per head', r.price ? esc(r.price) : 'TBA', !!r.price)}
        ${r.scheduled ? fact('Sign-ups open', esc(r.opensLabel)) : fact(r.cancelBy ? 'Free cancel until' : 'Cancel', r.cancelBy ? esc(r.cancelBy) : 'Locked')}
        ${fact('Waitlist', r.scheduled ? '—' : r.waiting ? `${r.waiting} waiting` : 'Empty')}
      </div>
      ${r.price ? `<p class="pwr__fine">${esc(r.priceNote)}</p>` : ''}
      <p class="msg msg--err" data-pw-msg role="alert" hidden></p>
      <div class="pw-who pw-who--gap"><span class="pw-who__t">${r.teamsOut ? 'Teams' : 'Who\'s in'}</span><span class="pw-who__n"><b>${r.filled}</b> of ${r.max}</span></div>
      ${seats(r, { you: canClaim })}
      ${r.scheduled ? '<p class="pwr__note">The list opens with sign-ups. First come, first served.</p>' : waitRow(r)}
      ${r.late?.length ? `<p class="pw-late"><b>Gave their slot back late:</b> ${r.late.map(d => `${esc(d.name)} <span>${esc(d.label)}</span>`).join(', ')}</p>` : ''}
      ${scoreBar(r.score)}
    </div>
    ${r.admin ? papawisAdminStrip(r.admin) : ''}
    ${appSocialBar(r.social)}
  </section>
  ${inCard ? '' : `<div class="pw-bar">${papawisAction(r)}</div>`}
  </div>`;
}

// On the run's day (server.js pwScoreLink): score its games with the league scorer, or, once
// saved, the results.
function scoreBar(s) {
  if (!s) return '';
  if (s.results) return `<a class="pw-scorebar" href="${esc(s.results)}"><span><b>Today's results are in</b><small>Scores, box score and the Player of the Day</small></span><span class="btn btn--ghost">See results</span></a>`;
  if (!s.href) return '';
  // Not open yet: the button shows, greyed, with when scoring opens (server.js pwScoreOpensAt).
  if (s.opens && !s.busy) return `<div class="pw-scorebar"><span><b>Score today's games</b><small>Scoring opens 2 hours before the run, so nobody starts it by accident.</small></span><button type="button" class="btn btn--ghost" disabled>${esc(s.opens)}</button></div>`;
  // Scorers only (Paolo, 2026-10-30); one phone at a time, so it says who has it.
  return `<div class="pw-scorebar"><span><b>${s.busy ? `${esc(s.busy)} is scoring` : s.live ? 'Scoring now' : 'Score today\'s games'}</b><small>${s.busy ? 'Open it to take over between games, or ask them to hand it over.' : 'Same scorer as league games. Set the minutes and check who\'s here before each game.'}</small></span><a class="btn${s.busy ? ' btn--ghost' : ''}" href="${esc(s.href)}">${s.live || s.busy ? 'Open the scorer' : 'Start scoring'}</a></div>`;
}

// The tab's next-run card: the cover strip, where the player stands, and Claim right on it
// when they're not in yet. Taps on the top part open the run's screen.
function nextCard(r) {
  const st = runStanding(r);
  const act = r.state.kind === 'join' || r.state.kind === 'join-waitlist';
  return `<section class="group pw-next" data-pw-card="${esc(r.id)}">
    <a class="pw-next__link" href="${runHref(r)}">
      ${hero(r)}
      <span class="cell pw-next__st"><span class="cell__t">${esc(st.t)}<small>${esc(st.sub)}</small></span>${chev}</span>
    </a>
    ${act ? `<div class="pw-next__act">${papawisAction(r)}<p class="msg msg--err" data-pw-msg role="alert" hidden></p></div>` : ''}
  </section>`;
}
// A row's court: its name without the town ("Reyes Gym Basketball Court, Mandaluyong" wrapped every row).
const court = p => String(p || '').split(',')[0].trim();
const runRow = r => `<a class="cell pw-row" href="${runHref(r)}">
    <span class="pw-cal"><b>${esc(r.dayNum)}</b><span>${esc(r.mon)}</span></span>
    <span class="cell__t">${esc(r.title)}<small>${esc([r.startClock || r.time, court(r.place), r.scheduled ? '' : `${r.filled} of ${r.max}`].filter(Boolean).join(' · '))}</small></span>
    ${chip(runStanding(r))}${chev}
  </a>`;
const tallyRow = t => (t && (t.played || t.paid || t.owing)
  ? `<a class="cell pw-tally-row" href="${t.owing ? '/app/settle?from=papawis' : '/app/papawis/runs'}"><span class="cell__t">Played <b class="num">${t.played}</b> · paid <b class="num">${peso(t.paid)}</b></span>${t.owing ? `<span class="cell__v pw-v--due">Owing ${peso(t.owing)} · settle</span>` : ''}${chev}</a>` : '');

// runs: server.js appPapawisRuns · totals: getPapawisTotalsForPlayer · summary: the stored
// "Papawis this week" write-up ({ kicker, headline, body }) or null · past: the latest past
// runs (appPapawisPast rows) · pastCount: how many in all
// canCreate: an admin with the Papawis section: New run in the title row
// freeRun: the player's unused free run (voucher row), shown as a line under the title.
// freeRunFor: an unpaid run already closed out that the free run can still pay (server.js
// pwFreeRunTarget): the notice gets a button, in a data-pw-card so public/app.js wires it.
export function appPapawisPage({ off = false, runs = [], totals = null, summary = null, cutoffDays = 3, canCreate = false, past = [], pastCount = 0, freeRun = null, freeRunFor = null }) {
  if (off) return `${lt('Papawis')}<div class="empty">Papawis is off right now.</div>`;
  const title = lt('Papawis', canCreate ? `<a class="lt__icon" href="/app/admin/papawis/new" aria-label="New run">${icons.plus}</a>` : '');
  // Your next run: the first one you're on (in, listed or waiting), else the first open one.
  const next = runs.find(r => IN_CARD.has(r.state.kind)) || runs.find(r => !r.scheduled) || runs[0];
  const rest = runs.filter(r => r !== next);
  return `${title}
  ${freeRun && freeRunFor ? `<div class="pw-free-pay" data-pw-card><p class="msg msg--ok pw-free" role="status">${icons.check}<span><b>You have a free Papawis run</b> · ${esc(voucherSource(freeRun))}${freeRun.expires_season ? ` · good through Season ${esc(freeRun.expires_season)}` : ''}. Use it to pay your unpaid ${esc(freeRunFor.day)} run.</span></p>
    <button type="button" class="btn" data-pw-act="voucher" data-pw-use="1" data-pw-run="${esc(freeRunFor.id)}">Use my free run</button><p class="msg msg--err" data-pw-msg role="alert" hidden></p></div>`
  : freeRun ? `<p class="msg msg--ok pw-free" role="status">${icons.check}<span><b>You have a free Papawis run</b> · ${esc(voucherSource(freeRun))}${freeRun.expires_season ? ` · good through Season ${esc(freeRun.expires_season)}` : ''}. Join a run, then tap “Use my free run here”.</span></p>` : ''}
  ${next ? `<div class="sec">${IN_CARD.has(next.state.kind) ? 'Your next run' : 'Next run'}</div>${nextCard(next)}` : '<div class="empty pw-gap">No runs on the schedule. New ones show up here (and on Home) as soon as they\'re posted.</div>'}
  ${rest.length ? `<div class="sec">Coming up</div><div class="group">${rest.map(runRow).join('')}</div>` : ''}
  ${summary ? `<div class="sec">This week</div><div class="card pw-week"><span class="kick">${esc(summary.kicker || 'Papawis this week')}</span>${summary.headline ? `<p class="pw-week__h">${marked(summary.headline)}</p>` : ''}${summary.body ? `<p>${marked(summary.body)}</p>` : ''}</div>` : ''}
  ${past.length || tallyRow(totals) ? `<div class="sec">Past runs</div><div class="group">${tallyRow(totals)}${appPapawisPastRows(past)}${pastCount > past.length ? `<a class="cell" href="/app/papawis/runs"><span class="cell__t">See all ${pastCount} past runs</span>${chev}</a>` : ''}</div>` : ''}
  <p class="foot-note">First come, first served. Cancel free until ${cutoffDays} days before a run; after that, message an admin so your slot goes to the next in line.</p>`;
}

// Every past run (/app/papawis/runs): the player's totals, then the lazy list.
export function appPapawisRunsPage({ totals = null }) {
  return `<div class="navbar"><a class="navbar__back" href="/app/papawis">${backChev}Papawis</a><span class="navbar__title">Past runs</span><span></span></div>
  ${totals && (totals.played || totals.paid || totals.owing) ? `<div class="group pw-tally">
      <div><b class="num">${totals.played}</b><span>Played</span></div>
      <div><b class="num">${peso(totals.paid)}</b><span>Paid</span></div>
      <div>${totals.owing ? `<a href="/app/settle?from=papawis"><b class="num pw-owing">${peso(totals.owing)}</b><span>Owing · settle</span></a>` : `<b class="num pw-clear">₱0</b><span>Owing</span>`}</div>
    </div>` : ''}
  ${lazyList({ src: '/app/papawis/past', empty: 'No past runs yet. They show up here once a run is played.' })}`;
}

// Past runs, one page of rows for the lazy list. items: [{ id, title, place, dayNum, mon,
// kind: 'played'|'cancelled'|'pending', count, max, price, mine: null | 'paid'|'unpaid'|'played'|'listed' }]
export function appPapawisPastRows(items) {
  const tag = x => x.mine === 'unpaid' ? '<span class="pw-chip pw-chip--due">Unpaid</span>'
    : x.mine === 'paid' ? '<span class="pw-chip pw-chip--ok">Paid</span>'
    : x.mine === 'free' ? '<span class="pw-chip pw-chip--ok">Free run</span>'
    : x.mine === 'played' ? '<span class="pw-chip pw-chip--ok">You played</span>'
    : x.mine === 'listed' ? '<span class="pw-chip">Listed</span>'
    : `<span class="cell__v">${x.kind === 'cancelled' ? 'Cancelled' : x.kind === 'pending' ? 'Price pending' : 'Played'}</span>`;
  return items.map(x => `<a class="cell" href="/app/papawis/${encodeURIComponent(x.id)}?from=papawis">
      <span class="pw-cal"><b>${esc(x.dayNum)}</b><span>${esc(x.mon)}</span></span>
      <span class="cell__t">${esc(x.title)}<small>${esc([court(x.place), x.kind === 'cancelled' ? 'Called off' : `${x.count} of ${x.max} played`, x.kind === 'played' && x.price ? `${peso(x.price)} a head` : ''].filter(Boolean).join(' · '))}</small></span>
      ${tag(x)}
    </a>`).join('');
}

// One past run (/app/papawis/:id). run: { id, title, day, time, place, photo, kind, count,
// max, price, faces, teamsOut, mine: null | { status: 'paid'|'unpaid'|'played'|'listed', team, amount } }
// admin: the Manage run strip (views/app/admin-papawis.js papawisAdminStrip) for admins, else null
// summary: the run's AI recap ({ kicker, headline, body }, server.js pwRunSummary) or null
// share: the player's Share my stats link (they have a line in the scored run) or ''
export function appPapawisRunPage({ missing = false, run = null, back = { href: '/app/papawis', label: 'Papawis' }, admin = null, results = '', summary = null, saved = false, finish = '', share = '' }) {
  const nav = `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">${run ? esc(run.day) : 'Papawis'}</span><span></span></div>`;
  if (missing || !run) return `${nav}<div class="empty pw-gap">This run isn't on the list any more.</div>`;
  const label = { played: 'Played', cancelled: 'Cancelled', pending: 'Price pending' }[run.kind] || 'Played';
  const m = run.mine;
  const mine = !m ? '' : m.status === 'unpaid'
    ? `<div class="pw-status pw-status--due" role="status"><i>${icons.wallet}</i><span><b>You owe ${peso(m.amount)} for this run</b><small>Settle it to keep joining runs</small></span></div><a class="btn" href="/app/settle?from=papawis">Settle ${peso(m.amount)}</a>`
    : m.att ? `<div class="pw-status pw-status--plain" role="status"><i>${icons.check}</i><span><b>${m.att === 'noshow' ? 'Marked as a no-show' : 'Marked DNP: you didn’t play'}</b><small>${m.status === 'paid' ? `${peso(m.amount)} · paid` : m.status === 'free' ? 'Free run · on us' : m.status === 'unpaid' ? `${peso(m.amount)} still owed` : 'Not counted as a run played'}</small></span></div>${m.status === 'unpaid' ? `<a class="btn" href="/app/settle?from=papawis">Settle ${peso(m.amount)}</a>` : ''}`
    : m.status === 'listed' ? `<div class="pw-status pw-status--plain" role="status"><i>${icons.check}</i><span><b>You were listed</b><small>Nobody was charged</small></span></div>`
    : `<div class="pw-status" role="status"><i>${icons.check}</i><span><b>You played${m.team ? ` on ${m.team === 'light' ? 'Light' : 'Dark'}` : ''}</b><small>${m.status === 'paid' ? `${peso(m.amount)} · paid` : m.status === 'free' ? 'Free run · on us' : run.kind === 'pending' ? 'Price being set' : 'Nothing owed'}</small></span></div>`;
  return `${nav}
  <section class="sx pw-run">
    ${hero({ ...run, scheduled: false, today: false }, { chip: `<span class="pw-glass">${esc(label)}</span>`, cd: false })}
    <div class="sx__body">
      <div class="pw-facts pw-facts--top">
        <div class="pw-fact"><span>${run.kind === 'cancelled' ? 'Were listed' : 'Played'}</span><b class="num">${run.count} of ${run.max}</b></div>
        <div class="pw-fact"><span>Per head</span><b${run.price ? ' class="num"' : ''}>${run.kind === 'cancelled' ? 'Nobody charged' : run.price ? peso(run.price) : 'Being set'}</b></div>
        <div class="pw-fact"><span>Time</span><b>${esc(run.time || '—')}</b></div>
      </div>
      ${mine || share ? `<div class="pw-act">${mine}${share ? `<a class="btn${run.mine?.status === 'unpaid' ? ' btn--ghost' : ''}" href="${esc(share)}">${icons.share}<span>Share my stats</span></a>` : ''}</div>` : ''}
      ${saved ? '<p class="msg msg--ok" role="status">Stats saved. They count in Papawis careers now.</p>' : ''}
      ${results ? `<div class="pw-who pw-who--gap"><span class="pw-who__t">Results</span>${finish ? `<a class="pw-who__n" href="${esc(finish)}">Edit</a>` : ''}</div>${summary ? `<div class="pw-week pw-recap"><span class="kick">${esc(summary.kicker || 'Papawis recap')}</span>${summary.headline ? `<p class="pw-week__h">${marked(summary.headline)}</p>` : ''}${summary.body ? `<p>${esc(summary.body.replace(/\*\*/g, ''))}</p>` : ''}</div>` : ''}${results}` : ''}
      <div class="pw-who pw-who--gap"><span class="pw-who__t">${run.teamsOut ? 'Teams' : run.kind === 'cancelled' ? 'Who was listed' : 'Who played'}</span><span class="pw-who__n"><b>${run.count}</b></span></div>
      ${run.faces.length ? seats({ ...run, max: run.faces.length, scheduled: false }) : '<p class="pwr__note">Nobody was listed.</p>'}
      ${run.absent?.length ? `<div class="pw-team pw-absent"><div class="pw-team__h">Didn’t play<small>${run.absent.length}</small></div><div class="pw-seats">${run.absent.map(f => seat(f, { ring: '' })).join('')}</div></div>` : ''}
    </div>
    ${admin ? papawisAdminStrip(admin) : ''}
  </section>`;
}

// A player's Papawis on Me and on their player page (server.js papawisProfileFor, 2026-11-01):
// per-game numbers and the games won and lost, then their latest runs as day totals. share:
// each run gets its Share my stats button (your own, on Me). from / pid: where a run's screen
// goes back to.
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export function papawisStatsBlock(pw, { id = '', share = false, from = 'me', pid = '', max = 3 } = {}) {
  if (!pw) return '';
  const q = from === 'player' ? `?from=player&pid=${encodeURIComponent(pid)}` : `?from=${from}`;
  const note = [`Per game · ${pw.games} game${pw.games === 1 ? '' : 's'}`, pw.potd ? `★ ${pw.potd}× Player of the Day` : '', pw.threes ? `${pw.threes} three${pw.threes === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  const row = r => {
    const [, m, d] = r.date.split('-');
    const main = `<a class="pwp-run__a" href="/app/papawis/${encodeURIComponent(r.id)}${q}">
      <span class="pw-cal"><b>${Number(d)}</b><span>${MON[Number(m) - 1] || ''}</span></span>
      <span class="cell__t">${esc(r.result)} · ${r.side === 'dark' ? 'Dark' : 'Light'}<small>${esc([r.court, r.potd ? 'Player of the Day' : `${r.games} game${r.games === 1 ? '' : 's'}`].filter(Boolean).join(' · '))}</small></span>
      <span class="line">${r.pts}·${r.reb}·${r.ast}</span>${share ? '' : chev}</a>`;
    return `<div class="cell pwp-run">${main}${share ? `<a class="pwp-share" href="/app/papawis/${encodeURIComponent(r.id)}/share?from=me" aria-label="Share my stats from this run">${icons.share}</a>` : ''}</div>`;
  };
  return `<div class="sec"${id ? ` id="${esc(id)}"` : ''}>Papawis · ${pw.runs.length} run${pw.runs.length === 1 ? '' : 's'}</div>
  <div class="tiles" style="margin-top:0">
    <div><b>${pw.per.pts}</b><small>PTS</small></div><div><b>${pw.per.reb}</b><small>REB</small></div>
    <div><b>${pw.per.ast}</b><small>AST</small></div><div><b>${pw.w}–${pw.l}</b><small>W–L</small></div>
  </div>
  <p class="foot-note">${esc(note)}</p>
  <div class="group pwp-runs">${pw.runs.slice(0, max).map(row).join('')}</div>
  <p class="foot-note">Day totals: points · rebounds · assists</p>`;
}

// The red "You're locked in" bar at the top of every app screen (server.js pwLockedSlotFor;
// the site's papawisLockedBar). Tapping it opens the run with the give-back sheet.
export function appLockedBar(x) {
  if (!x) return '';
  const when = x.clock ? ` at ${x.clock}` : '';
  const sub = x.waiting ? `${x.waiting} player${x.waiting === 1 ? '' : 's'} waiting for your slot. Can’t make it? Give it back now.` : 'Can’t make it? Give it back now so someone can claim it.';
  return `<a class="pw-lockbar" href="/app/papawis/${encodeURIComponent(x.id)}?giveback=${encodeURIComponent(x.id)}" role="status"><span class="pw-lockbar__ic" aria-hidden="true">!</span><span class="pw-lockbar__t"><b>Locked in for ${esc(x.title)}${esc(when)}</b><small>${esc(sub)}</small></span>${chev}</a>`;
}
