// The poll takeover (2026-10-24): the site's poll popup (views/polls.js pollPopup) in the app.
// Same poll, same rules (server.js popupPollFor): open, switched to "Show as popup", one the
// player can vote in and hasn't. Full screen over Home with Home blurred behind it, the poll
// centred, and a live countdown when the poll has a closing time. It comes in Home's own
// HTML; public/app.js initPollTakeover lifts it out of the screen, opens it, and keeps
// "Ask me later" (until the next Manila day, same key as the site) on this phone.
// asked: opened from the poll's notification (/app?poll=<id>, server.js appPollFor): shown even
// when it isn't a popup poll or was put off, and it can always be closed ("Not now").
import { esc, icons, chev, backChev } from './layout.js';

export function appPollTakeover({ poll, total = 0, asked = false }) {
  const later = !!poll.popup_later || asked;
  const laterLabel = poll.popup && poll.popup_later ? 'Ask me later' : 'Not now';
  const hasArt = poll.has_art && poll.art_ver;
  const art = hasArt
    ? `<div class="tk__art"><img src="/api/poll-art/${encodeURIComponent(poll.id)}?v=${poll.art_ver}" alt="" width="${poll.art_w}" height="${poll.art_h}" decoding="async"></div>`
    : '';
  const voted = `<span><b data-tk-n>${total}</b> voted so far</span>`;
  const count = poll.closes_at
    ? `<div class="tk__cd" data-tk-cd="${Number(poll.closes_at)}">
        <div class="tk__cd-l"><span>Voting closes in</span>${voted}</div>
        <div class="tk__cd-row">
          <div><b data-tk-d>–</b><small>Days</small></div>
          <div><b data-tk-h>–</b><small>Hrs</small></div>
          <div><b data-tk-m>–</b><small>Min</small></div>
          <div class="tk__cd-sec"><b data-tk-s>–</b><small>Sec</small></div>
        </div>
      </div>`
    : `<p class="tk__n">${voted}</p>`;
  const rows = poll.options.map((opt, i) => `
      <button type="button" class="tk__opt" data-tk-opt="${i}">
        <span class="tk__fill"></span>
        <span class="tk__head"><span class="tk__label">${esc(opt)}</span><span class="tk__pct"></span></span>
        ${poll.option_details?.[i] ? `<span class="tk__detail">${esc(poll.option_details[i])}</span>` : ''}
      </button>`).join('');

  return `<div class="tk" data-tk="${esc(poll.id)}" data-tk-later="${later ? '1' : '0'}"${asked ? ' data-tk-asked' : ''} hidden>
  ${later ? `<button type="button" class="tk__x" data-tk-later aria-label="Close, ${laterLabel.toLowerCase()}">${icons.close}</button>` : ''}
  <div class="tk__box" role="dialog" aria-modal="true" aria-labelledby="tk-q" tabindex="-1">
    ${art}
    <div class="kick tk__kick">Players are voting</div>
    <h2 class="tk__q" id="tk-q">${esc(poll.question)}</h2>
    ${count}
    <div class="tk__opts">${rows}</div>
    <p class="tk__msg" data-tk-msg role="status">Tap one to vote. You can change it later.</p>
    ${later ? '<button type="button" class="btn btn--plain" data-tk-later data-tk-later-btn>${laterLabel}</button>' : ''}
    <button type="button" class="btn" data-tk-done hidden>Done</button>
  </div>
</div>`;
}

// The polls list (/app/polls, 2026-12-14; from Me): the open polls first, then the recent closed
// ones. One you can still vote in opens in the takeover over Home (/app?poll=<id>, the same
// voting and rules as the notification); one you voted in, or a closed one, shows its results
// here (bars, your vote marked). polls: [{ id, question, open, canVote, voted, total, closes,
// results: [{ label, pct, mine, top }] }]
export function appPollsPage({ polls }) {
  const nav = `<div class="navbar"><a class="navbar__back" href="/app/me" data-hist-back>${backChev}Me</a><span class="navbar__title">Polls</span><span></span></div>`;
  if (!polls.length) return `${nav}<div class="empty">No polls right now. New ones show up here and in your notifications.</div>`;
  const card = p => {
    const sub = [p.open ? 'Open' : 'Closed', `${p.total} vote${p.total === 1 ? '' : 's'}`, p.open && p.closes ? `closes ${p.closes}` : ''].filter(Boolean).join(' · ');
    if (p.open && p.canVote && !p.voted) return `<a class="cell" href="/app?poll=${esc(encodeURIComponent(p.id))}"><span class="ico ico--amber">${icons.form}</span><span class="cell__t">${esc(p.question)}<small>${esc(sub)}</small></span><span class="pill">Vote</span>${chev}</a>`;
    return `<div class="cell pl-res"><span class="cell__t">${esc(p.question)}<small>${esc(sub)}${p.voted ? ' · you voted' : ''}</small></span>
      <div class="pl-bars">${p.results.map(r => `<div class="pl-bar${r.top ? ' is-top' : ''}${r.mine ? ' is-mine' : ''}"><span class="pl-bar__fill" style="width:${r.pct}%"></span><span class="pl-bar__l">${esc(r.label)}${r.mine ? ` <span class="pl-bar__me">${icons.check}</span>` : ''}</span><b class="num">${r.pct}%</b></div>`).join('')}</div></div>`;
  };
  const open = polls.filter(p => p.open), done = polls.filter(p => !p.open);
  return `${nav}
  ${open.length ? `<div class="sec">Open</div><div class="group">${open.map(card).join('')}</div>` : ''}
  ${done.length ? `<div class="sec">Recent</div><div class="group">${done.map(card).join('')}</div>` : ''}
  <div style="height:12px"></div>`;
}
