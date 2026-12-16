# Team reserves (13th player) — plan

Status: planned 2026-12-15, nothing built. Fable audited the idea and the price the same day, then checked
this plan against the code (line numbers below are from that check).
Depends on the In / Maybe / Out availability feature (mockup https://claude.ai/artifact/3HHNTxtgVYgcpnKRTvcJxS).
That feature is not built yet: there is no availability code or table in the repo today.

## The idea

Some teams carry a 13th player, the **reserve**. The reserve plays only when a member is out. They are not part of
the season-fee quota and pay **per game they play**. The rules page already allows it: "A team roster can carry
12-15 players, but only 12 may be dressed" (`views/legal.js:123`).

Never 13 dressed. A reserve dresses only in place of an absent member, so the Pasarella rule ("everyone plays
every game") is untouched.

## Pay

Paolo's rule (2026-12-16, revised the same day): the season fee spread over 9 games, the middle of what a
team can play. A team plays **7 to 11 games**: 6 round-robin, then 1–2 in the semis (twice to beat: the higher
seed needs 1 win, the lower seed 2) and, if they get through, 1–3 in the Finals (best of 3). Every team makes
the semis, so 7 is the least and 11 the most. (The first version was ÷ 7, the sure games only, which made any
extra playoff game free once the cap was hit.)

- **Every game a reserve plays: ₱420** (₱3,750 ÷ 9 = ₱416.67, rounded up to a clean number). The same price in
  the regular season and the playoffs. Fable checked it (2026-12-16): with even playoff odds a team averages 8.75
  games, so a member pays about ₱429 a game; ÷ 11 (₱341) would undercut members, ÷ 7 (₱536) is ~25% above them.
- **Playoff games are charged only if they get on the court.** A reserve who sits the whole game pays nothing.
- **Cap: ₱3,750 a season**, regular season and playoffs together. Once a reserve's game charges reach it, later
  games are free and say so ("Season cap reached").
  - The 9th game is charged ₱390, not ₱420, so 9 games come to exactly ₱3,750. A reserve who plays 10 or 11
    games pays nothing for the last ones.
  - Players are told "A team plays 7 to 11 games: 6 in the regular season, then 1 to 5 in the playoffs."

  - No-show charges are a penalty. They don't count toward the cap (see the open questions).
- **Jersey:** bought up front, same price as members, never refunded. It is the only cost of holding the spot.
  If nobody is out all season, the reserve pays for the jersey and nothing else.
- **No-show after accepting a call-up: ₱420.** Same idea as Papawis: you took the spot, you pay for it. Two
  no-shows in a season lose the reserve spot.
- **The absent member still owes their full ₱3,750.** There is no rebate, because a rebate would reward missing
  games.
- **Refunds:** none on game charges or the jersey.

The amounts are settings, not hard-coded: `reserve_game_fee` (420, for regular and playoff games) and
`reserve_season_cap` (the season's fee).

### Automatic charge

- **When:** once a game's box score is public and official. Official means the same test the "Your stat card
  is ready" bell uses (`statsShareable`, `server.js:15436`): not hidden, not score-only, not "Stats pending
  review". This is after scorer corrections.
- **Where it hooks in:** one function, `syncReserveCharges(gameId)`. It looks at the game as it is now and
  makes the ledger match: it charges, changes or voids. Running it twice changes nothing. Call it from:
  - `settleGamePicks` (`server.js:18585`). Every route that shows, hides, saves, imports, unpublishes or
    restores a game already calls this, including Undo the replace and the Visible switch.
  - `makeStatsOfficial` (`server.js:8612`, the Approve button). It does not go through `settleGamePicks`.
  - the Replace route's finish (`server.js:9551`), with no "first time only" condition.
  - `DELETE /admin/games/:id` (`server.js:16627`). It calls nothing today, so the charge must be voided
    there, before the game is deleted.
  - It is **not** part of `notifyStatCards` (`server.js:18554`). That function runs once per game and skips
    games older than 7 days, and an old game published again must still charge.
- **Who:** each reserve on either team in the game who **played**. Played means they have a line in the
  public box score (`game_player_stats`) and are not in `game_dnp`. The scorer's did-not-play ticks are
  written to `game_dnp` when the box score is saved, so that one table is enough.
  - The box score decides. A reserve who played without a call-up on record is still charged.
  - A reserve who accepted, came, and has no line and no DNP mark is not charged. Nobody is charged for a
    game where they did not play.
- **What:** one ledger charge through `recordTransaction`: `type: charge`, `status: confirmed`,
  `category: 'Reserve game'`, `season` = the game's season, `reference_no: 'rsv:<gameId>'`, dated the day it
  is posted.
  - The note reads "Reserve game · Maroon vs Blue, Dec 20".
  - The amount is the regular or playoff fee (by the game's type), reduced if the cap is near. Once the cap
    is reached no row is posted.
  - The cap is worked out from the reserve's live `rsv:` charges for that season, in game-date order. If an
    earlier charge is voided, the later ones for that reserve are checked again (a free game may now cost).
  - Always keep the `rsv:` prefix. Papawis charges use a bare run id as `reference_no`, and the money code
    (`papawisSlotCharges`, `lib/portal-db.js:2047`) reads any charge's `reference_no` as a run id. With the
    prefix it can never match a run.
- **Once per game:** if a live (not voided) `rsv:<gameId>` charge exists for that player, nothing is posted
  again. A voided one does not count, so the charge can come back.
- **Charge taken back:** the charge is voided when the game is deleted or hidden, when the box score is taken
  off (Undo publish, Fix the plays, Undo the replace back to no box score), or when a new box score no longer
  has the reserve playing.
  - Use `voidTransaction(id, { reason: 'Stats changed', by: 'system' })` (`lib/portal-db.js:2253`). It fills
    `void_reason` / `voided_by` and re-settles the player's money. Never delete the row.
  - "Stats under review" alone does not void: the box score is still up.
  - If the reserve had already paid it, the money stays as credit and pays their next charge.
  - If the game goes public again with the reserve in it, a new charge is posted.
  - If a game's type is changed (regular ↔ playoff), the old charge is voided and the right one posted.
- **No-show:** there's no stat line, so the team head (or an admin) taps **No-show** on the call-up. That posts
  ₱420, same category, with `reference_no: 'rsv-ns:<gameId>'` and the note "Reserve no-show · Maroon vs Blue,
  Dec 20". An admin can void it.
- **The reserve is told:** `createNotification`, type `reserve_charge`: "You played for Maroon. ₱420 added.
  Pay before your next call-up." Link `/settle-balance`, which already opens Settle in the app.
  - A void sends `reserve_charge_void`: "₱420 for Maroon vs Blue was taken off."
  - No `reserve_*` type is in a push group, so these always reach the phone (like a run's bill). Keep it that
    way: don't name a type `game_…`, `stat_card…` or `papawis_…`.
- **Admins** can still edit or void any charge in the ledger.

### How it sits in the money system

- **Balance:** nothing to change. The balance is every confirmed charge minus every confirmed payment, so a
  reserve charge counts at once (ledger, Settle balance, the app's balance card).
- **Which payment pays it** (`lib/money-allocate.js`):
  - A reserve who ticks the charge on Settle balance pays exactly that charge (this works today).
  - A payment filed as "Reserve game" pays reserve-game charges (this works today for any category).
  - Money not aimed at anything: put reserve games in the **first group, with runs and fines**, ahead of the
    jersey and the season fee. It is a one-line change in `rank()`. Without it, unaimed money pays the older
    jersey charge first and the reserve stays blocked from call-ups after paying ₱420.
- **Category lists:** add `'Reserve game'` to `PAYMENT_CATEGORIES` (`views/utils.js:13`) and a label in
  `moneyLabel` (`lib/money-view.js:21`: "Reserve game", or "Reserve no-show"). Otherwise it shows as "Charge".
- **Its own category, never "Game Fee".** `lib/season-candidates.js:64-68` reads "Game Fee" as season-fee
  money when grading payments for selection, so reusing it would distort a reserve's grade next season.
  With its own category, reserve games are not graded at all (see the open questions).
- **Season-fee totals:** unchanged. They only count money applied to "Season Fee" charges
  (`lib/portal-db.js:1849`), so reserve-game money never shows as fee progress.
- **money-check script** (`scripts/money-check.js`): nothing to change. It compares totals per category and
  the new category just appears as a new line.

### Unpaid

- **Call-up block (new):** a reserve with an unpaid reserve-game charge can't accept a call-up. They see
  "Settle ₱420 first". A payment they've sent that is waiting for an admin to confirm counts as paid here,
  so a slow confirmation never costs them a game.
- **Reminders:** balance reminders are sent by hand from the ledger. They work on the total balance, so a
  reserve shows up there like anyone else. Nothing to build.
- **90-day ban:** works as it does for everyone (`lib/balance-reminders.js`). The clock runs from the last
  payment, or from the first charge (the jersey) if they never paid. A banned reserve can't be called up.

## Who becomes a reserve

- Admins pick reserves from the waitlist after the 48 members are chosen, on the season's Teams page.
  Nobody signs up as reserve only, so a member can't switch down to pay less.
- From Season 6, the sign-up form asks: "If you miss the 48, would you be a team reserve? You'd play only when
  someone is out, and pay per game." Admins see the answer on Candidates.
- At most one reserve per team. Not every team needs one.
- A reserve plays only for their own team, never fills in for another.
- Jersey number: picked after all 12 members.

## Call-up

Built on the availability feature.

1. A member answers **Out** for a game. The team head's game screen ("Who's playing") shows **Call up Ely
   (reserve)**.
2. The head taps it. The reserve gets a bell and phone notice: "Maroon needs you Sun, Dec 20 · 6:15 AM. In for
   Dom." They tap **I'm in** or **Can't**.
3. Accepting puts the reserve on the team's In list as "Reserve · in for Dom". Declining tells the head. With
   no answer, the call-up lapses at the cut-off, and the team plays with 11.
4. **Cut-off:** Friday 8 PM for a Sunday game. It's a setting (`reserve_callup_cutoff_hours`).
5. **The member who said Out shows up anyway:** the reserve keeps the spot. The member plays only if fewer
   than 12 are dressed.
6. One reserve call-up per game per team. If two members are out, the team still has just one reserve.
7. Admins can call up or cancel a call-up for any team. **A team with no head** relies on this: the admins
   get the "Dom is out, call up Ely?" notice instead.

Who can do what:

- **Team head:** call up, cancel, and mark No-show, for their own team only (checked on the server with
  `getHeadTeamIds`). The head's page (`/team`) is read-only today, so these are its first buttons.
- **Admin:** the same, for any team.
- **Reserve:** answer their own call-up. A reserve who is banned or has an unpaid reserve game can't accept.

Notices (all through `createNotification`, so they reach the bell on the site and app, and the phone):

- `reserve_callup` to the reserve, `reserve_answer` to the head (and to admins if there is no head),
  `reserve_lapsed` to both at the cut-off.
- Each links to the game page (`/games/<slug>`). The app already opens its own game screen from that link,
  so no new link rule is needed. The call-up card sits on the game screen on both.

### Playoffs

A reserve can play in the playoffs only in place of an absent member, and only after playing 2 or more
regular-season games. The coach decides their minutes.

### A member withdraws mid-season

The reserve gets first offer of the spot. Once they accept, they're a member and stop paying per game.

What they pay: ₱3,750 in total for the season, counting what they were already charged per game.
How it is posted, so the money pages stay right:

- Their reserve-game charges for the season are voided, reason "Became a member".
- One normal "Season Fee" charge is posted for the full ₱3,750.
- Nothing is done to their payments. The money they paid for games moves to the fee by itself the next time
  their money is settled (which the void triggers).
- Result: fee paid shows, say, ₱840 of ₱3,750, the finance target is still fee × members, and they can
  never owe more than ₱3,750. (Posting a smaller fee instead would show them stuck at 67% forever, and
  "minus what they paid" would overcharge anyone with an unpaid game.)
- No-show charges stay. They are a penalty, not part of the fee.

## What players see (site and app, same backend)

- **Rosters** on team pages, app My Team and the admin Teams page: the reserve is listed last with a "Reserve"
  chip, and is not counted in "Roster · 12".
- **The reserve's own app:**
  - My Team shows the next games with "On call". After a call-up it shows the call-up card with I'm in / Can't.
  - Me shows "Reserve · 2 games · ₱840 of ₱3,750 cap".
- **The same on the site:** the call-up card on the game page, and the reserve line on the profile. Every
  screen here is built on both, from one set of server functions.
- **Stats, leaders, awards and MVP:** no change. Qualification is already per games played
  (`lib/qualification.js`: leaders and awards need two-thirds of the team's games).
- **Season sign-up copy:** a short "Team reserves" part under Minutes and Payments that explains the price, the
  cap, and "you may play zero games".

## Admin

- **Season › Teams:**
  - Each team column gets a **Reserve** slot under its 12, behind a dashed line. Drag a waitlist player into it,
    or use **Move**, which lists "Maroon · Reserve" for each team without one. A slot can stay empty.
  - Saving confirms the reserve's sign-up as Reserve: the jersey is charged, the fee isn't, and they get the
    reserve "you're in" email. Reserves don't count toward the 48.
- **The player's season sign-up page:** a **Season role** card shows the role and team, games played, reserve
  charges and payments, no-shows and jersey.
  - **Make member** opens a sheet. It asks who they replace and shows the money before anything changes: the
    games voided, the fee posted, what's already paid and what they owe.
  - The ⋯ menu holds **Change team** and **Remove as reserve**. Charges they already have stay.
  - A member's page offers **Make reserve** in the same place, for someone confirmed late or added mid-season.
  - Mockups (boards 13–14): https://claude.ai/artifact/3HHNTxtgVYgcpnKRTvcJxS
  - The team builder has no "12 per team" limit in code today, and nothing stops a 13th. It needs the reserve
    slot kept apart from the 12, so a reserve is never dragged into the starting order.
- **Money:**
  - reserves are left out of the season-fee target (fee × confirmed members)
  - the finance dashboard gets a "Reserve games" line
  - the ledger fee column shows reserves as "Reserve", not 0% paid.
- **Team heads' page:** the reserve is listed with what they've played and paid. The fee column says
  "Per game" instead of a percentage.

## Data

- `season_signups.role`: `'member' | 'reserve'`, default `'member'`. Per season, not on the player.
  - It goes on the sign-up, **not** on `season_roster`. The team builder deletes and rewrites every
    `season_roster` row on each save (`saveSeasonRoster`, `lib/portal-db.js:980`), which would wipe it. And
    the fee is charged at confirmation, before a roster row exists.
  - A reserve's sign-up is `confirmed` with `role = 'reserve'`. Confirmed is what puts a player on a team:
    Start Season takes everyone who isn't confirmed off their team (`server.js:27144-27153`).
  - So every place that reads "confirmed" as "owes the fee" or "one of the 48" must check the role. The
    list is in the next section.
  - Mid-season (this season, after Start Season has run): Make reserve must also put the player on the live
    team itself (`setPlayerTeam`), because Start Season won't run again.
- `season_signups.reserve_ok`: the Season 6 sign-up tick (0/1).
- `reserve_callups`:
  - columns: `id, season, game_id, team_id, player_id, replaces_player_id, status, called_by, called_at,
    answered_at`
  - `status` is one of `called | accepted | declined | lapsed | cancelled | no_show`
  - unique on (`game_id`, `team_id`)
- Charges live in `transaction_ledger`; the `reference_no` values above link them to games.

## Code that assumes everyone confirmed owes the fee, or 48/12 (from Fable's audit)

- The fee is charged in three places. Skip reserves in all three; a reserve is charged the jersey only.
  - at confirmation: `sendSignupConfirmation` (`server.js:25455`, the fee line is `25473`). Its bell and
    email ("You're in", payment dates) also need a reserve wording.
  - `buildChargeReviewRows` (`server.js:26951`): fee ₱0 for a reserve.
  - Start Season (`server.js:27083-27120`), which uses those rows.
- The finance target (`server.js:14487`, `views/admin/finance-dash.js:21`) counts confirmed players who have
  a team. A reserve is both, so it needs the role check to count members only.
- The fee columns in `views/admin/ledger.js:71, 196` and `views/team-head.js:19` (route `server.js:28696`)
  need a reserve state.
- `seasonQualifiedEmail` (`lib/mailer.js:293`) needs a reserve version, with the jersey only and the per-game
  price.
- `getConfirmedSeasonPlayerIds` (`lib/portal-db.js:407-415`) gets a role filter. So does the confirmed count
  (`lib/portal-db.js:402`) wherever it is compared with the 48.
- `season_roster_capacity` stays 48 members; reserves are on top.
- The "48" copy in `views/season-signup-flow.js` stays.

## Build order

1. **Availability:** In / Maybe / Out on league games, app and site. This is the trigger for call-ups.
2. **Reserve role:**
   - `season_signups.role` and Make reserve / Make member
   - roster chips
   - leave reserves out of the fee charge, finance target, the 48 count and fee columns
   - the reserve confirmation email
3. **Call-ups:**
   - the head's Call up button
   - the reserve's I'm in / Can't
   - cut-off and lapse
   - No-show
   - the pay-before-next-call-up rule
4. **Automatic charge:**
   - `syncReserveCharges` at the points listed above
   - the cap
   - void when the box score comes down or the game is deleted
   - the "Reserve game" category, its label, and its place in the payment order
   - the notices
   - Make member's void-and-fee posting

5. **Sign-up:** the Season 6 "would you be a reserve?" tick, and Candidates showing it.

Steps 1–4 can be used this season with reserves picked by hand. Step 5 is for next season's sign-ups.

Steps 2 and 4 don't need availability. If it slips, reserves can still be picked and charged from the box
score, with call-ups agreed by chat until steps 1 and 3 land.

## Open questions for Paolo

- Playoff games: ₱420 like regular games (the ÷ 9 logic), or a lower playoff price since minutes aren't guaranteed?
- Is the Friday 8 PM cut-off right, or should it be the day before at noon?
- Should the reserve-game money be named publicly (finals, awards, team fund) to head off "double charge"
  complaints?
- Does this season have reserves already? If so, who, and on which teams? That decides whether step 5 waits.
- Should a no-show count toward the ₱3,750 cap? The plan says no (it's a penalty).
- A reserve who takes a withdrawn member's spot pays ₱3,750 in total, however late in the season. Is that
  right, or should the fee shrink for the games already gone?
- Next season's selection grades how people paid the season fee. Should a reserve's record on per-game
  charges count too? Today it would not be graded at all.
- If a team has no head, who calls up its reserve: any admin, or one named person?
