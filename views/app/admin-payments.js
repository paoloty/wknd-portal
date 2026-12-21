// Payments in the app (Me → Payments, /app/admin/payments), for admins who can open Money (money
// plan phase 3, from the parked mockup https://claude.ai/artifact/9g87BHJDwjuib9GAR4CH2F; the
// Receipt / Warned / filters / Remind all additions from https://claude.ai/artifact/4ajEfhoExv193kg7AJQZJb):
//   To confirm  payments players sent: Receipt (the screenshot they sent, in a sheet), Not
//               received (they get a bell) or Confirm (it arrived)
//   Owe         everyone with a balance, biggest first, filtered by what they owe for (runs,
//               season fee, fines, other): Remind one (email + bell, the ledger's own), or
//               Remind all shown, which skips anyone reminded in the last 3 days
// Every button posts to the site's own /admin/ledger routes (public/app.js initAdminPapawis, the
// shared data-adm-post handler), so the site and the app can't drift apart. Changing a category,
// recording cash and voiding a confirmed entry stay on the site's ledger (linked per player).
import { esc, appAvatar, backChev } from './layout.js';

const peso = n => `₱${Math.round(Number(n) || 0).toLocaleString('en-PH')}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const attrJson = o => esc(JSON.stringify(o));
const postBtn = (label, url, { cls = 'adm-pill', body = null, ask = '', done = 'Done' } = {}) =>
  `<button type="button" class="${cls}" data-adm-post="${esc(url)}"${body ? ` data-adm-body="${attrJson(body)}"` : ''}${ask ? ` data-adm-ask="${esc(ask)}"` : ''} data-adm-done="${esc(done)}">${label}</button>`;
// Confirm, and fixing the amount first (2026-12-21): when the screenshot shows another amount, a
// Confirm button for each; Other amount asks what arrived (public/app.js data-adm-amount).
function confirmBtns(t) {
  const url = `/admin/ledger/transaction/${t.id}/confirm`;
  const done = `${t.name}'s payment confirmed`;
  const shot = t.rcpt?.flags?.some(f => f.key === 'amount') && t.rcpt.reading?.amount ? Number(t.rcpt.reading.amount) : null;
  const other = `<button type="button" class="adm-pill adm-pill--quiet" data-adm-post="${esc(url)}" data-adm-amount="${esc(`How much of ${t.name}'s ${peso(t.amount)} arrived? (₱)`)}" data-adm-done="${esc(done)}">Other amount</button>`;
  if (!shot) return `${other}${postBtn('Confirm', url, { cls: 'adm-pill adm-pay__ok', done, ask: `Confirm ${t.name}'s ${peso(t.amount)}? Only if it arrived.` })}`;
  return `${other}${postBtn(`Confirm ${peso(t.amount)}`, url, { cls: 'adm-pill adm-pill--quiet', done, ask: `Confirm ${t.name}'s ${peso(t.amount)}, what they typed? Only if all of it arrived.` })}${postBtn(`Confirm ${peso(shot)}`, url, { cls: 'adm-pill adm-pay__ok', body: { amount: shot }, done, ask: `Confirm ${t.name}'s payment as ${peso(shot)}, what the screenshot shows? We'll tell them.` })}`;
}
const face = f => appAvatar({ playerId: f.playerId, initials: f.ini, ring: f.color, photoUrl: f.photoUrl });
// "Bong C.", "Bong C. and Luis P.", "Bong C., Luis P. and 3 more"
const nameList = names => names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;

// The screenshot's reading and what confirming pays (2026-12-21, server.js receiptInfo): one tag
// by the name (Screenshot matches / the first flag / Couldn't read), the flags' notes, the
// reading's lines and the charges this payment would settle.
const TAG_TONE = { warn: 'adm-tag--amber', err: 'adm-tag--red', info: 'adm-tag--gray' };
function rcptTag(r) {
  if (!r || r.state === 'none') return '';
  if (r.state === 'match') return ' <span class="adm-tag adm-tag--ok">Screenshot matches</span>';
  const f = r.flags[0];
  return f ? ` <span class="adm-tag ${TAG_TONE[f.tone]}">${esc(f.label)}${r.flags.length > 1 ? ` +${r.flags.length - 1}` : ''}</span>` : '';
}
function rcptBlock(r) {
  if (!r) return '';
  const notes = r.state === 'flag' ? r.flags.map(f => `<p class="adm-rc__note adm-rc__note--${f.tone}">${esc(f.text)}</p>`).join('') : '';
  const lines = r.readLines?.length ? `<div class="adm-rc__box"><span class="adm-rc__h">The screenshot says</span>${r.readLines.map(([k, v]) => `<span class="adm-rc__line"><span>${esc(k)}</span><b>${esc(v)}</b></span>`).join('')}</div>` : '';
  const pays = r.pays?.length ? `<div class="adm-rc__pays"><span class="adm-rc__h">Confirming pays</span>${r.pays.map(p => `<span class="adm-rc__line"><span>${esc(p.label)}</span><b class="num">${peso(p.amount)}</b></span>`).join('')}
      <span class="adm-rc__line adm-rc__after"><span>${r.credit ? 'Credit after' : 'Owes after'}</span><b class="num${!r.credit && r.owesAfter === 0 ? ' adm-rc__zero' : ''}">${peso(r.credit || r.owesAfter)}</b></span></div>` : '';
  return notes || lines || pays ? `<div class="adm-rc">${notes}${lines}${pays}</div>` : '';
}

// d: { tab: 'confirm' | 'owe',
//      toConfirm: [{ id, name, face, amount, when, what, method, receipt, rcpt }] (rcpt: receiptInfo, flagged first),
//      owe: [{ playerId, name, face, balance, banned, warnedUntil, remindedWhen, lastPaidWhen }] (the filter applied),
//      kinds: [{ key, label, n }], kind, totals: { n, owed } (everyone, unfiltered),
//      bulk: { n, warned, recent: [names], noEmail: [names] } (Remind all, for the rows shown) }
export function appAdminPaymentsPage(d) {
  const tabs = [['confirm', 'To confirm', d.toConfirm.length], ['owe', 'Owe', d.totals.n]];
  const confirmRows = d.toConfirm.map(t => `<div class="cell adm-pay adm-pay--confirm">
      ${face(t.face)}
      <span class="cell__t"><span class="adm-name">${esc(t.name)}${rcptTag(t.rcpt)}</span><small class="adm-amber">${esc([`Sent ${peso(t.amount)}`, t.when, t.method, t.what].filter(Boolean).join(' · '))}</small></span>
      ${rcptBlock(t.rcpt)}
      <span class="adm-pay__row">
        ${t.receipt ? `<button type="button" class="adm-pill adm-pill--quiet" data-adm-receipt="${esc(t.receipt)}" data-adm-title="${esc(`${t.name} · ${peso(t.amount)}`)}">Receipt</button>` : ''}
        ${postBtn('Not received', `/admin/ledger/transaction/${t.id}/void`, { cls: 'adm-pill adm-pill--quiet', done: 'Marked not received', ask: `Didn't get ${t.name}'s ${peso(t.amount)}? We'll tell them we couldn't find it.` })}
        ${confirmBtns(t)}
      </span>
    </div>`).join('');
  const oweRows = d.owe.map(r => {
    const tag = r.banned ? ' <span class="adm-tag adm-tag--red">Banned</span>' : r.warnedUntil ? ' <span class="adm-tag adm-tag--amber">Warned</span>' : '';
    const meta = [`Owes ${peso(r.balance)}`, r.warnedUntil ? `ban on ${r.warnedUntil} if unpaid` : r.lastPaidWhen ? `last paid ${r.lastPaidWhen}` : 'never paid', r.remindedWhen ? `reminded ${r.remindedWhen}` : ''];
    return `<div class="cell adm-pay">
      ${face(r.face)}
      <span class="cell__t"><span class="adm-name">${esc(r.name)}${tag}</span><small class="adm-due">${esc(meta.filter(Boolean).join(' · '))}</small></span>
      ${postBtn('Remind', `/admin/ledger/${encodeURIComponent(r.playerId)}/remind`, { cls: 'adm-pill adm-pill--quiet', done: `Reminder sent to ${r.name}`, ask: `Email ${r.name} a reminder about their ${peso(r.balance)}? They get a bell too.` })}
    </div>`;
  }).join('');
  const kindHref = k => `/app/admin/payments?tab=owe${k === 'all' ? '' : `&kind=${k}`}`;
  const filters = d.kinds.length > 2
    ? `<nav class="adm-filters" aria-label="Owe for">${d.kinds.map(k => `<a class="adm-fchip${k.key === d.kind ? ' is-on' : ''}" href="${kindHref(k.key)}"${k.key === d.kind ? ' aria-current="page"' : ''}>${esc(k.label)} <span class="num">${k.n}</span></a>`).join('')}</nav>`
    : '';
  const b = d.bulk;
  const skips = [
    b.recent.length ? `Skips ${nameList(b.recent)}, reminded in the last 3 days.` : '',
    b.noEmail.length ? `No email for ${nameList(b.noEmail)}.` : '',
  ].filter(Boolean).join(' ');
  const remindAll = b.n
    ? `<div class="adm-remind-all">${postBtn(`Remind ${b.n}`, '/admin/ledger/remind-all', {
        cls: 'btn', body: { kind: d.kind }, done: 'Reminders sent',
        ask: `Email ${plural(b.n, 'player')} a balance reminder? They get a bell too.${b.warned ? ` ${b.warned === 1 ? '1 of them is' : `${b.warned} of them are`} past 90 days and ${b.warned === 1 ? 'gets' : 'get'} the 7-day ban warning.` : ''}${b.recent.length ? ` Skips ${plural(b.recent.length, 'player')} reminded in the last 3 days.` : ''}`,
      })}</div>`
    : '';
  const shownOwed = d.owe.reduce((s, r) => s + r.balance, 0);
  return `<div class="navbar"><a class="navbar__back" href="/app/me">${backChev}Me</a><span class="navbar__title">Payments</span><span></span></div>
  <div class="group adm-stats">
    <div><span>To confirm</span><b class="num">${d.toConfirm.length}</b></div>
    <div><span>Owe</span><b class="num">${d.totals.n}</b></div>
    <div><span>Owed in all</span><b class="num">${peso(d.totals.owed)}</b></div>
  </div>
  <nav class="adm-tabs" aria-label="Payments">${tabs.map(([k, label, n]) => `<a class="adm-tab${k === d.tab ? ' is-on' : ''}" href="/app/admin/payments${k === 'confirm' ? '' : `?tab=${k}`}"${k === d.tab ? ' aria-current="page"' : ''}>${label}${n ? ` <span class="num">${n}</span>` : ''}</a>`).join('')}</nav>
  ${d.tab === 'confirm'
    ? `<div class="group">${confirmRows || '<div class="cell adm-empty">Nothing to confirm. Payments players send show up here.</div>'}</div>
       <p class="foot-note">Confirm only once it’s in GCash or the bank. To file it under something else, confirm it on the site’s <a class="adm-link" href="/admin/ledger" data-reload>Ledger</a>.</p>`
    : `${filters}<div class="group">${oweRows || '<div class="cell adm-empty">Nobody owes anything.</div>'}</div>
       ${remindAll}
       <p class="foot-note">${d.kind === 'all' ? `${plural(d.owe.length, 'player')} owe ${peso(shownOwed)}.` : `${plural(d.owe.length, 'player')} in this filter, owing ${peso(shownOwed)} in all.`}${skips ? ` ${esc(skips)}` : ''} Recording cash and removing a charge are on the site’s <a class="adm-link" href="/admin/ledger" data-reload>Ledger</a>.</p>`}
  <div style="height:12px"></div>`;
}
