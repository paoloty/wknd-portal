// Who wins? in the app (/app/picks): one card per upcoming game, picked with one tap. Built
// from the same openPicks() objects as the site's pick cards (views/pick-card.js) and saved
// through the same POST /games/:id/pick, so the rules live in one place. Same reveal rule as
// the site: the pickers' split shows once you've picked (or picks are closed).
import { esc, icons, appAvatar, chev, BELL_SLOT } from './layout.js';
import { appSocialBar } from './comments.js';

const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
// FAV / DOG / EVEN from the odds model's chance for one side.
const oddsKind = p => (p > 50 ? 'FAV' : p < 50 ? 'DOG' : 'EVEN');

function oddsRow(g) {
  if (!g.odds) return '';
  const { pctA, pctB } = g.odds;
  return `<div class="pick__odds" aria-label="Odds">
    <div class="pick__oddsbar"><span style="width:${pctA}%;--c:${esc(g.a.color)}"></span><span style="flex:1;--c:${esc(g.b.color)}"></span></div>
    <div class="pick__oddsl"><span>${pctA > pctB ? 'Favourite' : pctA < pctB ? 'Underdog' : 'Even'} ${pctA}%</span><span>${pctB > pctA ? 'Favourite' : pctB < pctA ? 'Underdog' : 'Even'} ${pctB}%</span></div>
  </div>`;
}

// One row. The fill and the PICKS pill only exist once the split shows; app.js reads
// data-pct off them to animate the reveal / switch (initPicks).
export function pickOption(g, side) {
  const t = g[side], total = g.counts.a + g.counts.b;
  const share = pct(g.counts[side], total);
  const mine = g.myPick === side;
  const reveal = (g.myPick || g.closed) && total > 0;
  const odds = g.odds ? g.odds[side === 'a' ? 'pctA' : 'pctB'] : null;
  const label = [t.name, mine && 'your pick', odds != null && `${odds > 50 ? 'favourite' : odds < 50 ? 'underdog' : 'even'} ${odds}%`, reveal && `${share}% of picks`].filter(Boolean).join(', ');
  return `<button type="button" class="pick__opt${mine ? ' is-mine' : ''}" data-side="${side}" data-team="${esc(String(t.name).toLowerCase())}" style="--c:${esc(t.color)}"${g.closed ? ' disabled' : ''} aria-pressed="${mine}" aria-label="${esc(label)}">
    ${reveal && share > 0 ? `<span class="pick__fill" data-pct="${share}" style="width:${share}%"></span>` : ''}
    <span class="pick__radio" aria-hidden="true">${icons.check}</span>
    <span class="pick__name"><span class="dot" aria-hidden="true"></span>${esc(t.name)}</span>
    ${odds != null ? `<span class="pick__pill pick__pill--odds${odds > 50 ? ' is-fav' : ''}" aria-hidden="true"><em>${oddsKind(odds)}</em>${odds}%</span>` : ''}
    <span class="pick__right">${reveal ? `<span class="pick__pill pick__pill--pk${mine ? ' is-mine' : ''}" aria-hidden="true"><em>PICKS</em><span data-pick-pct="${share}">${share}%</span></span>` : ''}</span>
  </button>`;
}

function faces(g) {
  const n = g.faces.length, me = g.faces.some(f => f.me);
  const text = !n ? (g.closed ? 'Nobody picked this one' : 'No picks yet · be the first') : `${me ? (n === 1 ? 'You' : `You + ${n - 1}`) : n} picked`;
  const inner = `${n ? `<span class="pick__stack">${g.faces.slice(0, 5).map(f => `<span style="--c:${esc(f.color)}"${f.me ? ' class="is-me"' : ''}>${esc(f.ini)}</span>`).join('')}</span>` : ''}<span>${text}</span>`;
  // Tap to see who (pickWhoHtml).
  return n ? `<button type="button" class="pick__who pick__who--btn" data-pick-who="${esc(g.id)}" aria-label="${esc(text)}: see who">${inner}<span class="pick__who-see">See who${chev}</span></button>` : `<div class="pick__who">${inner}</div>`;
}

function stakes(g) {
  const st = g.stakes;
  if (!st) return '';
  return `<div class="pick__stakes"><span>You're <b>${esc(st.now)}</b> on <b>${esc(st.net)}</b></span><span class="up">${g.myPick ? 'Right' : 'Call it'} → ${esc(st.right)}</span><span class="dn">${g.myPick ? 'Wrong' : 'Miss'} → ${esc(st.wrong)}</span></div>`;
}

// Finals Game 1's tiebreaker (the winning-margin guess). g.marginGuess = { mine, seed } | null.
// The card carries the guess so public/app.js can open the guess sheet right after a pick
// (and after every switch: the old number was for the other team). mgAttrs goes on the card.
export function mgAttrs(g) {
  const mg = g.marginGuess;
  return mg && !g.closed ? ` data-mg data-mg-mine="${mg.mine ?? ''}" data-mg-seed="${esc(mg.seed || 5)}"` : '';
}
// The line under the pick bars: a hint before you pick, "Tiebreaker · BLUE by 8 · Edit ›" after
// (opens the sheet), your frozen guess once picks close.
export function marginLine(g) {
  const mg = g.marginGuess;
  if (!mg) return '';
  const team = g.myPick ? (g.myPick === 'a' ? g.a : g.b).name : '';
  if (g.closed) return g.myPick && mg.mine != null ? `<p class="pick__note mg-done">Your tiebreaker guess: <b>${esc(team)} by <span class="num">${mg.mine}</span></b></p>` : '';
  if (!g.myPick) return '<p class="pick__note">Finals tiebreaker: pick a side, then guess the winning margin.</p>';
  return `<button type="button" class="mg-line" data-mg-open data-mg-team="${esc(team)}"><span class="kick">Tiebreaker</span><span class="mg-line__t">${esc(team)} by <b class="num">${mg.mine ?? '–'}</b></span><span class="mg-line__go">${mg.mine == null ? 'Add guess' : 'Edit'}${chev}</span></button>`;
}

export function pickCard(g) {
  return `<section class="card pick" id="g-${esc(g.id)}" data-pick-game="${esc(g.id)}" data-pick-a="${esc(g.a.name)}" data-pick-b="${esc(g.b.name)}" data-close-label="${esc(g.closeLabel)}"${mgAttrs(g)}>
    <div class="pick__top"><span class="kick">${esc(g.title)}</span>
      ${g.closed ? '<span class="pick__close is-closed">Picks closed</span>' : g.closeAt ? `<span class="pick__close" data-close-at="${g.closeAt}"></span>` : ''}</div>
    <div class="pick__day">${esc(g.dayLabel)}</div>
    <div class="pick__mu">
      <div class="pick__tm" style="--c:${esc(g.a.color)}"><span class="pick__ring">${esc(g.a.name.slice(0, 2))}</span><b>${esc(g.a.name)}</b><small>${esc(g.a.rec)}</small></div>
      <span class="pick__vs">VS</span>
      <div class="pick__tm" style="--c:${esc(g.b.color)}"><span class="pick__ring">${esc(g.b.name.slice(0, 2))}</span><b>${esc(g.b.name)}</b><small>${esc(g.b.rec)}</small></div>
    </div>
    ${oddsRow(g)}
    <div class="pick__q">${g.closed ? 'Picks are closed' : g.myPick ? 'Your pick is in. Tap the other side to change it.' : 'Who wins this one?'}</div>
    <div class="pick__opts">${pickOption(g, 'a')}${pickOption(g, 'b')}</div>
    ${faces(g)}
    ${stakes(g)}
    ${marginLine(g)}
    <p class="pick__msg" data-pick-msg hidden></p>
    ${appSocialBar(g.social)}
  </section>`;
}

// The Picks tab. record: { wl, net, rank, tied } | null · games: see card()
// board: Pickmaster top 10 (+ the player's own row below when they're further down):
//   [{ rank, tied, name, wl, net, me, gap }] · past: [{ date, matchup, pick, color, correct }]
export function appPicksPage({ record, games = [], off = false, board = [], past = [], podium = null }) {
  // Medal colours only for the first three places: a rank gets one while no more than three
  // players are at or above it (ten tied at 1st get none).
  const medal = r => r.rank <= 3 && board.filter(x => !x.gap && x.rank <= r.rank).length <= 3;
  const rec = record
    ? `<div class="card glow pick-rec"><div><div class="kick">Your record</div><b class="num">${esc(record.wl)}</b><small>${esc(record.net)} net</small></div>
        <div class="pick-rec__r"><div class="kick muted-kick">Pickmaster</div><b class="num pick-rec__rank">${record.rank ? `${record.tied ? 'T' : '#'}${record.rank}` : '—'}</b></div></div>`
    : `<div class="card glow pick-rec"><div><div class="kick">Your record</div><small>Make your first pick to get on the board.</small></div></div>`;
  const boardHtml = board.length ? `<div class="sec">Pickmaster</div><div class="group">${board.map(r => `
    ${r.gap ? '<div class="cell board__gap">···</div>' : ''}<div class="cell board${r.me ? ' is-me' : ''}"${r.pid ? ` data-pid="${esc(r.pid)}"` : ''}><span class="board__rk num${medal(r) ? ` board__rk--${r.rank}` : ''}">${r.tied ? 'T' : ''}${r.rank}</span><span class="cell__t">${esc(r.name)}${r.me ? ' <span class="muted board__you">· You</span>' : ''}<small>${esc(r.wl)}</small></span><span class="num board__net">${esc(r.net)}</span></div>`).join('')}</div>` : '';
  const pastHtml = past.length ? `<div class="sec">Your past picks</div><div class="group">${past.map(x => `
    <div class="cell"><span class="date">${esc(x.date)}</span><span class="cell__t">${esc(x.matchup)}<small><span class="dot past__dot" style="--c:${esc(x.color)}"></span>Picked ${esc(x.pick)}</small></span><span class="res ${x.correct ? 'res--w' : 'res--l'}">${x.correct ? 'Right' : 'Wrong'}</span></div>`).join('')}</div>` : '';
  // The MVP podium ballot while it's open (server.js appPodiumRow): opens the race screen's ballot.
  const podiumHtml = podium ? `<div class="sec">MVP podium</div><div class="group group--icons"><a class="cell" href="/app/season/mvp?from=picks"><span class="ico ico--amber">${icons.trophy}</span><span class="cell__t">${podium.done ? 'Your MVP podium' : 'Call the MVP podium'}<small>${esc(podium.sub)}</small></span>${podium.done ? '' : '<span class="pill">Pick</span>'}${chev}</a></div>` : '';
  return `
  <header class="lt"><h1>Picks</h1><span class="lt__icons">${BELL_SLOT}</span></header>
  ${off ? '<div class="empty pick-empty">Picks are off right now.</div>' : `
  ${rec}
  ${podiumHtml}
  ${games.length ? `<div class="sec">Open games</div><div class="stack" style="--gap:12px">${games.map(pickCard).join('')}</div>`
    : '<div class="empty pick-empty">No games to pick right now. They show up here once the next game day is on the schedule.</div>'}
  ${boardHtml}
  ${pastHtml}`}`;
}

// Who picked a game (tap "N picked" on a card, public/app.js): everyone's face and name; which
// team each picked only once picks close (before that the sides stay hidden, as on the site, so
// nobody copies the crowd). Names open profiles (data-pid).
// people: [{ pid, name, team, ring, photo, initials, side: 'a'|'b'|null, me }] · a / b: { name, color }
export function pickWhoHtml({ closed, a, b, people }) {
  if (!people.length) return '<p class="pick-who__empty">Nobody has picked this one yet.</p>';
  const row = p => `<div class="cell" data-pid="${esc(p.pid)}">${appAvatar({ playerId: p.pid, initials: p.initials, ring: p.ring, photoUrl: p.photo })}<span class="cell__t">${esc(p.me ? `${p.name} · You` : p.name)}<small>${esc(p.team || 'No team')}</small></span></div>`;
  if (!closed) return `<p class="pick-who__note">Which team each one picked shows when picks close.</p><div class="group">${people.map(row).join('')}</div>`;
  return ['a', 'b'].map(s => {
    const list = people.filter(p => p.side === s), t = s === 'a' ? a : b;
    return list.length ? `<div class="sec"><span class="dot" style="--c:${esc(t.color)}"></span> Picked ${esc(t.name)} · ${list.length}</div><div class="group">${list.map(row).join('')}</div>` : '';
  }).join('');
}
