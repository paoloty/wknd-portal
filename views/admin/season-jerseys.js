// /admin/season/jerseys: Season → Jerseys (jersey reconfirm, 2026-12-17; mockup "Admin Jerseys" on
// claude.ai/artifact/KVxfWmFGmGHSABhvasVtfk). Everyone on a team and where their jersey stands:
// the back name, number and top, when they were first asked and reminded, their last change and
// who made it (so the order is the latest), number clashes and who changes, and the jersey's
// price. Ask one player or everyone not in, fix one (drawer), set the deadline and shorts,
// download the order, lock it. Rows come from server.js jerseyAdminRows.
import { escHtml } from '../layout.js';
import { pageHeader, dataGrid, section, badge, button, banner, statStrip, drawer, field, toggleRow } from './ui.js';

const attr = s => escHtml(String(s ?? ''));
const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const DOT = { black: '#4a5263', blue: '#4a90e2', maroon: '#b0455a', white: '#d7dce5' };
const byLabel = by => (!by ? '' : by === 'player' ? 'by them' : by.startsWith('admin:') ? `by ${by.slice(6)}` : by.startsWith('head:') ? `by ${by.slice(5)} (head)` : '');

function statusCell(r) {
  if (r.clash === 'change') return badge(`Must change #${r.number || r.held}`, 'red');
  if (r.clash === 'keep') return badge(`Keeps #${r.number || r.held}`, 'gray');
  if (r.confirmed) return badge('Confirmed', 'green');
  if (!r.asked) return badge('Not asked', 'gray');
  return badge('Not confirmed', 'amber');
}

// The numbers each team has: confirmed, held (a returning player's, not confirmed yet), clashes,
// and a dashed "?" for each player with neither.
function numbersPanel(rows) {
  const teams = [...new Set(rows.map(r => r.team))];
  return `<div class="ajs-teams">${teams.map(t => {
    const list = rows.filter(r => r.team === t);
    const nums = {};
    for (const r of list) { const n = r.number || r.held; if (n) (nums[n] ||= []).push(r); }
    const chips = Object.keys(nums).sort((a, b) => Number(a) - Number(b) || a.length - b.length).map(n => {
      const rs = nums[n], clash = rs.length > 1, held = rs.every(r => !r.number);
      return `<span class="ajs-num${clash ? ' is-clash' : held ? ' is-held' : ''}" title="${attr(rs.map(r => r.name).join(', '))}${held ? ' (held, not confirmed)' : ''}">${escHtml(n)}${clash ? `<small>×${rs.length}</small>` : ''}</span>`;
    }).join('');
    const missing = list.filter(r => !r.number && !r.held).length;
    const key = list[0]?.teamKey;
    return `<div class="ajs-team"><div class="ajs-team__head"><span class="amny-dot" style="background:${DOT[key] || 'var(--text-muted)'}" aria-hidden="true"></span><b>${escHtml(t)}</b><span class="aui-muted">${list.filter(r => r.confirmed).length} of ${list.length} confirmed</span></div>
      <div class="ajs-nums">${chips}${Array.from({ length: missing }, () => '<span class="ajs-num is-missing" title="No number yet">?</span>').join('')}</div></div>`;
  }).join('')}</div>
  <p class="ajs-legend aui-muted"><span class="ajs-num">7</span> confirmed <span class="ajs-num is-held">23</span> held from last season, not confirmed <span class="ajs-num is-clash">5<small>×2</small></span> clash <span class="ajs-num is-missing">?</span> no number yet</p>`;
}

function editDrawer(r, sizes, cutChoice) {
  return drawer({
    id: `jedit-${r.signupId}`, eyebrow: `${r.team} · ${r.kind}`, title: r.name,
    bodyHtml: `<form id="jform-${attr(r.signupId)}" data-json-action="/admin/season-signups/${attr(r.signupId)}/jersey-details" data-done="Saved.">
      <div class="aui-fields">
        ${field({ label: 'Back name', name: 'jersey_name', id: `jn-${r.signupId}`, value: r.backName, attrs: 'maxlength="12" autocapitalize="characters"' })}
        ${field({ label: 'Number', name: 'jersey_number', id: `jnum-${r.signupId}`, value: r.number || r.held, attrs: 'inputmode="numeric" maxlength="2"', help: r.held && !r.number ? `Held from last season: #${r.held}` : '' })}
        ${field({ label: 'Top size', name: 'jersey_top', id: `jt-${r.signupId}`, type: 'select', value: r.top, options: [['', 'Pick a size'], ...sizes.map(s => [s, s])] })}
        ${cutChoice ? field({ label: 'Cut', name: 'jersey_cut', id: `jc-${r.signupId}`, type: 'select', value: r.cut, options: [['', 'Regular'], ['nba', 'NBA']] }) : '<input type="hidden" name="jersey_cut" value="nba">'}
      </div>
      <p class="aui-muted ajs-note">Saving marks their jersey confirmed, as changed by you. A size${cutChoice ? ' or cut' : ''} change after confirmation moves their jersey charge and first payment.</p>
    </form>`,
    footerHtml: `<button type="submit" form="jform-${attr(r.signupId)}" class="aui-btn aui-btn--primary">Save</button>`,
  });
}

export function adminJerseysBody({ season, rows, query, deadline, locked, shortsOn, cutChoice = false, published, sizes, fmt, day }) {
  const total = rows.length, confirmed = rows.filter(r => r.confirmed).length;
  const notIn = rows.filter(r => !r.confirmed), clashes = rows.filter(r => r.clash === 'change');
  const unpaid = rows.filter(r => r.paid === false).length;
  const deadlineLabel = deadline ? new Date(`${deadline}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';

  const actions = [
    !locked && notIn.length ? button(`Ask the ${notIn.length} not in`, { kind: 'primary', attrs: `data-post-json="/admin/season/jerseys/ask-all" data-confirm data-confirm-title="Ask ${attr(plural(notIn.length, 'player'))}?" data-confirm-body="Each gets a bell and an email${deadlineLabel ? ` with the ${attr(deadlineLabel)} deadline` : ''}. Players asked before get it as a reminder." data-done="Asked."` }) : '',
    button('Download order (CSV)', { href: '/admin/season/teams/export-jerseys' }),
    locked
      ? button('Unlock', { attrs: `data-post-json="/admin/season/jerseys/lock" data-body='{"on":false}' data-confirm data-confirm-title="Unlock jerseys?" data-confirm-body="Players can change their jerseys again until you lock it." data-done="Unlocked."` })
      : button('Lock and send order', { attrs: `data-post-json="/admin/season/jerseys/lock" data-body='{"on":true}'${clashes.length ? ' disabled title="Sort out the number clashes first"' : ''} data-confirm data-confirm-title="Lock the jersey order?" data-confirm-body="${attr(notIn.length ? `${plural(notIn.length, 'player')} haven’t confirmed yet. ` : '')}After locking, players can’t change anything. Download the CSV for the printer once it’s locked." data-done="Locked."` }),
  ].filter(Boolean).join('');

  const notes = [
    !published ? banner('warn', 'Rosters aren’t published yet. Players see their team and teammates’ numbers once they are (Team builder → Published to players).') : '',
    locked ? banner('ok', 'Locked: the order is in, and players can’t change their jerseys. The CSV is final.') : '',
    clashes.length ? banner('error', `${plural(clashes.length, 'number clash', 'number clashes')}: ${clashes.map(r => `${r.name} (${r.team}, #${r.number || r.held})`).join(', ')} must pick another number. Ask them again, or fix it with Edit.`) : '',
  ].join('');

  const stats = statStrip([
    { label: 'Confirmed', value: String(confirmed), of: ` of ${total}` },
    { label: 'Not confirmed', value: String(notIn.length), of: deadlineLabel ? ` · due ${deadlineLabel}` : '' },
    { label: 'Clashes', value: String(clashes.length) },
    { label: 'First payment unpaid', value: String(unpaid) },
  ]);

  const settings = `<form class="ajs-settings" id="jsettings" data-json-action="/admin/season/jerseys/settings" data-done="Saved.">
    ${field({ label: 'Deadline', name: 'deadline', type: 'date', value: deadline, help: 'Shown to players. The app asks before anything else in the last 2 days.' })}
    <button type="submit" class="aui-btn aui-btn--secondary">Save deadline</button>
  </form>
  ${toggleRow({ label: 'Shorts', help: shortsOn ? 'On: players pick shorts and they’re charged.' : 'Off until Talpulano sends the shorts design. Not asked for, not charged; sizes from the sign-up stay on file.', name: 'jersey_shorts_on', on: shortsOn, post: '/admin/season/jerseys/settings', reload: true })}
  ${toggleRow({ label: 'Regular / NBA cut choice', help: cutChoice ? 'On: players pick regular or NBA cut.' : 'Off: every top is NBA cut. Players don’t see the choice.', name: 'jersey_cut_choice_on', on: cutChoice, post: '/admin/season/jerseys/settings', reload: true })}`;

  const views = [
    { key: 'all', label: 'Everyone', test: () => true },
    { key: 'not', label: 'Not confirmed', test: r => !r.confirmed },
    { key: 'clash', label: 'Clashes', test: r => !!r.clash },
    { key: 'done', label: 'Confirmed', test: r => r.confirmed && !r.clash },
    { key: 'unpaid', label: 'First payment unpaid', test: r => r.paid === false },
  ];
  const grid = dataGrid({
    id: 'jerseys', baseUrl: '/admin/season/jerseys', query, views, rows, noun: ['player', 'players'], perPage: 100, minimal: true,
    search: { placeholder: 'Search a name', text: r => `${r.name} ${r.backName} ${r.number}` },
    groupBy: r => r.team, rowKey: r => r.signupId,
    columns: [
      { key: 'name', label: 'Player', primary: true, cell: r => `<span class="ajs-who"><b>${escHtml(r.name)}</b><small>${escHtml(r.kind)}</small></span>` },
      { key: 'back', label: 'Back', bare: true, cell: r => (r.number || r.backName ? `<span class="ajs-back"><b>${escHtml(r.number ? `#${r.number}` : '')}</b> ${escHtml(r.backName)}</span>` : r.held ? `<span class="aui-muted">Holds #${escHtml(r.held)}</span>` : '<span class="aui-muted">—</span>') },
      { key: 'top', label: 'Top', nowrap: true, cell: r => (r.top ? `${escHtml(r.top)} · ${r.cut === 'nba' ? 'NBA' : 'Regular'}` : '<span class="aui-muted">—</span>') },
      { key: 'status', label: 'Status', bare: true, cell: statusCell },
      { key: 'asked', label: 'Asked', phone: false, nowrap: true, sort: r => r.firstAsked || 0, cell: r => (r.firstAsked ? `${escHtml(day(r.firstAsked))}${r.reminders ? `<small class="ajs-sub">${plural(r.reminders, 'reminder')}, last ${escHtml(day(r.asked))}</small>` : ''}` : '<span class="aui-muted">Not yet</span>') },
      { key: 'changed', label: 'Last change', phone: false, nowrap: true, sort: r => r.updatedAt || 0, cell: r => (r.updatedAt ? `${escHtml(fmt(r.updatedAt))}<small class="ajs-sub">${escHtml(byLabel(r.updatedBy))}</small>` : '<span class="aui-muted">—</span>') },
      { key: 'jersey', label: 'Jersey', num: true, phone: false, cell: r => (r.price ? `${peso(r.price)}<small class="ajs-sub">${r.paid === true ? 'paid' : r.paid === false ? `due ${escHtml(r.due)}` : 'not charged yet'}</small>` : '<span class="aui-muted">—</span>') },
    ],
    rowMenu: r => [
      { label: 'Edit jersey', href: `#jedit-${r.signupId}` },
      locked ? null : { label: r.firstAsked ? 'Ask again' : 'Ask', post: `/admin/season-signups/${r.signupId}/request-jersey`, done: `Asked ${r.name}.` },
      { label: 'Open sign-up', href: `/admin/season/signups/${r.signupId}` },
    ],
    empty: { title: 'Nobody on a team yet', sub: 'Build the teams first (Team builder).' },
  });

  return `${pageHeader({ eyebrow: `Season ${escHtml(season)}`, title: 'Jerseys', sub: 'Numbers, back names and sizes for the order', actionsHtml: actions })}
  ${notes}
  ${stats}
  ${section({ title: 'Deadline and shorts', bodyHtml: settings })}
  ${section({ title: 'Numbers by team', bodyHtml: numbersPanel(rows) })}
  ${section({ title: 'Players', bodyHtml: grid })}
  ${rows.map(r => editDrawer(r, sizes, cutChoice)).join('')}
  <script>document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="#jedit-"]');if(!a)return;e.preventDefault();var d=document.getElementById(a.getAttribute('href').slice(1));if(d){d.hidden=false;var f=d.querySelector('input');if(f)f.focus();}});</script>`;
}
