// Payments in the app (Me → Payments, /app/admin/payments), for admins who can open Money (money
// plan phase 3, from the parked mockup https://claude.ai/artifact/9g87BHJDwjuib9GAR4CH2F):
//   To confirm  payments players sent: Confirm (it arrived) or Not received (they get a bell)
//   Owe         everyone with a balance, biggest first: Remind (email + bell, the ledger's own)
// Every button posts to the site's own /admin/ledger routes (public/app.js initAdminPapawis, the
// shared data-adm-post handler), so the site and the app can't drift apart. Changing a category,
// recording cash and voiding a confirmed entry stay on the site's ledger (linked per player).
import { esc, appAvatar, backChev } from './layout.js';

const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-PH')}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const attrJson = o => esc(JSON.stringify(o));
const postBtn = (label, url, { cls = 'adm-pill', body = null, ask = '', done = 'Done' } = {}) =>
  `<button type="button" class="${cls}" data-adm-post="${esc(url)}"${body ? ` data-adm-body="${attrJson(body)}"` : ''}${ask ? ` data-adm-ask="${esc(ask)}"` : ''} data-adm-done="${esc(done)}">${label}</button>`;
const face = f => appAvatar({ playerId: f.playerId, initials: f.ini, ring: f.color, photoUrl: f.photoUrl });

// d: { tab: 'confirm' | 'owe', toConfirm: [{ id, name, face, amount, when, what, method }],
//      owe: [{ playerId, name, face, balance, banned, remindedWhen, lastPaidWhen }] }
export function appAdminPaymentsPage(d) {
  const owedTotal = d.owe.reduce((s, r) => s + r.balance, 0);
  const tabs = [['confirm', 'To confirm', d.toConfirm.length], ['owe', 'Owe', d.owe.length]];
  const confirmRows = d.toConfirm.map(t => `<div class="cell adm-pay">
      ${face(t.face)}
      <span class="cell__t"><span class="adm-name">${esc(t.name)}</span><small class="adm-amber">${esc([`Sent ${peso(t.amount)}`, t.when, t.method, t.what].filter(Boolean).join(' · '))}</small></span>
      <span class="adm-pay__acts">
        ${postBtn('Confirm', `/admin/ledger/transaction/${t.id}/confirm`, { done: `${t.name}'s payment confirmed`, ask: `Confirm ${t.name}'s ${peso(t.amount)}? Only if it arrived.` })}
        ${postBtn('Not received', `/admin/ledger/transaction/${t.id}/void`, { cls: 'adm-pill adm-pill--quiet', done: 'Marked not received', ask: `Didn't get ${t.name}'s ${peso(t.amount)}? We'll tell them we couldn't find it.` })}
      </span>
    </div>`).join('');
  const oweRows = d.owe.map(r => `<div class="cell adm-pay">
      ${face(r.face)}
      <span class="cell__t"><span class="adm-name">${esc(r.name)}${r.banned ? ' <span class="adm-tag adm-tag--red">Banned</span>' : ''}</span><small class="adm-due">${esc([`Owes ${peso(r.balance)}`, r.lastPaidWhen ? `last paid ${r.lastPaidWhen}` : 'never paid', r.remindedWhen ? `reminded ${r.remindedWhen}` : ''].filter(Boolean).join(' · '))}</small></span>
      ${postBtn('Remind', `/admin/ledger/${encodeURIComponent(r.playerId)}/remind`, { cls: 'adm-pill adm-pill--quiet', done: `Reminder sent to ${r.name}`, ask: `Email ${r.name} a reminder about their ${peso(r.balance)}? They get a bell too.` })}
    </div>`).join('');
  return `<div class="navbar"><a class="navbar__back" href="/app/me">${backChev}Me</a><span class="navbar__title">Payments</span><span></span></div>
  <div class="group adm-stats">
    <div><span>To confirm</span><b class="num">${d.toConfirm.length}</b></div>
    <div><span>Owe</span><b class="num">${d.owe.length}</b></div>
    <div><span>Owed in all</span><b class="num">${peso(owedTotal)}</b></div>
  </div>
  <nav class="adm-tabs" aria-label="Payments">${tabs.map(([k, label, n]) => `<a class="adm-tab${k === d.tab ? ' is-on' : ''}" href="/app/admin/payments${k === 'confirm' ? '' : `?tab=${k}`}"${k === d.tab ? ' aria-current="page"' : ''}>${label}${n ? ` <span class="num">${n}</span>` : ''}</a>`).join('')}</nav>
  ${d.tab === 'confirm'
    ? `<div class="group">${confirmRows || '<div class="cell adm-empty">Nothing to confirm. Payments players send show up here.</div>'}</div>
       <p class="foot-note">Confirm only once it’s in GCash or the bank. To file it under something else, confirm it on the site’s <a class="adm-link" href="/admin/ledger" data-reload>Ledger</a>.</p>`
    : `<div class="group">${oweRows || '<div class="cell adm-empty">Nobody owes anything.</div>'}</div>
       <p class="foot-note">${plural(d.owe.length, 'player')} owe ${peso(owedTotal)}. Recording cash and removing a charge are on the site’s <a class="adm-link" href="/admin/ledger" data-reload>Ledger</a>.</p>`}
  <div style="height:12px"></div>`;
}
