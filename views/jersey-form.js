// The jersey form (jersey reconfirm, 2026-12-17; mockups claude.ai/artifact/KVxfWmFGmGHSABhvasVtfk):
// one form for the app's /app/jersey and the site's /jersey-request, in the season sign-up's look
// (.sgn-*, public/signup.css, folded into app.css). The jersey picture at the top is the player's
// own team back (views/jersey-back.js) and updates as they type (public/jersey-form.js). Saving
// runs server.js saveJerseyRequest, so the rules (lib/jersey.js) live in one place.
import { SIZES, SIZE_CHART, sizeSurcharge } from '../lib/season-pricing.js';
import { JERSEY_NAME_MAX } from '../lib/jersey.js';
import { jerseyBack } from './jersey-back.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const checked = c => (c ? ' checked' : '');
const TICK = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.4 5.8 10 11 4.4"/></svg>';
const cutLabel = cut => (cut === 'nba' ? 'NBA cut' : 'Regular cut');

// Top price for a size and cut (lib/season-pricing.js computeJerseyBreakdown's top line).
export function jerseyTopPrice(p, size, cut) {
  if (!size) return 0;
  return (Number(p.topPrice) || 0) + sizeSurcharge(size, p.surchargeStep) + (cut === 'nba' ? Number(p.cutPrice) || 0 : 0);
}

// d: the details (jersey_name, jersey_number, jersey_top, jersey_cut, size_ok). team: its name.
// held: the number held for a returning player ('' if none). taken: [{ number, name }] on the team.
// pricing: { topPrice, surchargeStep, cutPrice }. charged: the jersey's current charge after
// confirmation (0 before), firstPay: { amount, due } (the first payment, once confirmed).
// deadline: 'Sat, Dec 27'. gate: the app's last-days ask. action: where the form posts.
export function jerseyForm({ action, token = '', team = '', teamKey = '', d = {}, held = '', keepNote = 'your number last season', taken = [], pricing = {}, charged = 0, firstPay = null, deadline = '', gate = false, editing = false, error = '', field = '', hidden = '' }) {
  const bad = f => (field === f ? ' aria-invalid="true" aria-describedby="jf-err"' : '');
  const err = f => (field === f && error ? `<p class="sgn-err" id="jf-err" role="alert">${esc(error)}</p>` : '');
  const top = d.jersey_top || '', cut = d.jersey_cut === 'nba' ? 'nba' : '';
  const price = jerseyTopPrice(pricing, top, cut);
  const takenList = taken.filter(t => t.number !== '').sort((a, b) => Number(a.number) - Number(b.number));
  const keep = held && !d.jersey_number && !takenList.some(t => t.number === held) ? held : '';
  const lede = gate
    ? `<div class="jf-intro"><div class="sgn-head"><h1>Confirm your jersey first</h1></div><p class="sgn-hint">Jerseys are ordered after ${esc(deadline || 'the deadline')}. The rest of the app opens again once yours is in.</p></div>`
    : `<div class="jf-intro"><div class="sgn-head"><h1>${editing ? 'Change your jersey' : 'Confirm your jersey'}</h1></div><p class="sgn-hint">${editing ? (deadline ? `You can change it until <b>${esc(deadline)}</b>.` : 'You can change it until jerseys are ordered.') : `${team ? `You’re on <b>${esc(team)}</b>. ` : ''}${deadline ? `By <b>${esc(deadline)}</b>, so it’s on the order.` : 'So it’s on the order.'}`}</p></div>`;
  const costLine = charged
    ? `<span data-jf-cost-note>Part of your ${firstPay ? `${peso(firstPay.amount)} first payment, due ${esc(firstPay.dueLabel || '')}` : 'season payments'}.</span>`
    : '<span>Part of your first payment.</span>';
  const noCut = pricing.cutChoice === false;
  const okText = !top ? `This is my ${noCut ? 'top ' : ''}size` : noCut ? `${esc(top)} is my top size` : `${esc(top)}, ${cut === 'nba' ? 'NBA' : 'regular'} cut, is my size`;
  const label = !d.jersey_number ? 'Pick a number' : !d.jersey_name ? 'Add the name' : `${editing ? 'Save' : 'Confirm'} #${esc(d.jersey_number)} ${esc(d.jersey_name)}`;
  return `<form class="jf" method="post" action="${esc(action)}" data-busy data-jf novalidate
    data-taken="${esc(JSON.stringify(takenList))}" data-top="${Number(pricing.topPrice) || 0}" data-step="${Number(pricing.surchargeStep) || 0}" data-cut="${Number(pricing.cutPrice) || 0}"
    data-charged="${Number(charged) || 0}" data-editing="${editing ? 1 : 0}" data-first="${firstPay ? Number(firstPay.amount) || 0 : 0}">
  ${token ? `<input type="hidden" name="token" value="${esc(token)}">` : ''}${hidden}
  <div class="sgn-body">
    ${lede}
    ${error && !field ? `<p class="sgn-msg sgn-msg--err" role="alert">${esc(error)}</p>` : ''}
    <div class="jf-pic">${jerseyBack({ team: teamKey || team, name: d.jersey_name, number: d.jersey_number || '', crop: true, live: true })}</div>
    <section class="sgn-q">
      <label class="sgn-field"><span>Name on the back <small>Up to ${JERSEY_NAME_MAX} letters</small></span>
        <input class="sgn-input" type="text" name="jersey_name" maxlength="${JERSEY_NAME_MAX}" placeholder="e.g. TY" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="next" value="${esc(d.jersey_name || '')}" data-jf-name${bad('jersey_name')}></label>
      ${err('jersey_name')}
    </section>
    <section class="sgn-q">
      <label class="sgn-field"><span>Number <small>0 to 99, not one a teammate has</small></span>
        <input class="sgn-input" type="text" name="jersey_number" maxlength="2" placeholder="0–99" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" value="${esc(d.jersey_number ?? '')}" data-jf-num${bad('jersey_number')}></label>
      <p class="sgn-err" data-jf-clash role="alert"${field === 'jersey_number' && error ? '' : ' hidden'}>${field === 'jersey_number' ? esc(error) : ''}</p>
      ${keep ? `<button type="button" class="jf-keep" data-jf-keep="${esc(keep)}">Keep #${esc(keep)} <small>${esc(keepNote)}</small></button>` : ''}
      ${takenList.length ? `<p class="jf-taken"><span>Taken on ${esc(team || 'your team')}</span>${takenList.map(t => `<span class="jf-chip" title="${esc(t.name)}">${esc(t.number)}</span>`).join('')}</p>` : ''}
    </section>
    <section class="sgn-q"${bad('jersey_top')}>
      <p class="sgn-qt">Top size <small>Chest / length, inches</small></p>
      <div class="sgn-sz">${SIZES.map(s => `<label class="sgn-s"><input type="radio" name="jersey_top" value="${s}"${checked(top === s)}><span><b>${s}</b><small>${SIZE_CHART.top[s][0]} / ${SIZE_CHART.top[s][1]}</small></span></label>`).join('')}</div>
      ${err('jersey_top')}
      ${pricing.cutChoice === false ? '<input type="hidden" name="jersey_cut" value="nba">' : `<div class="sgn-cut">${[['', 'Regular cut'], ['nba', 'NBA cut']].map(([v, l]) => `<label><input type="radio" name="jersey_cut" value="${v}"${checked(cut === v)}><span><b>${l}</b><small>${v === 'nba' ? `+${peso(pricing.cutPrice)}` : 'Included'}</small></span></label>`).join('')}</div>`}
      <p class="sgn-axis">${pricing.cutChoice === false ? 'Every top is NBA cut. ' : ''}${Number(pricing.surchargeStep) ? `Sizes past XL add ${peso(pricing.surchargeStep)} a size.` : ''}</p>
    </section>
    <div class="jf-confirm">
      <label class="sgn-check"${bad('size_ok')}><input type="checkbox" name="size_ok" value="1"${checked(d.size_ok)}><span class="sgn-cb">${TICK}</span><span data-jf-sizeok>${okText}</span></label>
      ${err('size_ok')}
      <div class="sgn-card jf-cost" aria-live="polite">
        <div class="jf-cost__row jf-cost__total"><span data-jf-line>${top ? `Jersey · ${esc(top)}` : 'Jersey'}</span><b class="sgn-num" data-jf-price>${top ? peso(price) : '₱—'}</b></div>
        <p class="sgn-msg sgn-msg--warn" data-jf-diff hidden></p>
        <p class="jf-cost__note">${costLine}</p>
      </div>
    </div>
  </div>
  <div class="sgn-actions"><button class="sgn-btn" type="submit" data-jf-go>${label}</button></div>
  </form>`;
}

// Confirmed: the jersey as it'll be printed, what it costs, and Change while the form is open.
// changeHref: '' when it can't change (locked). payHref: where the first payment is paid.
export function jerseyDone({ team = '', teamKey = '', d = {}, price = 0, firstPay = null, payHref = '', changeHref = '', deadline = '', locked = false, updatedLabel = '' }) {
  const tag = `#${esc(d.jersey_number)} ${esc(d.jersey_name)}`;
  const hint = locked ? 'It’s on the order now, so it can’t change. Message an admin if something’s wrong.'
    : `${deadline ? `You can change it until <b>${esc(deadline)}</b>.` : 'You can change it until jerseys are ordered.'}`;
  return `<div class="jf jf--done"><div class="sgn-body">
    <div class="jf-intro"><div class="sgn-head"><h1>${locked ? 'Your jersey is ordered' : 'Jersey confirmed'}</h1></div><p class="sgn-hint">${hint}</p></div>
    <div class="jf-pic">${jerseyBack({ team: teamKey || team, name: d.jersey_name, number: d.jersey_number, crop: true })}</div>
    <div class="sgn-card jf-sum">
      <div class="jf-sum__row"><span>Back</span><b>${tag}</b></div>
      <div class="jf-sum__row"><span>Top</span><b>${esc(d.jersey_top)} · ${cutLabel(d.jersey_cut)}</b></div>
      <div class="jf-sum__row jf-sum__total"><span>Jersey</span><b class="sgn-num">${peso(price)}</b></div>
      ${updatedLabel ? `<p class="jf-cost__note">${esc(updatedLabel)}</p>` : ''}
    </div>
    ${firstPay && payHref ? `<a class="sgn-card jf-pay" href="${esc(payHref)}"><span><b>${peso(firstPay.amount)} first payment</b><small>Due ${esc(firstPay.dueLabel || '')} · includes your ${peso(price)} jersey</small></span><span class="jf-pay__go">Pay</span></a>` : ''}
  </div>
  ${changeHref ? `<div class="sgn-actions"><a class="sgn-ghost" href="${esc(changeHref)}">Change my jersey</a></div>` : ''}</div>`;
}
