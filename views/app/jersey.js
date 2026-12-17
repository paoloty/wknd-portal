// The jersey in the app (/app/jersey; jersey reconfirm 2026-12-17, mockups
// claude.ai/artifact/KVxfWmFGmGHSABhvasVtfk): the shared jersey form (views/jersey-form.js) for the
// signed-in player, no link needed, or their confirmed jersey with Change, or the ordered one.
// Saving posts to /app/jersey, which runs the site's own checks and save (server.js
// saveJerseyRequest). Also the amber bar on every screen and the Home card while it's due.
// A form, so never kept on the phone (not in app-sw.js isScreen).
import { esc, backChev } from './layout.js';
import { jerseyForm, jerseyDone } from '../jersey-form.js';
import { shortsForm, shortsDone } from '../shorts-form.js';
import { jerseyBack } from '../jersey-back.js';

const navbar = (back, title = 'Jersey') => `<div class="navbar">${back ? `<a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a>` : '<span></span>'}<span class="navbar__title">${esc(title)}</span><span></span></div>`;

// state: 'none' (nothing asked yet) | 'form' | 'done' | 'locked'. gate: the last-days ask, which
// has no way back, only the screens that stay open (pay, score, notifications).
export function appJerseyPage({ back, state, gate = false, form = {}, done = {} }) {
  if (state === 'none') {
    return `${navbar(back)}<div class="empty jr-empty">Nothing to confirm right now. When it’s time to confirm your jersey, it shows up here.</div>`;
  }
  if (state === 'form') {
    const open = gate ? `<nav class="jf-open" aria-label="Still open"><a href="/app/signup">Pay</a><a href="/app/score">Score a game</a><a href="/app/notifications">Notifications</a></nav>` : '';
    return `<div class="sgn sgn--app">${navbar(gate ? null : back)}${jerseyForm({ action: '/app/jersey', gate, ...form })}${open}</div>`;
  }
  return `<div class="sgn sgn--app">${navbar(back)}${jerseyDone({ ...done, locked: state === 'locked', changeHref: state === 'done' ? '/app/jersey?edit=1' : '' })}</div>`;
}

// On every screen but the jersey's own while it's due: amber (needs attention).
export function appJerseyBar({ deadline = '' } = {}) {
  return `<a class="jf-bar" href="/app/jersey?from=home"><span>Confirm your jersey${deadline ? ` by ${esc(deadline)}` : ''}</span><b>Confirm ›</b></a>`;
}

// Home, at the top while it's due: their team's back with their held number (or "?"), the
// deadline and how many teammates are in. Once confirmed: a slim row with Change.
export function appJerseyCard({ due, team = '', teamKey = '', number = '', name = '', deadline = '', daysLeft = null, inCount = 0, teamCount = 0 }) {
  const pic = (w, hideName) => `<span class="jf-card__pic" style="width:${w}px">${jerseyBack({ team: teamKey || team, name, number, crop: true, hideName })}</span>`;
  if (!due) {
    return `<a class="jf-row" href="/app/jersey?from=home">${pic(56, true)}<span class="jf-row__t"><b>Jersey confirmed · #${esc(number)} ${esc(name)}</b><small>You can change it${deadline ? ` until ${esc(deadline)}` : ' until the order goes in'}</small></span><span class="jf-row__go">Change</span></a>`;
  }
  const when = daysLeft == null ? '' : daysLeft < 0 ? 'Past the deadline' : daysLeft === 0 ? 'Due today' : daysLeft === 1 ? '1 day left' : `${daysLeft} days left`;
  return `<section class="jf-card" aria-label="Confirm your jersey">
    ${pic(96, false)}
    <div class="jf-card__t">
      <b>Confirm your jersey</b>
      <small>${deadline ? `By ${esc(deadline)}${when ? ` · ${esc(when)}` : ''}` : 'Before jerseys are ordered'}</small>
      ${teamCount ? `<small>${inCount} of ${teamCount} ${esc(team)} players are in</small>` : ''}
    </div>
    <a class="jf-card__go" href="/app/jersey?from=home">Confirm my jersey</a>
  </section>`;
}

// The shorts (/app/shorts, 2026-12-18): the shared form (views/shorts-form.js), the answered
// screen, or the ordered one. state: 'none' | 'form' | 'done' | 'locked'. gate: the last-days ask,
// no way back but the screens that stay open. Posts to /app/shorts (server.js saveShortsRequest).
export function appShortsPage({ back, state, gate = false, why = '', form = {}, done = {} }) {
  if (state === 'none') return `${navbar(back, 'Shorts')}<div class="empty jr-empty">${esc(why || 'Nothing to pick right now. When the shorts open, they show up here.')}</div>`;
  if (state === 'form') {
    const open = gate ? `<nav class="jf-open" aria-label="Still open"><a href="/app/settle">Pay</a><a href="/app/score">Score a game</a><a href="/app/notifications">Notifications</a></nav>` : '';
    return `<div class="sgn sgn--app">${navbar(gate ? null : back, 'Shorts')}${shortsForm({ gate, ...form })}${open}</div>`;
  }
  return `<div class="sgn sgn--app">${navbar(back, 'Shorts')}${shortsDone({ ...done, locked: state === 'locked' })}</div>`;
}
