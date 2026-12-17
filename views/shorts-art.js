// The Season 5 shorts, front (2026-12-18): Talpulano's design redrawn by Fable (canvas
// claude.ai/artifact/Mz1iusP8wd4ExZoKd7jtSU, "Fable · Component: Season 5 shorts, front"). Black
// shorts, white piping, side panels with the WKND pattern and the white / black / maroon / light
// blue stripes, the drawstring, the brand mark, and the jersey number on the leg in red with a
// white edge. The garment is drawn in its own colours (CLAUDE.md "Jersey picture"), on a grey
// tile so black shorts read in both themes. Talpulano's sheet shows no pockets: the pocket seam
// is a stand-in until they say where pockets go.
// live: the shorts form (public/jersey-form.js) shows/hides the pockets and the number, and
// changes the number, through data-sa-pockets / data-sa-num.
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PANEL = `<rect x="0" y="129" width="100" height="130" fill="url(#sa-tribal)"/>
  <circle cx="44" cy="200" r="27" fill="none" stroke="#3d4048" stroke-width="1.6"/>
  <circle cx="44" cy="200" r="20" fill="none" stroke="#3d4048" stroke-width="1.2"/>
  <rect x="0" y="129" width="100" height="11" fill="#17181b"/>
  <rect x="0" y="98" width="100" height="11" fill="#f2f2f2"/>
  <rect x="0" y="109" width="100" height="6" fill="#0b0b0d"/>
  <rect x="0" y="115" width="100" height="7" fill="#6d1a20"/>
  <rect x="0" y="122" width="100" height="7" fill="#3cc4e6"/>`;

export function shortsArt({ number = '', showNumber = true, pockets = false, live = false } = {}) {
  const n = String(number ?? '');
  const withNum = showNumber && n !== '';
  const label = `Front of the Season 5 shorts${withNum ? `, number ${n} on the leg` : ', no number'}${pockets ? ', with pockets' : ''}`;
  return `<span class="sa"><svg viewBox="0 0 320 270" role="img" aria-label="${esc(label)}"${live ? ' data-sa' : ''}>
  <defs>
    <clipPath id="sa-body"><path d="M54 47 L266 47 L298 232 Q236 244 172 244 L161 150 L159 150 L148 244 Q84 244 22 232 Z"/></clipPath>
    <clipPath id="sa-panel"><path d="M40 40 L68 40 L68 47 C62 110 60 180 86 241 L86 256 L10 256 Z"/></clipPath>
    <pattern id="sa-tribal" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(-9)">
      <rect width="22" height="22" fill="#17181b"/>
      <path d="M0 22 L11 5 L22 22 M5 22 L11 12 L17 22 M0 3 H22 M0 0 l3.7 3 l3.6 -3 l3.7 3 l3.7 -3 l3.6 3 l3.7 -3" fill="none" stroke="#33363d" stroke-width="1.3"/>
      <circle cx="11" cy="18.5" r="1.4" fill="#33363d"/>
    </pattern>
  </defs>
  <path d="M54 47 L266 47 L298 232 Q236 244 172 244 L161 150 L159 150 L148 244 Q84 244 22 232 Z" fill="#0e0f11" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/>
  <g clip-path="url(#sa-body)">
    <g clip-path="url(#sa-panel)">${PANEL}</g>
    <g transform="matrix(-1 0 0 1 320 0)"><g clip-path="url(#sa-panel)">${PANEL}</g></g>
    <g font-family="Arial, Helvetica, sans-serif" font-weight="700" font-style="italic">
      <text x="41" y="137.3" font-size="7" letter-spacing="0.3" fill="#5a5e67">WKND</text>
      <text x="261" y="137.3" font-size="7" letter-spacing="0.3" fill="#5a5e67">WKND</text>
      <text x="30" y="207" font-size="13" fill="#4a4d55" transform="rotate(-10 30 207)">WKND</text>
      <text x="251" y="200" font-size="13" fill="#4a4d55" transform="rotate(-10 251 200)">WKND</text>
    </g>
    <path d="M23 226 Q84 238 148 238 M297 226 Q236 238 172 238" fill="none" stroke="#2c2e34" stroke-width="1" stroke-dasharray="3 2.5"/>
    <path d="M160 48 V150" stroke="#1d1e22" stroke-width="1.2"/>
    <path d="M68 47 C62 110 60 180 86 246" fill="none" stroke="#f2f2f2" stroke-width="4.5"/>
    <path d="M252 47 C258 110 260 180 234 246" fill="none" stroke="#f2f2f2" stroke-width="4.5"/>
  </g>
  <g data-sa-pockets${pockets ? '' : ' display="none"'}>
    <path d="M75 64 C72 82 71 100 71.5 118 M245 64 C248 82 249 100 248.5 118" fill="none" stroke="#6b717b" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M72.5 64 h5.5 M69 118 h5.5 M242 64 h5.5 M245.5 118 h5.5" fill="none" stroke="#9097a1" stroke-width="1.8" stroke-linecap="round"/>
  </g>
  <path d="M56 22 Q160 16 264 22 L266 48 Q160 44 54 48 Z" fill="#131417" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M62 34 Q160 29 258 34" fill="none" stroke="#2a2c32" stroke-width="17" stroke-dasharray="1.2 6.6"/>
  <path d="M160 46 C141 36 137 57 158 51 M160 46 C179 36 183 57 162 51 M158 51 C151 72 147 94 141 118 M162 51 C171 76 176 106 173 140" fill="none" stroke="#eceef1" stroke-width="3.4" stroke-linecap="round"/>
  <path d="M158 51 C151 72 147 94 141 118 M162 51 C171 76 176 106 173 140" fill="none" stroke="#b4b9c1" stroke-width="3.4" stroke-dasharray="1.4 3.2"/>
  <path d="M141 118 l-1.6 7 M173 140 l-0.6 7" stroke="#8c929b" stroke-width="3.8" stroke-linecap="round"/>
  <circle cx="160" cy="48" r="4" fill="#eceef1"/>
  <path d="M103 92 l5 12 M109.5 92 l5 12 M116 96 l3.3 8" fill="none" stroke="#f2f2f2" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="124.5" cy="103" r="1.8" fill="#f2f2f2"/>
  <text data-sa-num x="216" y="128" text-anchor="middle" font-family="'Arial Black', 'Helvetica Neue', Arial, sans-serif" font-weight="900" font-style="italic" font-size="25" fill="#d3202b" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke"${withNum ? '' : ' display="none"'}>${esc(n)}</text>
</svg></span>`;
}
