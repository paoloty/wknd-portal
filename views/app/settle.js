// Settle a balance (/app/settle): what's owed, how to pay with GCash (copy the number, save
// the QR with the amount in it, open GCash), then send the receipt. The form posts to the
// site's own /settle-balance (public/app.js initSettle); an admin confirms it in the ledger.
import { esc, backChev, icons } from './layout.js';

const peso = n => `₱${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

// Data from lib/money-view.js (playerMoneyView), the same as the site's /settle-balance.
// back: { href, label } · owed: [{ label, amount }] what makes up the balance · pending:
// payments waiting for an admin · history: [{ when, label, amount, type, pending, after }] ·
// gcash: { name, number, hasQr, amountInQr } · deposit: a Papawis deposit (no balance yet),
// presets: [{ amount, detail }]. Players aren't asked what a payment is for (money plan phase 2).
export function appSettlePage({ back, balance = 0, owed = [], pending = [], history = [], deposit = false, amount = '', presets = [], gcash = {} }) {
  const owe = balance > 0;
  const head = deposit
    ? `<div class="card glow st__head"><div class="kick">Papawis deposit</div><b class="num">${amount ? peso(amount) : '—'}</b><p>Held against your next runs, so your spot is confirmed straight away.</p></div>`
    : `<div class="card glow st__head"><div class="kick">${owe ? 'You owe' : 'Your balance'}</div><b class="num${owe ? '' : ' st__ok'}">${owe ? peso(balance) : 'All settled'}</b>
        ${owed.length > 1 ? `<div class="st__runs">${owed.map(l => l.id
          ? `<label class="pv__line st__tick"><span><input type="checkbox" checked data-owe-tick value="${esc(l.id)}" data-amt="${l.amount}">${esc(l.label)}</span><b>${peso(l.amount)}</b></label>`
          : `<div class="pv__line"><span>${esc(l.label)}</span><b>−${peso(-l.amount)}</b></div>`).join('')}
          <p class="st__hint">Paying for only some? Untick the rest.</p></div>` : ''}</div>`;
  // The statement: newest first, with what they owed (or had as credit) after each entry.
  const hist = history.length ? `<div class="sec" id="history">History</div>
  <div class="card st__hist">${history.slice(0, 30).map(h => `<div class="pv__line st__hrow${h.pending ? ' is-pending' : ''}"><span>${esc(h.label)}<small>${esc(h.when)}${h.pending ? ' · being checked' : h.after > 0 ? ` · owe ${peso(h.after)}` : h.after < 0 ? ` · credit ${peso(-h.after)}` : ' · settled'}</small></span><b class="num${h.type === 'payment' ? ' st__in' : ''}">${h.type === 'payment' ? '−' : ''}${peso(h.amount)}</b></div>`).join('')}</div>` : '';
  const pend = pending.length ? `<div class="msg msg--info st__pending">⏳ ${pending.map(p => `${peso(p.amount)} sent ${esc(p.when)}`).join(' · ')} · waiting for an admin to confirm. Your balance updates once it's confirmed.</div>` : '';
  if (!owe && !deposit) {
    return `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">Settle</span><span></span></div>
      <div style="margin-top:6px">${head}</div>${pend}
      <p class="foot-note">Nothing to pay. Papawis charges show up here after a run is closed out.</p>${hist}<div style="height:12px"></div>`;
  }
  const pay = `<div class="sec">1 · Pay with GCash</div>
  <div class="card st__gcash">
    ${gcash.hasQr ? `<img class="st__qr" src="/app/settle/qr.png?amount=${encodeURIComponent(amount || '')}" alt="GCash QR code" data-st-qr>
      <p class="st__hint">${gcash.amountInQr && amount ? `The amount (<span data-st-qramt>${peso(amount)}</span>) is in the QR.` : ''} Save it, then in GCash: <b>Pay QR → Upload QR</b> and pick it.</p>
      <div class="st__btns"><button type="button" class="btn" data-st-save>Save QR</button><a class="btn btn--ghost" href="gcash://" data-st-gcash>Open GCash</a></div>` : ''}
    ${gcash.number ? `<div class="pv__line st__num"><span>${esc(gcash.name || 'GCash')}</span><b class="num" data-st-number>${esc(gcash.number)}</b><button type="button" class="pill" data-st-copy>Copy number</button></div>` : ''}
    ${!gcash.hasQr && !gcash.number ? '<p class="st__hint">GCash details aren\'t set up yet. Message an admin for where to send it.</p>' : ''}
  </div>`;
  const form = `<div class="sec">2 · Send the receipt</div>
  <form class="card st__form" data-st-form novalidate>
    ${presets.length ? `<div class="st__presets">${presets.map(p => `<button type="button" class="chip${Number(p.amount) === Number(amount) ? ' is-on' : ''}" data-st-preset="${p.amount}"><span>${peso(p.amount)}${p.detail ? ` · ${esc(p.detail)}` : ''}</span></button>`).join('')}</div>` : ''}
    <label class="st__file"><input type="file" accept="image/*" data-st-file hidden><span class="st__pick" data-st-pick>${icons.image}<span data-st-picktext>Add the receipt screenshot</span></span><img data-st-preview hidden alt=""></label>
    <div class="st__read" data-st-read hidden role="status"></div>
    <label class="st__field"><span class="st__lbl">Amount paid<em class="st__tag" data-st-tag="amount" hidden>From screenshot</em></span><input name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(amount)}" required></label>
    <div class="msg msg--warn st__diff" data-st-diff hidden><span data-st-difftext></span><span class="st__diffbtns"><button type="button" class="btn" data-st-use></button><button type="button" class="btn btn--ghost" data-st-keep>Keep mine</button></span></div>
    ${deposit ? '<input type="hidden" name="category" value="Papawis Deposit">' : `<input type="hidden" name="target" value="" data-st-balance="${balance}">`}
    <label class="st__field"><span class="st__lbl">Paid with<em class="st__tag" data-st-tag="method" hidden>From screenshot</em></span><select name="payment_method">${['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'].map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="st__field"><span class="st__lbl"><span>Reference no. <i>optional</i></span><em class="st__tag" data-st-tag="ref" hidden>From screenshot</em></span><input name="reference_no" type="text" inputmode="numeric" autocomplete="off" placeholder="From the GCash receipt"></label>
    <p class="msg msg--err" data-st-msg hidden></p>
    <button type="submit" class="btn" data-st-send>Send receipt</button>
    <p class="st__hint" style="text-align:center">An admin checks it against GCash, then your balance updates. We read the screenshot automatically to fill this in.</p>
  </form>`;
  return `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">${deposit ? 'Deposit' : 'Settle'}</span><span></span></div>
  <div style="margin-top:6px">${head}</div>
  ${pend}
  ${pay}
  ${form}
  ${hist}
  <div style="height:12px"></div>`;
}
