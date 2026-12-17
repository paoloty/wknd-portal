// The jersey form's live parts (views/jersey-form.js), on the site's /jersey-request and the app's
// /app/jersey: the name and number drawn on the jersey back as they're typed (sizes as in
// views/jersey-back.js), a teammate's number caught before sending, the price as the size or cut
// changes (and, once charged, what that does to the first payment), and the button saying what's
// still missing. The server checks everything again (server.js saveJerseyRequest).
(function () {
  var MAX = 12;
  var BIG = ['2XL', '3XL', '4XL', '5XL'];
  var peso = function (n) { return '₱' + Math.round(Number(n) || 0).toLocaleString('en-US'); };
  function nameSize(name) {
    var ems = 0;
    for (var i = 0; i < name.length; i++) { var ch = name[i]; ems += 'MW'.indexOf(ch) >= 0 ? 0.86 : 'IJ1 .-\''.indexOf(ch) >= 0 ? 0.32 : 0.64; }
    return Math.max(9, Math.min(29, Math.floor(1080 / Math.max(1, ems)) / 10));
  }
  function numSize(n) { return n.length <= 2 ? 100 : Math.floor(222 / n.length); }
  function norm(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!/^\d{1,2}$/.test(s)) return '';
    return s === '00' ? '00' : String(Number(s));
  }
  function cleanName(v) { return v.toUpperCase().replace(/[^A-ZÑ .'-]/g, '').replace(/\s+/g, ' ').replace(/^ /, '').slice(0, MAX); }

  function bind(form) {
    if (!form || form._jf) return;
    form._jf = true;
    var q = function (s) { return form.querySelector(s); };
    var nameIn = q('[data-jf-name]'), numIn = q('[data-jf-num]'), go = q('[data-jf-go]'), clashEl = q('[data-jf-clash]');
    var svg = q('[data-jb]'), keep = q('[data-jf-keep]'), priceEl = q('[data-jf-price]'), lineEl = q('[data-jf-line]'), diffEl = q('[data-jf-diff]'), sizeOk = q('[data-jf-sizeok]');
    var saveWord = form.getAttribute('data-editing') === '1' ? 'Save #' : 'Confirm #';
    var noCut = !!q('input[type="hidden"][name="jersey_cut"]');
    var taken = []; try { taken = JSON.parse(form.getAttribute('data-taken') || '[]'); } catch (e) {}
    var n = function (a) { return Number(form.getAttribute(a)) || 0; };
    var checkedVal = function (name) { var i = form.querySelector('input[name="' + name + '"]:checked') || form.querySelector('input[type="hidden"][name="' + name + '"]'); return i ? i.value : ''; };
    var clashWith = function (num) { for (var i = 0; i < taken.length; i++) if (norm(taken[i].number) === num) return taken[i]; return null; };

    function draw() {
      var name = nameIn.value.trim(), raw = numIn.value.trim(), num = norm(raw) || raw;
      if (!svg) return;
      var shownName = name || 'YOUR NAME', shownNum = num || '?';
      var t = svg.querySelector('[data-jb-name]');
      if (t) { t.textContent = shownName; t.setAttribute('font-size', nameSize(shownName)); }
      var g = svg.querySelector('[data-jb-numg]');
      if (g) { g.setAttribute('font-size', numSize(shownNum)); g.setAttribute('opacity', num ? 1 : 0.35); }
      svg.querySelectorAll('[data-jb-num]').forEach(function (x) { x.textContent = shownNum; });
      svg.setAttribute('aria-label', 'Back of your jersey: ' + shownName + ', number ' + shownNum);
    }
    function update() {
      var name = nameIn.value.trim(), raw = numIn.value.trim(), num = norm(raw);
      var clash = num ? clashWith(num) : null;
      if (clashEl) {
        var msg = raw && !num ? 'A number from 0 to 99.' : clash ? '#' + num + ' is ' + clash.name + '’s. Pick another number.' : '';
        clashEl.textContent = msg; clashEl.hidden = !msg;
        numIn.setAttribute('aria-invalid', msg ? 'true' : 'false');
      }
      if (keep) keep.hidden = !!raw;
      var top = checkedVal('jersey_top'), cut = checkedVal('jersey_cut');
      var i = BIG.indexOf(top), price = top ? n('data-top') + (i < 0 ? 0 : (i + 1) * n('data-step')) + (cut === 'nba' ? n('data-cut') : 0) : 0;
      if (priceEl) priceEl.textContent = top ? peso(price) : '₱—';
      if (lineEl) lineEl.textContent = top ? 'Jersey · ' + top : 'Jersey';
      if (sizeOk) sizeOk.textContent = !top ? (noCut ? 'This is my top size' : 'This is my size') : noCut ? top + ' is my top size' : top + ', ' + (cut === 'nba' ? 'NBA' : 'regular') + ' cut, is my size';
      var charged = n('data-charged'), first = n('data-first');
      if (diffEl) {
        var d = charged && top ? price - charged : 0;
        diffEl.hidden = !d;
        if (d) diffEl.textContent = (d > 0 ? 'This adds ' + peso(d) : 'This takes ' + peso(-d) + ' off') + (first ? '. Your first payment goes from ' + peso(first) + ' to ' + peso(first + d) + '.' : '.');
      }
      var ok = form.querySelector('input[name="size_ok"]');
      var label = !num ? (raw ? 'Fix the number' : 'Pick a number') : clash ? 'Pick another number' : !name ? 'Add the name' : !top ? 'Pick your size' : ok && !ok.checked ? 'Tick that ' + top + ' is your size' : saveWord + num + ' ' + name;
      if (go) go.textContent = label;
      draw();
    }
    nameIn.addEventListener('input', function () {
      var at = nameIn.selectionStart, before = nameIn.value, v = cleanName(before);
      if (v !== before) { nameIn.value = v; try { nameIn.setSelectionRange(Math.min(at, v.length), Math.min(at, v.length)); } catch (e) {} }
      update();
    });
    numIn.addEventListener('input', function () { var v = numIn.value.replace(/\D/g, '').slice(0, 2); if (v !== numIn.value) numIn.value = v; update(); });
    if (keep) keep.addEventListener('click', function () { numIn.value = keep.getAttribute('data-jf-keep'); update(); numIn.focus(); });
    // A size change unticks "is my size": the tick is for the size on screen.
    form.addEventListener('change', function (e) {
      var nm = e.target.name || '';
      if (nm === 'jersey_top' || nm === 'jersey_cut') { var ok = form.querySelector('input[name="size_ok"]'); if (ok && e.isTrusted) ok.checked = false; }
      update();
    });
    // Stop a send that the server would only send back (a clash, a missing piece), and say why.
    form.addEventListener('submit', function (e) {
      var num = norm(numIn.value), ok = form.querySelector('input[name="size_ok"]');
      var bad = !num ? numIn : clashWith(num) ? numIn : !nameIn.value.trim() ? nameIn : !checkedVal('jersey_top') ? form.querySelector('input[name="jersey_top"]') : ok && !ok.checked ? ok : null;
      if (bad) { e.preventDefault(); e.stopImmediatePropagation(); update(); bad.focus(); }
    }, true);
    update();
  }
  // The shorts form (views/shorts-form.js, 2026-12-18): the drawing's pockets and number follow
  // the switches, the price follows the size (and, once charged, says what changes), the button
  // says what's missing. "No shorts for me" sends without the checks; removing paid-for shorts asks
  // first. The server checks everything again (server.js saveShortsRequest).
  function bindShorts(form) {
    if (!form || form._sf) return;
    form._sf = true;
    var q = function (s) { return form.querySelector(s); };
    var n = function (a) { return Number(form.getAttribute(a)) || 0; };
    var svg = q('[data-sa]'), go = q('[data-sf-go]'), none = q('[data-sf-none]');
    var pk = q('[data-sf-pockets]'), num = q('[data-sf-number]'), ok = form.querySelector('input[name="size_ok"]');
    var priceEl = q('[data-sf-price]'), lineEl = q('[data-sf-line]'), diffEl = q('[data-sf-diff]'), okText = q('[data-sf-sizeok]');
    var editing = form.getAttribute('data-editing') === '1';
    var size = function () { var i = form.querySelector('input[name="shorts_size"]:checked'); return i ? i.value : ''; };
    var pkRow = q('[data-sf-pk-row]'), numRow = q('[data-sf-num-row]'), baseEl = q('[data-sf-base]');
    var priceOf = function (s) { if (!s) return 0; var i = BIG.indexOf(s); return n('data-base') + (i < 0 ? 0 : (i + 1) * n('data-step')) + (pk && pk.checked ? n('data-pk') : 0); };
    function update() {
      var s = size(), price = priceOf(s);
      if (svg) {
        var g = svg.querySelector('[data-sa-pockets]'), t = svg.querySelector('[data-sa-num]');
        if (g) { if (pk && pk.checked) g.removeAttribute('display'); else g.setAttribute('display', 'none'); }
        if (t) { if (num && num.checked && t.textContent) t.removeAttribute('display'); else t.setAttribute('display', 'none'); }
      }
      if (priceEl) priceEl.textContent = s ? peso(price) : '₱—';
      if (baseEl) baseEl.textContent = s ? peso(price - (pk && pk.checked ? n('data-pk') : 0)) : '₱—';
      if (pkRow) pkRow.hidden = !(pk && pk.checked);
      if (numRow) numRow.hidden = !(num && num.checked);
      if (lineEl) lineEl.textContent = s ? 'Shorts · ' + s : 'Shorts';
      if (okText) okText.textContent = s ? s + ' is my shorts size' : 'This is my shorts size';
      var charged = n('data-charged'), d = charged && s ? price - charged : 0;
      if (diffEl) { diffEl.hidden = !d; if (d) diffEl.textContent = d > 0 ? 'This adds ' + peso(d) + ' to your balance.' : 'This takes ' + peso(-d) + ' off your balance.'; }
      if (go) go.textContent = !s ? 'Pick your size' : ok && !ok.checked ? 'Tick that ' + s + ' is your size' : (editing ? 'Save shorts · ' : 'Add shorts · ') + peso(price);
    }
    form.addEventListener('change', function (e) {
      if (e.target.name === 'shorts_size' && ok && e.isTrusted) ok.checked = false;
      update();
    });
    form.addEventListener('submit', function (e) {
      var by = e.submitter;
      if (by && by === none) {
        var ask = none.getAttribute('data-ask');
        if (ask && !window.confirm(ask)) { e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      var bad = !size() ? form.querySelector('input[name="shorts_size"]') : ok && !ok.checked ? ok : null;
      if (bad) { e.preventDefault(); e.stopImmediatePropagation(); update(); bad.focus(); }
    }, true);
    update();
  }
  window.wkndJerseyInit = function () { document.querySelectorAll('form[data-jf]:not([data-sf])').forEach(bind); document.querySelectorAll('form[data-sf]').forEach(bindShorts); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', window.wkndJerseyInit);
  else window.wkndJerseyInit();
})();
