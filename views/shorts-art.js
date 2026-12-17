// The Season 5 shorts, front, drawn as SVG after Talpulano's sheet (redrawn by Fable, 2026-12-18).
// Black shorts, white piping that runs straight down from the waistband and flares to the hem, and
// side panels with the white / black / maroon / light blue stripe block over the WKND pattern. The
// pattern is the same Talpulano artwork the jersey uses (/img/jersey-pattern.jpg, masked and tinted
// the way views/jersey-back.js does it), grey on near-black. The brand mark on the leg is redrawn
// from Talpulano's logo: two rounded slanted strokes, the thin upstroke, the hook and the ball. The
// drawstring is tied in a bow with two tails, and the jersey number sits on the other leg in red
// with a white edge. The garment is drawn in its own colours (CLAUDE.md "Jersey picture"), on a
// grey tile so black shorts read in both themes. Talpulano's sheet shows no pockets: the pocket
// seam along the piping is a stand-in until they say where pockets go.
// live: the shorts form (public/jersey-form.js) shows/hides the pockets and the number, and
// changes the number, through data-sa-pockets / data-sa-num.
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const BODY = 'M60 39 L260 39 C270 90 292 170 310 230 Q240 249 168 250 L160.6 172 L159.4 172 L152 250 Q80 249 10 230 C28 170 50 90 60 39 Z';
// The piping's centre line on the left leg; the side panel is everything outside it.
const PIPE = 'M77 38 L64.5 98 C58 130 54 192 81 246';
const PANEL = `${PIPE} L81 264 L0 264 L0 38 Z`;
const FLIP = 'matrix(-1 0 0 1 320 0)';
// Stripes and pattern sit square to the piping, so each side is drawn in a frame turned with the leg.
const TILT = 11.8;
const INK = '#0e0f11';
let uid = 0;

// One side panel: pattern below the stripe block. x0 is the left edge of a strip wide enough to
// cover the panel in its turned frame.
const panel = (x0, mask) => `<rect x="${x0}" y="126" width="150" height="170" fill="#16171a"/>
      <rect x="${x0}" y="126" width="150" height="170" fill="#474a52" mask="url(#${mask})"/>
      <rect x="${x0}" y="98" width="150" height="10" fill="#f2f2f2"/>
      <rect x="${x0}" y="108" width="150" height="4.5" fill="#0b0b0d"/>
      <rect x="${x0}" y="112.5" width="150" height="7" fill="#6d1a20"/>
      <rect x="${x0}" y="119.5" width="150" height="7" fill="#3cc4e6"/>`;

// Talpulano's mark, traced from their logo file (1151 × 1036 units).
const LOGO = `<g transform="translate(88 85) scale(0.0174)">
    <path d="M156 173 L553 862 M599 160 L806 519" fill="none" stroke="#f2f2f2" stroke-width="254" stroke-linecap="round"/>
    <path d="M472 165 L640 808 L676 832 L541 314 L599 160 Z M893 257 Q910 276 933 288 V520 H893 Z" fill="#f2f2f2"/>
    <circle cx="999" cy="165" r="124" fill="#f2f2f2"/>
    <path d="M999 40 V290 M878 160 Q912 80 999 72 Q1086 80 1120 160 M962 76 L903 180 Q884 215 904 250 M1036 76 L1095 180 Q1114 215 1094 250" fill="none" stroke="${INK}" stroke-width="10"/>
  </g>`;

export function shortsArt({ number = '', showNumber = true, pockets = false, live = false } = {}) {
  const n = String(number ?? '');
  const withNum = showNumber && n !== '';
  const u = `sa${(++uid).toString(36)}`;
  const label = `Front of the Season 5 shorts${withNum ? `, number ${n} on the leg` : ', no number'}${pockets ? ', with pockets' : ''}`;
  const pattern = (id, x) => `<mask id="${u}${id}" maskUnits="userSpaceOnUse" x="${x - 20}" y="100" width="150" height="200"><image href="/img/jersey-pattern.jpg" x="${x}" y="112" width="108" height="168" preserveAspectRatio="none" filter="url(#${u}f)"/></mask>`;
  return `<span class="sa"><svg viewBox="2 4 316 258" role="img" aria-label="${esc(label)}"${live ? ' data-sa' : ''}>
  <defs>
    <clipPath id="${u}b"><path d="${BODY}"/></clipPath>
    <clipPath id="${u}l"><path d="${PANEL}"/></clipPath>
    <clipPath id="${u}r"><path d="${PANEL}" transform="${FLIP}"/></clipPath>
    <filter id="${u}f" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1"><feComponentTransfer><feFuncR type="linear" slope="1.5" intercept="-0.4"/><feFuncG type="linear" slope="1.5" intercept="-0.4"/><feFuncB type="linear" slope="1.5" intercept="-0.4"/></feComponentTransfer></filter>
    ${pattern('ml', -26)}
    ${pattern('mr', 238)}
  </defs>
  <path d="M10 230 Q80 249 152 250 L151.5 255.5 Q80 254.5 9 235.5 Z M310 230 Q240 249 168 250 L168.5 255.5 Q240 254.5 311 235.5 Z" fill="#c9cdd4" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/>
  <path d="${BODY}" fill="${INK}" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/>
  <g clip-path="url(#${u}b)">
    <path d="M160 40 V172 M160 172 C151 152 139 139 123 131 M160 172 C169 152 181 139 197 131" fill="none" stroke="#202227" stroke-width="1.1" stroke-linecap="round"/>
    <g clip-path="url(#${u}l)"><g transform="rotate(${-TILT} 64.5 98)">
      ${panel(-50, `${u}ml`)}
    </g></g>
    <g clip-path="url(#${u}r)"><g transform="rotate(${TILT} 255.5 98)">
      ${panel(220, `${u}mr`)}
    </g></g>
    <path d="M11 225.5 Q80 244.5 152.4 245.5 M309 225.5 Q240 244.5 167.6 245.5" fill="none" stroke="#33363d" stroke-width="0.9" stroke-dasharray="2.6 2.2"/>
    <path d="${PIPE}" fill="none" stroke="#f2f2f2" stroke-width="3.6"/>
    <path d="${PIPE}" transform="${FLIP}" fill="none" stroke="#f2f2f2" stroke-width="3.6"/>
  </g>
  <g data-sa-pockets${pockets ? '' : ' display="none"'}>
    <path d="M79 50 Q76.4 74 69.4 96 M241 50 Q243.6 74 250.6 96" fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M80.4 50 Q77.8 74 70.8 96 M239.6 50 Q242.2 74 249.2 96" fill="none" stroke="#666b76" stroke-width="0.9" stroke-linecap="round"/>
  </g>
  <path d="M62 24 Q160 6 258 24 Q160 27 62 24 Z" fill="#c9cdd4" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/>
  <path d="M72 20.4 Q160 8.2 248 20.4" fill="none" stroke="#9aa0a9" stroke-width="0.8"/>
  <path d="M61 24 Q160 26.5 259 24 L260.5 41 Q160 43.5 59.5 41 Z" fill="#131417" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M64 32.8 Q160 35.2 256 32.8" fill="none" stroke="#2a2c32" stroke-width="13" stroke-dasharray="0.9 5.2"/>
  <path d="M62 29.3 Q160 31.8 258 29.3 M61.5 36 Q160 38.5 258.5 36" fill="none" stroke="#050506" stroke-width="0.8"/>
  <circle cx="155.2" cy="38" r="2" fill="#050506" stroke="#8c929b" stroke-width="0.9"/>
  <circle cx="164.8" cy="38" r="2" fill="#050506" stroke="#8c929b" stroke-width="0.9"/>
  <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M160 51 C154 74 150 96 138 114 C131 124 125 132 122 139 M160 51 C167 72 177 94 177 114 C177 124 180 131 181 137" stroke="#000" stroke-opacity="0.5" stroke-width="4.4"/>
    <path d="M155.2 38 C154.6 44 157 48 160 51 C163 48 165.4 44 164.8 38 M160 51 C151 43 138 42 138.5 49.5 C139 57 152 56 160 51 C169 45 183 47 182 54.5 C181 61.5 168 57 160 51 M160 51 C154 74 150 96 138 114 C131 124 125 132 122 139 M160 51 C167 72 177 94 177 114 C177 124 180 131 181 137" stroke="#eceef1" stroke-width="3"/>
    <path d="M160 51 C151 43 138 42 138.5 49.5 C139 57 152 56 160 51 C169 45 183 47 182 54.5 C181 61.5 168 57 160 51 M160 51 C154 74 150 96 138 114 C131 124 125 132 122 139 M160 51 C167 72 177 94 177 114 C177 124 180 131 181 137" stroke="#bfc4cb" stroke-width="3" stroke-dasharray="1.1 2.6" stroke-linecap="butt"/>
    <path d="M122 139 l-2.2 6 M181 137 l0.8 6.4" stroke="#9aa0a9" stroke-width="3.2" stroke-linecap="butt"/>
  </g>
  <ellipse cx="160" cy="51" rx="3.6" ry="3.2" fill="#eceef1"/>
  ${LOGO}
  <g data-sa-num text-anchor="middle" font-family="'Arial Black', 'Arial Rounded MT Bold', 'Helvetica Neue', Arial, sans-serif" font-weight="900" font-style="italic" font-size="21" stroke-linejoin="round"${withNum ? '' : ' display="none"'}>
    <text x="219" y="104" fill="#fff" stroke="#fff" stroke-width="2.6">${esc(n)}</text>
    <text x="219" y="104" fill="#d3202b" stroke="#0b0b0d" stroke-width="0.9" paint-order="stroke">${esc(n)}</text>
  </g>
</svg></span>`;
}
