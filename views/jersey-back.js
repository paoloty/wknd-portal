// The back of a Season jersey, drawn as SVG: the team's Talpulano design (Season 5 backs, flat
// template 2026-12-17) with the player's name and number printed on it. One drawing for the app's
// jersey form, its Home card and thumbnails, the site's form and the admin Jerseys page, so they
// never disagree. Typing in a form updates it live: public/jersey-back.js redraws the
// [data-jb-name] / [data-jb-num] text with the same sizing rules as jerseyNameSize/jerseyNumSize.
//
// Colours were sampled from the Talpulano mockups by Fable (2026-12-17). The lettering is Barlow
// 800, the closest free match to Talpulano's block font; their numbers are a little wider.
// Team colours fill this picture on purpose: it's the jersey itself, not a UI element (CLAUDE.md).

export const JERSEY_TEAMS = {
  black:  { base: '#1a1a1a', edge: '#000000', pat: '#3a3a3a', tex: '#ffffff', texO: 0.05, piping: '#f4f4f4', bandA: '#de2222', bandB: '#f2bd12', trimA: '#3a3a3a', trimB: '#f2b417', trimC: '#d81f1f', name: '#ffffff', numFill: '#d71f1f', numKey: '#111111', wKey: 2.2, numInner: '#f4f4f4', wInner: 8.4, numOuter: '#0c0c0c', wOuter: 10.4 },
  blue:   { base: '#3a9bef', edge: '#1f6fbd', pat: '#62b4f8', tex: '#ffffff', texO: 0.1, piping: '#1a3fb8', bandA: '#2fe3f5', bandB: '#f4f4f4', trimA: '#58adf5', trimB: '#eef1f5', trimC: '#0f3560', name: '#ffffff', numFill: '#f4f4f4', numKey: '#f4f4f4', wKey: 0, numInner: '#19c4dc', wInner: 5, numOuter: '#2148a8', wOuter: 9.6 },
  maroon: { base: '#521616', edge: '#2e0808', pat: '#7a2626', tex: '#000000', texO: 0.16, piping: '#e0a516', bandA: '#f5f5f5', bandB: '#0e0e0e', trimA: '#454545', trimB: '#461515', trimC: '#dda01e', name: '#ffffff', numFill: '#f4f4f4', numKey: '#f4f4f4', wKey: 0, numInner: '#151515', wInner: 5, numOuter: '#e6b021', wOuter: 9.6 },
  white:  { base: '#f3f3f3', edge: '#c4c4c4', pat: '#cfcfcf', tex: '#000000', texO: 0.045, piping: '#d41c1c', bandA: '#f5cf2a', bandB: '#0e0e0e', trimA: '#3a3a3a', trimB: '#f2b417', trimC: '#d81f1f', name: '#111111', numFill: '#d71f1f', numKey: '#d71f1f', wKey: 0, numInner: '#f0b21a', wInner: 5, numOuter: '#1a1a1a', wOuter: 9.6 },
};

// A team's design from its name ("Blue", "MAROON", "Team White"…); black when nothing matches.
export function jerseyTeamKey(teamName = '') {
  const n = String(teamName).toLowerCase();
  return Object.keys(JERSEY_TEAMS).find(k => n.includes(k)) || 'black';
}

// Name size: a rough width in ems (Barlow 800 caps), so long names shrink to fit across the
// shoulders. Kept in step with public/jersey-back.js.
export function jerseyNameSize(name) {
  let ems = 0;
  for (const ch of name) ems += 'MW'.includes(ch) ? 0.86 : 'IJ1 .-\''.includes(ch) ? 0.32 : 0.64;
  return Math.max(9, Math.min(29, Math.floor(1080 / Math.max(1, ems)) / 10));
}
// One and two digits print the same height, so a single digit never runs into the name.
export const jerseyNumSize = num => (String(num).length <= 2 ? 100 : Math.floor(222 / String(num).length));

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const BODY = 'M107 6 C110 16 124 29 150 29 C176 29 190 16 193 6 L222 17 C220 30 215 40 215 58 C215 85 228 108 257 108 V331 Q257 334 254 334 H46 Q43 334 43 331 V108 C72 108 85 85 85 58 C85 40 80 30 78 17 Z';
const TRIM = 'M105 0 L107 6 C110 16 124 29 150 29 C176 29 190 16 193 6 L195 0 M76 4 L78 17 C80 30 85 40 85 58 C85 85 72 108 43 108 H36 M224 4 L222 17 C220 30 215 40 215 58 C215 85 228 108 257 108 H264';
// Inside the drawing too: the app keeps fonts.css for a week, so a phone may not have the rule yet.
const FONT = `@font-face{font-family:'Barlow';font-style:normal;font-weight:800;font-display:swap;src:url(/fonts/barlow-7cHqv4kjgoGqM7E3q-0s51os.woff2) format('woff2')}`;
let uid = 0;

// team: a JERSEY_TEAMS key or a team name. crop: just the shoulders to below the number (forms,
// cards, thumbnails); else the whole back. hideName: thumbnails too small for the name.
// An empty number shows a faint "?", never "00", which is a real pick.
export function jerseyBack({ team = 'black', name = '', number = '', crop = false, hideName = false, live = false, className = '' } = {}) {
  const key = JERSEY_TEAMS[team] ? team : jerseyTeamKey(team);
  const t = JERSEY_TEAMS[key];
  const u = `jb${(++uid).toString(36)}`;
  const shownName = String(name || '').toUpperCase().trim() || 'YOUR NAME';
  const num = String(number ?? '').trim();
  const shownNum = num || '?';
  const lettering = "font-family:Barlow,Arial,sans-serif;font-weight:800";
  const numText = (fill, stroke, w) => `<text x="150" y="171" fill="${fill}" stroke="${stroke}" stroke-width="${w}" data-jb-num>${esc(shownNum)}</text>`;
  const label = `Back of the ${key} jersey: ${shownName}, number ${shownNum}`;
  return `<svg class="jb${crop ? ' jb--crop' : ''}${className ? ` ${esc(className)}` : ''}" viewBox="${crop ? '58 50 184 140' : '0 0 300 340'}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(label)}"${live ? ` data-jb data-jb-team="${key}"` : ''}>
  <style>${FONT}</style>
  <defs>
    <clipPath id="${u}c"><path d="${BODY}"/></clipPath>
    <filter id="${u}f" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1"><feComponentTransfer><feFuncR type="linear" slope="1.5" intercept="-0.4"/><feFuncG type="linear" slope="1.5" intercept="-0.4"/><feFuncB type="linear" slope="1.5" intercept="-0.4"/></feComponentTransfer></filter>
    <mask id="${u}m" maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="340"><image href="/img/jersey-pattern.jpg" x="78" y="4" width="144" height="224" preserveAspectRatio="none" filter="url(#${u}f)"/></mask>
    <pattern id="${u}t" patternUnits="userSpaceOnUse" x="26" y="20" width="31" height="96"><path d="M2 9 L14 1 V57 L2 65 Z M17 49 L29 57 V96 H17 Z M17 0 H29 V9 L17 17 Z" fill="${t.tex}" fill-opacity="${t.texO}"/></pattern>
  </defs>
  <path d="${BODY}" fill="${t.base}"/>
  <g clip-path="url(#${u}c)">
    <rect width="300" height="340" fill="url(#${u}t)"/>
    <path d="M78 0 V150 Q82 208 124 228 H176 Q218 208 222 150 V0 Z" fill="${t.pat}" fill-opacity="0.16"/>
    <rect width="300" height="340" fill="${t.pat}" mask="url(#${u}m)"/>
    <path d="M43 145 H62 V160 H43 Z M238 145 H257 V160 H238 Z" fill="${t.bandA}"/>
    <path d="M43 160 H62 V166.5 H43 Z M238 160 H257 V166.5 H238 Z" fill="${t.bandB}"/>
    <path d="M61 98 V108 C61 200 70 280 103 334 M239 98 V108 C239 200 230 280 197 334" fill="none" stroke="${t.piping}" stroke-width="3.2"/>
    <path d="M43 329.5 H257" fill="none" stroke="${t.edge}" stroke-width="0.7" stroke-opacity="0.6"/>
    <path d="${TRIM}" fill="none" stroke="${t.trimC}" stroke-width="14"/>
    <path d="${TRIM}" fill="none" stroke="${t.trimB}" stroke-width="9.6"/>
    <path d="${TRIM}" fill="none" stroke="${t.trimA}" stroke-width="4"/>
    <path d="${TRIM}" fill="none" stroke="#000" stroke-opacity="0.16" stroke-width="14" stroke-dasharray="0.5 1.3"/>
  </g>
  <path d="${BODY}" fill="none" stroke="${t.edge}" stroke-width="1" stroke-linejoin="round"/>
  ${hideName ? '' : `<text x="150" y="89" text-anchor="middle" font-size="${jerseyNameSize(shownName)}" letter-spacing="0.4" fill="${t.name}" style="${lettering}" data-jb-name>${esc(shownName)}</text>`}
  <g text-anchor="middle" font-size="${jerseyNumSize(shownNum)}" stroke-linejoin="round" opacity="${num ? 1 : 0.35}" style="${lettering}" data-jb-numg>
    ${numText(t.numOuter, t.numOuter, t.wOuter)}${numText(t.numInner, t.numInner, t.wInner)}${numText(t.numFill, t.numKey, t.wKey)}
  </g>
</svg>`;
}
