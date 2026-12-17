# Court SEO project

Started 2026-11-11. Main targets (reset the same day): the homepage, Gameville Central Park, Activate Hoop Arena and Delta Sports Arena court pages. Then the Mandaluyong and Pasig city pages for general searches like "basketball court mandaluyong". A second goal: Activate Sports (the owner) notices WKND.

Fable audited the plan on 2026-11-10. Its main call: automate measuring and fresh facts, not the page text. With our traffic, a weekly AI change to titles can't be measured, and constant AI edits look like spam to Google.

## What runs by itself (server.js, "SEO jobs")

Live site only, from 7am Manila, once a day. Kill switch and settings: Admin → Site settings → SEO report (`/admin/seo/report`).

| When | Job |
|---|---|
| Daily | Pull Search Console rows into `seo_daily`. Check each tracked page as a crawler would: status, title, canonical, noindex, JSON-LD (`seo_checks`). Send the report email. |
| Monday | Google URL Inspection for each tracked page. Write a "Lately at <court>" note on courts with games or runs in the last 7 days: fact-checked, stored in `papawis_courts.weekly_note`, never in `writeup`. The email gets 28-day totals, new searches and near wins. |
| Monday (facts) | Venue fact watcher (`lib/court-facts-watch.js`, no AI): reads each live court's own website and booking link, never a directory. A rate on the page that matches ours moves `info.checked` to today by itself. A different rate, or a phone where we have none, waits in Admin → SEO report → Venue facts (Apply / Dismiss) with a "Needs a look" line in every daily email until handled. |
| 1st of month | Check the venue links. Make 3 title and description suggestions per main page. These are suggestions only; a person applies them. |

Every run is a row in `seo_runs` and a line in `/admin/logs`. Every change to what Google reads on a court page (admin save, city intro, weekly note) is a row in `seo_changes`.

## Two tiers, prices, AI health (2026-11-16)

From a keyword audit and an automation audit by Fable. The cluster to win is the venue-name long tail ("[court] rates / parking / reviews / hours") on every live court, then pickup by city (owned by `/papawis`); city rental terms come later, once 8+ courts have rates and a few venues link to us. League searches were dropped: `/join` keeps "community", not "league" (Paolo).

- **Main tier**: `SEO_PAGES` / `SEO_TARGETS` in `lib/seo-report.js` (now with `/papawis` and three pickup targets, each with its own `from` date). Only these get goals, the trend chart, the weekly AI notes, the venue link check and title suggestions.
- **Watch tier**: `seoWatchPages()` in server.js: every live court page that isn't thin, the city pages, `/courts`, `/join`, `/papawis`. Checked daily (and inspected on Mondays) with the main pages; Monday's email rolls them up, one line per page with the best kind of search ("parking #5"). No goals, no status.
- **Numbers per page**: `lib/seo-insights.js` reads `seo_daily` per query × page. A target's numbers come from its own page, with the other page noted; summing across pages double-counted exactly when two of our pages compete.
- **Competing pages** (Monday): two of our pages on one search over 28 days, brand searches left out; flagged when the wrong page outranks the target page or takes 30%+. The email lists only ones not in last Monday's email (setting `seo_competing_seen`).
- **Near wins** (Monday): positions 8–20, with the page that ranks and the search words its title and description lack. The 1st-of-month suggestions go to at most 3 pages, those with such gaps first; the admin page keeps the latest ones.
- **Court rates**: the title year is the year the rate was checked (`info.checked`), never today's. Never checked = no year. Daily alert at 75 days (or never checked), linking to the court's admin page; past 180 days the price and year leave the title, description and `priceRange` by themselves (`PRICE_ALERT_DAYS`, `PRICE_DROP_DAYS`, lib/court-page.js). The page itself keeps the rate with its "as checked" date. A search title typed in admin with ₱ or an old year is flagged too. A served title or description that changes is logged in `seo_changes` as "(as served)".
- **City pages**: "Runs this week in <city>" (next 7 days) and a rate table once 3+ courts have a fresh rate (`CITY_RATE_TABLE_MIN`, views/court.js). The daily page check fails a city page that should show either and doesn't. Run events stay on the court pages only (one URL per event).
- **AI health**: every AI provider attempt lands in `ai_calls` (lib/ai-health.js). Admin → AI writing shows who answered in the last 7 days and the last failure in plain words, with **Check now** (a tiny request per provider). The daily job tests Claude when it's first in line and hasn't answered for 24 hours, and puts a line in the email when it fails (key expired, no credit, down).
- **Steps never stop the email**: each step runs in `seoStep()`; one that throws is logged as `step-<name>` and shows in "Needs a look" until a later run of it works. Failed steps from the last 20 hours (broken venue links included, which never reached the email before) are alerts.
- **Run now** starts in the background and the admin page updates itself when it's done; "Run with monthly steps" adds the link check, outreach line and suggestions.
- **Monthly outreach line**: which venue websites link to wkndbasketball.com (home page only; Facebook and Instagram block bots). **Monday caption**: plain text for the soonest run in the next 7 days at a live court, linking its court page, only when one exists.

## Reset 2026-12-08: honest status, intent targets, clicks as the goal

Seven weeks in, nothing had moved and the report said "On track" on every row. What the numbers showed (Search Console through Nov 23, then the Dec 5 email):

- Every court page sat at position 8-9 for its venue's name, the three we worked on and the four we didn't (Double Play 7.4, Upper Deck 8.0, Cloverleaf 8.4, Activate 8.6, Gameville Central Park 8.6). The position comes from the site's standing (age, links), not the page.
- Bare venue names don't click: "gameville central park" was shown 1,898 times in 28 days for 1 click. Searches that say what the person is after do (…basketball court at 4.7, "activate pioneer" at 5.6), and so does `/papawis`.
- The three city pages were "URL is unknown to Google" on Nov 22, so "basketball court mandaluyong" showed `/courts` (position 24-31) or a court page instead.

What changed:

- **Status** (`targetStatus`, lib/seo-report.js, tested in test/seo-target-status.test.js): judged on 28 days against where the search began (`started`: the 4 weeks before the target was set and the 2 after), not on a line from position 50. New labels: "No movement" (off the line and under half a place better than 4 weeks ago), "Slipping" (a place or more worse), "Page not on Google" (the index check failed for the target page). "Reached" needs 10 views in 28 days, so the brand search counts. Mondays put the flat and slipping searches in "Needs a look".
- **Targets**: goals are on intent searches across six court pages, the brand, two city searches and the three pickup searches. The bare venue names are `watch: true`: listed under "Venue names · watch only", no goal, flagged only when they slip.
- **Clicks**: the email and admin page lead with clicks from searches that aren't our name over 28 days, against the 28 days before, with a goal of twice the starting number by 2027-03-15 (`SEO_CLICK_GOAL`). The email subject carries it.
- **City pages**: `/courts` is now "Basketball Courts in Metro Manila" (title and H1) so it stops competing with the city pages; every court page's "More basketball courts…" header links its city page; the "unknown to Google" alert now says to request indexing in Search Console (no API can do that for these pages).

**2026-12-10, after the first email:** the target tables (email and admin) show the last 28 days, not 7. A week is 2-9 views a search, so the weekly position jumped (the brand search read 14.3 on 3 views) and disagreed with the status beside it. Admin keeps the week as one small column with its views. Status changes: "Just set" for a target under 14 days old, "Too few views" under 10 views in 28 days, and "Slipping" / "No movement" need 20+ views in both 28-day windows.

## Target positions read on phones in the Philippines (2026-12-17)

Paolo saw the positions swing from day to day and not match his own searches. Positions are Google's average over everyone's searches (overseas, desktop, personalised), only counting searches where we appeared, on 9-40 views a search. The daily pull now also fetches date x page x query filtered to `country = phl`, `device = MOBILE` into `seo_daily_phm` (backfilled to the oldest `seo_daily` day on its first run). The target table, its 12-week trend, the status and the monthly rules/review read that table (`report.segment = 'phm'`) once it holds data from the last week; before that they fall back to all searches. Clicks (the headline goal), page totals, near wins and the auto-revert check stay on all searches. Fewer views per search is the cost: more rows go grey (under 10 views).

## Monthly review: rules, then Claude (2026-12-08)

The strategy adjusts itself once a month, on the first SEO run of the month (`seoStrategyDue`, setting `seo_strategy_last_month`), or from "Run the review now" on `/admin/seo/report`. Switches: `seo_strategy_enabled` (default on) and `seo_strategy_web` (web search during the review). While it is on, the older monthly title suggestions (`seoSuggestTitles`) don't run.

- **Targets are data**: `seo_targets` (lib/seo-targets.js), seeded once from the reset list. `pinned` rows (brand, city, pickup) are never retired by the rules; `watch` rows have no goal.
- **Step 1, rules** (`planRotation`, lib/seo-strategy.js, `ROTATION`): adds up to 4 searches a month that say what the person wants, shown 15+ times in 28 days at position 4-12 on a court page, goal 12 weeks out; retires a target with no views for 56 days; never more than 20 goal targets.
- **Step 2, Claude** (`claudeAnalysis`, lib/ai.js; `claude-opus-5-5`, env `ANTHROPIC_ANALYST_MODEL`; up to 8 web searches): reads the packet (clicks, targets with status, top searches per page, each court page's facts and current title and description, past changes and how they did) and hands back a summary, findings and a list of actions through the `submit_review` tool. Allowed actions: add a target, retire one, change a goal, write a court page's title or description, or flag something only Paolo can do.
- **Checks before anything is applied** (`checkReviewActions`, `copyProblems`, then `seoCopyFactCheck`): court pages only; length limits (title 25-60, description 80-158); the venue's name in it; no exclamation marks, emoji or all-caps words; every number must be in the page's facts; a second AI check against the facts; one change per page per 28 days (`CHANGE_LOCK_DAYS`); at most 3 pages a month; pinned targets can't be retired. What fails is listed as "turned down" in the admin report.
- **Titles and descriptions go live by themselves** (Paolo, 2026-12-08: automate it, tell him by email). They are written to the court's `seo_title` / `seo_description` and logged in `seo_actions` with the text before. The email's "This month's review" section lists each one with what it replaced and why. A title or description Paolo typed himself in admin is never replaced.
- **Daily guard** (`seoStrategyGuard`): takes a change off if the court's facts changed so a number in it is gone, or if someone edited the field by hand (then the log just notes it); 28 days on it compares views and clicks with the 28 days before (`judgeChange`) and reverts when views fell 30% or more with no more clicks, otherwise keeps it. Each of these goes in the next email. Undo any change on `/admin/seo/report` ("Titles and descriptions it wrote").
- **If Claude can't be reached** the rules still run and the email says the review didn't happen. Tests: test/seo-strategy.test.js.

Not tested against the live API at build time (the local key had expired): the first real run is the one to watch.

## Autopilot (2026-12-17)

Paolo asked for the SEO agent to run without him and to fix its own errors. Pure parts in `lib/seo-autopilot.js` (tests: test/seo-autopilot.test.js); the jobs are in server.js next to the other SEO jobs.

- **More pages it may write**: the monthly review may now set the search title and description of the city pages (`/courts/makati`, `/pasig`, `/mandaluyong`) and `/papawis`, not just court pages (`COPY_KINDS`). Those are stored as `seo_overrides` rows, the same rows `/admin/seo` uses; a title typed there by a person locks the page. Facts per page: `seoCityFacts`, `seoPapawisFacts`. Same checks as courts. The homepage, `/join` and About stay human.
- **Rolling page limit**: at most `pages` pages changed in any 28 days (not "3 a month"); the prompt's LIMITS line says how many are left.
- **Self-fixing** (daily, `seoSelfHeal`): a page whose check fails (not a network blip) loses our title/description at once, not after 28 days. A target whose page has been 404/410/noindex two checks running is paused (setting `seo_paused_targets`) and comes back when the page works.
- **Venue links** are checked every Monday on every live court (was monthly). A link that fails twice is hidden on the page (`info.links_hidden`), shown again when it loads.
- **Venue facts**: a changed rate or phone that the watcher reads the same on two Mondays (5+ days apart, not a big jump) applies by itself (`factSeenTwice`); a big jump still waits for Paolo.
- **Retries**: a failed step reruns up to twice that day, 2 hours apart (`seo_retry`). The monthly review retries on the next 2 days if Claude fails.
- **Early review**: two or more goal targets slipping, 14+ days after the last review, once a month (`earlyReviewReason`).
- **Diagnosis** (`seoDiagnose`, switch `seo_diagnose_enabled`): a new failed page check or step gets one Claude call (Opus 5.5, medium effort) with the evidence (status and head of the page, check history, recent changes, the step's code) and comes back as cause, fix and who acts (wait / code / owner / Google). At most 3 a day; a problem already diagnosed in the last 30 days is skipped. It never edits code.
- **Quarterly tuning** (`seoRunTuning`, switch `seo_tuning_enabled`, first run of Jan/Apr/Jul/Oct, or "Tune now"): Claude (high effort) reads the record (clicks by month, targets and how they did, every change and its outcome, past reviews) and may move the rotation numbers, the lock and the page limit, one step each, inside fixed bounds (`TUNING`). Stored in `seo_rules_json`; "Reset" puts the defaults back.
- **Review memory**: the review prompt carries its last three summaries and findings ("YOUR EARLIER REVIEWS").
- **Email**: no longer daily by default (`seo_email_daily` '0'). Sent on Mondays, after the review or tuning, when something was fixed, or when an alert is new since the last email (`seo_alert_keys`; subject "SEO · needs a look"). The "Google hasn't indexed" line comes once a month per page (`seo_index_reminded`), since only Paolo can press Request indexing.

## Main pages (reset 2026-11-11)

`/`, Gameville Central Park, Activate Hoop Arena, Delta Sports Arena. Gameville has the most searches (1,132 a quarter for its bare name, at #10.5), Activate converts best, Delta is small but winnable.

## Targets (`lib/seo-report.js` `SEO_TARGETS`)

The list in the code is current (reset 2026-12-08, above); the table below is the 2026-11-11 list, kept for the starting positions.

Reset 2026-11-11 from 90 days of Search Console data and a second Fable audit. For a venue's bare name, its own Facebook, site and booking page hold the top 3 under the Maps pack, so the realistic goal is the first result that isn't the venue (#5-6). The longer searches (…basketball court, …reviews, …parking) and the small venues can reach the top 3. Each target names the page that should rank (`page`).

| Search | Was (90 days) | Goal | By |
|---|---|---|---|
| gameville central park | #10.5 | 6 | 2027-02-10 |
| activate hoop arena | #8.6 | 5 | 2027-01-13 |
| delta sports arena makati | #8.4 | 4 | 2027-01-13 |
| gameville central park mandaluyong | #10.6 | 6 | 2027-02-10 |
| gameville central park basketball court | #4.5 | 3 | 2027-01-13 |
| gameville central park reviews | #5.4 | 3 | 2027-02-10 (needs 5 ratings for stars) |
| gameville central park parking | #6.7 | 4 | 2027-02-10 |
| activate hoops | #10.4 | 7 | 2027-02-10 |
| activate pioneer | #6.8 | 5 | 2027-01-13 |
| delta arena makati / delta sports arena | #8.1 / #7.8 | 4 / 5 | 2027-01-13 / 2027-02-10 |
| wknd basketball | #1 | 1 | 2026-12-01 |
| basketball court / league mandaluyong | not shown | 10 | 2027-05-10 |

## What the 2026-11-11 audit changed (code)

- Automatic titles say what a searcher of the venue wants: "Rates, Photos & Reviews" (rate + 5 ratings), "Rates & Photos", "Indoor Basketball Court", else "Basketball Court Guide". Descriptions lead with the court, its address or building, hours, rate, parking and transit, then what's on the page. Activate's seeded title was cleared to use it.
- Opening hours (one daily range) and the venue's public phone: admin fields, shown under Getting there, sent as `openingHoursSpecification` / `telephone`.
- Good to know asks the venue's questions first (where, hours, parking, getting there), then WKND's.
- Homepage "Where we play" row links every live court and the city pages.
- Owners: "Is this your venue? Claim this page, free" under the court name (partner switch on, not claimed); Partner court pill once claimed; the claim opens Messenger with the court named; partner page clicks count per court; "Could be better" tags stay off the partner page below 5 ratings.
- Monthly court report: from the 4th, 9 AM, to each partner court with an email (`court_reports_enabled`, default on). Players and games, page views (Google split), Google searches, taps for directions and venue links (only when above 0), ratings. Admin: preview, test to me, send now on the court's Partner panel.

## Overtaking the directories (2026-11-13)

Courtslots (courtslots.ph, a Shopify directory of Metro Manila courts since 2023) ranks #1 for "activate hoop arena" on age, site size and links, not content: its page is ~80 words with a stale rate. We sat at ~8.6. What changed:

- Titles lead with the price from the rate text (`courtRateFrom`: lowest ₱ amount) and the year when it fits: "Activate Hoop Arena Mandaluyong: ₱2,800 Rates & Reviews". Courts with 5+ ratings and no rate get "Player Reviews & Photos". Candidates are tried longest first, first one ≤ 60 chars wins.
- "Checked <Mon YYYY>" (`info.checked`): set when the rate, hours or phone change, or the admin ticks "I checked … today"; shown in the description, the opening line and next to Court rental.
- Opening line under the name (`p.lede`): what and where the court is, "also spelled <alt name>", rate and hours, in plain sentences.
- Internal links: Papawis run rows and "Most played at" on player profiles link the court; news posts link the first mention of each live court (`linkCourtMentions`, any of its names); every court page ends with "More basketball courts nearby" (4 tiles, same city first, CTA `court-nearby`).
- Directory guard: a page published early (no runs or games) is `thin` until it has an address plus a ₱ rate or hours: live for visitors, noindexed, out of the sitemap; the admin status line says so.
- Sitemap lists each court's photos (`image:image`); the court JSON-LD sends up to 5 images.

Still human: links from Activate's site/Facebook and WKND's own posts to the court page are what beat a 3-year-old directory.

## SEO plan 2026-11-20 (two Fable audits)

- No big Metro Manila directory: effort for little gain at our traffic. No owner outreach (Paolo's call): owners should find WKND first.
- Built: facts box on phones under the court name (rate, hours, phone, Book with <venue> + Directions; desktop has them in the sidebar), UTM on the booking link too, the venue fact watcher above.
- Next: social captions with court links and venue tags; after-run nudge (WKND rating first, then Google review: ask everyone, no rewards, no suggested wording); a rates page from what WKND paid per run (papawis_games.court_rate_per_hour); one-time listings; one press pitch.
- Fable strategy review quarterly, the first in February 2027 (not built yet). Measure then: four venue-name positions, court-page clicks vs 62/4 weeks (Oct 17-Nov 14), venue-link taps, referring domains, WKND ratings per court (5+), owner contact, city-search impressions.

## Setup Paolo does once

1. Done 2026-11-11: Search Console API access (`GSC_SERVICE_ACCOUNT_FILE`, `GSC_SITE_URL=sc-domain:wkndbasketball.com` in the production `.env`).
2. Activate Battlegrounds: redirects to Hoop Arena until it's live (`COURT_STAND_INS` in server.js). When WKND plays there, add a photo and map pin and publish it; the redirect ends by itself.
3. Optional: write the city intros on `/admin/seo/report`.

## Stays human

- The About text. (Titles and descriptions of court pages are written by the monthly review since 2026-12-08; other pages' titles stay human.)
- Pressing Request indexing in Search Console for a page Google doesn't know.
- Replying to reviews.
- The Activate relationship: tag @activatehooparena and @activatesportsph, and send a personal DM linking `/courts/activate-hoop-arena/partner`.
- Asking for links: Activate, FB groups.
- Whether to pay for a ranking API later. Only worth it if a target search shows nothing for 6+ weeks.
