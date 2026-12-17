// The shorts form (2026-12-18; Fable's design on claude.ai/artifact/Mz1iusP8wd4ExZoKd7jtSU,
// "Fable · Shorts form"): Talpulano's shorts came after the tops were locked, so they're their own
// order. One form for the app's /app/shorts and the site's /shorts, in the jersey form's look
// (.sgn-*, .jf-*, public/signup.css). Size, then two switches (pockets at the Pockets add-on price, the jersey number on
// the leg), the size tick, the price. "No shorts for me" is a second submit. The drawing and the
// price update as they pick (public/jersey-form.js). Saving runs server.js saveShortsRequest.
import { SIZES, SIZE_CHART } from '../lib/season-pricing.js';
import { shortsPrice } from '../lib/jersey.js';
import { shortsArt } from './shorts-art.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const checked = c => (c ? ' checked' : '');
const TICK = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.4 5.8 10 11 4.4"/></svg>';

// d: { shorts_size, pockets, number (on the leg), size_ok, note (for the maker, 200 max) }. jerseyNumber: theirs ('' if none).
// signupSize: the size from the sign-up ('' if none). pricing: { shortPrice, step }.
// charged: the shorts' charge now (0 if none). answered: they've answered before (a size or none).
// deadline: 'Sat, Jan 2'. gate: the app's last-days ask (no way back).
export function shortsForm({ action, token = '', hidden = '', d = {}, jerseyNumber = '', signupSize = '', pricing = {}, charged = 0, answered = false, deadline = '', gate = false, error = '', field = '' }) {
  const bad = f => (field === f ? ' aria-invalid="true" aria-describedby="sf-err"' : '');
  const err = f => (field === f && error ? `<p class="sgn-err" id="sf-err" role="alert">${esc(error)}</p>` : '');
  const size = d.shorts_size || '';
  const price = shortsPrice(size, { ...pricing, pockets: !!d.pockets });
  const base = shortsPrice(size, { ...pricing, pockets: false });
  const pk = Number(pricing.pocketsPrice) || 0;
  const editing = answered;
  const by = deadline ? ` by ${esc(deadline)}` : '';
  const lede = gate
    ? `<div class="jf-intro"><div class="sgn-head"><h1>Pick your shorts first</h1></div><p class="sgn-hint">Shorts are ordered after ${esc(deadline || 'the deadline')}. Pick a size or tap No shorts for me, and the app opens again.</p></div>`
    : editing
      ? `<div class="jf-intro"><div class="sgn-head"><h1>Change your shorts</h1></div><p class="sgn-hint">${deadline ? `You can change them until <b>${esc(deadline)}</b>.` : 'You can change them until the order goes in.'}</p></div>`
      : `<div class="jf-intro"><div class="sgn-head"><h1>Add your shorts</h1></div><p class="sgn-hint">A separate order. Pick${deadline ? ` by <b>${esc(deadline)}</b>` : ' before it goes in'}, or skip them.</p></div>`;
  const step = Number(pricing.step) || 0;
  const sizeNote = `${!editing ? (signupSize ? `${esc(signupSize)} is the size from your sign-up. ` : 'We don’t have a shorts size for you yet. ') : ''}${step ? `Sizes past XL add ${peso(step)} a size.` : ''}`;
  const numSub = jerseyNumber ? `#${esc(jerseyNumber)}, same as your jersey · Free` : 'Your jersey number · Free';
  const label = !size ? 'Pick your size' : `${editing ? 'Save shorts' : 'Add shorts'} · ${peso(price)}`;
  const skip = editing && charged ? 'Remove my shorts' : 'No shorts for me';
  return `<form class="jf sf" method="post" action="${esc(action)}" data-busy data-sf novalidate
    data-base="${Number(pricing.shortPrice) || 0}" data-step="${step}" data-pk="${pk}" data-charged="${Number(charged) || 0}" data-editing="${editing ? 1 : 0}" data-num="${esc(jerseyNumber)}">
  ${token ? `<input type="hidden" name="token" value="${esc(token)}">` : ''}${hidden}
  <div class="sgn-body">
    ${lede}
    ${error && !field ? `<p class="sgn-msg sgn-msg--err" role="alert">${esc(error)}</p>` : ''}
    <div class="jf-pic jf-pic--tile">${shortsArt({ number: jerseyNumber, showNumber: d.number !== false, pockets: !!d.pockets, live: true })}</div>
    <section class="sgn-q"${bad('shorts_size')}>
      <p class="sgn-qt">Shorts size <small>Hips / length, inches</small></p>
      <div class="sgn-sz">${SIZES.map(s => `<label class="sgn-s"><input type="radio" name="shorts_size" value="${s}"${checked(size === s)}><span><b>${s}</b><small>${SIZE_CHART.shorts[s][0]} / ${SIZE_CHART.shorts[s][1]}</small></span></label>`).join('')}</div>
      ${err('shorts_size')}
      ${sizeNote ? `<p class="sgn-axis">${sizeNote}</p>` : ''}
    </section>
    <section class="sgn-q"><p class="sgn-qt">Extras</p><div class="sf-opts">
      <label class="sf-opt"><span class="sf-opt__t">Pockets<small>${pk ? `+${peso(pk)}` : 'Free'}</small></span><input type="checkbox" role="switch" name="pockets" value="1"${checked(d.pockets)} data-sf-pockets><span class="sf-sw" aria-hidden="true"></span></label>
      <label class="sf-opt"><span class="sf-opt__t">Number on the leg<small>${numSub}</small></span><input type="checkbox" role="switch" name="shorts_number" value="1"${checked(d.number !== false)} data-sf-number><span class="sf-sw" aria-hidden="true"></span></label>
    </div></section>
    <section class="sgn-q">
      <label class="sgn-field"><span>Anything else for the maker? <i>Optional</i></span><textarea class="sgn-input" name="shorts_note" rows="2" maxlength="200" placeholder="Shorter length, looser fit, anything">${esc(d.note || '')}</textarea></label>
    </section>
    <div class="jf-confirm">
      <label class="sgn-check"${bad('size_ok')}><input type="checkbox" name="size_ok" value="1"${checked(d.size_ok)}><span class="sgn-cb">${TICK}</span><span data-sf-sizeok>${size ? `${esc(size)} is my shorts size` : 'This is my shorts size'}</span></label>
      ${err('size_ok')}
      <div class="sgn-card jf-cost" aria-live="polite">
        <div class="jf-cost__row"><span data-sf-line>${size ? `Shorts · ${esc(size)}` : 'Shorts'}</span><span class="sgn-num" data-sf-base>${size ? peso(base) : '₱—'}</span></div>
        ${pk ? `<div class="jf-cost__row" data-sf-pk-row${d.pockets ? '' : ' hidden'}><span>Pockets</span><span class="sgn-num">+${peso(pk)}</span></div>` : ''}
        <div class="jf-cost__row" data-sf-num-row${d.number !== false ? '' : ' hidden'}><span>Number on the leg</span><span>Free</span></div>
        <div class="jf-cost__row jf-cost__total"><span>Total</span><b class="sgn-num" data-sf-price>${size ? peso(price) : '₱—'}</b></div>
        <p class="sgn-msg sgn-msg--warn" data-sf-diff hidden></p>
        <p class="jf-cost__note">Goes on your balance${by ? `. Pay it${by}` : ''}, with GCash or cash.</p>
      </div>
    </div>
  </div>
  <div class="sgn-actions"><button class="sgn-btn" type="submit" data-sf-go>${label}</button></div>
  <div class="jf-alt">
    <button class="sgn-ghost" type="submit" name="none" value="1" data-sf-none${editing && charged ? ` data-ask="Remove your shorts? They won’t be ordered, and the ${peso(charged)} comes off your balance."` : ''}>${skip}</button>
  </div>
  </form>`;
}

// Answered: the shorts as they'll be ordered (or no shorts), what's still owed, and Change while
// the order is open. changeHref '' when it can't change. payHref: where to settle the balance.
export function shortsDone({ d = {}, jerseyNumber = '', price = 0, owed = 0, payHref = '', changeHref = '', deadline = '', locked = false, updatedLabel = '' }) {
  const size = d.shorts_size || '';
  if (!size) {
    return `<div class="jf jf--done"><div class="sgn-body">
      <div class="jf-intro"><div class="sgn-head"><h1>No shorts</h1></div><p class="sgn-hint">${locked ? 'No shorts this season. The shorts order is closed, and you don’t owe anything for them.' : `Nothing to pay. You can still add them${deadline ? ` until <b>${esc(deadline)}</b>` : ' until the order goes in'}.`}</p></div>
    </div>
    ${changeHref ? `<div class="sgn-actions"><a class="sgn-btn" href="${esc(changeHref)}">Add shorts</a></div>` : ''}</div>`;
  }
  const hint = locked ? 'They’re on the order now, so they can’t change. Message an admin if something’s wrong.'
    : deadline ? `You can change them until <b>${esc(deadline)}</b>.` : 'You can change them until the order goes in.';
  return `<div class="jf jf--done"><div class="sgn-body">
    <div class="jf-intro"><div class="sgn-head"><h1>${locked ? 'Your shorts are ordered' : 'Shorts added'}</h1></div><p class="sgn-hint">${hint}</p></div>
    <div class="jf-pic jf-pic--tile">${shortsArt({ number: jerseyNumber, showNumber: d.number !== false, pockets: !!d.pockets })}</div>
    <div class="sgn-card jf-sum">
      <div class="jf-sum__row"><span>Size</span><b>${esc(size)}</b></div>
      <div class="jf-sum__row"><span>Pockets</span><b>${d.pockets ? 'Yes' : 'No'}</b></div>
      <div class="jf-sum__row"><span>Number</span><b>${d.number !== false ? (jerseyNumber ? `#${esc(jerseyNumber)} on the leg` : 'Your number on the leg') : 'No number'}</b></div>
      ${d.note ? `<div class="jf-sum__row"><span>Note</span><b>${esc(d.note)}</b></div>` : ''}
      <div class="jf-sum__row jf-sum__total"><span>Shorts</span><b class="sgn-num">${peso(price)}</b></div>
      ${updatedLabel ? `<p class="jf-cost__note">${esc(updatedLabel)}</p>` : ''}
    </div>
    ${owed > 0 && payHref ? `<a class="sgn-card jf-pay" href="${esc(payHref)}"><span><b>${peso(owed)} for your shorts</b><small>${deadline && !locked ? `Pay by ${esc(deadline)}` : 'On your balance'}</small></span><span class="jf-pay__go">Pay</span></a>` : ''}
  </div>
  ${changeHref ? `<div class="sgn-actions"><a class="sgn-ghost" href="${esc(changeHref)}">Change my shorts</a></div>` : ''}</div>`;
}
