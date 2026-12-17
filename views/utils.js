import { escHtml } from './layout.js';
import { parseWriteup } from '../lib/writeup.js';

export const TEAM_COLORS = {
  WHITE:  '#d7dce5',
  BLACK:  '#4a5263',
  BLUE:   '#4a90e2',
  MAROON: '#b0455a',
};

// Shared between the admin ledger's manual-entry form and the player-facing settle-balance
// form, so a category picked by a player matches exactly what admin sees/filters by.
export const PAYMENT_CATEGORIES = ['Season Fee', 'Game Fee', 'Papawis', 'Papawis Deposit', 'Marketplace', 'Penalty', 'Equipment', 'Other'];
// The exact category string every marketplace charge must use — referenced, never hand-typed
// a second time, after the 'Papawis' vs 'papawis' casing mismatch once broke balance queries.
export const MARKETPLACE_CATEGORY = 'Marketplace';

export function teamColor(name) {
  return TEAM_COLORS[String(name || '').toUpperCase()] || '#4a5263';
}

// Shared by the admin Papawis "Pending Deposit" panel and the player-facing settle-balance
// form — framed as "how many papawis games worth of buffer" rather than a raw peso figure,
// so both surfaces present the same set of amounts the same way. Each preset is a multiple
// of the floor (highest price among the last few completed sessions, see
// getMaxPapawisPrice in lib/portal-db.js). No history yet (minDeposit null) falls back to a
// few flat guesses with no game-count detail — there's no floor yet to divide by.
export function depositPresets(minDeposit) {
  if (!minDeposit) return [200, 250, 300].map(amount => ({ amount, detail: '' }));
  return [1, 2, 3].map(n => ({ amount: minDeposit * n, detail: `${n} papawis game${n > 1 ? 's' : ''}` }));
}

// Quill (the WYSIWYG editor used for Posts and Game Recaps) tends to leave
// behind fully-empty <p> or <div> blocks — a trailing one for whatever line
// the cursor was resting on, or others left over from older saves before the
// editor's own save-time cleanup existed. This runs at render time
// (server-side, on every request) so it self-heals published content
// regardless of when or how it was saved, rather than depending on
// client-side cleanup alone.
export function stripEmptyParagraphs(html) {
  return String(html || '').replace(/<(p|div)>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi, '');
}

// Canonical player name display — update this one function when DB format changes.
// Converts "LASTNAME, Firstname Middlename" → "Firstname LASTNAME" (first word of first name only, last name forced uppercase).
export function displayPlayerName(raw) {
  const str = String(raw || '').trim();
  const comma = str.indexOf(',');
  if (comma === -1) return str;
  const last  = str.slice(0, comma).trim().toUpperCase();
  const first = str.slice(comma + 1).trim();
  return `${first} ${last}`;
}

// Alias kept so callers can be migrated gradually.
export const formatPlayerName = displayPlayerName;

// A season_signups row's registrant may have typo'd/nicknamed their name on the signup form,
// or the linked player record may have since been corrected — the players table is the
// source of truth once a signup is actually linked to one. Falls back to the registration's
// self-entered full_name for signups with no player_id (brand-new registrants with no
// player record yet).
export function signupDisplayName(s) {
  const playerName = [s.player_first_name, s.player_last_name].filter(Boolean).join(' ').trim();
  return playerName || s.full_name || '';
}

// Today's calendar date in Manila (Asia/Manila, UTC+8 — no DST, so this offset is always
// correct year-round), as "YYYY-MM-DD". Deliberately pure epoch math instead of
// Intl.DateTimeFormat({ timeZone: 'Asia/Manila' }): that relies on the Node build having
// full ICU/tzdata bundled, which isn't guaranteed on every host (confirmed broken on the
// Hetzner deploy, silently drifting a day near the UTC/Manila day boundary). Date.now()
// and the UTC getters below have no timezone-database dependency at all, so this is
// correct regardless of the server's own system timezone or Node's ICU build.
// An instant formatted in Manila time, for the same reason as manilaTodayStr below: Intl's
// 'Asia/Manila' time zone isn't reliable on the Hetzner build. Shifts to UTC+8 and formats as
// UTC, which every Node build has. opts: toLocaleString options (any timeZone is ignored).
export function manilaFormat(ms, opts = {}, locale = 'en-US') {
  return new Date(Number(ms) + 8 * 60 * 60 * 1000).toLocaleString(locale, { ...opts, timeZone: 'UTC' });
}

export function manilaTodayStr() {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// Absolute instant (ms since epoch) a papawis game's held-back sign-ups actually open —
// 8:00 AM Manila time on the day `open_days_before` days before game day. Returns null
// when sign-ups aren't held back at all (always open). Built from pure calendar-string
// arithmetic (UTC getters) plus an explicit "+08:00" offset on the final instant — no
// reliance on the server's local timezone or Intl/ICU tzdata, same reasoning as
// manilaTodayStr(). This is the single source of truth for both the join-gate check and
// the live countdown target, so they can never disagree with each other.
export function papawisSignupOpensAtMs(game) {
  if (!game?.open_days_before) return null;
  const [y, m, d] = game.date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - game.open_days_before);
  const openDateStr = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  return new Date(`${openDateStr}T08:00:00+08:00`).getTime();
}

// Current hour-of-day in Manila (0-23), same pure-epoch-math approach as manilaTodayStr —
// no Intl/ICU tzdata dependency. Used to keep unattended/scheduled sends (not anything an
// admin deliberately triggers by hand) out of the middle of the night.
export function manilaHourNow() {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return d.getUTCHours();
}

// A run's Light / Dark teams are out once the admin has sent them: any confirmed player on
// a side has had their "your team" email (team_notified_at). The site's /papawis and the
// app's Papawis tab both switch to teams on this, full or not; anyone who joins later shows
// without a side until they get one. signups: getPapawisSignups rows.
export function papawisTeamsSent(signups) {
  return signups.some(s => s.status === 'confirmed' && s.team_notified_at && (s.team === 'light' || s.team === 'dark'));
}

// Teams go final by themselves this many days before the run (server.js runPapawisReminders,
// lib/papawis-notify.js finalizePapawisTeams): built if nobody has, then locked and sent.
export const PAPAWIS_TEAMS_FINAL_DAYS = 2;

// After teams are final: confirmed players with no side yet (a late join or a replacement)
// plus anyone on a side who hasn't been told. Finalizing again places and tells them.
export function papawisTeamsToNotify(game, confirmed) {
  if (!game.teams_final_at) return 0;
  const onSide = s => s.team === 'light' || s.team === 'dark';
  return confirmed.filter(s => (onSide(s) ? !s.guest_name && !s.team_notified_at : !game.signups_locked_at)).length;
}

// Short runs (Paolo, 2026-11-16): a run needs this many confirmed to go ahead (per run:
// papawis_games.min_players). Inside the cut-off a run under it is "short": the automatic
// player sends (reminders, teams, last call) and the lock wait until it fills or an admin
// says go ahead (run_on_at, which then stays). Short runs usually end up cancelled.
export const PAPAWIS_MIN_PLAYERS_DEFAULT = 10;
// Never more than the run's slots: an 8-slot run is on at 8.
export const papawisMinPlayers = game => Math.min(Number(game?.min_players) || PAPAWIS_MIN_PLAYERS_DEFAULT, Number(game?.max_slots) || Infinity);
export function papawisRunOn(game, confirmedCount) {
  return !!game?.run_on_at || (Number(confirmedCount) || 0) >= papawisMinPlayers(game);
}

export function isPapawisSignupOpenNow(game) {
  const opensAt = papawisSignupOpensAtMs(game);
  return opensAt === null || Date.now() >= opensAt;
}

export function formatDate(raw) {
  try {
    return new Date(raw).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' });
  } catch {
    return String(raw || '');
  }
}

// "18:00" -> "6:00 PM"
function formatClockTime(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

// Formats a start/end pair of "HH:MM" (24h) inputs into e.g. "6:00–8:00 PM" (shared AM/PM
// dropped from the start) or "11:00 AM–1:00 PM" (different periods, both shown in full).
export function formatTimeRange(start, end) {
  if (!start && !end) return '';
  if (start && !end) return formatClockTime(start);
  if (!start && end) return formatClockTime(end);
  const startPeriod = Number(start.split(':')[0]) >= 12 ? 'PM' : 'AM';
  const endPeriod   = Number(end.split(':')[0])   >= 12 ? 'PM' : 'AM';
  const startFull = formatClockTime(start);
  const endFull   = formatClockTime(end);
  return startPeriod === endPeriod
    ? `${startFull.replace(` ${startPeriod}`, '')}–${endFull}`
    : `${startFull}–${endFull}`;
}

// A league game's tip-off time ("6:30 AM"), or '' when none is set. games.tip_time is
// 'HH:MM' Manila time.
export function gameTipLabel(g) {
  return /^\d{2}:\d{2}$/.test(String(g?.tip_time || '')) ? formatClockTime(g.tip_time) : '';
}

export function initials(name) {
  const parts = String(name || '').replace(/,/g, ' ').trim().split(/\s+/);
  return parts.map(p => p[0] || '').join('').slice(0, 2).toUpperCase();
}

// Player photo URL, sized (w = 96 | 192, or 0 for the stored original) and versioned with
// the photo's hash so it can be cached for a year. server.js registers the hash lookup at
// startup (setPhotoVersionResolver); without one, or for an unknown player, the URL is
// simply unversioned and short-cached.
let photoVersionOf = () => '';
export function setPhotoVersionResolver(fn) { photoVersionOf = fn; }
export function playerPhotoUrl(id, w = 0) {
  const v = photoVersionOf(id);
  const q = [w ? `w=${w}` : '', v ? `v=${v}` : ''].filter(Boolean).join('&');
  return `/api/player/${encodeURIComponent(String(id || ''))}/photo${q ? `?${q}` : ''}`;
}

// Stand-in photo for players without one: their team's tank top with their number
// (blank when they have none). Served by /api/player/:id/photo in place of a 404, so every
// avatar and card backdrop that loads that URL shows it. The number is dark on light
// jerseys and light on dark ones (Maroon, Black). It's an <img>, so web fonts can't load
// here: condensed system fonts stand in for Saira Condensed.
export function playerJerseySvg({ color = '#4a5263', number = '' } = {}) {
  const hex = String(color).replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const ink = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#10141d' : '#e7eaf0';
  const num = String(number ?? '').trim().slice(0, 3);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" width="192" height="192">
<rect width="80" height="80" fill="#161c29"/>
<path d="M29 14Q40 24 51 14L59 17Q56 27 61 32V80H19V32Q24 27 21 17Z" fill="${escHtml(color)}"/>
<path d="M29 14Q40 24 51 14M59 17Q56 27 61 32M21 17Q24 27 19 32" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="2"/>
${num ? `<text x="40" y="60" text-anchor="middle" font-family="'Saira Condensed','Arial Narrow','Roboto Condensed','sans-serif-condensed',Arial,sans-serif" font-weight="800" font-size="${num.length > 2 ? 19 : 24}" fill="${ink}">${escHtml(num)}</text>` : ''}
</svg>`;
}

// Renders a player avatar circle (initials behind, photo on top).
// Pass link: true to wrap in an <a> pointing to /players/:id.
// Leader/mover/MVP avatars render up to 96px, so they get the 192px photo; the rest are ≤48px.
const LARGE_AVATAR_CLASSES = new Set(['leader-avatar', 'mover-avatar', 'hmvp-avatar']);
export function playerAvatar(id, name, color, { className = 'player-avatar', link = false } = {}) {
  const init  = initials(name);
  const w     = LARGE_AVATAR_CLASSES.has(className) ? 192 : 96;
  const inner = `<span class="font-condensed">${escHtml(init)}</span>
    <img src="${playerPhotoUrl(id, w)}" alt="" loading="lazy" onerror="this.style.display='none'">`;
  const style = `border-color:${escHtml(color)}`;
  if (link) {
    const href = `/players/${encodeURIComponent(String(id || ''))}`;
    return `<a href="${href}" class="${escHtml(className)}" style="${style}">${inner}</a>`;
  }
  return `<div class="${escHtml(className)}" style="${style}">${inner}</div>`;
}

// The one overlapping avatar stack for the whole site (.av-stack in styles.css): each face is
// photo → team ring → cutout, so neighbours separate cleanly. players: [{ id, name, team }]
// (or color in place of team; guest: true for a dashed initials circle with no photo). max caps
// the faces and adds a "+N" bubble; pass total when players is only a sample of a bigger count.
// moreBubble: false drops the bubble when the count is shown elsewhere. open: dashed "+" slots
// after the faces (Papawis). link: false inside rows that are links themselves (nested <a>).
// The cutout matches var(--surface); set --av-cut on className when the stack sits on another fill.
// The site's share icon (three connected dots): every share button uses it.
export function shareIcon(size = 15, stroke = 2.2) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>`;
}

export function avatarStack(players, { size = 28, max = 6, total, link = false, moreBubble = true, open = 0, className = '', label = '' } = {}) {
  if (!players?.length && !open) return '';
  const shown = (players || []).slice(0, max);
  const more = (total ?? (players || []).length) - shown.length;
  const faces = shown.map(p => {
    const ini = `<span aria-hidden="true">${escHtml(initials(p.name))}</span>`;
    if (p.guest) return `<span class="av-stack__av av-stack__av--guest" title="${escHtml(p.name || '')} (guest)">${ini}</span>`;
    const tag = link && p.id ? 'a' : 'span';
    const href = tag === 'a' ? ` href="/players/${encodeURIComponent(String(p.id))}"` : '';
    return `<${tag}${href} class="av-stack__av${p.me ? ' av-stack__av--me' : ''}" style="--team:${escHtml(p.color || teamColor(p.team))}" title="${escHtml(displayPlayerName(p.name || ''))}">${ini}<img src="${playerPhotoUrl(p.id, size > 48 ? 192 : 96)}" alt="" loading="lazy" onerror="this.remove()"></${tag}>`;
  }).join('');
  const bubble = moreBubble && more > 0 ? `<span class="av-stack__av av-stack__av--more">+${more}</span>` : '';
  const slots = '<span class="av-stack__av av-stack__av--open" data-open-slot aria-hidden="true">+</span>'.repeat(Math.max(0, open));
  const aria = label ? ` aria-label="${escHtml(label)}"` : '';
  return `<span class="av-stack${className ? ` ${escHtml(className)}` : ''}" style="--av:${size}px"${aria}>${faces}${bubble}${slots}</span>`;
}

// Renders a player name as a link to /players/:id.
// Applies displayPlayerName() formatting; pass upper: true for ALL-CAPS output.
export function playerLink(id, rawName, { className = 'player-link', upper = false } = {}) {
  const name      = displayPlayerName(rawName);
  const displayed = upper ? name.toUpperCase() : name;
  const clsAttr   = className ? ` class="${escHtml(className)}"` : '';
  return `<a href="/players/${encodeURIComponent(String(id || ''))}"${clsAttr}>${escHtml(displayed)}</a>`;
}

export function boldTitle(writeup) {
  return parseWriteup(writeup).title;
}

export function truncate(str, max = 90) {
  const s = String(str || '').trim();
  if (s.length <= max) return s;
  return s.slice(0, max).replace(/\s\S*$/, '') + '…';
}

export function excerpt(writeup) {
  return parseWriteup(writeup).body;
}

// The newest comment on a game as a one-line teaser on list cards (/games, homepage
// headlines), so people can see there's a conversation. c = getLatestCommentsForGames() row.
export function commentSnippet(c) {
  if (!c) return '';
  const name = displayPlayerName(c.player_name || '');
  const first = name.split(' ')[0] || name;
  const body = String(c.body || '').replace(/\s+/g, ' ').trim();
  return `<span class="gr-talk"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><b>${escHtml(first)}</b><span>${escHtml(body.length > 80 ? `${body.slice(0, 78)}…` : body)}</span></span>`;
}

// The members' Messenger community chat. Invite link: shown to signed-in players only
// (activation welcome, /me Today, /papawis), never on public pages, so it doesn't leak to bots.
export const COMMUNITY_GC_URL = 'https://m.me/cm/AbZhN58LyjTNv6h1/';

// Where a free run came from, as players read it next to the Use button and on the Papawis page
// banner: 'for paying Season 5 in full' · 'for winning the Game Face contest' · 'you won it in Rate & Win'.
export function voucherSource(v) {
  const r = String(v?.round_id || '');
  if (r.startsWith('signup:')) return `for paying Season ${r.split(':')[1]} in full`;
  if (r.startsWith('gameface:')) return 'for winning the Game Face contest';
  return 'you won it in Rate & Win';
}
