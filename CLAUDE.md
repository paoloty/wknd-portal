# WKND Portal — Project Brief

## What this is
Public-facing MPA (multi-page app) for the WKND Basketball League. Node.js + Express, server-side rendered HTML. Read-only consumer of the shared SQLite database owned by the Admin App.

## Relationship to the Admin App
- **Admin App**: `../wknd-stats/` — the source of truth for all data writes. Do NOT modify it.
- **Shared DB**: `../wknd-stats/data/wknd-stats.db` — opened here in `readonly: true` mode.
- **Admin URL**: `http://localhost:3000` (configured in `.env`)
- This portal runs on port **4000** by default.

## Architecture
- `server.js` — single Express server, ESM (`"type": "module"`), all routes defined here
- `views/layout.js` — exports `layout({ title, currentPath, body })` and `escHtml()`. Renders the full HTML shell: Google Fonts (Archivo + Saira Condensed), `/styles.css`, sticky nav with active-link detection.
- `views/home.js` — exports `homePage({ teams, players, games })`. Homepage template.
- `views/*.js` — one file per page, each exports a single function that returns an HTML string.
- `public/styles.css` — all CSS tokens and utility classes (no inline styles for structural patterns)
- No build step, no bundler, no client-side framework

## Pages (build status)
- [x] `/` — Homepage: latest result, standings snapshot, scoring leaders (`views/home.js`)
- [ ] `/standings` — Full season standings
- [ ] `/games/:id` — Game detail: box score, POTG, recap, YouTube
- [ ] `/games` — All games list
- [ ] `/leaders` — League leaders by stat category
- [ ] `/teams/:id` — Team roster + averages
- [ ] `/teams` — All teams
- [ ] `/players/:id` — Player profile + career stats

## Layout conventions
- Every page calls `layout({ title, currentPath, body })` from `views/layout.js`
- `currentPath` drives nav active state — pass `req.path`
- Nav links: Home `/`, Standings `/standings`, Games `/games`, Leaders `/leaders`, Teams `/teams`
- Page content wraps in `<div class="container"><div class="page-content">…</div></div>`
- Section headers use `.section-header` div with `<h2>` (label) + optional `<a>` (see-all link)
- Cards: `<div class="card">` or `<div class="card card--lg">` — never custom background/border inline

## Design System (strict rules)
- **Accent color**: `#f59332` (amber) — the ONLY UI accent. Never use team colors for UI elements.
- **Team colors** (Blue/Maroon/White/Black): used exclusively for small indicator dots, chips, avatar rings.
- **Pick bars** (the "Who wins?" poll rows, views/pick-card.js): the one place team colours fill a UI element: a tinted fill with a solid team-colour edge (Paolo, 2026-10-13). "Your pick" stays amber.
- **Scorer player cards** (public/scorer.js tiles): the other place a side's colour frames a UI element: a 2px border and the name strip in the team colour (league games) or the Papawis side's shirt (`--shirt-light` / `--shirt-dark`, Light / Dark), strip text picked by the colour's lightness (Paolo, 2026-11-07). Selection stays amber.
- **Jersey picture** (views/jersey-back.js, the jersey form, Home card and admin): the team's actual Season jersey back is drawn in its own colours, since it is the jersey itself, not a UI element (Paolo, 2026-12-17). Everything around it stays amber.
- **Medal colors** (`--gold`, `--silver`, `--bronze`): the one other accent, only for 1st/2nd/3rd places (e.g. the /mvp podium cards' border glow and rank badge). Never for general UI.
- **Notices** (toasts, banners, status bars — players app `public/app.css` tokens `--ok-bg` / `--err-bg` / `--warn-bg`): coloured by what they say, solid fill with white (or dark on amber) text: green = done (saved, picked, back online; done *toasts* are a calm surface pill with a green ✓, not a solid green fill — Paolo found that harsh, 2026-10-23), red = problem (offline, failed), amber = needs attention (new version, closing soon), neutral = plain info. In-page messages use the tinted `.msg--ok` / `.msg--err` / `.msg--warn` / `.msg--info`. Every new notice picks a tone (Paolo, 2026-10-23). One exception: the Papawis "You're locked in" bar (site and app, every page, from the 3-day cancel lock until tip-off) is solid red with white text even though it's a needs-attention notice (Paolo, 2026-11-01).
- **Fonts**: Archivo (body text) + Saira Condensed (numerals/scores) — loaded from Google Fonts
- **Players app type** (`/app`, `public/app.css`): body text in the phone's own font (`--font-ui`), Saira Condensed for numerals, scores and uppercase labels, Archivo only for the logo. Sizes (Fable audit, 2026-10-24): 14px card/list text, 15px headings, buttons and long reading (recaps, news), 12px small print (never smaller for a sentence; 11px only for uppercase Saira labels), 26px screen titles, 16px inputs. 600 is the strong weight; 700+ only for Saira numerals. Small text uses `--muted`, never `--subtle`. Corners: `--r-card` 18px, `--r-in` 12px.
- **Players app screens** follow `docs/agents/app-standards.md` (tap targets, contrast in both themes, one request per screen, what's stored on the phone).
- **Cards**: `var(--radius)` (14px) border-radius, `1px solid var(--border)` border
- **Background** (`--bg`): `#0a0e16` (near-black navy)
- **Surface** (`--surface`): `#10141d`; raised/inset fills (`--surface-2`): `#161c29`
- **Border** (`--border`): `rgba(255,255,255,0.06)`
- **Text primary** (`--text`): `#e7eaf0`
- **Text muted** (`--text-muted`): `#8a93a4`; faintest (`--text-subtle`): `#5b6475`
- All tokens live in `public/styles.css` `:root` as CSS custom properties — that file is the source of truth if these ever drift

## Database schema (read-only, key tables)
- `teams` — id (TEXT), name, color, sort_order
- `players` — id (TEXT), team_id, name (format: "LASTNAME, Firstname"), number, positions (JSON array), picture_url, height, birthday, writeup, sort_order
- `player_totals` — player_id, games_played, pts, ast, reb, stl, blk, turnover, pf, fg2m, fg3m, fg2m_miss, fg3m_miss, ftm, ft_miss
- `games` — id, date, team_a_id, team_b_id, team_a_name, team_b_name, team_a_score, team_b_score, game_writeup, potg_writeup, manual_potg_player_id, under_review, season, game_type (regular/playoff), youtube_url
- `game_player_stats` — (game_id, player_id) PK, team_id, pts, ast, reb, stl, blk, turnover, fg2m, fg3m, fg2m_miss, fg3m_miss, ftm, ft_miss, minutes
- `awards` — id, season, award_type, player_id, team_id, notes

## Key conventions
- All DB queries use `better-sqlite3` prepared statements (synchronous)
- `games` ordered by `sort_order ASC, id DESC`; filter `under_review = 0` for public display
- Player name display: parse "LASTNAME, Firstname" → "Firstname LASTNAME" for public-facing output
- Stat averages: always divide by `games_played`, guard against division by zero
- `game_type` values: `'regular'` | `'playoff'`
- Notifications: anything that notifies a player goes through `createNotification`, so it lands in the bell (site and app) and the push hook sends it to phones. Never push-only (Paolo, 2026-10-24).
