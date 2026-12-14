// Jersey details in the app (/app/jersey): the site's jersey request (views/jersey-request.js,
// /jersey-request?token=…, sent by an admin from Season Signups) for the signed-in player.
// Same fields; the look is the season sign-up's (public/signup.css .sgn-*, folded into app.css).
// Saving posts to /app/jersey, which runs the site's own checks and save (server.js
// saveJerseyRequest), so the rules live in one place. The live price is public/app.js
// initJersey: the same sums as lib/season-pricing.js computeJerseyTotal.
import { esc, backChev, icons } from './layout.js';
import { SIZES, SIZE_CHART, computeJerseyTotal } from '../../lib/season-pricing.js';

const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const checked = c => (c ? ' checked' : '');

// A row of size tiles (the sign-up's kit step): size, and chest/length or hips/length in inches.
function sizeGrid(name, chart, value, { none = false } = {}) {
  const cell = s => `<label class="sgn-s"><input type="radio" name="${name}" value="${s}"${checked(value === s)}><span><b>${s}</b><small>${chart[s][0]} / ${chart[s][1]}</small></span></label>`;
  return `<div class="sgn-sz">${none ? `<label class="sgn-s"><input type="radio" name="${name}" value=""${checked(!value)}><span><b>None</b><small>&#160;</small></span></label>` : ''}${SIZES.map(cell).join('')}</div>`;
}

// state: 'open' (the form) | 'expired' (asked for, link ran out) | 'none' (nothing asked for).
// error + field: the server's message, shown beside that field.
export function appJerseyPage({ back, state, teamName = '', prefill = {}, pricing = {}, sentAt = '', error = '', field = '' }) {
  const bar = `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">Jersey</span><span></span></div>`;
  if (state !== 'open') {
    return `${bar}<div class="empty jr-empty">${state === 'expired'
      ? 'This jersey request has run out. Ask an admin to send it again.'
      : 'Nothing to fill in right now. When an admin asks for your jersey details, the form shows up here.'}</div>`;
  }
  const p = { topPrice: 0, shortPrice: 0, surchargeStep: 0, pocketsPrice: 0, ...pricing };
  const d = prefill;
  const bad = f => (field === f ? ` aria-invalid="true" aria-describedby="jr-err"` : '');
  const err = f => (field === f && error ? `<p class="sgn-err" id="jr-err" role="alert">${esc(error)}</p>` : '');
  const total = computeJerseyTotal({ ...p, jerseyTop: d.jersey_top || '', jerseyShorts: d.jersey_shorts || '', pockets: !!d.pockets });
  return `<div class="sgn sgn--app">${bar}
  <form method="post" action="/app/jersey" data-busy data-jr novalidate>
  <div class="sgn-body">
    <div class="sgn-head"><h1>Your jersey</h1></div>
    <p class="sgn-hint">${teamName ? `You're on <b>${esc(teamName)}</b>. ` : ''}The name and number to print, and your sizes.</p>
    ${sentAt ? `<p class="sgn-msg sgn-msg--ok" role="status">Sent ${esc(sentAt)}. You can change them here until jerseys are ordered.</p>` : ''}
    ${error && !field ? `<p class="sgn-msg sgn-msg--err" role="alert">${esc(error)}</p>` : ''}
    <section class="sgn-q">
      <label class="sgn-field"><span>Name on the jersey</span>
        <input type="text" name="jersey_name" maxlength="20" placeholder="e.g. TY" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="next" value="${esc(d.jersey_name || '')}"${bad('jersey_name')}></label>
      ${err('jersey_name')}
      <label class="sgn-field"><span>Number <small>0 to 99, not one a teammate has</small></span>
        <input type="text" name="jersey_number" maxlength="2" placeholder="0-99" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" value="${esc(d.jersey_number ?? '')}"${bad('jersey_number')}></label>
      ${err('jersey_number')}
    </section>
    <section class="sgn-q"${bad('jersey_top')} data-jr-price data-top="${p.topPrice}" data-short="${p.shortPrice}" data-pockets="${p.pocketsPrice}" data-step="${p.surchargeStep}">
      <p class="sgn-qt">Jersey top</p>
      ${sizeGrid('jersey_top', SIZE_CHART.top, d.jersey_top)}
      <div class="sgn-axis">Chest / length, inches.${p.surchargeStep ? ` Sizes past XL: +${peso(p.surchargeStep)} per size.` : ''}</div>
      ${err('jersey_top')}
    </section>
    <section class="sgn-q"${bad('jersey_shorts')}>
      <p class="sgn-qt">Shorts <small>Optional</small></p>
      ${sizeGrid('jersey_shorts', SIZE_CHART.shorts, d.jersey_shorts, { none: true })}
      <div class="sgn-axis">Hips / length, inches.</div>
      ${err('jersey_shorts')}
      <label class="sgn-check${d.jersey_shorts ? '' : ' is-off'}" data-jr-pockets><input type="checkbox" name="pockets" value="1"${checked(d.pockets)}><span class="sgn-cb">${icons.check}</span><span>Add pockets to the shorts${p.pocketsPrice ? ` · +${peso(p.pocketsPrice)}` : ''}</span></label>
      <label class="sgn-field" data-jr-notes${d.jersey_shorts ? '' : ' hidden'}><span>Shorts notes <small>Optional</small></span>
        <textarea class="sgn-input" name="jersey_shorts_notes" rows="2" maxlength="200" placeholder="e.g. run long, one size down">${esc(d.jersey_shorts_notes || '')}</textarea></label>
    </section>
    <div class="sgn-card sgn-brk" aria-live="polite">
      <div class="sgn-brk__row sgn-brk__tot"><span>Jersey cost</span><span class="sgn-num" data-jr-total>${peso(total)}</span></div>
      <div class="sgn-fine">Billed separately, not part of your season fee.</div>
    </div>
  </div>
  <div class="sgn-actions"><button class="btn" type="submit">${sentAt ? 'Save changes' : 'Send jersey details'}</button></div>
  </form></div>`;
}
