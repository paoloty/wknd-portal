import { escHtml, pageHeader } from './layout.js';

function parsePositions(raw) {
  try { return JSON.parse(raw || '[]'); } catch { return []; }
}

function initials(name) {
  return escHtml((name || '?').charAt(0).toUpperCase());
}

function sizeChip(top, shorts) {
  if (!top && !shorts) return `<span class="mt-chip mt-chip--muted">Size: —</span>`;
  const parts = [top ? `Top ${escHtml(top)}` : '', shorts ? `Shorts ${escHtml(shorts)}` : ''].filter(Boolean);
  return `<span class="mt-chip">${parts.join(' · ')}</span>`;
}

function numberChip(number) {
  return `<span class="mt-chip mt-chip--num">#${escHtml(String(number))}</span>`;
}

function rosterRow(p, teamColor, viewerIsHead) {
  const positions = parsePositions(p.positions);
  const avatar = p.pictureUrl
    ? `<img src="${escHtml(p.pictureUrl)}" alt="">`
    : initials(p.name);

  let numberSlot;
  if (p.number) {
    numberSlot = numberChip(p.number);
  } else if (viewerIsHead) {
    numberSlot = `
      <form class="mt-num-form" data-signup-id="${escHtml(p.signupId)}">
        <input type="text" inputmode="numeric" maxlength="2" placeholder="##" class="mt-num-input" aria-label="Jersey number for ${escHtml(p.name)}">
        <button type="submit" class="mt-num-save">Save</button>
        <span class="mt-num-error"></span>
      </form>`;
  } else {
    numberSlot = `<span class="mt-chip mt-chip--muted">Number pending</span>`;
  }

  return `
  <div class="mt-row">
    <div class="mt-avatar" style="border-color:${escHtml(teamColor || '#1e293b')}">${avatar}</div>
    <div class="mt-row__info">
      <div class="mt-row__name">
        ${escHtml(p.name)}
        ${p.isNew    ? `<span class="mt-badge mt-badge--new">NEW</span>` : ''}
        ${p.isTraded ? `<span class="mt-badge mt-badge--traded">TRADED</span>` : ''}
        ${p.isHead   ? `<span class="mt-badge mt-badge--head">TEAM HEAD</span>` : ''}
        ${p.isReserve ? `<span class="mt-badge mt-badge--res">RESERVE</span>` : ''}
      </div>
      ${positions.length ? `<div class="mt-row__pos">${positions.map(escHtml).join(' · ')}</div>` : ''}
    </div>
    <div class="mt-row__meta">
      ${sizeChip(p.jerseyTop, p.jerseyShorts)}
      ${numberSlot}
    </div>
  </div>`;
}

// Can you play? on the site (the app's My Team and Who's playing have the same: server.js
// availabilityFor, one per game). play: [availabilityFor(...)] for the viewer's team's next games.
const AV_REASONS = ['Injured', 'Work', 'Travel', 'Family', 'Other'];
const AV_LABEL = { in: 'In', maybe: 'Maybe', out: 'Out' };
const tc = s => escHtml(String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()));
function availGame(v) {
  const names = (rows, withNote) => rows.map(p => `<li>${escHtml(p.name)}${p.isMe ? ' (you)' : ''}${p.isReserve && !withNote ? ' (reserve)' : ''}${withNote && p.note ? ` <span class="av-note">${escHtml(p.note)}</span>` : ''}</li>`).join('');
  const grp = (k, label, withNote) => v.groups[k].length ? `<div class="av-grp"><b class="av-grp__h av-grp__h--${k}">${label} · ${v.groups[k].length}</b><ul>${names(v.groups[k], withNote)}</ul></div>` : '';
  const id = escHtml(v.gameId);
  return `<div class="card av-game" id="play-${id}" data-av-game="${id}">
    <div class="av-game__top">
      <div><div class="av-game__vs"><span class="av-dot" style="background:${escHtml(v.teamColor)}"></span>${tc(v.team)} <span class="av-vs">vs</span> <span class="av-dot" style="background:${escHtml(v.oppColor)}"></span>${tc(v.opp)}</div>
      <div class="av-game__when">${escHtml(v.when)}</div></div>
      <div class="av-seg" role="radiogroup" aria-label="Can you play?">${['in', 'maybe', 'out'].map(k => `<button type="button" class="av-seg__b${v.mine === k ? ' is-on' : ''}" role="radio" aria-checked="${v.mine === k}" data-av-answer="${k}">${AV_LABEL[k]}</button>`).join('')}</div>
    </div>
    <form class="av-outform" data-av-outform${v.mine === 'out' ? '' : ' hidden'}>
      <select class="av-in" name="reason" aria-label="Reason"><option value="">Reason (optional)</option>${AV_REASONS.map(r => `<option${v.myReason === r ? ' selected' : ''}>${r}</option>`).join('')}</select>
      <input class="av-in" name="note" maxlength="80" placeholder="Note for your team (optional)" value="${escHtml(v.myNote)}">
      <button type="submit" class="av-save">Save</button>
    </form>
    <p class="av-msg" data-av-msg>${v.mine ? '' : 'Answer early so your team head can plan.'}</p>
    <details class="av-who"><summary>Who’s playing: ${escHtml(v.summary)}</summary>
      <div class="av-grps">${grp('in', 'In')}${grp('maybe', 'Maybe')}${grp('out', 'Out', true)}${grp('none', 'No answer')}</div>
      ${v.isHead && v.counts.none ? (v.nudge.can ? `<button type="button" class="av-save" data-av-nudge>Nudge ${v.counts.none}</button> <span class="av-small">Sends a bell and a push to everyone who hasn’t answered. Once a day.</span>` : '<span class="av-small">Nudged. You can nudge again tomorrow.</span>') : ''}
    </details>
  </div>`;
}
function availSection(play) {
  if (!play || !play.length) return '';
  return `<h2 class="av-h">Can you play?</h2><p class="mt-intro">Only your team sees the answers. Change yours any time before tip-off.</p>
  ${play.map(availGame).join('')}
<style>
.av-h { font-size: 15px; font-weight: 700; margin: 0 0 4px; }
.av-game { padding: 16px 20px; margin-bottom: 12px; }
.av-game__top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.av-game__vs { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 14px; }
.av-vs { color: var(--text-muted); font-weight: 400; }
.av-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
.av-game__when { font-size: 12px; color: var(--text-muted); margin-top: 4px; }
.av-seg { display: flex; padding: 2px; border-radius: 10px; background: var(--surface-2); }
.av-seg__b { display: flex; align-items: center; justify-content: center; min-width: 72px; height: 36px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: var(--text-muted); font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer; }
.av-seg__b.is-on { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,.3); }
.av-outform { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.av-outform[hidden] { display: none; }
.av-outform .av-in:last-of-type { flex: 1; min-width: 180px; }
.av-save { height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: var(--amber); color: #1a1206; font-family: inherit; font-size: 13px; font-weight: 700; line-height: 1; cursor: pointer; }
.av-save:disabled { opacity: .5; cursor: default; }
.av-msg { margin: 8px 0 0; font-size: 12px; color: var(--text-muted); min-height: 0; }
.av-msg:empty { display: none; }
.av-msg.is-err { color: #f87171; }
.av-who { margin-top: 12px; font-size: 13px; }
.av-who summary { cursor: pointer; color: var(--text-muted); }
.av-grps { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 12px 0; }
.av-grp ul { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.av-grp__h { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--text-muted); }
.av-grp__h--in { color: #34d399; } .av-grp__h--maybe { color: var(--amber); } .av-grp__h--out { color: #f87171; }
.av-note, .av-small { color: var(--text-muted); font-size: 12px; }
</style>
<script>
(function () {
  function post(card, path, body) {
    return fetch('/my-team/availability/' + encodeURIComponent(card.dataset.avGame) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok || j.error) throw new Error(j.error || 'That didn’t go through.'); return j; }); });
  }
  function fail(card, e) { var m = card.querySelector('[data-av-msg]'); m.textContent = e.message; m.classList.add('is-err'); }
  document.querySelectorAll('[data-av-game]').forEach(function (card) {
    var form = card.querySelector('[data-av-outform]');
    card.querySelectorAll('[data-av-answer]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.dataset.avAnswer;
        if (a === 'out') { form.hidden = false; form.querySelector('select').focus(); return; }
        post(card, '', { answer: a }).then(function () { location.reload(); }, function (e) { fail(card, e); });
      });
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      post(card, '', { answer: 'out', reason: form.reason.value, note: form.note.value }).then(function () { location.reload(); }, function (err) { fail(card, err); });
    });
    var n = card.querySelector('[data-av-nudge]');
    if (n) n.addEventListener('click', function () {
      if (!confirm('Send everyone who hasn’t answered a bell and a push?')) return;
      n.disabled = true;
      post(card, '/nudge').then(function () { location.reload(); }, function (e) { n.disabled = false; fail(card, e); });
    });
  });
})();
</script>`;
}

export function myTeamPage({ notPublished = false, notAssigned = false, team = null, roster = [], season = '', viewerIsHead = false, play = [] } = {}) {
  const header = pageHeader({ title: 'My Team', description: 'Your roster for the current season.' });
  const avail = availSection(play);

  if (notPublished) {
    return `<div class="page-content">
      ${header}
      ${avail}
      <div class="card" style="padding:32px;text-align:center;color:var(--text-muted)">
        Team assignments for next season haven't been published yet — check back soon.
      </div>
    </div>`;
  }
  if (notAssigned) {
    return `<div class="page-content">
      ${header}
      ${avail}
      <div class="card" style="padding:32px;text-align:center;color:var(--text-muted)">
        You're not on a team roster for Season ${escHtml(String(season))} yet.
      </div>
    </div>`;
  }

  const rows = roster.map(p => rosterRow(p, team?.color, viewerIsHead)).join('');

  return `<div class="page-content">
    ${pageHeader({ title: 'My Team', description: `Season ${escHtml(String(season))} roster${team?.name ? ` — ${escHtml(team.name)}` : ''}.` })}
    ${avail}
    ${viewerIsHead ? `<p class="mt-intro">As team head, you can fill in jersey numbers for new players, and for traded players whose old number is already taken, below.</p>` : ''}
    <div class="card mt-card">
      <div class="mt-roster">${rows}</div>
    </div>
  </div>

<style>
.mt-intro { font-size: 12.5px; color: var(--text-muted); margin: 0 0 20px; line-height: 1.5; max-width: 620px; }
.mt-card { padding: 8px 20px; }
.mt-roster { display: flex; flex-direction: column; }
.mt-row { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--border); flex-wrap: wrap; }
.mt-row:first-child { border-top: none; }
.mt-avatar { width: 34px; height: 34px; border-radius: 50%; border: 2px solid var(--border); flex-shrink: 0; position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; color: rgba(255,255,255,.7); background: var(--bg); }
.mt-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
.mt-row__info { flex: 1; min-width: 160px; display: flex; flex-direction: column; gap: 2px; }
.mt-row__name { font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mt-row__pos { font-size: 10.5px; color: var(--text-muted); font-weight: 600; letter-spacing: .03em; }
.mt-row__meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
.mt-badge { font-size: 8.5px; font-weight: 800; letter-spacing: .06em; padding: 1px 5px; border-radius: 3px; line-height: 1.5; }
.mt-badge--new { background: #22c55e18; color: #22c55e; border: 1px solid #22c55e33; }
.mt-badge--traded { background: #3b82f618; color: #3b82f6; border: 1px solid #3b82f633; }
.mt-badge--head { background: #f5933218; color: var(--amber); border: 1px solid #f5933233; }
.mt-badge--res { background: var(--surface-2); color: var(--text-muted); border: 1px solid var(--border); }
.mt-chip { font-size: 11px; font-weight: 600; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 3px 10px; white-space: nowrap; }
.mt-chip--num { font-family: 'Saira Condensed', sans-serif; font-weight: 700; }
.mt-chip--muted { color: var(--text-muted); font-weight: 500; }
.mt-num-form { display: flex; align-items: center; gap: 6px; position: relative; }
.mt-num-input { width: 44px; } /* look: "Form controls" in styles.css */
.mt-num-save { height: 26px; padding: 0 10px; font-size: 11px; font-weight: 700; background: var(--amber); color: #1a1206; border: none; border-radius: 6px; cursor: pointer; }
.mt-num-save:disabled { opacity: .5; cursor: default; }
.mt-num-error { font-size: 10.5px; color: #f87171; position: absolute; top: 28px; left: 0; white-space: nowrap; }
@media (max-width: 560px) {
  .mt-avatar { width: 30px; height: 30px; }
  .mt-row__meta { margin-left: 0; }
}
</style>

<script>
document.querySelectorAll('.mt-num-form').forEach(function(form) {
  form.addEventListener('submit', async function(e) {
    e.preventDefault();
    var input   = form.querySelector('.mt-num-input');
    var saveBtn = form.querySelector('.mt-num-save');
    var errEl   = form.querySelector('.mt-num-error');
    var number  = input.value.trim();
    errEl.textContent = '';
    if (!/^\\d{1,2}$/.test(number)) { errEl.textContent = 'Enter 0–99.'; return; }
    input.disabled = true; saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
    try {
      var r = await fetch('/my-team/number', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signupId: form.dataset.signupId, number: number }),
      });
      var d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not save.');
      var chip = document.createElement('span');
      chip.className = 'mt-chip mt-chip--num';
      chip.textContent = '#' + d.number;
      form.replaceWith(chip);
    } catch (err) {
      errEl.textContent = err.message;
      input.disabled = false; saveBtn.disabled = false; saveBtn.textContent = 'Save';
    }
  });
});
</script>`;
}
