// Can you play? in the app (mockup https://claude.ai/artifact/4ajEfhoExv193kg7AJQZJb, boards
// "2 · Can you play?" and "2 · Who's playing"). Data: server.js availabilityFor.
//   availAsk(v)            the question on My Team, under Up next, with the Who's playing row
//   appWhosPlayingPage(v)  /app/team/play/:gameId: your answer on top, then the team by answer
// In and Maybe post straight away (public/app.js data-adm-post). Out opens a sheet for the
// reason and an optional note (data-av-out → the <template> next to it → data-av-form).
import { esc, appAvatar, chev, backChev } from './layout.js';

export const AVAIL_REASONS = ['Injured', 'Work', 'Travel', 'Family', 'Other'];
const LABEL = { in: 'In', maybe: 'Maybe', out: 'Out' };
const attrJson = o => esc(JSON.stringify(o));

// The In / Maybe / Out control. The chosen answer is the raised segment (neutral, not amber:
// amber is for actions, the colours below are for status).
function askControl(v) {
  const url = `/app/availability/${encodeURIComponent(v.gameId)}`;
  const seg = ['in', 'maybe'].map(k => `<button type="button" class="seg__b${v.mine === k ? ' is-on' : ''}" role="radio" aria-checked="${v.mine === k}" data-adm-post="${esc(url)}" data-adm-body="${attrJson({ answer: k })}">${LABEL[k]}</button>`).join('')
    + `<button type="button" class="seg__b${v.mine === 'out' ? ' is-on' : ''}" role="radio" aria-checked="${v.mine === 'out'}" data-av-out="av-out-${esc(v.gameId)}">Out</button>`;
  const hint = v.mine === 'in' ? 'You’re in. Change it any time before tip-off.'
    : v.mine === 'maybe' ? 'We’ll ask again the evening before.'
    : v.mine === 'out' ? `Out${v.myReason ? ` · ${v.myReason}` : ''}${v.myNote ? ` · “${v.myNote}”` : ''}. Tap Out to change the reason.`
    : 'Answer early so your team head can plan.';
  const tpl = `<template id="av-out-${esc(v.gameId)}"><form class="av-out" data-av-form="${esc(url)}">
      <p class="av-out__lab">What’s up? Only your team sees this.</p>
      <div class="chips" role="radiogroup" aria-label="Reason">${AVAIL_REASONS.map(r => `<label class="chip"><input type="radio" name="reason" value="${esc(r)}"${v.myReason === r ? ' checked' : ''}><span>${esc(r)}</span></label>`).join('')}</div>
      <label class="av-out__lab" for="av-note-${esc(v.gameId)}">Note (optional)</label>
      <input class="adm-input" id="av-note-${esc(v.gameId)}" name="note" maxlength="80" autocomplete="off" placeholder="Back next week" value="${esc(v.myNote)}">
      <button class="btn" type="submit">I can’t play</button>
    </form></template>`;
  return `<div class="seg seg--lg av-seg" role="radiogroup" aria-label="Can you play ${esc(v.when)}?">${seg}</div><p class="av-hint">${esc(hint)}</p>${tpl}`;
}

const face = (p, ring) => appAvatar({ playerId: p.id, initials: p.initials, ring, photoUrl: p.photoUrl });
const playHref = v => `/app/team/play/${encodeURIComponent(v.gameId)}`;

// My Team: the question for the next game, and how the team stands.
export function availAsk(v) {
  if (!v) return '';
  const faces = v.groups.in.slice(0, 4);
  return `<div class="sec" id="play-${esc(v.gameId)}">Can you play?</div>
  <div class="group av-card"><div class="av-card__ask">${askControl(v)}</div>
    <a class="cell" href="${esc(playHref(v))}">
      ${faces.length ? `<span class="av-stack">${faces.map(p => face(p, v.teamColor)).join('')}</span>` : ''}
      <span class="cell__t">Who’s playing<small>${esc(v.summary)}</small></span>${chev}
    </a>
  </div>`;
}

// A Coming up row's answer chip.
export const availChip = a => `<span class="av-st av-st--${a || 'none'}">${a ? LABEL[a] : 'Not answered'}</span>`;

const list = (rows, ring) => rows.map(p => `<div class="cell">${face(p, ring)}<span class="cell__t">${esc(p.name)}${p.isMe ? ' <span class="muted" style="font-weight:400">· You</span>' : ''}${p.note ? `<small>${esc(p.note)}</small>` : ''}</span></div>`).join('');

// v: server.js availabilityFor, or missing: why it can't show (no team, game over).
export function appWhosPlayingPage({ v = null, missing = '' }) {
  const nav = `<div class="navbar"><a class="navbar__back" href="/app/team" data-hist-back>${backChev}My Team</a><span class="navbar__title">Who’s playing</span><span></span></div>`;
  if (!v) return `${nav}<div class="empty">${esc(missing || 'That game isn’t taking answers any more.')}</div>`;
  const c = v.counts, ring = v.teamColor;
  const nudgeUrl = `/app/availability/${encodeURIComponent(v.gameId)}/nudge`;
  const nudge = !v.isHead || !c.none ? ''
    : v.nudge.can ? `<div class="av-nudge"><button type="button" class="btn" data-adm-post="${esc(nudgeUrl)}" data-adm-ask="${esc(`Send ${c.none === 1 ? 'them' : `all ${c.none}`} a bell and a push asking if they can play?`)}" data-adm-done="Nudged">Nudge ${c.none}</button></div>`
    : '<p class="foot-note">Nudged. You can nudge again tomorrow.</p>';
  return `${nav}
  <div class="av-sub"><span class="dot" style="--c:${esc(v.teamColor)}"></span>${esc(titleCaseName(v.team))} vs <span class="dot" style="--c:${esc(v.oppColor)}"></span>${esc(titleCaseName(v.opp))} · ${esc(v.when)}</div>
  <div class="sec">You</div>
  <div class="group av-card"><div class="av-card__ask">${askControl(v)}</div></div>
  <div class="group av-counts" style="margin-top:12px">
    <div><span>In</span><b class="num av-in">${c.in}</b></div>
    <div><span>Maybe</span><b class="num av-maybe">${c.maybe}</b></div>
    <div><span>Out</span><b class="num av-out">${c.out}</b></div>
    <div><span>No answer</span><b class="num">${c.none}</b></div>
  </div>
  ${c.in ? `<div class="sec">In · ${c.in}</div><div class="group av-ins">${v.groups.in.map(p => `<div>${face(p, ring)}<span>${esc(p.isMe ? `${p.name} (you)` : p.name)}</span></div>`).join('')}</div>` : ''}
  ${c.maybe ? `<div class="sec">Maybe · ${c.maybe}</div><div class="group">${list(v.groups.maybe, ring)}</div>` : ''}
  ${c.out ? `<div class="sec">Out · ${c.out}</div><div class="group">${list(v.groups.out, ring)}</div>` : ''}
  ${c.none ? `<div class="sec">No answer · ${c.none}</div><div class="group">${list(v.groups.none, ring)}</div>${nudge}` : ''}
  <p class="foot-note">Only your team sees this.${v.isHead ? ' As team head you can nudge anyone who hasn’t answered, once a day.' : ''}</p>
  <div style="height:12px"></div>`;
}
const titleCaseName = s => String(s || '').toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase());
