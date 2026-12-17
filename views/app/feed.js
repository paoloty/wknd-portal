// The feed on Home and the screens it opens: a game (/app/games/:id) and a news post
// (/app/posts/:slug). Items arrive newest first from server.js appFeedItems(), one lazy
// page at a time (/app/feed/items → JSON { html, next }), each page carrying the day of its
// last item so a day header isn't repeated across pages.
import { esc, appAvatar, icons, backChev, chev, soonTag, lazyList } from './layout.js';
import { pickOption, pickCard, mgAttrs, marginLine } from './picks.js';
import { appSocialBar, appThreadPanel } from './comments.js';
import { papawisAction } from './papawis.js';
import { todoCard, forYouCard } from './home.js';
import { lineScore, gameRecapSections, boxCard, jumpBar } from './game.js';
import { liveWhen } from '../../lib/live-score.js';
import { liveExtrasHtml } from '../live-extras.js';
import { liveChatHtml } from '../live-chat.js';

// A YouTube watch/share/embed URL → its 11-character video id, or ''.
export const ytId = url => (String(url || '').match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/) || [])[1] || '';
const ytThumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

// Picture on top of a card or screen. With a video it's our player (public/app.js
// mountPlayer: YouTube loads under this picture), so it plays inside the app; the photo beats
// YouTube's auto-picked frame when both exist. inCard: inside a tappable card, so the
// picture is just a picture (the card opens the screen where it plays).
function media({ img = '', srcset = '', yt = '', label = '' } = {}, { inCard = false } = {}) {
  if (!img && !yt) return '';
  // Not loading="lazy": iPhone Safari never loads a lazy image added while its list is still
  // hidden (the feed's pages); feed cards below the top two wait instead (appFeedRows). A picture that fails is retried once, then logged and removed
  // (public/app.js "Pictures that fail").
  // srcset: the photo in three widths; a card is the screen less 32px, up to 528px (.app max 560).
  const sized = img && srcset ? ` srcset="${esc(srcset)}" sizes="(min-width: 560px) 528px, calc(100vw - 32px)"` : '';
  const pic = `<img src="${esc(img || ytThumb(yt))}"${sized} alt="" decoding="async">`;
  const tag = label ? `<em>${esc(label)}</em>` : '';
  if (!yt) return `<span class="media">${pic}</span>`;
  if (inCard) return `<span class="media">${pic}<i class="media__play">${icons.play}</i>${tag}</span>`;
  return `<div class="media player" data-yt="${esc(yt)}">${pic}<i class="media__play">${icons.play}</i>${tag}</div>`;
}

const potgLabel = p => (p.co ? 'Co-player of the game' : 'Player of the game');
const potgStrip = (p, label = potgLabel(p)) => `<div class="potg"${p.playerId ? ` data-pid="${esc(p.playerId)}"` : ''}>${appAvatar({ playerId: p.playerId, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl })}
  <div class="potg__t">${label ? `<small>${label}</small>` : ''}<b>${esc(p.name)}</b><em>${esc(p.line)}</em></div></div>`;

const paras = text => String(text || '').split(/\n{2,}/).map(t => t.trim()).filter(Boolean)
  .map(t => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('');

// ── Feed cards (styled: Paolo, 2026-10-23). Amber stays the only accent; team colours only
// in dots and rings. ──

// The game photo (cover, else the video's thumbnail) as the hero, the score set on it. No
// picture: the same hero on a dark gradient. A picture that fails is removed (app.js), which
// leaves that gradient.
// The score on the game's picture (feed card and game screen). band: no picture behind it
// (the game screen with a video, where the player sits above it).
function gameHero(g, { band = false } = {}) {
  const m = g.media || {};
  const src = band ? '' : m.img || (m.yt ? ytThumb(m.yt) : '');
  const sized = m.img && m.srcset && !band ? ` srcset="${esc(m.srcset)}" sizes="(min-width: 560px) 528px, calc(100vw - 32px)"` : '';
  const row = t => `<div class="gx__row${t.won ? ' is-w' : ''}"><span class="dot" style="--c:${esc(t.color)}"></span><span class="gx__t">${esc(t.name)}</span><b>${esc(t.score)}</b></div>`;
  const chip = !band && m.yt ? '▶ Video' : g.when;
  return `<div class="gx__hero${band ? ' gx__hero--band' : ''}${g.live || g.inReview ? ' gx__hero--live' : ''}">
      ${src ? `<img class="gx__img" src="${esc(src)}"${sized} alt="" decoding="async">` : ''}
      <div class="gx__top"><span class="sx__chip sx__chip--glass${g.live ? ' sx__chip--live' : ''}">${esc(g.kicker)}</span>${chip ? `<span class="sx__chip sx__chip--glass">${esc(chip)}</span>` : ''}</div>
      <div class="gx__score">${row(g.a)}${row(g.b)}</div>
    </div>`;
}
// Player of the game: the amber strip with a ★ on their ring.
const potgBox = (p, label = potgLabel(p)) => `<div class="gx__potg"${p.playerId ? ` data-pid="${esc(p.playerId)}"` : ''}>${appAvatar({ playerId: p.playerId, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl })}<i class="gx__star" aria-hidden="true">★</i>
  <div class="potg__t">${label ? `<small>${label}</small>` : ''}<b>${esc(p.name)}</b><em>${esc(p.line)}</em></div></div>`;

// social: the 🔥 / 💬 bar (views/app/comments.js), outside the link so its buttons work.
function gameCard(g) {
  return `<article class="sx gx${g.social ? ' has-cx' : ''}"><a class="gx__link" href="${esc(g.href)}">
    ${gameHero(g)}
    <div class="sx__body">
      ${g.title ? `<h3>${esc(g.title)}</h3>` : ''}
      ${g.excerpt ? `<p class="gx__ex">${esc(g.excerpt)}</p>` : ''}
      ${g.potg.map(p => potgBox(p)).join('')}
      ${g.mine ? `<div class="gx__mine"><span>Your line</span><b class="num">${esc(g.mine)}</b></div>` : ''}
    </div>
  </a><div class="sx__act">${g.shareHref ? `<a class="btn" href="${esc(g.shareHref)}">${icons.share}<span>Share my stats</span></a>` : `<a class="btn btn--ghost" href="${esc(g.href)}">Box score &amp; recap</a>`}</div>${appSocialBar(g.social)}</article>`;
}

// A feed post (server.js appAnnItem). Types (2026-11-01): announcement (the old card), highlight
// (a Facebook or YouTube video in the card), photos (a swipe gallery), throwback (older content,
// its original date on the label), facebook (Facebook's own post). Only an announcement says so.
// ref: the game or run it's from (a link row); link: e.g. the Facebook album the photos are from.
const FEED_CHIP = { highlight: ['red', '▶ Highlight'], photos: ['blue', ''], throwback: ['sepia', '⟲ Throwback'], facebook: ['grey', 'Facebook'] };
function feedGallery(photos) {
  return `<div class="ax__gal" data-gal><div class="ax__gal-track">${photos.map((p, i) => `<button type="button" class="ax__gal-ph" data-gal-open="${i}" aria-label="Photo ${i + 1} of ${photos.length}"><img src="${esc(p.img)}" srcset="${esc(p.srcset)}" sizes="(min-width: 560px) 560px, 100vw" alt="" loading="${i ? 'lazy' : 'eager'}" decoding="async"></button>`).join('')}</div>
    ${photos.length > 1 ? `<span class="ax__gal-n num" data-gal-n>1 / ${photos.length}</span>` : ''}</div>`;
}
function annCard(a) {
  const ann = a.type === 'announcement' || !a.type;
  const chip = a.pinned ? `<span class="sx__chip sx__chip--amber">${icons.pinned}Pinned</span>`
    : !ann && FEED_CHIP[a.type] ? `<span class="sx__chip sx__chip--${FEED_CHIP[a.type][0]}">${esc(FEED_CHIP[a.type][1] || `📷 ${a.photos.length} photo${a.photos.length === 1 ? '' : 's'}`)}</span>` : '';
  const who = ann ? (a.by || 'WKND League') : 'WKND Basketball';
  // Media: an uploaded video (plays in the card, iPhone too: public/app.js initFeedVideos), the
  // gallery, the Facebook embed, else the YouTube video or the photo.
  const mediaHtml = a.video ? `<div class="ax__vid"><video data-feed-video playsinline webkit-playsinline muted loop preload="metadata"${a.video.poster ? ` poster="${esc(a.video.poster)}"` : ''}><source src="${esc(a.video.src)}" type="${esc(a.video.type === 'video/quicktime' ? 'video/mp4' : a.video.type)}"></video><button type="button" class="ax__vid-snd" data-feed-sound aria-label="Turn the sound on">🔇 Tap for sound</button></div>${a.fb ? `<a class="ax__vid-fb" href="${esc(a.fb.url)}" target="_blank" rel="noopener">View on Facebook</a>` : ''}`
    : a.photos?.length ? feedGallery(a.photos)
    : a.fb ? `<div class="ax__fb${a.fb.video ? ' is-video' : ''}" data-fb-embed="${esc(a.fb.url)}" data-fb-video="${a.fb.video ? '1' : ''}"><a class="ax__fb-open" href="${esc(a.fb.url)}" target="_blank" rel="noopener">${a.fb.video ? 'Watch on Facebook' : 'Open on Facebook'}</a></div>`
    : a.media?.img || a.yt ? `<div class="ax__media">${media({ ...a.media, yt: a.yt })}</div>` : '';
  return `<article class="sx ax ax--${esc(a.type || 'announcement')}${a.pinned ? ' is-pinned' : ''}"><div class="sx__body">
    <div class="ax__head">${ann ? `<span class="ax__ico" aria-hidden="true">${icons.megaphone}</span>` : `<img class="ax__ico ax__ico--page" src="/fb-page-avatar.jpg" alt="" width="34" height="34">`}<div><b>${esc(who)}</b><small>${esc(a.label || 'Announcement')}${a.when ? ` · ${esc(a.when)}` : ''}</small></div>${chip}</div>
    ${ann ? mediaHtml : ''}
    ${a.title ? `<h3>${esc(a.title)}</h3>` : ''}
    ${a.body ? `<div class="ax__body">${paras(a.body)}</div>` : ''}
    ${ann ? '' : mediaHtml}
    ${a.ref ? `<a class="ax__ref" href="${esc(a.ref.href)}"><span class="ax__ref-i" aria-hidden="true">${icons.ball}</span><span class="ax__ref-t"><b>${esc(a.ref.title)}</b><small>${esc(a.ref.sub)}</small></span>${chev}</a>` : ''}
    ${a.link ? `<a class="ax__fb-open ax__link" href="${esc(a.link)}" target="_blank" rel="noopener">${/facebook\.com|fb\.watch/.test(a.link) ? 'View album on Facebook' : 'Open the link'}</a>` : ''}
  </div>${appSocialBar(a.social)}</article>`;
}

// The Game Face contest's one card (server.js gameFaceFeedItem): all its posts folded in, so
// twenty entries aren't twenty cards (Paolo, 2026-12-16, mockup option A). While entries come
// in: a row a category, its newest faces (amber dot: approved in the last day) and a count.
// While voting (pinned on Home): your pick or a Vote button for each. Then the winners.
const gfFace = (f, cls = '') => `<span class="gfx__face${f.isNew ? ' is-new' : ''}${cls}"><span class="avatar">${esc(f.ini)}${f.photo ? `<img src="${esc(f.photo)}" alt="" onerror="this.remove()">` : ''}</span></span>`;
function gfCard(c) {
  const voting = c.phase === 'voting', over = c.phase === 'over';
  const chip = c.pinned ? `<span class="sx__chip sx__chip--amber">${icons.pinned}Pinned</span>`
    : c.fresh ? `<span class="sx__chip sx__chip--amber">${c.fresh} new</span>` : '';
  const sub = voting ? (c.closes ? `Closes ${c.closes}` : 'Voting is open') : `Season ${c.season}${c.when ? ` · ${over ? '' : 'updated '}${c.when}` : ''}`;
  const title = voting ? 'Vote for the best game face' : over ? `Season ${c.season}’s best game faces` : `${c.total} game face${c.total === 1 ? '' : 's'} so far`;
  const lede = voting ? `You’ve voted in <b>${c.voted} of ${c.cats.length}</b>. A free Papawis run for each winner.`
    : over ? (c.winners.length ? `From ${c.total} entries. Each winner gets a free Papawis run.` : 'No votes came in, so there are no winners this time.')
    : 'Four categories. Voting opens when sign-ups close.';
  const rows = over
    ? `<div class="gfx__wins">${c.winners.map(w => `<a class="gfx__win" href="${esc(c.href)}">${gfFace(w, ' is-win')}<span class="gfx__t"><b>${esc(w.name)}</b><small>${esc(w.cat)} · ${w.votes} vote${w.votes === 1 ? '' : 's'}</small></span></a>`).join('')}</div>`
    : `<div class="gfx__rows">${c.cats.map(k => {
      const faces = `<span class="gfx__faces">${k.faces.map(f => gfFace(f)).join('')}${k.more ? `<span class="gfx__more">+${k.more}</span>` : ''}</span>`;
      const end = voting ? (k.voted ? `<span class="gfx__voted">${icons.check}Voted</span>` : '<span class="gfx__vote">Vote</span>') : `<b class="gfx__n num">${k.n}</b>`;
      return `<a class="gfx__row" href="${esc(k.href)}"><span class="gfx__t"><b>${esc(k.label)}</b><small>${esc(k.sub)}</small></span>${voting ? '' : faces}${end}</a>`;
    }).join('')}</div>`;
  return `<article class="sx ax gfx${c.pinned ? ' is-pinned' : ''}"><div class="sx__body">
    <div class="ax__head"><img class="ax__ico ax__ico--page" src="/fb-page-avatar.jpg" alt="" width="34" height="34"><div><b>Game Face contest</b><small>${esc(sub)}</small></div>${chip}</div>
    <h3>${esc(title)}</h3><p class="gfx__lede">${lede}</p>
    ${rows}
  </div><div class="sx__act"><a class="btn" href="${esc(c.href)}">${voting ? 'Vote now' : over ? 'See the winners' : 'See every face'}</a></div>${appSocialBar(c.social)}</article>`;
}

function postCard(p) {
  return `<article class="sx nx"><a class="gx__link" href="${esc(p.href)}">
    ${p.img ? `<div class="nx__pic"><img src="${esc(p.img)}" alt="" decoding="async"></div>` : ''}
    <div class="sx__body"><div class="nx__top"><span class="sx__chip sx__chip--amber">News</span><span class="sx__when">${esc(p.when)}</span></div>
      <h3>${esc(p.title)}</h3>${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ''}</div>
  </a><div class="sx__act"><a class="btn btn--ghost" href="${esc(p.href)}">Read</a></div></article>`;
}

// A Papawis run with its action right on the card (the run screen's button, same rules;
// public/app.js initPapawis). The rest of the card opens the run's own screen.
// it.run: server.js appPapawisRuns (faces, state, photo: papawisCoverUrl).
function papawisCard(it) {
  const r = it.run;
  const pct = r.max ? Math.min(100, Math.round((r.filled / r.max) * 100)) : 0;
  const faces = r.faces.slice(0, 8); // overlapping, as on the Papawis tab
  return `<article class="sx px${it.social ? ' has-cx' : ''}" data-pw-card="${esc(r.id)}"><a class="gx__link" href="/app/papawis/${esc(encodeURIComponent(r.id))}?from=home">
    ${r.photo ? `<div class="px__pic"><img src="${esc(r.photo)}" alt="" decoding="async"></div>` : ''}
    <div class="sx__body">
      <div class="px__top"><span class="sx__chip sx__chip--amber">Papawis</span><span class="px__when">${esc([r.today ? 'Today' : r.day, r.time].filter(Boolean).join(' · '))}</span></div>
      <h3>${esc(r.title)}</h3>
      <p class="px__where">${icons.pin}${esc(r.place)}</p>
      <div class="px__bar"><i style="width:${pct}%"></i></div>
      ${faces.length ? `<span class="pwr__stack px__stack"><span class="pwr__faces">${faces.map(f => `<span class="pwr__face${f.me ? ' is-me' : ''}">${appAvatar({ playerId: f.playerId, initials: f.ini, ring: f.color, photoUrl: f.photoUrl })}</span>`).join('')}${r.faces.length > faces.length ? `<span class="pwr__more">+${r.faces.length - faces.length}</span>` : ''}</span></span>` : ''}
      <div class="px__foot"><span>${r.filled} of ${r.max} in${r.waiting ? ` · ${r.waiting} waiting` : ''}</span><b>${r.full ? 'Full' : `${r.open} spot${r.open === 1 ? '' : 's'} left`}</b></div>
    </div>
  </a><div class="sx__act pwr__action">${papawisAction(r)}<p class="msg msg--err" data-pw-msg hidden></p></div>${appSocialBar(it.social)}</article>`;
}

// A finished Papawis run (2026-10-31): the AI recap (or the run's name till it's written), each
// game's Light–Dark score, the Player of the Day, everyone who played. Opens the run screen.
// it: server.js appFeedItem 'pwres'.
const boldNames = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
function papawisResultCard(r) {
  const faces = r.faces.slice(0, 8);
  const s = r.summary;
  return `<article class="sx px pxr${r.social ? ' has-cx' : ''}"><a class="gx__link" href="${esc(r.href)}">
    <div class="sx__body">
      <div class="px__top"><span class="sx__chip sx__chip--amber">Papawis</span><span class="px__when">${esc(s ? r.title : 'Results')}</span></div>
      <h3>${s?.headline ? boldNames(s.headline) : esc(r.title)}</h3>
      ${s?.body ? `<p class="gx__ex">${esc(s.body.replace(/\*\*/g, ''))}</p>` : r.place ? `<p class="px__where">${icons.pin}${esc(r.place)}</p>` : ''}
      <div class="pxr__games">${r.games.map(g => `<div class="pxr__g"><span class="pxr__n">Game ${g.n}</span><span class="pxr__s"><span class="pw-shirt pw-shirt--light" aria-hidden="true"></span>Light <b class="num${g.b > g.a ? ' is-dim' : ''}">${g.a}</b><span aria-hidden="true">–</span><b class="num${g.a > g.b ? ' is-dim' : ''}">${g.b}</b> Dark <span class="pw-shirt pw-shirt--dark" aria-hidden="true"></span></span></div>`).join('')}</div>
      ${r.potd ? potgBox(r.potd, 'Player of the Day') : ''}
      ${faces.length ? `<div class="pxr__who"><span class="pwr__stack px__stack"><span class="pwr__faces">${faces.map(f => `<span class="pwr__face${f.me ? ' is-me' : ''}">${appAvatar(f)}</span>`).join('')}${r.faces.length > faces.length ? `<span class="pwr__more">+${r.faces.length - faces.length}</span>` : ''}</span></span><span>${r.faces.length} played</span></div>` : ''}
      ${r.mine ? `<div class="gx__mine"><span>Your line</span><b class="num">${esc(r.mine)}</b></div>` : ''}
    </div>
  </a><div class="sx__act">${r.shareHref ? `<a class="btn" href="${esc(r.shareHref)}">${icons.share}<span>Share my stats</span></a>` : `<a class="btn btn--ghost" href="${esc(r.href)}">Full results</a>`}</div>${appSocialBar(r.social)}</article>`;
}

const CARD = { game: gameCard, ann: annCard, gf: gfCard, post: postCard, papawis: papawisCard, pwres: papawisResultCard };

// A card's pictures wait as data-src until the card nears the screen (public/app.js wakeImgs):
// Home used to pull all 20 covers, ~1.7 MB, for the one and a half cards in view (Fable speed
// audit, 2026-10-28). The faces too, now that the first page comes in Home's own HTML: there
// they'd load ahead of the app's script.
const deferImgs = html => html.replace(/<img\b[^>]*>/g, tag => tag.replace(' src="', ' data-src="').replace(' srcset="', ' data-srcset="'));

// items: [{ kind, day, ... }]; prevDay: the day header already shown above this page.
// eager: how many cards load their pictures at once (the first page's top two).
export function appFeedRows(items, prevDay = '', { eager = 0 } = {}) {
  let day = prevDay;
  return items.map((it, i) => {
    const head = it.day && it.day !== day ? `<div class="feed-day"><span>${esc(it.day)}</span></div>` : '';
    if (it.day) day = it.day;
    // data-fk: the card's key, so a fresh Home can update only the cards that changed
    // (public/app.js patchHome).
    const fk = it.href || (it.kind === 'papawis' ? `pw:${it.run?.id}` : `${it.kind}:${it.id || i}`);
    const card = CARD[it.kind] ? CARD[it.kind](it).replace(/^\s*<([a-z]+)/, `<$1 data-fk="${esc(fk)}"`) : '';
    return head + (i < eager ? card : deferImgs(card));
  }).join('');
}

// Home: setup card, then (only when something has a deadline) the To do card, the pinned
// announcement, and the feed. Up next lives on My Team and the full To do on Me.
// todos: views/app/home.js todoCard items · pinned: an announcement item or null
// rail: the next game day's games (server.js appRailHtml), '' for none. Built in, not loaded after:
// a block that lands after the screen pushes everything under it down (Paolo: "jittery", 2026-10-29).
// live: the live card (server.js appLiveNowHtml), '' when nothing's live: then Home only checks once
// a minute; while live, every 15 s. data-block-have: already filled, no load on arrival.
// The notifications card is shown by the script after it, before the first paint, for the same
// reason (public/app.js initPush shows it after a swap).
// feed: the feed's first page ({ html, next }, server.js appFeedPage), in the screen itself so
// the cards come with Home instead of one request later (Fable speed audit, 2026-10-28).
// promoHtml: the season sign-up card (views/signup-promo.js), at the top while it shows.
// Order (Fable nav audit, 2026-12-17): For you (the first To do), the two asks only the phone can
// decide (install, notifications), live games, the picks rail, the pinned post, the feed.
export function appHomeFeedPage({ header, setupHtml = '', installHtml = '', promoHtml = '', todos = [], pinned = null, rail = '', live = '', feed = null, preseason = '' }) {
  return `${header}
  ${promoHtml}
  ${forYouCard(todos)}
  ${preseason}
  ${setupHtml}
  ${installHtml}
  <div class="card glow push-ask" data-push-ask hidden>
    <b>Turn on notifications?</b>
    <p>Picks closing, new Papawis runs, your stat card after a game. You choose which in Settings.</p>
    <div class="push-ask__btns"><button type="button" class="btn" data-push-ask-on>Turn on notifications</button><button type="button" class="btn btn--plain" data-push-ask-off>Not now</button></div>
  </div><script>(function(){try{if('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&Notification.permission==='default'&&Date.now()>Number(localStorage.getItem('wknd-push-ask')||0))document.currentScript.previousElementSibling.hidden=false;}catch(e){}})();</script>
  <div class="live-now" data-block-src="/app/live-now" data-block-every="15000" data-block-idle="60000" data-block-have${live ? '' : ' hidden'}>${live}</div>
  ${rail ? `<div class="rail-block" data-block-src="/app/rail" data-block-have>${rail}</div>` : ''}
  ${pinned ? `<div class="feed feed--pinned">${pinned.kind === 'gf' ? gfCard(pinned) : annCard(pinned)}</div>` : ''}
  ${lazyList({ src: '/app/feed/items', cards: true, first: feed, empty: 'Nothing here yet. Results, news and announcements show up here.' })}`;
}

const navbar = (back, title) => `<div class="navbar"><a class="navbar__back" href="${esc(back.href)}">${backChev}${esc(back.label)}</a><span class="navbar__title">${esc(title)}</span><span></span></div>`;

// g: { title, a, b, media, meta, final, recap: { title, paras[] }, potg: [...+writeup], mine,
//      teams: [boxTeam, boxTeam], thread: appThreadData() | null (comments off),
//      fire, back: { href, label }, meId }
//      full: server.js appGameRecap() (views/app/game.js), myTeamId
export function appGamePage(g) {
  const potg = g.potg.length ? `<section class="fc art">${g.potg.map(p => `
      <div class="kick">${potgLabel(p)}</div>
      ${potgBox(p, '')}
      ${p.writeup ? paras(p.writeup) : ''}`).join('<div class="art__gap"></div>')}</section>` : '';
  // thread: appThreadData (server.js), the same panel the feed's sheet shows.
  const comments = g.thread ? `<section class="fc art th-sec" id="comments">
      <div class="kick">Comments<span data-th-count-label>${g.thread.count ? ` · ${g.thread.count}` : ''}</span></div>
      ${appThreadPanel(g.thread)}
    </section>` : '';
  const video = !!g.media?.yt;
  return `${navbar(g.back, g.title)}
  ${reviewCard(g.review)}
  <section class="sx gx gx--screen">
    ${video ? `<div class="gx__video">${media(g.media)}</div>` : ''}
    ${gameHero(g, { band: video })}
    <div class="sx__body">${g.meta ? `<p class="gx__meta">${esc(g.meta)}</p>` : ''}
      ${g.teams.length === 2 ? lineScore(g.teams[0], g.teams[1], g.full.quarters) : ''}
      ${g.mine ? `<div class="gx__mine"><span>Your line</span><b class="num">${esc(g.mine)}</b></div>` : ''}
      ${g.shareHref && !g.feats?.night ? `<a class="btn gx__share" href="${esc(g.shareHref)}">${icons.share}<span>Share my stats</span></a>` : ''}</div>
  </section>
  ${nightCards(g)}
  ${gameRecapSections(g, { potgHtml: potg, commentsHtml: comments, commentCount: g.thread?.count || 0,
    emptyRecap: '<div class="empty gr-empty" id="gr-recap">The recap isn\'t written yet. It shows up here once it is.</div>' })}
  <div style="height:12px"></div>`;
}

// Career feats on a finished game (mockup 2b; server.js appGameFeats): your night when it made
// your Career highlights (with Share, moved here from the hero, and My highlights), then
// everyone's big nights in this game.
function nightCards(g) {
  const f = g.feats;
  if (!f || (!f.night && !f.big.length)) return '';
  const n = f.night;
  const mine = n ? `<section class="fc yn" id="your-night"><div class="kick">Your night</div>
    <div class="yn__tiles">${n.tiles.map(t => `<span><b class="num${t.hi ? ' is-hi' : ''}">${t.v}</b> <small>${esc(t.label)}</small></span>`).join('')}</div>
    ${n.rows.map(r => `<div class="yn__row"><span class="yn__ico">${icons.trophy}</span><span class="cell__t">${esc(r.t)}<small>${esc(r.s)}</small></span></div>`).join('')}
    <div class="yn__b">${g.shareHref ? `<a class="btn" href="${esc(g.shareHref)}">${icons.share}<span>Share my night</span></a>` : ''}${g.meHighlights ? `<a class="btn btn--ghost" href="${esc(g.meHighlights)}">My highlights</a>` : ''}</div>
  </section>` : '';
  const big = f.big.length ? `<section class="fc yn-big"><div class="kick">Big nights in this game</div>
    ${f.big.map(p => `<div class="yn-big__r">${appAvatar({ playerId: p.playerId, initials: p.initials, ring: p.ring, photoUrl: p.photoUrl })}<span class="cell__t">${p.me ? 'You' : esc(p.name)}<small>${esc(p.sub)}</small></span><b class="num">${p.v}<small>PTS</small></b></div>`).join('')}
  </section>` : '';
  return mine + big;
}

// A finished game's Review card (server.js appReviewCard, games admins only).
function reviewCard(r) {
  if (!r) return '';
  const go = (kind, label, primary) => `<form method="post" action="${esc(r.action)}"><input type="hidden" name="kind" value="${kind}"><button type="submit" class="btn${primary ? '' : ' btn--ghost'}">${esc(label)}</button></form>`;
  if (r.state === 'held') {
    const t = r.take;
    const take = !t ? '' : t.superAdmin
      ? `<button type="button" class="btn" data-adm-post="${esc(t.url)}" data-adm-body="${esc(JSON.stringify({ action: 'take' }))}" data-adm-ask-title="Take over from ${esc(r.holder)}?" data-adm-ask-yes="Take over" data-adm-ask-icon="flag" data-adm-ask="${esc(`${r.holder} gets a bell that you took the review. What their phone already sent stays in it.`)}" data-adm-done="You have the review">Take over</button>`
      : t.asked ? `<p class="foot-note" style="margin:0">You asked ${esc(r.holder)} to hand it over.</p>`
      : `<button type="button" class="btn btn--ghost" data-adm-post="${esc(t.url)}" data-adm-body="${esc(JSON.stringify({ action: 'ask' }))}" data-adm-done="Asked">Ask ${esc(r.holder)} to hand it over</button>`;
    return `<section class="fc rv-card"><div class="kick">Review</div><p><b>${esc(r.holder)}</b> is reviewing this game.</p><div class="rv-card__b">${take}${r.watch ? `<a class="btn btn--ghost" href="${esc(r.watch)}">Watch the review live</a>` : ''}</div></section>`;
  }
  // Its track at Game over: Publish (the site's publish route, public/app.js [data-adm-post]).
  const saveBtn = (final, label, primary) => `<button type="button" class="btn${primary ? '' : ' btn--ghost'}" data-adm-post="${esc(r.publish.url)}" data-adm-body="${esc(JSON.stringify({ pass: r.publish.pass, final }))}" data-adm-ask-title="Save the box score?" data-adm-ask-yes="Save it" data-adm-ask-icon="up" data-adm-ask="${esc(`${final === 'plays' ? `Final score ${r.publish.mismatch.plays.a}–${r.publish.mismatch.plays.b} from the plays. ` : final === 'typed' ? `Final score stays ${r.publish.mismatch.typed.a}–${r.publish.mismatch.typed.b}. ` : ''}${r.publish.hidden ? 'The stats go on the site and in the app once Visible to everyone is on; the POTG and recap come next' : 'The stats go on the site and in the app now; the POTG and recap come next'}`)}" data-adm-done="Box score saved">${esc(label)}</button>`;
  // The plays and the typed final differ: say so, and save with either one (Paolo, 2026-10-27).
  const mm = r.publish && r.publish.mismatch;
  const pub = !r.publish ? '' : mm
    ? `<p class="rv-card__mm">The plays add up to <b>${mm.plays.a}–${mm.plays.b}</b>; the final score says <b>${mm.typed.a}–${mm.typed.b}</b>.</p>${saveBtn('plays', `Save with ${mm.plays.a}–${mm.plays.b} (the plays)`, true)}${saveBtn('typed', `Save with ${mm.typed.a}–${mm.typed.b} (the final score)`, false)}`
    : saveBtn('', 'Save the box score', true);
  // A saved box score (Paolo, 2026-11-10): its stats state (Unofficial · Under review · Official),
  // the next step until the POTG and recap are in, and the actions: any games admin re-tracks
  // Unofficial or Under review stats; a stats approver makes them official, reopens official ones,
  // fixes the plays, and undoes a replace.
  if (r.state === 'saved') {
    const nx = r.next, ap = r.approver;
    const ask = (url, title, yes, body, done, label, primary) => `<button type="button" class="btn${primary ? '' : ' btn--ghost'}" data-adm-post="${esc(url)}" data-adm-ask-title="${esc(title)}" data-adm-ask-yes="${esc(yes)}" data-adm-ask-icon="flag" data-adm-ask="${esc(body)}" data-adm-done="${esc(done)}">${esc(label)}</button>`;
    const kick = r.stats === 'unofficial' ? 'Unofficial stats' : r.stats === 'review' ? 'Stats under review' : 'Official stats';
    const lead = r.stats === 'unofficial' ? `Published from the court by <b>${esc(r.by)}</b>. Players see <i>Unofficial stats</i> until ${ap ? 'you make them official' : 'a stats approver makes them official'}.`
      : r.stats === 'review' ? `Reopened for review by <b>${esc(r.by)}</b>. Players see <i>Stats under review</i> and keep this box score until it’s replaced.`
      : r.replaced ? `Box score replaced from the video re-track by <b>${esc(r.replaced.name)}</b>. The old one is kept on record.` : 'These stats are official.';
    const nextLine = nx ? ` ${!nx.potg && !nx.recap ? 'Next: the POTG and the recap.' : !nx.potg ? 'Next: the POTG.' : 'Next: the recap.'}` : '';
    const finishBtn = nx ? `<a class="btn" href="${esc(nx.href)}">${!nx.potg && !nx.recap ? 'Finish the game' : !nx.potg ? 'Pick the POTG' : 'Write the recap'}</a>` : '';
    const retrack = r.canRetrack ? go('video', r.retrack ? 'Continue the re-track' : 'Re-track from the video', !nx && !(ap && r.stats === 'unofficial')) : '';
    const makeOfficial = ap && r.stats === 'unofficial' ? ask(r.approve, 'Make the stats official?', 'Make official', 'The Unofficial stats tag comes off and the stats are final', 'Official', 'Make official', !nx) : '';
    const fix = ap && r.fix ? ask(r.fix, 'Fix the plays?', 'Fix the plays', 'The box score comes off while you fix the plays; the final score and picks stay', 'Fixing the plays', 'Fix the plays', false) : '';
    const keep = ap && r.stats === 'review' ? ask(r.approve, 'Keep as official?', 'Keep as official', 'The Stats under review tag comes off. The box score stays as it is', 'Kept as official', 'Keep as official', false) : '';
    const reopen = ap && r.stats === 'official' ? ask(r.reopen, 'Reopen for review?', 'Reopen', 'Players see Stats under review and keep this box score until it’s replaced. The other admins get a bell', 'Reopened for review', 'Reopen for review', false) : '';
    const undo = r.stats === 'official' && r.replaced && r.replaced.undo ? ask(r.replaced.undo, 'Undo the replace?', 'Undo it', 'The old box score comes back exactly as it was. The re-track is kept, to fix and replace again', 'Old box score back', 'Undo the replace', false) : '';
    return `<section class="fc rv-card"><div class="kick">${kick}</div><p>${lead}${nextLine}</p>
      <div class="rv-card__b">${finishBtn}${makeOfficial}${retrack}${keep}${fix}${reopen}${undo}${r.changes ? `<a class="btn btn--ghost" href="${esc(r.changes)}">See what changed</a>` : ''}</div>
      ${r.canRetrack ? `<p class="foot-note">The box score players see stays up while you re-track. Nothing changes until ${ap ? 'you replace it' : 'a stats approver replaces it'}.</p>` : ''}</section>`;
  }
  // Re-tracking a saved box score: how far, the two scores, Continue / Compare / Start over.
  if (r.state === 'mine' && r.bg) return `<section class="fc rv-card"><div class="rv-card__top"><span class="kick">Review · yours</span><span class="kick rv-card__at">${esc(r.at)} · ${r.pct}%</span></div>
    <p>${r.over ? (r.approver ? 'Your re-track is at Game over. Compare it with the saved box score, then replace it or keep the saved one.' : 'Your re-track is at Game over. Compare it with the saved box score; a stats approver replaces it.') : `You’re re-tracking it from the video. The saved box score is still the one players see${r.stats === 'review' ? ', tagged Stats under review' : r.stats === 'unofficial' ? ', tagged Unofficial stats' : ''}.`}</p>
    <div class="rv-bar" role="progressbar" aria-valuenow="${r.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Re-track progress"><i style="width:${r.pct}%"></i></div>
    <div class="rv-two"><div><span class="kick rt-kick--mut">Saved</span><b class="num">${r.saved.a}–${r.saved.b}</b><small>On the site</small></div><div><span class="kick">Re-track</span><b class="num">${r.re.a}–${r.re.b}</b><small>${r.over ? 'Game over' : 'So far · admins only'}</small></div></div>
    <div class="rv-card__b">${r.over ? `<a class="btn" href="${esc(r.compare)}">${r.approver ? 'Compare and finalize stats' : 'Compare'}</a>${go('video', 'Back to the re-track', false)}` : `${go('video', 'Continue the re-track', true)}<a class="btn btn--ghost" href="${esc(r.compare)}">Compare so far</a>`}</div>
    ${r.over ? `<p class="foot-note">${r.approver ? 'In the compare, replace the box score or keep the saved one: either one finalizes the stats (Official).' : 'A stats approver finalizes the stats from the compare.'}</p>` : ''}
    <div class="rv-card__foot"><button type="button" class="btn btn--plain rv-card__danger" data-adm-post="${esc(r.discard)}" data-adm-body="${esc(JSON.stringify({ action: 'discard' }))}" data-adm-ask-title="Start over?" data-adm-ask-yes="Start over" data-adm-ask-icon="flag" data-adm-ask="The re-track is thrown away (kept on record, never counted). The saved box score isn’t touched" data-adm-done="Re-track thrown away">Start over</button>${r.watch ? `<a class="btn btn--plain rv-card__mut" href="${esc(r.watch)}">Watch it live</a>` : ''}</div></section>`;
  if (r.state === 'mine') return `<section class="fc rv-card"><div class="kick">Review · yours</div><p>${r.publish ? `Your ${r.kind === 'video' ? 're-track' : 'review'} is at Game over. Save the box score, or go back in to fix plays.` : `You’re ${r.kind === 'video' ? 're-tracking it from the video' : 'checking the plays'}.`}</p><div class="rv-card__b">${pub}${go(r.kind || 'plays', 'Continue the review', !pub)}${r.watch ? `<a class="btn btn--ghost" href="${esc(r.watch)}">Watch it live</a>` : ''}</div></section>`;
  return `<section class="fc rv-card"><div class="kick">Review · admins</div>
    <p>${r.state === 'scored' ? 'This game was scored live. Check the plays, or re-track it from the video.' : r.hasBox ? 'This game’s box score came from wknd-stats. Re-track it from the video to check it; publishing the review replaces that box score (the final score stays).' : 'This game has a final score but no plays. Fill in the box score: re-track it from the video, or enter the plays.'}</p>
    <div class="rv-card__b">${go('video', 'Re-track from the video', r.video)}${go('plays', r.state === 'scored' ? 'Check the plays' : 'Enter the plays', !r.video)}</div>
    ${r.video ? '' : '<p class="foot-note">No video on this game yet: add its YouTube link on the site’s admin to re-track from it.</p>'}</section>`;
}

// A news post. bodyHtml is the admin-written article, rendered as the site renders it.
export function appPostPage({ title, when, bodyHtml, back }) {
  return `${navbar(back, 'News')}
  <article class="fc art post">
    <div class="kick">News · ${esc(when)}</div>
    <h1>${esc(title)}</h1>
    <div class="post__body">${bodyHtml}</div>
  </article>
  <div style="height:12px"></div>`;
}

// ── The next game day (Home's rail and the game preview screen) ──
const ring = t => `<span class="rc__ring" style="--c:${esc(t.color)}">${esc(t.name.slice(0, 2))}</span>`;
const matchup = g => `<div class="rc__mu">
    <div class="rc__tm">${ring(g.a)}<b>${esc(g.a.name)}</b><small>${esc(g.a.rec || ' ')}</small></div>
    <span class="rc__vs">VS</span>
    <div class="rc__tm">${ring(g.b)}<b>${esc(g.b.name)}</b><small>${esc(g.b.rec || ' ')}</small></div>
  </div>`;
const formChips = f => `<span class="form">${String(f || '').split('').map(x => `<i class="${x === 'W' ? 'w' : 'l'}">${x}</i>`).join('')}</span>`;
const pickedLine = g => {
  const n = g.counts.a + g.counts.b;
  return g.myPick ? `You${n > 1 ? ` + ${n - 1}` : ''} picked` : n ? `${n} picked · tap a team` : 'Be the first to pick';
};

// A pick card for the rail: same buttons and data as views/app/picks.js (public/app.js
// initPicks saves them), plus Preview ›.
function railPickCard(g) {
  return `<section class="rc pick" data-pick-game="${esc(g.id)}" data-pick-a="${esc(g.a.name)}" data-pick-b="${esc(g.b.name)}" data-close-label="${esc(g.closeLabel)}"${mgAttrs(g)}>
    <div class="rc__top"><span class="kick">${esc([g.title, g.tip].filter(Boolean).join(' · '))}</span>${g.closeAt ? `<span class="rc__clock" data-close-at="${g.closeAt}"></span>` : ''}</div>
    ${matchup(g)}
    <div class="pick__opts">${pickOption(g, 'a')}${pickOption(g, 'b')}</div>
    ${marginLine(g)}
    <div class="rc__foot"><span>${pickedLine(g)}</span><a href="/app/games/${encodeURIComponent(g.id)}?from=home">Preview ›</a></div>
    <p class="pick__msg" data-pick-msg hidden></p>
  </section>`;
}

// Being scored: the live score (the card opens the live game).
function railLiveCard(g) {
  const mine = g.myPick ? (g.myPick === 'a' ? g.a : g.b) : null;
  const side = (t, n) => `<div class="rc-live__t"><span class="dot" style="--c:${esc(t.color)}"></span><span>${esc(t.name)}</span><b class="num">${n}</b></div>`;
  return `<a class="rc rc--live" href="/app/games/${encodeURIComponent(g.id)}?from=home">
    <div class="rc__top"><span class="kick live-kick">Live</span><span class="rc__tag num">${esc(g.live.when)}</span></div>
    ${side(g.a, g.live.a)}${side(g.b, g.live.b)}
    <div class="rc__foot"><span>${mine ? `Your pick: <b style="color:${esc(mine.color)}">●</b> ${esc(mine.name)}` : 'You didn\'t pick this one'}</span><span class="rc__go">Watch live ›</span></div>
  </a>`;
}
// Home's live card: games being scored right now (server.js /app/live-now), in the finished
// game's card design (gameHero: the photo, both teams, the score), LIVE blinking red.
export function appLiveNow(cards) {
  return cards.map(c => { const href = c.href || `/app/games/${encodeURIComponent(c.id)}?from=home`; return `<article class="sx gx gx--live${c.review ? ' gx--review' : ''}"><a class="gx__link" href="${esc(href)}">
    ${gameHero({ kicker: c.kicker, when: c.when, media: c.media, live: !c.review, inReview: !!c.review, a: { ...c.a, won: c.a.score > c.b.score }, b: { ...c.b, won: c.b.score > c.a.score } })}
    ${c.line ? `<div class="sx__body"><p class="gx__ex live-now__line">${esc(c.line)}</p></div>` : ''}
  </a><div class="sx__act"><a class="btn btn--ghost" href="${esc(href)}">${c.review ? 'Watch the review' : 'Watch live'}</a></div></article>`; }).join('');
}
// Picks closed: the preview, with the player's pick.
function railPreviewCard(g) {
  const p = g.preview || {};
  const mine = g.myPick ? (g.myPick === 'a' ? g.a : g.b) : null;
  const w = (p.watch || []).filter(Boolean);
  return `<a class="rc rc--pv" href="/app/games/${encodeURIComponent(g.id)}?from=home">
    <div class="rc__top"><span class="kick">Preview${g.tip ? ` · ${esc(g.tip)}` : ''}</span><span class="rc__tag">Picks closed</span></div>
    ${matchup(g)}
    ${p.last ? `<div class="pv__line"><span>Last met</span><b>${esc(p.last.text)} · ${esc(p.last.date)}</b></div>` : '<div class="pv__line"><span>First meeting</span><b>New matchup</b></div>'}
    ${p.formA || p.formB ? `<div class="pv__line"><span>Last 5</span>${formChips(p.formA)}${formChips(p.formB)}</div>` : ''}
    ${w.length ? `<div class="pv__watch">${w.map(x => `<span>${esc(x.name)} <small>${esc(x.line)}</small></span>`).join('')}</div>` : ''}
    <div class="rc__foot"><span>${mine ? `Your pick: <b style="color:${esc(mine.color)}">●</b> ${esc(mine.name)}` : 'You didn\'t pick this one'}</span><span class="rc__go">Preview ›</span></div>
  </a>`;
}

// cards: app picks shaping (server.js appPickGame), closed ones with .preview (appPreview).
export function appRail({ dayLabel, cards }) {
  if (!cards.length) return '';
  const open = cards.some(c => !c.closed);
  const one = cards.length === 1;
  return `<div class="rail-h"><b>${open ? `Who wins? · ${esc(dayLabel)}` : `${esc(dayLabel)}'s games`}</b><a href="/app/picks">${open ? 'All picks' : 'Picks'} ›</a></div>
  <div class="rail${one ? ' rail--one' : ''}" data-rail>${cards.map(c => (c.live ? railLiveCard(c) : c.closed ? railPreviewCard(c) : railPickCard(c))).join('')}${one ? '' : '<a class="rc rc--end" href="/app/picks"><i>›</i>Pickmaster<br>&amp; all games</a>'}</div>
  ${one ? '' : `<div class="dots" data-rail-dots>${cards.map((c, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>`}`;
}

// ── Live: while the game is being scored (lib/live-score.js liveScoreData), before publish ──
// The site's live view, app-styled: the score on the hero, team fouls and timeouts, the line
// score, the box score (the finished game's own table) and the play-by-play. "In review" from the final till
// published. public/live-score.js swaps both parts in as plays arrive.
export function appLiveParts(l, { meId = '', myTeamId = '', extras = null } = {}) {
  const side = t => ({ ...t, won: t.score >= (t === l.a ? l.b : l.a).score });
  const a = side(l.a), b = side(l.b);
  const tf = t => `<div class="lv-tf__t"><span class="dot" style="--c:${esc(t.color)}"></span><span>${t.fouls} foul${t.fouls === 1 ? '' : 's'}${t.penalty ? ' · <b>Penalty</b>' : t.penaltyNext ? ' · <b>Penalty next</b>' : ''}</span><span class="mut">${t.toLeft} TO left</span></div>`;
  const hero = `<section class="sx gx gx--screen lv">
    ${gameHero({ kicker: l.ended ? 'Final · in review' : 'Live', when: liveWhen(l), live: !l.ended, inReview: l.ended, a: { ...a, won: a.score >= b.score }, b: { ...b, won: b.score >= a.score } })}
    <div class="sx__body">
      <div class="lv-tf">${tf(a)}${tf(b)}</div>
      ${lineScore(a, b, l.quarters)}
      <p class="foot-note">${l.ended ? 'Scored live and now in review. Official once it’s published.' : 'Updates as the scorer logs each play. Clock as of the last play.'}</p>
    </div>
  </section>`;
  const row = p => `<div class="lv-pl${p.end ? ' lv-pl--end' : ''}" data-lv-play="${esc(p.id)}">
      <span class="lv-pl__t">${esc(p.period)}${p.clock ? ` <small>${esc(p.clock)}</small>` : ''}</span>
      <span class="lv-pl__x">${p.end ? '' : `<span class="dot" style="--c:${esc(p.side === 'b' ? b.color : p.side === 'a' ? a.color : '#5b6475')}"></span>`}<b>${esc(p.who)}</b>${p.what ? ` ${esc(p.what)}` : ''}</span>
      <span class="lv-pl__s num${p.scoring ? ' is-score' : ''}">${p.score.a}–${p.score.b}</span></div>`;
  const box = a.rows.length + b.rows.length ? boxCard([a, b], meId, myTeamId, []) : '';
  const body = `${liveExtrasHtml(extras, l)}${box}
  <section class="fc gr" id="lv-plays">
    <div class="gr-head"><span class="kick">Play-by-play</span><span class="gr-hint">${l.count} so far</span></div>
    <div class="lv-scroll" data-lv-scroll>${l.plays.map(row).join('') || '<p class="gr-note">Plays show here as they’re scored.</p>'}</div>
    <p class="gr-note gr-note--foot">${l.ended ? 'In review: these stats can still change until the game is published.' : 'Updates with every play.'} Season stats, picks and the recap come once it’s published.</p>
  </section>`;
  return { hero, body };
}

// Before tip-off: the game's preview. pick: the pick card while picks are open (or the pick
// made); preview: server.js appPreview.
// thread: appThreadData (server.js) — the game's comments, the same thread as the site's
// pre-game talk; null while it's live (the live chat is the talk then) or comments are off.
export function appGamePreviewPage({ back, title, kicker, meta, court = '', a, b, pick, preview: p, lastHref, scoreHref = '', scoreOpens = 0, scoreOpensLabel = '', live = null, reviewLive = false, review = null, chat = null, thread = null }) {
  const w = (p.watch || []).filter(Boolean);
  // The section bar (the finished game's, sticky, lights the section in view), once there are
  // three or more sections below the top. Live: the live screen's own sections (the cards it
  // has), then one Preview chip for the pre-game sections below (Paolo, 2026-10-26: it showed
  // the preview's sections only). Before tip-off: the preview's.
  const LIVE = [['lx-odds', 'Win odds'], ['lx-mom', 'Momentum'], ['lx-hot', 'Who’s hot'], ['lx-pace', 'Pace'], ['lx-picks', 'Picks'], ['gr-box', 'Box score'], ['lv-plays', 'Plays']];
  const chips = live?.parts
    ? [...LIVE.filter(([id]) => live.parts.body.includes(`id="${id}"`)), [p.story ? 'pv-story' : 'pv-matchup', 'Preview']]
    : [p.story ? ['pv-story', 'Storyline'] : null, ['pv-matchup', 'Matchup'], w.length ? ['pv-watch', 'Players to watch'] : null, thread ? ['comments', 'Comments'] : null].filter(Boolean);
  const bar = chips.length > 2 ? jumpBar(chips) : '';
  // While there's a pick card it is the top of the screen (it has the matchup, day and time).
  return `${navbar(back, title)}
  ${reviewLive ? '<div class="msg msg--warn review-live">Review, watched live. Only admins see this, and it isn’t in the feed. Switch it off on the game’s Scoring tab.</div>' : ''}
  ${reviewCard(review)}
  ${scoreHref && !reviewLive ? (scoreOpens > Date.now()
    // Locked until 2 hours before tip-off (Paolo, 2026-10-30). public/app.js initScoreStart
    // turns it on at that time (on the phone's clock, so a kept copy does too) and keeps the
    // scorer on the phone meanwhile, so it opens with no signal at the court.
    ? `<div class="sc-start" data-sc-opens="${scoreOpens}" data-sc-href="${esc(scoreHref)}" data-sc-go="${esc(`${icons.play}<span>Start scoring</span>`)}"><button type="button" class="btn" disabled>${icons.clock}<span>${esc(scoreOpensLabel)}</span></button><p class="foot-note">You’re a scorer for this game. Scoring opens 2 hours before tip-off, and works with no signal.</p></div>`
    : `<div class="sc-start"><a class="btn" href="${esc(scoreHref)}">${icons.play}<span>Start scoring</span></a><p class="foot-note">You’re a scorer for this game. It works with no signal once it’s open.</p></div>`) : ''}
  ${live ? `<div data-live-src="${esc(live.src)}" data-live-ws="${esc(live.ws)}">${live.parts ? `<div data-live="hero">${live.parts.hero}</div>${bar}<div data-live="body">${live.parts.body}</div>` : ''}</div>` : ''}
  ${live?.parts ? '' : pick ? `<div class="pv-pick">${pickCard(pick)}</div>${court ? `<p class="foot-note" style="margin-top:-4px;margin-bottom:12px">At ${esc(court)}</p>` : ''}` : `<section class="fc glow game-hero">
    <div class="fc__top"><span class="kick">Preview · ${esc(kicker)}</span></div>
    ${matchup({ a, b })}
    <p class="mut game-hero__meta">${esc(meta)}</p>
  </section>`}
  ${live?.parts ? '' : bar}
  ${p.story ? `<section class="fc art" id="pv-story"><div class="kick">Storyline</div><h2>${esc(p.story.headline)}</h2>${p.story.body ? `<p>${esc(p.story.body)}</p>` : ''}</section>` : ''}
  <section class="fc art" id="pv-matchup">
    <div class="kick">The matchup</div>
    <div class="pv__line"><span>Records</span><b>${esc(a.name)} ${esc(a.rec || '–')} · ${esc(b.name)} ${esc(b.rec || '–')}</b></div>
    ${p.formA || p.formB ? `<div class="pv__line"><span>Last 5</span><span class="pv__forms"><span>${esc(a.name)} ${formChips(p.formA)}</span><span>${esc(b.name)} ${formChips(p.formB)}</span></span></div>` : ''}
    ${p.last ? `<a class="pv__line" href="${esc(lastHref)}"><span>Last met</span><b>${esc(p.last.text)} · ${esc(p.last.date)} ›</b></a>` : '<div class="pv__line"><span>Last met</span><b>First meeting</b></div>'}
    ${p.series ? `<div class="pv__line"><span>All-time series</span><b>${esc(p.series)}</b></div>` : ''}
  </section>
  ${w.length ? `<section class="fc art" id="pv-watch"><div class="kick">Players to watch</div>${w.map(x => potgStrip(x, '')).join('')}</section>` : ''}
  ${thread ? `<section class="fc art th-sec" id="comments">
      <div class="kick">Comments<span data-th-count-label>${thread.count ? ` · ${thread.count}` : ''}</span></div>
      ${appThreadPanel(thread)}
    </section>` : ''}
  <div style="height:12px"></div>${chat ? liveChatHtml(chat) : ''}`;
}
