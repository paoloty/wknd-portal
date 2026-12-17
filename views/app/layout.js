// Shell for the players-only app at /app (public/app.css, public/app.js, /app/sw.js).
// Every app page returns appPage({ ... }) — the full HTML document — instead of going
// through views/layout.js: no site header, footer or banners, a bottom tab bar instead.
import { escHtml } from '../layout.js';

export const esc = escHtml;

export const ballSvg = '<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><circle cx="50" cy="50" r="48" fill="#f59332"/><g fill="none" stroke="#0a0e16" stroke-width="6" stroke-linecap="round"><path d="M50 3V97M3 50H97M17 13Q41 50 17 87M83 13Q59 50 83 87"/></g></svg>';

// The site's wordmark; the outline "PLAYOFFS" ribbon while playoff mode is on.
export function appLogo(phase = null) {
  // Before a new season's opening Sunday (server.js appPreseason): "Season 5" on the ribbon.
  const ss = /^season:(\d+)$/.exec(String(phase || ''));
  if (ss) return `<span class="logo" aria-label="WKND Basketball, Season ${ss[1]}"><span class="logo__mark">WKND${ballSvg}</span><span class="logo__ribbon" aria-hidden="true"><span>Season ${ss[1]}</span></span></span>`;
  if (phase === 'playoffs') return `<span class="logo" aria-label="WKND Basketball"><span class="logo__mark">WKND${ballSvg}</span><span class="logo__ribbon" aria-hidden="true"><span>Playoffs</span></span></span>`;
  return `<span class="logo" aria-label="WKND Basketball"><span class="logo__mark">WKND${ballSvg}</span></span>`;
}

const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
export const icons = {
  home: svg('<path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z"/>'),
  team: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>'),
  me: svg('<path d="M4 20h16M7 17V10M12 17V5M17 17v-5"/>'),
  tablet: svg('<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M10.5 18h3"/>'),
  ball: svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5v17M6 5.8c2.6 3.4 2.6 9 0 12.4M18 5.8c-2.6 3.4-2.6 9 0 12.4"/>'),
  bell: svg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
  more: svg('<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>'),
  target: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  wallet: svg('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 14.5h1.5"/>'),
  form: svg('<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 8.5h6M9 12h6M9 15.5h3"/>'),
  shirt: svg('<path d="M8 4 3.5 7l2 4L8 10v10h8V10l2.5 1 2-4L16 4c-.5 1.5-2 2.5-4 2.5S8.5 5.5 8 4z"/>'),
  scale: svg('<path d="M12 4v16M7 20h10M5 8h14M5 8l-2.5 6a3 3 0 0 0 5 0zM19 8l-2.5 6a3 3 0 0 0 5 0z"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>'),
  camera: svg('<rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  globe: svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17"/>'),
  door: svg('<path d="M14 4H6v16h8M10 12h10M17 9l3 3-3 3"/>'),
  ext: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/>', 'style="width:15px;height:15px;color:var(--subtle)"'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  share: svg('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 11v9h14v-9"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'stroke-width="2.6"'),
  picks: svg('<path d="M9 11.5l2.2 2.2L15.5 9.4"/><rect x="4" y="3.5" width="16" height="17" rx="3"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  // Line icons in place of emoji (Fable style audit, 2026-10-24): emoji are full colour and
  // bring red/orange in beside the amber.
  flame: svg('<path d="M12 3c1 3.5 5 5 5 10a5 5 0 0 1-10 0c0-2.2 1.2-3.6 2.4-4.6.1 1.8 1 3 2.1 3.3C11 9.5 10.6 6.5 12 3z"/>'),
  comment: svg('<path d="M20 12a7.5 7.5 0 0 1-11 6.6L4 20l1.4-4.6A7.5 7.5 0 1 1 20 12z"/>'),
  pin: svg('<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  megaphone: svg('<path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
  layers: svg('<rect x="4" y="3" width="7" height="11" rx="1.5"/><rect x="13" y="3" width="7" height="7" rx="1.5"/><rect x="13" y="12" width="7" height="9" rx="1.5"/><rect x="4" y="16" width="7" height="5" rx="1.5"/>'),
  palette: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1.2" fill="currentColor"/><circle cx="12" cy="7.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="10" r="1.2" fill="currentColor"/>'),
  image: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 8"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  pen: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 'stroke-width="2.4"'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  trophy: svg('<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>'),
  at: svg('<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5v4.75a2.25 2.25 0 0 0 4.5 0V12a8 8 0 1 0-3.2 6.4"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  pinned: svg('<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>'),
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  faceid: svg('<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M12 9v4h-1M9 15.5c1.8 1.4 4.2 1.4 6 0"/>'),
  book: svg('<path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z"/><path d="M5 20.5A2.5 2.5 0 0 0 7.5 23H19M9 7.5h6"/>'),
  chat: svg('<path d="M4 5.5h16v10.5H9.5L4 20z"/>'),
};
// The app keeps players inside it: only links to /app screens are tappable. Rows about
// something not built into the app yet (balance, sign-ups, picks) show as information with
// a "Soon" pill, and "Open full site" in More is the one way out.
export const isAppHref = h => /^\/app(\/|$|\?)/.test(String(h || ''));
export const soonTag = '<span class="tag-muted">Soon</span>';
// A list that loads itself: the screen arrives with placeholder rows and public/app.js
// fetches src, which answers JSON { html, next } — rows to append and the URL of the next
// page (null at the end). More pages load as the player scrolls near the bottom. Use it for
// anything long (notifications now, the feed later) so the screen opens at once.
// cards: the rows are cards (the feed) rather than cells in one grouped list.
// plain: the rows bring their own .group boxes (the notifications list, grouped by day).
// first: the first page already drawn by the server ({ html, next }): the list starts from it
// (data-lazy-next) and only fetches what comes after.
export function lazyList({ src, empty = 'Nothing yet.', rows = 6, cards = false, plain = false, first = null }) {
  const skel = cards
    ? Array.from({ length: 2 }, () => '<div class="fc skel-card"><span class="skel skel--line skel--short"></span><span class="skel skel--block"></span><span class="skel skel--line"></span><span class="skel skel--line skel--short"></span></div>').join('')
    : Array.from({ length: rows }, () => '<div class="cell skel-row"><span class="skel skel--dot"></span><span class="cell__t"><span class="skel skel--line"></span><span class="skel skel--line skel--short"></span></span></div>').join('');
  const box = cards ? 'feed' : 'group';
  if (first) {
    return `<div class="lazy" data-lazy-src="${esc(src)}" data-lazy-empty="${esc(empty)}" data-lazy-next="${esc(first.next || '')}" data-lazy-inline>
    <div class="${plain ? '' : `${box} `}lazy__items"${first.html ? '' : ' hidden'}>${first.html}</div>
    <div class="lazy__end${first.html ? '' : ' empty'}" aria-live="polite">${first.html ? '' : esc(empty)}</div>
  </div>`;
  }
  return `<div class="lazy" data-lazy-src="${esc(src)}" data-lazy-empty="${esc(empty)}">
    <div class="${plain ? '' : `${box} `}lazy__items" hidden></div>
    <div class="${box} lazy__skel" aria-hidden="true">${skel}</div>
    <div class="lazy__end" aria-live="polite"></div>
  </div>`;
}

export const chev = '<svg class="chev" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 1.5 6.5 6.5l-5 5"/></svg>';
export const backChev = '<svg viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2 2 10l8 8"/></svg>';

// Order per Fable's nav audit (2026-12-17, direction A, mockup claude.ai/artifact/9FeeRcNNnUdR7TiibWp2x6):
// Home, Papawis (it runs all year), Picks, League (was My Team: My Team / Standings / Games /
// Leaders), Me. Settings live under Me (gear); the bell sits in every tab's header (BELL_SLOT).
// Keep public/app.js ROOTS in step.
const TABS = [
  { key: 'home', href: '/app', label: 'Home', icon: icons.home },
  { key: 'papawis', href: '/app/papawis', label: 'Papawis', icon: icons.ball },
  { key: 'picks', href: '/app/picks', label: 'Picks', icon: icons.picks },
  { key: 'team', href: '/app/team', label: 'League', icon: icons.trophy },
  { key: 'me', href: '/app/me', label: 'Me', icon: icons.user },
];

// Where a tab screen's header wants the bell: server.js sendTab fills in the first one with the
// player's unread count (bellLink), so no view needs it passed in.
export const BELL_SLOT = '<!--app-bell-->';
export const bellLink = (unread = 0, from = '') => `<a class="bell" href="/app/notifications${from ? `?from=${esc(from)}` : ''}" aria-label="Notifications${unread ? `, ${unread} unread` : ''}">${icons.bell}${unread ? `<span class="badge-dot">${unread > 9 ? '9+' : unread}</span>` : ''}</a>`;
// A tab's large title: the title (and a line under it), then the icons on the right, the bell
// last. right: more icons (Me's gear, Papawis's New run).
export const tabHeader = (title, { sub = '', right = '' } = {}) => `<header class="lt">${sub ? `<div><h1>${esc(title)}</h1><div class="lt__sub">${sub}</div></div>` : `<h1>${esc(title)}</h1>`}<span class="lt__icons">${right}${BELL_SLOT}</span></header>`;

// The player's avatar: photo inside a ring in their team colour, initials underneath as
// the fallback while (or if) the photo doesn't load.
export function appAvatar({ playerId, initials = '', ring = '', size = '', badge = 0, photoUrl = '' }) {
  const cls = size ? ` avatar--${size}` : '';
  const img = playerId ? `<img src="${esc(photoUrl)}" alt="" onerror="this.remove()">` : '';
  const b = badge ? `<span class="badge-dot">${badge > 9 ? '9+' : badge}</span>` : '';
  // data-pid: tapping a face opens the player's profile (public/app.js), unless it sits in a link.
  return `<span class="avatar-wrap"${playerId ? ` data-pid="${esc(playerId)}"` : ''}><span class="avatar${cls}" style="--ring:${esc(ring || 'var(--subtle)')}">${esc(initials)}${img}</span>${b}</span>`;
}

// "Install the app" wall (installWall: the app_require_install setting). On a phone the app
// only runs from the home screen: in a phone browser — or the in-app browser of Messenger,
// Facebook or Instagram, where installing isn't possible — this screen replaces it. Shown
// before sign-in too: on iPhone the installed app has its own sign-in, separate from Safari.
// A computer's browser is never walled, so admins can test there. The head script decides
// before the first paint (html.needs-install + iw-ios / iw-android / iw-inapp).
const INSTALL_DETECT = `<script>(function(){try{var d=document.documentElement,ua=navigator.userAgent;
var sa=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
var ios=/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1),android=/Android/.test(ua);
if(sa||!(ios||android))return;
d.classList.add('needs-install',/FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|MessengerForiOS|Line\\//.test(ua)?'iw-inapp':ios?'iw-ios':'iw-android',ios?'iw-is-ios':'iw-is-android');}catch(e){}})();</script>`;
// installWall 'all' (the season sign-up, app-only): walled on a computer too, even the app
// installed there from Chrome (Paolo, 2026-11-09: sign up on the phone), where the wall shows a
// QR code to open it on the phone instead of the install steps.
const INSTALL_DETECT_ALL = INSTALL_DETECT.replace('if(sa||!(ios||android))return;', "if(!(ios||android)){d.classList.add('needs-install','iw-desktop');return;}if(sa)return;");

const shareGlyph = '<svg class="iw-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 11v9h14v-9"/></svg>';
const dotsGlyph = '<svg class="iw-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
const moreGlyph = '<svg class="iw-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

// signup: reached from the season sign-up (installWall 'all'): it says why, and adds what to do
// once installed: sign in to the app with a code made for them (iPhone keeps the app's sign-in
// apart from Safari's; POST /app/signup/login-code), then tap the sign-up on Home.
function installWallHtml(qr = '', signup = false) {
  const after = signup ? `<div class="iw-card iw-after iw-only-ios-browser iw-only-android-browser">
    <div class="kick">Then, in the app</div>
    <ol class="iw-steps">
      <li><span class="iw-n">4</span><span>Tap <b>Email me a sign-in code instead</b>, enter your email, then this code: <b class="iw-code" data-iw-code>··· ···</b></span></li>
      <li><span class="iw-n">5</span><span>Tap <b>Season sign-up</b> at the top of Home</span></li>
    </ol>
    <p class="iw-alt">The code works for 30 minutes. Already signed in to the app? Skip to 5.</p>
  </div>` : '';
  return `<section class="install-wall" aria-label="Install the WKND app">
  <div class="iw-card iw-only-desktop">
    <div class="kick">Season sign-ups are in the app</div>
    <h1>Sign up on your phone</h1>
    <p>Sign-ups happen in the WKND app, which runs on your phone. Scan this with your phone's camera, then add WKND to your home screen.</p>
    ${qr ? `<img class="iw-qr" src="${esc(qr)}" alt="QR code that opens the sign-up on your phone" width="200" height="200">` : ''}
    <p class="iw-alt">Or open <b>wkndbasketball.com/app</b> on your phone.</p>
  </div>
  <div class="iw-top">
    <span class="iw-icon"><img src="/app-icon-180.png?v=2" alt="" width="72" height="72"></span>
    <h1>Install the<br><em>WKND app</em></h1>
    <p class="iw-lede">${signup ? 'Season sign-ups are in the app. ' : ''}The players app works from your home screen, not the browser. It takes 10 seconds.</p>
  </div>

  <div class="iw-card iw-only-inapp">
    <div class="kick">Open it in your browser first</div>
    <p>You're inside Messenger, Facebook or Instagram, which can't install apps.</p>
    <ol class="iw-steps">
      <li><span class="iw-n">1</span><span class="iw-only-ios">Tap ${moreGlyph} at the top or bottom, then <b>Open in Safari</b> (or <b>Open in external browser</b>)</span><span class="iw-only-android">Tap ${dotsGlyph} at the top, then <b>Open in Chrome</b> (or <b>Open in browser</b>)</span></li>
      <li><span class="iw-n">2</span><span>Follow the steps there to add it to your home screen</span></li>
    </ol>
    <button class="btn btn--ghost" type="button" data-iw-copy>Copy link</button>
    <p class="iw-hint" data-iw-copied hidden>Copied. Paste it into <span class="iw-only-ios">Safari</span><span class="iw-only-android">Chrome</span>.</p>
  </div>

  <div class="iw-card iw-only-ios-browser">
    <div class="kick">On iPhone</div>
    <ol class="iw-steps">
      <li><span class="iw-n">1</span><span>Tap <span class="iw-pill">${shareGlyph} Share</span> in Safari's toolbar. Don't see it? Tap ${moreGlyph} first.</span></li>
      <li><span class="iw-n">2</span><span>Scroll down and tap <b>Add to Home Screen</b></span></li>
      <li><span class="iw-n">3</span><span>Tap <b>Add</b>, then open <b>WKND</b> from your home screen</span></li>
    </ol>
  </div>

  <div class="iw-card iw-only-android-browser">
    <div class="kick">On Android</div>
    <button class="btn" type="button" data-iw-install hidden>Install the app</button>
    <p class="iw-hint" data-iw-installed hidden>Installed. Now open <b>WKND</b> from your home screen.</p>
    <ol class="iw-steps" data-iw-manual>
      <li><span class="iw-n">1</span><span>Tap ${dotsGlyph} at the top right of Chrome</span></li>
      <li><span class="iw-n">2</span><span>Tap <b>Install app</b> or <b>Add to Home screen</b></span></li>
      <li><span class="iw-n">3</span><span>Open <b>WKND</b> from your home screen</span></li>
    </ol>
  </div>
  ${after}

  <div class="iw-note"><b>Already added it?</b> Close this and open the <b>WKND</b> icon on your home screen. The app doesn't work from the browser or Messenger.</div>
  <div class="iw-note iw-note--plain"><b>Icon opens the website instead?</b> It was added from another page. Press and hold it, tap <b>Remove App</b> (or <b>Remove</b>), then add it again from this screen.</div>
  <div class="iw-arrow iw-only-ios-browser" aria-hidden="true">${shareGlyph}</div>
</section>${signup ? INSTALL_CODE_SCRIPT : ''}`;
}
// Step 4's sign-in code, asked for only when the install screen really shows on a phone.
const INSTALL_CODE_SCRIPT = `<script>(function(){var d=document.documentElement;if(!d.classList.contains('needs-install')||d.classList.contains('iw-desktop'))return;
fetch('/app/signup/login-code',{method:'POST',credentials:'same-origin'}).then(function(r){return r.ok?r.json():null;}).then(function(j){if(!j)return;
var c=j.code.slice(0,3)+' '+j.code.slice(3);document.querySelectorAll('[data-iw-code]').forEach(function(e){e.textContent=c;});}).catch(function(){});})();</script>`;

// tab: which tab is lit ('' = none, e.g. sign-in and setup, which also drop the tab bar).
// badges: { picks, me } counts on those tabs: picks = open games not picked yet (amber, needs
// attention), me = the To do list (views/app/home.js appTodos order): amber, red (meLate) once something on it is late.
// who: an opaque tag for the signed-in player (server.js sendTab). With app-time (when the
// server built the page) it tells public/app.js a screen came from the phone's copy, and
// whether that copy belongs to someone else.
// test: '' on the live site; elsewhere "Test server · <branch>" (server.js appTestLabel), shown as a
// pill at the top and in the home-screen name.
// ga: server.js buildAppGaSnippet (signed-in players on the live domain, unless they turned
// Analytics off), or ''.
// bk: the player's id when the Barkadahan is on (public/app.js opens the live connection), else ''.
// The fonts every screen draws with, asked for alongside the CSS instead of after it's read
// (a round trip of fallback numbers on a cold open): Saira Condensed 600/700 (latin) for
// numerals and labels, Archivo 900 italic for the logo. Keep in step with public/fonts/fonts.css.
const FONT_PRELOADS = ['sairacondensed-EJRLQgErUN8XuHNEtX81i9TmEkrnfc9Q962f', 'sairacondensed-EJRLQgErUN8XuHNEtX81i9TmEkrnGc5Q962f', 'archivo-k3k8o8UDI-1M0wlSfdzyIEkpwTM29hr-8mTYIRyOSVz60_PG_HAotCdrD08']
  .map(f => `<link rel="preload" href="/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`).join('\n  ');

export function appPage({ title = 'WKND', tab = '', body = '', bare = false, ver = '', bodyClass = '', installWall = false, installQr = '', badges = {}, who = '', test = '', ga = '', bk = '' }) {
  const badge = key => {
    const n = Number(badges[key]) || 0;
    return n ? `<span class="tab__badge tab__badge--${key === 'me' && badges.meLate ? 'err' : 'warn'}" aria-label="${n} waiting">${n > 9 ? '9+' : n}</span>` : '';
  };
  const tabbar = bare ? '' : `<nav class="tabbar" aria-label="App" data-unread="${Number(badges.unread) || 0}">${TABS.map(t =>
    `<a class="tab${t.key === tab ? ' is-on' : ''}" href="${t.href}"${t.key === tab ? ' aria-current="page"' : ''}><span class="tab__ico">${t.icon}${badge(t.key)}</span><span>${t.label}</span></a>`).join('')}</nav>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="robots" content="noindex, nofollow">
  <meta name="app-ver" content="${esc(ver)}">
  <meta name="app-time" content="${Date.now()}">
  <meta name="app-who" content="${esc(who)}">${bk ? `
  <meta name="app-bk" content="${esc(bk)}">` : ''}
  <meta name="theme-color" content="#f3f4f7" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0a0e16" media="(prefers-color-scheme: dark)">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="${test ? 'WKND Test' : 'WKND'}">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="format-detection" content="telephone=no">
  <link rel="manifest" href="/app/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/app-icon-180.png?v=2">
  <link rel="icon" href="/favicon-32.png?v=2" type="image/png" sizes="32x32">
  <link rel="icon" href="/favicon-16.png?v=2" type="image/png" sizes="16x16">
  <script>try{var t=localStorage.getItem('wknd-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);}catch(e){}</script>
  ${installWall === 'all' ? INSTALL_DETECT_ALL : installWall ? INSTALL_DETECT : ''}
  <link rel="preload" href="/fonts/fonts.css" as="style">
  ${FONT_PRELOADS}
  <link rel="stylesheet" href="/fonts/fonts.css">
  <link rel="stylesheet" href="/app.css?v=${esc(ver)}">
  ${ga}
</head>
<body class="${esc(bodyClass)}">
  ${installWall ? installWallHtml(installQr, installWall === 'all') : ''}
  ${test ? `<div class="test-pill" role="status">${esc(test)}</div>` : ''}
  <main class="app${bare ? ' app--bare' : ''}">${body}</main>
  ${tabbar}
  <script src="/table-scroll.js?v=${esc(ver)}" defer></script>
  <script src="/player-cards.js?v=${esc(ver)}" defer></script>
  <script src="/signup.js?v=${esc(ver)}" defer></script>
  <script src="/jersey-form.js?v=${esc(ver)}" defer></script>
  <script src="/app.js?v=${esc(ver)}" defer></script>
</body>
</html>`;
}
