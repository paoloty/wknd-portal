# Jersey reconfirm (built 2026-12-17)

Mockups: claude.ai/artifact/KVxfWmFGmGHSABhvasVtfk (approved after a Fable audit).

## What players do
Once an admin asks (admin Season → Jerseys: one player, or everyone not in), each player on a
team confirms the jersey: number, back name (up to 12 capitals, Ñ . ' - allowed) and top size
and cut, ticking that the size is theirs. One form for the app (`/app/jersey`) and the site
(`/jersey-request/mine` signed in, `/jersey-request?token=…` from the email, no sign-in):
`views/jersey-form.js`, live picture `views/jersey-back.js` + `public/jersey-form.js`.

- App: amber bar on every screen and a Home card with their team's back while it's due; a Me
  to-do (badge). In the last 2 days before the deadline (`JERSEY_GATE_DAYS`) the app opens on
  the jersey first; pay, scoring, notifications, sign-up and admin screens stay open.
- Site: the "Confirm your jersey" banner.
- After confirming: "Jersey confirmed" with Change until the deadline / lock; Home shows a slim row.

## Rules (lib/jersey.js, server.js saveJerseyRequest)
- Numbers are unique per team. "07" is 7; "00" is its own number.
- Returning players hold last season's number (or one a team head set) and keep it with one tap.
  When two share a number, a player who stayed on the team keeps it, then whoever confirmed
  first (`jerseyNumberPlan`); the rest must change. The admin page names them.
- Every top is NBA cut (2026-12-17): the regular / NBA choice is off (`jersey_cut_choice_on`, a switch
  on the Jerseys page). `jerseyCutOf` reads every stored cut as 'nba' while it's off, so prices, the CSV
  and screens agree whatever the sign-up said.
- Shorts are off (`jersey_shorts_on`) until Talpulano sends a design: not asked for, not
  charged (confirmation charges, Start Season review); sign-up sizes stay on file.
- After confirmation, a size or cut change voids the jersey charge and posts one at the new
  price, and moves the first payment by the difference, both ways (Paolo, 2026-12-17).
- Lock (`jersey_locked_season`): refused while there are clashes; then nothing changes.
  Admin can unlock.
- Deadline: `jersey_deadline` (YYYY-MM-DD), set on the Jerseys page.

## Admin
`/admin/season/jerseys` (`views/admin/season-jerseys.js`): counts, clash banner, numbers by
team, the player grid (first asked + reminders, last change and who, status, jersey price and
paid / due), Ask / Ask again, Edit drawer (same rules, no tick, recorded as the admin's
change), deadline, Shorts switch, CSV (`/admin/season/teams/export-jerseys`), Lock.

## Also fixed with it
Season payments: money applied to the jersey's Equipment charge counts toward the first
payment (`paidTowardSeasonSince` takes the sign-up's charge ids).

## Not built
Team head number entry in the app (site /my-team has it).

## Shorts (after the tops lock, 2026-12-18)
Talpulano's shorts design arrived after the tops were locked, so shorts are their own order.
- Who: a confirmed sign-up whose jersey is in (submitted, or tops locked). Reserves and late
  sign-ups included while shorts are open. `shortsPhase()` in `lib/jersey.js`.
- Form: `views/shorts-form.js` + drawing `views/shorts-art.js` (the garment in its own colours,
  red number). Size XS–5XL (no None tile), Pockets switch (+ the Pockets add-on price, ₱100) and Number switch (free), size tick,
  "No shorts for me" button. Site `/shorts` (token or session), app `/app/shorts`.
- Money: a **separate Equipment charge** "Season N shorts (L, pockets, #23)" in
  `season_signups.shorts_charge_tx_id`, ₱`jersey_short_price` + `jersey_surcharge_step` per
  size past XL. Not folded into the jersey charge because Season 5 was started with Start
  Season: one combined charge, no jersey charge and no payment dates to fold into. A change
  voids and re-posts; No shorts voids it (money already paid goes back to the balance). It is
  due by the shorts deadline and never counts toward the missed-first-payment rule or the
  pay-in-full free run. Pockets add the "Pockets add-on" price (jersey_pockets_price, ₱100; Paolo 2026-12-18), so a pockets change reprices the charge.
- Sign-up shorts sizes are only a prefill: nothing is ordered or charged until the player
  confirms. No answer by the lock means no shorts.
- Settings: `jersey_shorts_on` (shorts open), `jersey_shorts_deadline`,
  `jersey_shorts_locked_season`. The last 2 days before the deadline the app opens on the
  shorts form (JERSEY_GATE_OPEN includes `/app/shorts`).
- Admin: Jerseys page Shorts tab: open switch, deadline, Ask the not-answered (bell + email
  with token), shorts CSV (`/admin/season/jerseys/export-shorts`), Lock / Unlock, grid and
  Edit drawer (`/admin/season-signups/:id/shorts-details`, sends the player a bell). The
  jersey CSV is tops only.
- Note for the maker: optional, 200 max, stored in `jersey_shorts_notes` (cleared on No shorts); shown on
  the summary, admin grid + drawer, shorts CSV.
- Admin page is its own address `/admin/season/jerseys/shorts` (a Season tab next to Jerseys).
- Drawing redrawn by Fable 2026-12-18: real Talpulano logo, the jersey's pattern image on the side panels.
- Me › "Your Season N kit" card (server.js appKitCard, views/app/tabs.js kitCard): jersey + shorts
  pictures under the avatar; amber + one button while due, "All set" while changeable, gone once both
  are ordered (the Me › More rows show only when the card doesn't).
- Open: where the pockets go (ask Talpulano).
