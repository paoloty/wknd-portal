import { escHtml } from './layout.js';
import { depositPresets } from './utils.js';

const PAYMENT_METHODS = ['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'];

// Shared by both the success branch and the form branch below — each returns its own
// complete fragment early, so the styles have to travel with whichever one renders.
const SB_STYLES = `<style>
.sb-page { max-width: 900px; margin: 0 auto; padding-bottom: 60px; }
.sb-head { margin-bottom: 20px; }
.sb-owed { margin: -12px 0 24px; padding: 4px 20px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
.sb-owed__line { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; font-size: 13.5px; color: var(--text-muted); }
.sb-owed__line + .sb-owed__line { border-top: 1px solid var(--border); }
.sb-owed__line b { color: var(--text); font-variant-numeric: tabular-nums; }
.sb-owed__line--tick { cursor: pointer; align-items: center; }
.sb-owed__line--tick span { display: flex; align-items: center; gap: 10px; }
.sb-owed__line--tick input { width: 18px; height: 18px; margin: 0; accent-color: var(--amber); }
.sb-owed__hint { margin: 0; padding: 10px 0 6px; font-size: 12.5px; color: var(--text-muted); border-top: 1px solid var(--border); }
.sb-history { margin-top: 24px; }
.sb-history__rows { padding: 4px 20px 8px; }
.sb-history__row { display: grid; grid-template-columns: 1fr auto 110px; align-items: center; gap: 12px; padding: 10px 0; font-size: 13.5px; }
.sb-history__row + .sb-history__row { border-top: 1px solid var(--border); }
.sb-history__row.is-pending { opacity: .7; }
.sb-history__what { display: flex; flex-direction: column; gap: 2px; color: var(--text); }
.sb-history__what small { font-size: 12px; color: var(--text-muted); }
.sb-history__amt { font-variant-numeric: tabular-nums; color: var(--text); }
.sb-history__amt.is-payment { color: #4ade80; }
.sb-history__after { text-align: right; font-size: 12px; color: var(--text-muted); }
@media (max-width: 560px) { .sb-history__row { grid-template-columns: 1fr auto; } .sb-history__after { grid-column: 1 / -1; text-align: left; margin-top: -6px; } }
.sb-pending { margin: -12px 0 24px; padding: 12px 16px; background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius); font-size: 13.5px; color: var(--text); }
.sb-head__title { font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; color: var(--text); margin: 0 0 4px; }
.sb-head__sub { font-size: 13.5px; color: var(--text-muted); margin: 0; }

.sb-balance-strip { display: flex; align-items: center; justify-content: space-between; padding: 16px 20px; background: rgba(248,113,113,.06); border: 1px solid rgba(248,113,113,.25); border-top: 2px solid #f2b263; border-radius: var(--radius); margin-bottom: 24px; }
.sb-balance-strip__label { font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #f2b263; }
.sb-balance-strip__amount { font-size: 22px; font-weight: 800; color: #fbbf77; font-variant-numeric: tabular-nums; }

.sb-layout { display: grid; gap: 24px; align-items: start; }
.sb-layout--split { grid-template-columns: 1fr 340px; }
.sb-layout--full { grid-template-columns: 1fr; }
.sb-layout--split .sb-gcash-card { grid-column: 2; grid-row: 1; position: sticky; top: 24px; }
.sb-layout--split .sb-form-card { grid-column: 1; grid-row: 1; }

.sb-gcash-card__body { padding: 18px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; }
.sb-gcash-card__qr { width: 100%; max-width: 220px; aspect-ratio: 1 / 1; height: auto; border-radius: 8px; background: #fff; padding: 10px; box-sizing: border-box; }
.sb-gcash-card__details { display: flex; flex-direction: column; gap: 2px; }
.sb-gcash-card__name { font-size: 14px; font-weight: 700; color: var(--text); }
.sb-gcash-card__number { font-size: 13px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.sb-steps { width: 100%; text-align: left; margin: 4px 0 0; padding: 14px 16px 14px 34px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; display: flex; flex-direction: column; gap: 8px; font-size: 12.5px; color: var(--text-muted); line-height: 1.5; }
.sb-steps li::marker { color: var(--amber); font-weight: 700; }

.sb-form-card__body { padding: 22px; }
.sb-form .login-field { margin-bottom: 16px; }
.sb-field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.sb-season-hint { margin: -6px 0 16px; font-size: 12px; color: var(--amber); }
.sb-season-hint strong { color: var(--text); }
/* #sb-amount-field stacks a select + input + hint that .login-field was never designed to
   hold more than one of (it normally wraps a single field) — the select/input/hint sit
   flush against each other with zero gap without this. #sb-deposit-hint reuses
   .sb-season-hint's look but not its -6px top margin, which was tuned for sitting after a
   whole field *row*, not nested inside one field alongside its own input. */
#sb-amount-field #sb-deposit-select { margin-bottom: 8px; }
#sb-amount-field #sb-deposit-hint { margin: 6px 0 0; }
/* Fixed height regardless of the uploaded image's own dimensions — the form's layout
   shouldn't jump around based on whatever screenshot someone picks. */
.sb-preview-wrap { margin-top: 10px; height: 180px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sb-preview-wrap__img { max-width: 100%; max-height: 100%; object-fit: contain; }
/* Reading the screenshot (2026-12-21, lib/receipt-read.js), same as the app's Settle. */
.sb-read { margin: 10px 0 0; padding: 10px 12px; border-radius: 10px; font-size: 12px; line-height: 1.45; background: var(--surface-2); color: var(--text-muted); }
.sb-read--ok { background: rgba(52,211,153,.12); color: #34d399; }
.sb-read--err { background: rgba(248,113,113,.12); color: #f87171; }
.sb-diff { margin: -6px 0 16px; padding: 10px 12px; border-radius: 10px; font-size: 13px; line-height: 1.45; background: rgba(245,147,50,.14); color: var(--amber); }
.sb-diff b { color: var(--text); }
.sb-diff__btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.sb-diff__btns button { height: 36px; padding: 0 14px; border-radius: 999px; font: inherit; font-weight: 600; cursor: pointer; border: 1px solid var(--border); background: transparent; color: var(--text); }
.sb-diff__btns button:first-child { background: var(--amber); border-color: var(--amber); color: #0a0e16; }
.sb-tag { margin-left: 6px; font-family: 'Saira Condensed', sans-serif; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--text-muted); background: var(--surface-2); border-radius: 999px; padding: 2px 7px; }
.sb-note { margin: 0 0 16px; font-size: 12px; color: var(--text-muted); }

.sb-success { max-width: 420px; margin: 60px auto 0; text-align: center; padding: 48px 32px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
.sb-success__icon { font-size: 44px; margin-bottom: 16px; }
.sb-success__title { font-size: 1.25rem; font-weight: 800; color: var(--text); margin: 0 0 10px; }
.sb-success__body { color: var(--text-muted); font-size: 13px; line-height: 1.75; margin: 0 0 28px; }
.sb-success__cta { display: block; background: var(--amber); color: #0a0e16; font-weight: 800; font-size: 13px; letter-spacing: .06em; text-decoration: none; text-align: center; padding: 12px; border-radius: 8px; }

@media (max-width: 900px) {
  .sb-layout--split { grid-template-columns: 1fr; }
  .sb-layout--split .sb-gcash-card { grid-column: 1; grid-row: 1; position: static; }
  .sb-layout--split .sb-form-card { grid-column: 1; grid-row: 2; }
}
@media (max-width: 560px) {
  .sb-field-row { grid-template-columns: 1fr; gap: 0; }
  .sb-form-card__body { padding: 18px; }
}
</style>`;

export function settleBalancePage({ balance = 0, gcashName = '', gcashNumber = '', hasQr = false, activeSeason = '', success = false, error = '', presetCategory = '', presetAmount = null, minDeposit = null, pending = [], owed = [], history = [] } = {}) {
  const peso = n => `₱${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (success) {
    return `<div class="page-content sb-page">
  <div class="sb-success">
    <div class="sb-success__icon">✅</div>
    <h1 class="sb-success__title">Payment submitted</h1>
    <p class="sb-success__body">
      Thanks! Your admin has been notified and will confirm it once verified.<br>
      You'll see it reflected on your balance once it's approved.
    </p>
    <a href="/me" class="sb-success__cta">Back to My Profile</a>
  </div>
</div>
${SB_STYLES}`;
  }

  const hasPaymentInfo = !!(gcashName || gcashNumber || hasQr);

  const gcashCard = hasPaymentInfo ? `
    <div class="card sb-gcash-card">
      <div class="card-label">PAY VIA GCASH</div>
      <div class="sb-gcash-card__body">
        ${hasQr ? `<img src="/api/gcash-qr.png" alt="GCash QR code" class="sb-gcash-card__qr">` : ''}
        ${(gcashName || gcashNumber) ? `<div class="sb-gcash-card__details">
          ${gcashName ? `<div class="sb-gcash-card__name">${escHtml(gcashName)}</div>` : ''}
          ${gcashNumber ? `<div class="sb-gcash-card__number">${escHtml(gcashNumber)}</div>` : ''}
        </div>` : ''}
        <ol class="sb-steps">
          <li>Scan the QR, or send to the number above</li>
          <li>Screenshot the payment confirmation</li>
          <li>Fill in the form and attach it — we'll confirm it and update your balance</li>
        </ol>
      </div>
    </div>` : '';

  return `<div class="page-content sb-page">

  <div class="sb-head">
    <h1 class="sb-head__title">Settle Balance</h1>
    <p class="sb-head__sub">Pay via GCash below, then submit proof so your admin can confirm it.</p>
  </div>

  <div class="sb-balance-strip">
    <span class="sb-balance-strip__label">Current balance</span>
    <span class="sb-balance-strip__amount">₱${Number(balance).toLocaleString()}</span>
  </div>
  ${owed.length > 1 ? `<div class="sb-owed">${owed.map(l => l.id
    ? `<label class="sb-owed__line sb-owed__line--tick"><span><input type="checkbox" checked data-owe-tick value="${escHtml(l.id)}" data-amt="${l.amount}">${escHtml(l.label)}</span><b>${peso(l.amount)}</b></label>`
    : `<div class="sb-owed__line"><span>${escHtml(l.label)}</span><b>−${peso(-l.amount)}</b></div>`).join('')}
    <p class="sb-owed__hint">Paying for only some of these? Untick the rest.</p></div>` : ''}
  ${pending.map(p => `<p class="sb-pending">We’re checking your ₱${Number(p.amount).toLocaleString()} sent ${escHtml(p.when)}. Your balance updates once it’s confirmed.</p>`).join('')}

  <div class="sb-layout ${hasPaymentInfo ? 'sb-layout--split' : 'sb-layout--full'}">
    ${gcashCard}

    <div class="card sb-form-card">
      <div class="card-label">PAYMENT DETAILS</div>
      <div class="sb-form-card__body">
        ${error ? `<div class="login-error">${escHtml(error)}</div>` : ''}
        <form id="sb-form" class="sb-form">
          <div class="login-field" style="margin-bottom:16px">
            <label for="sb-screenshot">Screenshot of Payment <span class="reg-req">*</span></label>
            <input id="sb-screenshot" type="file" accept="image/*" required>
            <div id="sb-screenshot-preview-wrap" class="sb-preview-wrap" style="display:none">
              <img id="sb-screenshot-preview" class="sb-preview-wrap__img">
            </div>
            <div id="sb-read" class="sb-read" role="status" hidden></div>
          </div>
          <div class="sb-field-row">
            <div class="login-field" id="sb-amount-field">
              <label for="sb-amount" id="sb-amount-label">Amount Paid (₱) <span class="reg-req">*</span></label><span class="sb-tag" id="sb-tag-amount" hidden>From screenshot</span>
              <select id="sb-deposit-select" class="login-field__input" style="display:none">
                ${depositPresets(minDeposit).map(p =>
                  `<option value="${p.amount}">₱${p.amount.toLocaleString()}${p.detail ? ' — ' + p.detail : ''}</option>`
                ).join('')}
                <option value="__other__">Other…</option>
              </select>
              <input id="sb-amount" class="login-field__input" type="number" name="amount" min="1" step="0.01" value="${presetAmount != null ? escHtml(String(presetAmount)) : (balance > 0 ? escHtml(String(balance)) : '')}" required>
              <p id="sb-deposit-hint" class="sb-season-hint" style="display:none"></p>
            </div>
            <div class="login-field">
              <label for="sb-method">Paid with <span class="reg-req">*</span><span class="sb-tag" id="sb-tag-method" hidden>From screenshot</span></label>
              <select id="sb-method" class="login-field__input" name="payment_method" required>
                ${PAYMENT_METHODS.map(m => `<option value="${escHtml(m)}">${escHtml(m)}</option>`).join('')}
              </select>
            </div>
            <input type="hidden" id="sb-category" name="category" value="${presetCategory === 'Papawis Deposit' ? 'Papawis Deposit' : ''}">
          </div>
          <div id="sb-diff" class="sb-diff" hidden><span id="sb-diff-text"></span><div class="sb-diff__btns"><button type="button" id="sb-diff-use"></button><button type="button" id="sb-diff-keep">Keep mine</button></div></div>

          <div>
            <div class="login-field">
              <label for="sb-reference">Reference Number <span style="opacity:.5;font-size:11px">(optional)</span><span class="sb-tag" id="sb-tag-ref" hidden>From screenshot</span></label>
              <input id="sb-reference" class="login-field__input" type="text" name="reference_no" placeholder="e.g. GCash reference number">
            </div>
          </div>

          <p class="sb-note">We read the screenshot automatically to fill this in. An admin still checks it against GCash.</p>
          <button type="submit" class="login-submit" id="sb-submit">SUBMIT PAYMENT</button>
        </form>
      </div>
    </div>
  </div>
  ${history.length ? `<div class="card sb-history" id="statement">
    <div class="card-label">YOUR HISTORY</div>
    <div class="sb-history__rows">${history.map(h => `<div class="sb-history__row${h.pending ? ' is-pending' : ''}">
      <span class="sb-history__what"><span>${escHtml(h.label)}</span><small>${escHtml(h.when)}${h.pending ? ' · being checked' : ''}</small></span>
      <b class="sb-history__amt ${h.type === 'charge' ? 'is-charge' : 'is-payment'}">${h.type === 'charge' ? '' : '−'}${peso(h.amount)}</b>
      <span class="sb-history__after">${h.pending ? '' : h.after > 0 ? `owe ${peso(h.after)}` : h.after < 0 ? `credit ${peso(-h.after)}` : 'settled'}</span>
    </div>`).join('')}</div>
  </div>` : ''}
</div>
${SB_STYLES}

<script>
(function() {
  var categorySelect = document.getElementById('sb-category');
  // Ticked lines (money plan phase 4): the amount follows what's ticked, and the payment is made
  // for those charges. All ticked = the whole balance, no target.
  var ticks = Array.prototype.slice.call(document.querySelectorAll('[data-owe-tick]'));
  var targetIds = '';
  ticks.forEach(function (t) {
    t.addEventListener('change', function () {
      var on = ticks.filter(function (x) { return x.checked; });
      var all = on.length === ticks.length;
      var sum = on.reduce(function (s, x) { return s + Number(x.getAttribute('data-amt')); }, 0);
      targetIds = all ? '' : on.map(function (x) { return x.value; }).join(',');
      document.getElementById('sb-amount').value = all ? ${JSON.stringify(balance)} : (Math.round(sum * 100) / 100 || '');
    });
  });

  // Papawis Deposit gets the same "N papawis games" preset picker as the admin's Pending
  // Deposit panel (views/admin/papawis.js) instead of a bare number field — same
  // depositPresets() list, same floor, same "Other" free-entry fallback. #sb-amount stays
  // the actual submitted field throughout; the select just writes into it.
  var depositSelect = document.getElementById('sb-deposit-select');
  var amountInput   = document.getElementById('sb-amount');
  var amountLabel   = document.getElementById('sb-amount-label');
  var depositHint   = document.getElementById('sb-deposit-hint');
  var minDeposit    = ${JSON.stringify(minDeposit || 0)};

  function depositHintText(amount) {
    if (!minDeposit || !amount) return '';
    var n = Math.round((amount / minDeposit) * 10) / 10;
    return '≈ ' + n + ' papawis game' + (n === 1 ? '' : 's');
  }

  function syncDepositUI() {
    var isDeposit = categorySelect.value === 'Papawis Deposit';
    depositSelect.style.display = isDeposit ? '' : 'none';
    amountLabel.innerHTML = (isDeposit ? 'Deposit Amount' : 'Amount Paid') + ' (₱) <span class="reg-req">*</span>';
    if (!isDeposit) {
      amountInput.style.display = '';
      depositHint.style.display = 'none';
      return;
    }
    var isOther = depositSelect.value === '__other__';
    amountInput.style.display = isOther ? '' : 'none';
    if (isOther) {
      var hint = depositHintText(Number(amountInput.value) || 0);
      depositHint.textContent = hint;
      depositHint.style.display = hint ? 'block' : 'none';
    } else {
      amountInput.value = depositSelect.value;
      depositHint.style.display = 'none';
    }
  }
  depositSelect.addEventListener('change', syncDepositUI);
  amountInput.addEventListener('input', function() {
    if (categorySelect.value === 'Papawis Deposit' && depositSelect.value === '__other__') {
      var hint = depositHintText(Number(amountInput.value) || 0);
      depositHint.textContent = hint;
      depositHint.style.display = hint ? 'block' : 'none';
    }
  });
  syncDepositUI();

  var fileInput = document.getElementById('sb-screenshot');
  var preview = document.getElementById('sb-screenshot-preview');
  var previewWrap = document.getElementById('sb-screenshot-preview-wrap');
  var screenshotDataUrl = '';

  // Reading the screenshot (lib/receipt-read.js): fill what wasn't touched, never overwrite the
  // amount (a different one asks Use / Keep). Reader off or failed: nothing changes.
  var readBox = document.getElementById('sb-read'), diffBox = document.getElementById('sb-diff');
  var amountEl = document.getElementById('sb-amount'), methodEl = document.getElementById('sb-method'), refEl = document.getElementById('sb-reference');
  var reading = null, touched = {};
  var peso = function(n) { return '₱' + Number(n).toLocaleString('en-PH', { maximumFractionDigits: 2 }); };
  var tag = function(k, on) { document.getElementById('sb-tag-' + k).hidden = !on; };
  var say = function(tone, text) { readBox.className = 'sb-read' + (tone ? ' sb-read--' + tone : ''); readBox.textContent = text; readBox.hidden = false; };
  refEl.addEventListener('input', function() { touched.ref = true; tag('ref', false); });
  methodEl.addEventListener('change', function() { touched.method = true; tag('method', false); });
  function checkAmount() {
    if (!reading) { diffBox.hidden = true; tag('amount', false); return; }
    var cur = Number(amountEl.value);
    if (!(cur > 0)) { amountEl.value = reading.amount; cur = reading.amount; }
    var same = Math.abs(cur - reading.amount) <= 0.5;
    tag('amount', same); diffBox.hidden = same;
    if (!same) {
      document.getElementById('sb-diff-text').innerHTML = 'Your screenshot says <b>' + peso(reading.amount) + '</b>. You put ' + peso(cur) + '. Which one did you send?';
      document.getElementById('sb-diff-use').textContent = 'Use ' + peso(reading.amount);
    }
  }
  document.getElementById('sb-diff-use').addEventListener('click', function() { if (reading) { amountEl.value = reading.amount; checkAmount(); } });
  document.getElementById('sb-diff-keep').addEventListener('click', function() { diffBox.hidden = true; });
  amountEl.addEventListener('change', checkAmount);
  function readShot(dataUrl) {
    reading = null; diffBox.hidden = true; tag('amount', false);
    say('', 'Reading your screenshot…');
    fetch('/settle-balance/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ screenshot: dataUrl }) })
      .then(function(r) { return r.ok ? r.json() : { state: 'off' }; }, function() { return { state: 'off' }; })
      .then(function(d) {
        if (dataUrl !== screenshotDataUrl) return;
        if (d.state === 'unreadable') return say('', 'We couldn\u2019t read this one (cropped or blurry). Type the amount and reference yourself, or pick a clearer screenshot.');
        if (d.state !== 'read') { readBox.hidden = true; return; }
        reading = d;
        if (d.reference_no && !touched.ref && !refEl.value) { refEl.value = d.reference_no; tag('ref', true); }
        var m = { GCash: 'GCash', Maya: 'Maya', Bank: 'Bank Transfer' }[d.app];
        if (m && !touched.method) { methodEl.value = m; tag('method', true); }
        checkAmount();
        if (d.to_us === false) return say('err', 'This went to ' + d.recipient + ', not our GCash. If that was a mistake, GCash can help you get it back. You can still send it and an admin will look.');
        if (d.status === 'failed') return say('err', 'The receipt says this transfer failed. You can still send it and an admin will look.');
        say('ok', '\u2713 Read your screenshot' + (d.source && d.app !== 'GCash' ? ' \u00b7 ' + d.source : '') + (d.sent_label ? ' \u00b7 sent ' + d.sent_label : '') + (d.to_us ? ' \u00b7 to our GCash' : ''));
      });
  }

  // Downscaled on the phone (as the app does): a full-size photo is slow to send and to read.
  fileInput.addEventListener('change', function() {
    var file = fileInput.files[0];
    if (!file) { screenshotDataUrl = ''; previewWrap.style.display = 'none'; readBox.hidden = true; reading = null; checkAmount(); return; }
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function() {
      var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight, 1)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      screenshotDataUrl = c.toDataURL('image/jpeg', 0.85);
      preview.src = screenshotDataUrl;
      previewWrap.style.display = 'flex';
      readShot(screenshotDataUrl);
    };
    img.onerror = function() { URL.revokeObjectURL(url); alert('That file isn\u2019t a picture we can read. Try the screenshot again.'); };
    img.src = url;
  });

  document.getElementById('sb-form').addEventListener('submit', function(e) {
    e.preventDefault();
    var btn = document.getElementById('sb-submit');
    var amount = document.getElementById('sb-amount').value;
    var category = categorySelect.value;
    var method = document.getElementById('sb-method').value;
    var referenceNo = document.getElementById('sb-reference').value;

    if (!amount || Number(amount) <= 0) { alert('Enter a valid amount.'); return; }
    if (!method) { alert('Select a mode of payment.'); return; }
    if (!screenshotDataUrl) { alert('Attach a screenshot of the payment.'); return; }

    btn.disabled = true; btn.textContent = 'SUBMITTING…';
    fetch('/settle-balance', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: Number(amount), category: category, target: targetIds, payment_method: method, reference_no: referenceNo, screenshot: screenshotDataUrl })
    })
    .then(function(r) { return r.json().then(function(j) { return { ok: r.ok, j: j }; }); })
    .then(function(res) {
      if (!res.ok) throw new Error(res.j.error || 'Something went wrong.');
      window.location.href = '/settle-balance?submitted=1';
    })
    .catch(function(err) {
      alert(err.message);
      btn.disabled = false; btn.textContent = 'SUBMIT PAYMENT';
    });
  });
})();
</script>`;
}
