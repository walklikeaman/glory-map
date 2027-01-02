# Wiki Log

Append-only, newest-first. One entry per meaningful operation.
Format: `## [2026-11-15] decision | Prompt caching on the paid Claude calls
**Object**: `cachedSystem()` in `app/lib/model-client.mjs`; `inputDollars()` and cache prices in `app/lib/claude-usage.mjs`; `costOf` in `app/lib/web-research.mjs`; `scripts/research-locations.mjs`; `app/api/enrich/stills/route.js`.
**Scenario**: The Claude Console wrote that the cache hit rate is low and caching could save up to 27% of direct API spend. The nightly web research (Haiku 5.5 + web_search, ~$4.6 a night) is almost all of it. Its prefix (web_search tool definition + system prompt) is 6.3k tokens, the same for every work, and the server-side search loop re-reads the whole conversation at every step (28k input tokens for a work with two searches).
**Decisions**:
- The system prompt goes as one block with `cache_control: ephemeral` (5-minute TTL; the run is continuous, 3 works at a time). With that marker the server also caches between the search loop's own steps. A top-level auto marker on top gave the same within noise, so it is left out.
- The same marker on `parseStructured` (Claude path) and the stills classifier (708-token prefix with the schema). Prompts under 512 tokens (translate-display-text) silently don't cache, at no cost. Shot moderation (rare single uploads) is left as it is.
- Cost counting now prices cache writes at 1.25x and reads at the model's read price (Haiku $0.01, Sonnet $0.10, Opus 5.5 $0.20 per MTok). Before, writes were counted at 1x, so the $5 guard would have under-counted a cached run.
**Outcome**: ✅ Measured on the same 10 works (15.11, ~$1.20): input cost $0.067 → $0.031 (−39%; −42% with the auto marker). Input is ~66% of token spend, so tokens cost ~26% less, matching the Console's 27%. Web search fees ($0.01 a search) are ~75% of the research bill and caching doesn't touch them, so the full nightly bill drops ~7–9%. A 3-work dry run of the real script worked end to end.

## [YYYY-MM-DD] {update|ingest|decision|incident} | <short title>`

Tip: `grep "^## \[" log.md | head -20` shows recent activity.

---

## [2027-01-02] update | The coach's daily caps are counted in the database
**Object**: `createStoredCoachLimiter` in `app/lib/align-coach.mjs`; `app/api/coach/route.js`; migration `20270102100000_coach_usage.sql` (not applied).
**Scenario**: "Coach me" makes a paid vision call (~$0.012) capped at 15 a day per account and 60 a day in all. The counters lived in memory on each server instance, so two instances or a cold start reset them (#53 rest).
**Decisions**:
- Table `coach_usage` (day, user_id, calls), with RLS on and no policies. Function `take_coach_slot(user, per_user, per_day)` is security definer and callable only by service_role. It checks both caps and counts the call in one transaction under a per-day advisory lock, so two taps at once can't take the last slot. Tested on a local Postgres 16: caps, rerun of the migration, and anon refused.
- The route calls it with a 2 s abort. On an error, a timeout or an odd answer, the in-memory counter decides. Memory also counts every slot the database grants, so an outage later in the day gives nobody a fresh allowance.
**Outcome**: ✅ 2503 tests, build OK. Against the live DB the missing function falls back cleanly (200, `left: 14`, one log line). Playwright on desktop and 390 px: the camera dialog and "Sign in for the coach" are unchanged, no errors.

## [2027-01-01] update | Recreate 2.0: the camera's direction and tilt at the spot
**Object**: `aimGuide`, `cameraHeadingFromOrientation`, `tiltFromOrientation`, `cleanAngle` in `app/lib/compass.mjs`; `ShotSync.jsx` aim line; `place-shots.mjs` + `/api/shots` (heading, tilt); migration `20270101100000_place_shots_keep_the_aim.sql` (not applied).
**Scenario**: #52 guided people to the pin but not which way to point once there. A shot now keeps where the camera faced and how far it tipped, and "Recreate" on a visitor's shot steers the next person to the same aim.
**Decisions**:
- Heading comes from the whole rotation (alpha, beta, gamma → the back camera's −z axis), not `360 − alpha`: held upright, alpha alone is off by the roll and jumps near beta 90. iOS `webkitCompassHeading` follows the phone's top, so it counts only in portrait; tilt too (beta − 90).
- "Facing the way this shot was taken" only when every part of the shot's aim was read; a phone with no compass gets "Shot faced north-east" instead of a false match. Match bands: 8° turn, 5° tilt.
- The code works before the migration: no aim, no aim columns on insert; the list falls back on 42703. Only a shot with a compass reading fails to save until it runs.
- Headless Chrome answers `DeviceOrientationEvent.requestPermission()` with "denied" unless the context grants accelerometer/gyroscope/magnetometer; Playwright checks need those permissions.
**Outcome**: ✅ 2500 tests, build, Playwright desktop + 390 px: "Turn 20° left, then tilt 10° up" → "Facing the way this shot was taken", no errors, no overflow. Review also fixed Montréal dedup (street + block, so blocks of one street stay apart).

## [2026-12-29] ingest | Montreal filming permits as a second source

Ville de Montréal's "Permis et autorisations de tournage" (CC BY 4.0) has two eras of permits (1997–2018:
104,969; 2019 on: 12,501) and a productions table (title, year, kind) joined by `NO_ID_PRO`. Read through the
CKAN `datastore_search` API in 10k pages; the `/datastore/dump/` CSV answers 403 to scripts. Most permits are not
the shot: "stationnement", "vignette" and "obstruer une chaussée" are trucks and lane blocks, so only
"tournage"/"plateau", "barrer" (street closed), "occuper" (pavement) and park bookings are kept (32,582).
Production titles are working titles with office notes ("-VOIR 10021", "(suite de # 14284)", "A (B)", "A / B");
each part is tried, the production kind must fit the work's kind (a feature is never a series), a film's release
is production year −1…+2, a series began at most ten years before ("Party of Five" 2018 is the reboot). Toronto's
open data no longer has film permits; NYC's permits name no production. Written 29.12 with Nikita's yes: 805 pending rows for 117 works.

## [2026-12-28] ingest | San Francisco film locations as a second source

DataSF's "Film Locations in San Francisco" (San Francisco Film Commission, PDDL 1.0, 2,214 rows, 350 productions,
2,128 with a point) is read whole by `scripts/ingest-sf-film-locations.mjs` and matched to our works in
`app/lib/sf-film-locations.mjs`. Gotchas: the portal moved to data.sf.gov (data.sfgov.org only 301s); Socrata wants
`$select=:*,*` for the row id, `:id,*` is a 400. Matching rules learned from the dry run: a shorter title only counts
when the rest is season/episode words and the work is a series ("Goliath- Season 4" is not the 2022 film, "Love &
Taxes" is not "Love"); the year must be within one; a row with no year is skipped ("Goodbye, Mr.Chips" 1939 or 1969).
Rows land as `permit_record`, `pending`, like Paris (a permit is not proof the shot was used); `fun_facts` are not
used as the claim. Dry run: 1,324 places for 184 works. Written 28.12 with Nikita's yes: 1,245 new pending rows; 79 places were already queued from another source.

## [2026-12-25] update | Literary plaques: fast match, right relation, no "filmed here" for books
**Object**: `app/lib/plaque-source.mjs` (`indexWorksByTitle`, `relation_kind` on submissions), `scripts/ingest-plaques.mjs` (`--kind`, conflict key), `scripts/promote-verified.mjs`.
**Scenario**: G-5 asked for literary plaques. Matching the Open Plaques dump (55k rows) against 34k works tried every title on every wall and ran past 15 minutes. The insert used `on_conflict=place_key`, which is not a unique key (it is `(work_id, place_key)`), so a write failed. Plaque rows never carried a relation, and `promote_place` writes every link as `filming_location`.
**Decisions**: Index works on the longest ASCII run of the title (the matcher's own boundary), so the same answer comes in ~20 s; checked equal on the whole dump for books. A book plaque is `author_place` (wrote, lived) or `narrative_location`, never filmed. Promotion takes only `filming_location` rows until `promote_place` keeps the relation (needs a migration). Memnoch the Devil's "Heaven" club is Wikidata's own P840, left as is.
**Outcome**: ✅ 8 book plaques found; 4 new ones queued pending (4 were already there from August and their links already carry the right relation). Tests 2476 pass, build green.

## [2026-12-24] incident | /api/resolve failed a batch when a scene's link was already there
**Object**: `app/api/resolve/route.js` (`loadScopedLinks`, the link write); `test/resolve-api.test.mjs`.
**Scenario**: The nightly P915 tail stopped with 502 "links write failed: duplicate key … work_place_links_work_place_relation_key" (Batman Begins Q166262 and others). `write_resolved_links` (20261107000000) looks for an existing link only where `scene_id` and `about` are null, but the unique key is (work_id, place_id, relation_kind). A film whose scene already links it to the place got a second insert.
**Decisions**: No migration. The route loads the works' links that carry a scene or a fact, and for those triples adds only the new evidence to the existing row (deduped like place evidence). The RPC gets only links it can handle.
**Outcome**: ✅ Regression test, `npm test` 2474 pass, build green. Live re-run waits on Wikidata (429 at the time). Same day: 233 works titled as a bare Q-id renamed after Nikita's yes; snapshot in `/mnt/project-files/glorymap-backfill/2026-12-24-bare-qid-titles/`.

## [2026-12-24] update | Works titled "Q21028900": cause and fix

- 299 `works` rows had a bare Q-id as title, growing by 2–65 a night from the city pass. Cause: Wikidata's label service fills `?itemLabel` with the Q-id when the item has no label in the languages asked ("en,mul"); `workRowFrom` took it as a title. Many such items have only a French/Spanish/Catalan label.
- `app/lib/work-title.mjs`: `pickWorkTitle` = English article → label (now asked in ~27 Latin-script languages, `WORK_LABEL_LANGUAGES`) → every P1476 official title; a bare Q-id or a title that folds to nothing is never taken. Used by `ingest-city-works.mjs` and `ingest-country-works.mjs` through `country-works.mjs`.
- P1476 is folded with GROUP_CONCAT in a subquery (`officialTitlesClause`), so several official titles don't multiply the rows of the DETAILS query (P31 × ids × dates).
- Repair: `scripts/fix-bare-qid-titles.mjs <outdir> [--write]`. Dry run 24.12: 233 of 299 renamable; 66 have only Cyrillic/CJK titles. The write is guarded (`.eq("title", <old Q-id>)`) and snapshots first. Map and catalogue pick the new titles up via the 15-min matview refresh.
- Gotcha: the same "en"-only label service is still used for place names in `wikidata-resolve.mjs`, `geocode-wikidata.mjs`, `place-search.mjs`, `city-search.mjs`; those compare names rather than store work titles, so left alone.

## [2026-12-23] update | One discussion per place (G-3)

- New `place_comments` table (migration 20261223100000, no `drop`), one level of replies (`parent_id` points at a top-level comment). **Not applied to prod**: waits on Nikita's yes, together with `place_tips`.
- Both tables now have **no insert policy**: `/api/tips` and `/api/comments` insert with the service role after their own checks. Found by /code-review: with an RLS insert policy a reader could write rows straight through the anon key with any `author_name` and past the daily cap. The `place_tips` migration (still unapplied) was edited the same way.
- Verdict and report updates are conditional on the status the route read (`.eq("status", …)`), so a comment removed during its check stays removed.
- Reports on comments: every reason (offensive, spam, personal details) gets the second model look. Unlike a photo, a text's personal details can be judged by reading it; a hide nobody reviews would let one reader silence a place.
- The list reads the newest 200 threads, then their replies by `parent_id`, so old threads keep their answers.
- Live Haiku on 3 sample comments: a civil negative opinion and a question approved, a home address with "go bother him" rejected.
- `scripts/recheck-pending-tips.mjs --comments` re-checks missed comments.

## [2026-12-22] update | Readers' tips on a place (G-2)

- New `place_tips` table (migration 20261222100000, no `drop`, policies created in a DO block when missing). **Not applied to prod**: waits on Nikita's yes.
- `app/lib/place-tips.mjs`: key = Wikidata Q-id, else `place:<places.id>`; text rules (8–280 chars, no links, e-mails or phones; year ranges and opening hours pass); Haiku text check with the tip fenced in `<tip>` tags as data, thinking off. Measured on 5 sample tips: practical advice approved; insult, advert with an injection line, and trespass advice rejected.
- `/api/tips` GET/POST/DELETE mirrors `/api/shots`. A missing table answers 503, and the block renders nothing. Delete is a soft `removed`, so post-delete-post can't dodge the 10/day cap and burn paid checks.
- `scripts/recheck-pending-tips.mjs` re-checks tips that missed the check (no key, cap, failed call). Add it to the nightly data run once the table is live.
- Gotcha: the map card only knows `loc_wikidata_id`, not `places.id`, so places without a Q-id show tips on the place page only.

## [2026-12-21] update | Years and season counts from Wikidata, not TMDB (L-3)
**Object**: `scripts/backfill-work-years.mjs`, `scripts/research-locations.mjs` (`seasonCount`), deleted `scripts/match-tmdb-by-title.mjs` + `app/lib/tmdb-title-match.mjs`, `test/backfill-work-years.test.mjs`
**Scenario**: The licence audit (18.12) listed the metadata we can take from CC0 Wikidata instead of TMDB.
**Decisions**:
- Years: P577 by Q-id, then by IMDb id through P345, only where exactly one item carries that IMDb id. The earliest date wins (the premiere; the library match tolerates a year). Books may be older than 1878, films not. TMDB `find` only with `--tmdb-fallback`. Batches of 200 with the 5 s gap between them; a failed batch is logged and skipped. Two works sharing an id both get the year.
- Season count: P2437 only. Measured: 99 of the 100 most-voted series have it; without a count the series is asked whole and marked done as before.
- The one-off TMDB title matcher is deleted (its results were written in November; git keeps it).
**Outcome**: ✅ Run 21.12: 1,686 works without a year, Wikidata knew 28 (written), 1,658 remain, which TMDB had no year for either in November.

## [2026-12-20] decision | One switch hides IMDb, RT and Metacritic ratings (L-4)
**Object**: `app/lib/rating-licence.mjs`; `/api/work`, `/api/map/works`, `/api/map/points`; `RANKED_SOURCES` and `pickedWorkNotable` in `notable-here.mjs`; IMDb slider in `SceneMapApp.jsx`; tests `rating-licence*.test.mjs`
**Scenario**: The licence audit (18.12) found IMDb's ratings come from a non-commercial dataset and RT/Metacritic from OMDb on the same terms. They must be gone before any ad or affiliate link goes live.
**Decisions**:
- `NEXT_PUBLIC_RATINGS=open` keeps only TMDB everywhere: API answers, map film rows (scrubbed even if an old SQL function returns IMDb), the work page, "Known for" (ranks by TMDB alone; the SQL already honours `p_rating_sources`) and the IMDb filter (hidden, old `?imdb=` links ignored instead of emptying the map).
- `NEXT_PUBLIC_PARTNER_SLOTS=on` turns it on too, so nobody can launch partner links and forget the second flag. `preview` does not.
- Off by default: nothing changes on prod until the variable is set. NEXT_PUBLIC_ so the browser bundle and the server read the same value (needs a redeploy to change).
- A picked work now carries its TMDB score as well, so "Known for" still has a number; the rating span is guarded so a work with no score no longer throws.
**Outcome**: ✅ Local prod build with the flag: Monte Cristo (2002) shows only "7.7/10 TMDB" (DB holds IMDb too), map "Known for" ranks with TMDB labels, `?imdb=8` leaves the map full, no IMDb slider, no page errors at 1440 and 390 px. Fixed on the way: the TMDB tag ran off the panel on a phone (titles now shrink first).

## [2026-12-19] update | Book places quoted from the plot (G-5 step 2)
**Object**: `app/lib/book-place-quotes.mjs`, `app/work/load-story-quotes.js`, work page `BookStory` and `SourceSettings`, `test/book-place-quotes.test.mjs`
**Scenario**: Nikita (18.12) wants a film's card to say what the book tells about a place. Books now link to their real settings (P840), but nothing said what happens there.
**Decisions**:
- The English Wikipedia plot summary of the book is read (top-level Plot/Synopsis/Summary/Setting/Story only, so a film's nested "=== Plot ===" is never used), split into sentences, and the first sentence naming each place is quoted. A sentence is quoted once; a long one is cut around the name to the 45-word quote limit.
- Names are matched case-sensitively and as whole words: our name, plus variants without "The", house numbers, "of X" and "de/in X" suffixes, plus Wikidata labels, aliases and the enwiki title of the place, but only Wikidata names of two words or more ("The City" would quote any "City…").
- Only verified, walkable (point/building/street) places with relation `narrative_location`: Middle-earth and Mordor are verified story places with no point and stay out.
- Credit links the exact article revision, CC BY-SA 4.0, and says the words are Wikipedia's summary, not the book's.
- Plot text and place names cached a day (`book-plot-v1`, `place-names-v1`); a failure is not cached and the page simply shows no quotes.
**Outcome**: ✅ Measured on 19 of the 51 books: 13 quotes for 84 linked places (Ulysses 3, Monte Cristo, Journey to the Centre of the Earth, Anne of Green Gables, The Tin Drum). Plot summaries rarely name real streets, so plaques and other sources stay the next step. Wikipedia answers 429 from the cloud (~1 article a minute); Vercel caches per book per day.
**Note**: "Heaven" (Q5694616, a London nightclub) is linked to Memnoch the Devil as its setting; that P840 link looks wrong and should be checked by the data routine.

## [2026-12-18] update | SEO pages "Where was X filmed?" (monetisation item 2)
**Object**: `app/lib/seo.mjs` (+ `test/seo.test.mjs`); `app/page.jsx` + `app/HomeClient.jsx` (home intro); `app/work/[slug]/season/[season]/page.jsx` (new); work, place, city, directory pages (titles, canonical, JSON-LD); `app/sitemap.js` (ISR); `app/components/WorkPlaceList.jsx` (rows moved out of the work page).
**Scenario**: Nikita's monetisation plan, item 2: server-rendered "Where was X filmed" pages for each film, season, place and city, with sitemap, canonical and structured data, readable without JS. Work, place and city pages were already server-rendered; the home page showed only "Loading the London map..." without JS, nothing had a canonical or JSON-LD, seasons had no page, and the sitemap was built only at deploy.
**Decisions**:
- Home: a server-rendered intro (h1, what the site is, links to all 59 cities and the directory) under the client map; `body:has(.scene-shell) .home-intro {display:none}` hides it once the map mounts. No JS: the spinner is dropped by a `<noscript>` style.
- Titles ask the search question: "Where was The Crown (2016) filmed? Filming locations"; a book is "Where is X set?". A work page opens with a plain summary that names the first confirmed places and counts unconfirmed ones as unconfirmed.
- Season pages `/work/<slug>/season/<n>` read the season from the source's own sentence ("season 4", "seasons 5 and 6", "season five", "S02E05"), so no migration. Only for a series split across 2+ seasons; anything else is a 404. They draw on the rows `/api/work` returns (candidates capped at 60), so a long series may miss some rows. A `season` column would be the proper fix (prod migration, Nikita's yes).
- JSON-LD: Movie/TVSeries/Book with confirmed places only (`locationCreated`, `contentLocation` for books), TVSeason, Place with `subjectOf`, CollectionPage for a city, BreadcrumbList everywhere, WebSite on home. Candidates stay out.
- Canonical on every page via `metadataBase` in the layout; paged city and letter pages use the page the route actually served (out-of-range `?page=` → bare address).
- Sitemap letter files revalidate every 6 h (ISR), so the nightly routine's new titles appear the same day with no new routine. A regeneration that fails throws, so the last good file stays served; at build and in dev a failure still ships a partial file. Season pages are not in the sitemap (they would need one read per series); they are linked from the work page.
**Outcome**: ✅ npm test 2,389 pass; build green; checked with JS off and at 1280 and 390 px (no horizontal scroll); JSON-LD parses on work, season, place and city pages.

## [2026-12-18] update | Our own view analytics and a weekly report (monetization plan, item 4)

Why not Vercel Web Analytics: the Vercel connector in the cloud only sees the "Nikita's
projects" team, which has no glory-map project, so nothing could read its numbers for the
report, and custom events (searches) need a paid plan. So the app counts itself.
`app/components/PageViewTracker.jsx` sends one beacon per route change to `/api/track`;
`SearchBox` sends one per pick or submit (never per keystroke), with the result count, so
"searched and found nothing" is visible. `app/lib/analytics.mjs` keeps a path without its
query string, a referrer host, utm_source, device, country (Vercel header) and a
daily-rotating visitor hash (day + IP + UA + server salt). No IP, cookie or account id;
bots, Do Not Track and Global Privacy Control are skipped; off under `next dev`.
Sources count only entry views (first view of a page load), so in-app clicks are not
"direct visits"; referrer and utm_source are read when the tracker module loads, because the
map rewrites the query string on mount. A search's result count is sent only when both lists
answered that exact text (else null, not 0). Street addresses are stored as "[адрес]". The
route takes only same-origin beacons, 60 a minute per IP per instance.
Table `analytics_events` (migration `20261218150000`, RLS on, no policies, pg_cron trims rows
older than 13 months) needs Nikita's yes on prod; until then the route answers 204 and
stores nothing.
Report: `node scripts/analytics-report.mjs` prints last 7 days vs the 7 before in Russian;
a weekly scheduled task posts it to the project thread.

## [2026-12-18] decision | Tours and hotels slots behind a flag, off in production

Monetisation plan item 3. `app/lib/partner-slots.mjs` + `app/components/PartnerSlot.jsx`
add a "Tours and hotels" block to the place page, the city page and a built film trip
(GetYourGuide and Viator for tours, Booking.com for hotels). `NEXT_PUBLIC_PARTNER_SLOTS`:
`off` (default, nothing drawn), `preview` (plain search links, no IDs; only where
`NEXT_PUBLIC_VERCEL_ENV` is preview or development, an unset value counts as production),
`on` (only partners with an ID: `NEXT_PUBLIC_GYG_PARTNER_ID`, `NEXT_PUBLIC_VIATOR_PID`
(+ optional `NEXT_PUBLIC_VIATOR_MCID`), `NEXT_PUBLIC_BOOKING_AID`). Malformed IDs count as
none. Links carry `rel="sponsored"` and a commission note in `on` mode.
**Why off:** no ads or partner links in prod until the TMDB commercial licence question is
settled and Nikita has joined the programs himself. Tours search the city, hotels the place.

## [2026-12-18] decision | TMDB licence audit before monetisation

**Object**: [docs/tmdb-licence-audit.md](../docs/tmdb-licence-audit.md); `app/lib/wikidata-genres.mjs`; `/api/genres` (`GENRES_SOURCE=wikidata`).
**Scenario**: Nikita's monetisation plan (ads, affiliate links, ~$2k a month) waits on TMDB's commercial terms. TMDB is free only for non-commercial use, and its terms name ML/AI use.
**Decisions**:
- Measured: 29,480 works, 27,345 TMDB posters, 123,456 TMDB stills (62,953 frames), 25,988 TMDB ratings. On a sample of 400 works Wikidata has a poster (P3383) for 1%, any image (P18) for 10%, genre (P136) for 89%, date (P577) for 85%. Posters and stills have no open replacement; metadata does.
- Genres move first, behind a flag (live: 50–270 ms a call). Tones can differ from TMDB's: The Matrix reads as noir (Wikidata lists "film noir"), The Shining as noir (mystery comes before horror in the tone order).
- IMDb ratings (5,495 rows) come from IMDb's non-commercial dataset. They have to be hidden before any ad, whatever TMDB says.
- The email to TMDB is a draft in the doc. Nikita sends it himself.
**Outcome**: ✅ Audit + L-1..L-6 in TASKS.md; genres flag shipped with tests.

## [2026-12-18] update | Book places written; films linked to their books; P915 backfill

Nikita said yes (18.12) to three things, all done here:
- **51 books written** (`ingest-book-works.mjs --write`), resolved (306 links, 300 places,
  569 evidence rows), then `review-resolved-places --write`: 113 new places verified.
- **Films we hold that Wikidata says were filmed at one of our places, but unlinked.**
  New read-only `scripts/find-unlinked-filmed-at.mjs`: only verified places with a point,
  building or street precision (New York City alone named 2,000+ works on the first run;
  some pending rows are regions with a "street" precision). 957 pairs, 856 works, in
  `/mnt/project-files/glorymap-backfill/2026-12-18-p915-links.json`; the links are made
  by `resolve-works --wikidata` in batches of 100, then the review step. Pinewood Studios
  is 543 of the pairs (studio links, filed as studio by the resolver).
- **"Based on" / "Adapted as" on the work page** (`app/lib/work-adaptations.mjs`): P144
  both ways, read live, cached a day, streamed. A film names its book and the book's
  story settings that are on our map (The Master and Margarita 2024 → Patriarch Ponds,
  Alexander Garden…); a book lists the adaptations we hold (Les Misérables → six films).
**Gotchas:** Wikidata moved many English labels to `mul`: with `language "en"` the label
service returned Q102438 (the Harry Potter film) as a bare Q-id. Use `"en,mul"`; 225
`works` rows are titled like `Q123` today (older ingests), a cleanup for the data
routine. `P31/P279?` on the adaptations made a cold query 11-14 s; direct types answer
in under 0.5 s. Hamlet (hundreds of adaptations) still takes ~13 s cold and shows no
section until Wikidata has the answer cached.

## [2026-12-18] update | Books set at a place you can walk to (G-5, step 1)

New `scripts/ingest-book-works.mjs` (rules in `app/lib/book-places.mjs`): books (literary
work, novel, play and the like) with 8+ Wikipedia editions whose P840 (narrative location)
is a place with a point and no population, then only the places that are a structure,
street, square, park, garden or cemetery (P31/P279*), still stand (no P576) and lie in a
country (P17). Two small SPARQL queries; one query with P279* on the books timed out.
**Measured 18.12:** 604 book-place pairs, 378 places, 98 walkable, **51 books**, none in
the catalogue: Ulysses (Grafton Street, Davy Byrne's pub, O'Connell Bridge…), The Master
and Margarita (Patriarch Ponds), Monte Cristo (Château d'If), Notre-Dame de Paris,
Buddenbrooks (Lübeck streets), Nils Holgersson (15 Swedish castles and abbeys), The Tin
Drum (Gdańsk). Queue: `/mnt/project-files/glorymap-research/books/walkable.json`.
The write (`--write`, then resolve-works and review-resolved-places) was blocked by the
auto-mode classifier as a new kind of bulk write: it waits for Nikita's yes. The resolver
already reads P840 for books and files them as story settings.
Also: a book's work page said "1 nearby rather than in the film"; `coverageLine` now
names the book or series.

## [2026-12-17] update | About this place: facts from Wikidata with their source (G-4)

The place page now has "About this place": what it is (P31, two types at most), architect
(P84), style (P149), built (P571), opened (P1619) and heritage status (P1435, three at
most), each line linking to its Wikidata statement. Below it, "Also filmed here, per
Wikidata": works whose P915 is this place that the page does not list yet, linked to our
own work page when the catalogue holds the work, else to Wikidata.
**Read live, no table:** one SPARQL query per place (`app/lib/place-about.mjs`), parsed
answer cached a day with `unstable_cache`, streamed in a `<Suspense>` so a slow Wikidata
never holds the page; timeout 2 s, a failure shows no section and is not cached.
**Gotchas:** dates are read with `wikibase:timePrecision` (a century claim is stored as a
full timestamp; printing its year would invent a fact), an exact year beats a coarse one.
Works come from a grouped subquery (`MIN(P577)`, `LIMIT 60`): one row per release
date per country made landmarks return thousands of rows. Duplicates are matched by our
work id through `works.wikidata_id`, not by title (Philosopher's vs Sorcerer's Stone).
The plain `USER_AGENT` (no contact address) is accepted by query.wikidata.org.
**Seen 17.12:** Tower Bridge, Trafalgar Square, Eiffel Tower and Brooklyn Bridge all list
works we hold but have not linked to the place (Spectre at Trafalgar Square, I Am Legend
at Brooklyn Bridge): a possible backfill of P915 links, not done here.

## [2026-12-16] decision | A research pass beyond the top-100 cities

Nikita asked why the map stays in big cities when films are shot in small towns, on
coasts and islands (Game of Thrones), and wants it to grow every night. The city pass
asks Wikidata P915 and "Films shot in <city>" for each country's 100 biggest cities only.
New option `ingest-city-works.mjs --beyond-cities`: every work with P915 on any place
whose P17 is the country (one query; the US answers in seconds), plus "Films shot in" /
"Television shows filmed in" the country (with and without "the") and their
sub-categories (regions, islands, studios), minus works the city queue holds. Queue
in `/mnt/project-files/glorymap-research/cities/beyond/<Q>.json`, order in
`cities/beyond/countries.json` (landscape countries first).
**Measured (16.12, beyond-city works / already in the city queue):** New Zealand 347 / 24,
UK 1,501 / 867, Morocco 294 / 0, Ireland 217 / 31, Croatia 194 / 0, Malta 141 / 0,
Iceland 115 / 0. NZ written (276 new works); 10 researched for $0.54 → 68 places, 22
with a point (6.8 a work, a bit under the city queues' ~9).
**Nightly:** `chain.sh` takes four more args (beyond ingest country, beyond research
country, cap, N); the scheduled task splits the same nightly cap in half between the city
and beyond queues, so total spend does not grow. Plans for series by season, book
places from the text and reader tips/discussions are in ROADMAP "Growth" and TASKS G-1…G-6.

## [2026-12-16] update | Series researched season by season (G-1)
**Object**: `seasonsToAsk`, `mergeSeasonLocations`, `userPrompt(..., { season })` in `app/lib/web-research.mjs`; `--seasons` in `scripts/research-locations.mjs`; `test/web-research.test.mjs`.
**Scenario**: One web-research call per work returns its ~20 best-known places and stops, so an eight-season series got what a film gets. The Crown had 1 web-research location, Peaky Blinders 4.
**Decisions**:
- With `--seasons`, a series with 3+ seasons gets one call per season (count from Wikidata P2437, else TMDB `number_of_seasons`; capped at 10). Each call is told the places already held plus what earlier seasons found, and asked for the episode in "scene". Films and short series get one call as before.
- The ledger marks a work done with seasons, so works researched whole before are still fresh for `--seasons`. The run's `--max-dollars` is checked between season calls.
**Outcome**: ✅ 3 series, 17 calls, $1.22 (about $0.07 a season, $0.008 a location): The Crown 72 locations (30 with a point), Peaky Blinders 50 (15), Stranger Things 25 (1). Written: 135 new rows, 8 existing rows confirmed; corroborate-sources rerun.

## [2026-12-15] update | Map pins read a narrow point table (cold timeouts)

Nikita approved (14.12). Migration `20261215000000_map_pins_read_a_narrow_point_table.sql`,
applied on prod: materialized view `map_points` (mappable candidate rows with film and
ratings pre-joined, geohash order, (lat, lng) index), refreshed concurrently by the pg_cron
job `refresh-map-points` at :03/:18/:33/:48. `map_candidate_points_in_view` reads it; output
is byte-identical (md5 over London and a New York series filter). Measured as anon over
central London: 0.19 s / 29.5k buffers → 0.07 s / 3.2k.
Gotcha: right after creation the view had no statistics and the same call took 7 s. Always
`analyze` a new materialized view in the migration that creates it.

## [2026-12-15] finding | Pin audit rerun: its "fix" list is not safe to apply
**Object**: `scripts/audit-place-pins.mjs` (Wikidata read moved from `wbgetentities` to SPARQL); run output in `/mnt/project-files/glorymap-backfill/2026-12-15-pin-audit/`.
**Scenario**: Following up "Parliament Square sits next to the National Gallery" (14.12). The October audit was last run on 2,908 places; there are now 5,345.
**Decisions**:
- The script's Wikidata step died on a 429 from `wbgetentities` (the cloud is rate-limited there, as every other script found). It now reads label, English aliases and `wdt:P625` over SPARQL in batches of 200.
- **Nothing was written.** Of the 22 "fix" rows, every one checked by hand was wrong in the other direction: Hoover Dam's current pin is on the dam and Nominatim's answer is 2 km away; Andaz West Hollywood's pin is at 8401 Sunset and Wikidata's is 300 m off; Marine Building, Zürich and Fort Sheridan are the known area/second-point cases from the nightly pin check. The street "fixes" move a pin along a street, which is not a correction.
**Outcome**: ⚠️ 3,010 of 3,056 Q-id places within tolerance; of 2,289 without a Q-id, 664 OK, 401 ambiguous, 1,211 unresolved. Rule: a pin move needs two independent sources agreeing (e.g. Wikidata P625 and Nominatim both far from ours and near each other), never one geocoder. Parliament Square is "ambiguous" (Nominatim answers a street) and stays as it is.

## [2026-12-14] update | A place page shows what else is a short walk away
**Object**: new `app/lib/place-nearby.mjs` (`nearbyBox`, `nearbyPlaces`, `nearbyLine`, `walkingMinutes`), `app/place/[slug]/page.jsx` ("Also on foot from here"), `.place-nearby` in `app/globals.css`, `test/place-nearby.test.mjs`.
**Scenario**: A place page answered "what was filmed here" and stopped; someone standing there wants the next stop.
**Decisions**:
- Read in-process from `/api/map/points` (z 16, unclustered) for a box just wider than 600 m; only the map's places, never the candidate queue. Any error is no section, never a failed page.
- One row per name head (text before the first comma, lower case), keeping the row with the most works: the sources write "Trafalgar Square" and "Trafalgar Square, London WC2" as two places 1 m apart, and the National Gallery has its own second row 10 m away.
**Outcome**: ✅ National Gallery and Chelsea Market show six rows each on a local prod build against the live DB, 1440 and 390 px. Seen on the way: "Parliament Square, Whitehall, London SW1" is pinned 100 m from the National Gallery (TASKS.md data line).

## [2026-12-13] update | City links unfurl as a card; cards skip WebP posters
**Object**: new `app/lib/city-share-card.mjs`, `app/city/[slug]/opengraph-image.jsx`, `app/city/load-city.js` (read moved out of the page, cached), metadata in `app/city/[slug]/page.jsx`; new `app/lib/card-images.mjs` used by the work, place and city cards; tests `city-share-card`, `card-images`.
**Scenario**: After the place card (11.12) the city page was the last SEO page that unfurled as a bare title.
**Decisions**:
- Card: "Walk <city>", country and count, a row of five posters of the best-covered works (from up to eight candidates).
- Gotcha: TMDB answers some posters as `image/webp` at a `.jpg` URL, and `next/og` draws JPEG/PNG only, so the poster came out as an empty gap (London: Mission: Impossible - Rogue Nation) or a blank left panel on that work's own card. Every card now HEADs its posters and draws only `image/jpeg|png`; a work without one gets the text-only card.
**Outcome**: ✅ London (807 works) and Haifa (11) cards render with five posters on a local prod build against the live DB; Rogue Nation's work card is now text-only instead of half blank.

## [2026-12-12] update | A place says which city it is near
**Object**: `cityAt()` in `app/lib/city-gazetteer.mjs`; `placeWhere()` in `app/lib/place-share-card.mjs`; `app/place/[slug]/page.jsx`; `.place-where a` in `app/globals.css`; `test/city-gazetteer.test.mjs`, `test/place-share-card.test.mjs`.
**Scenario**: Yesterday's preview card showed no "where" line on most places. Measured: `places.city` and `places.country` are empty on all 5,344 rows, so the place page never said where a place is either.
**Decisions**:
- No backfill (a new bulk write over every place, and a reverse geocoder for 5k points). The city gazetteer's 20 km discs already define the city pages and never overlap, so the city is read from the point at render time.
- The page says "Near <city>, <country>" with the city linked to its page; the card prints the same words. A real city/country on a row, if one ever appears, wins.
**Outcome**: ✅ 3,004 of 5,344 places (56%) get the line; the rest are outside the 59 discs and show nothing, as before.

## [2026-12-11] update | A place link unfurls as a card
**Object**: new `app/lib/place-share-card.mjs`, `app/place/[slug]/opengraph-image.jsx`, `app/place/load-place.js` (the read moved out of the page, cached per request); metadata in `app/place/[slug]/page.jsx`; `test/place-share-card.test.mjs`.
**Scenario**: The feature queue in TASKS.md is empty. Work and shot links already unfurl with a picture; a place link sent in a messenger showed only its title.
**Decisions**:
- Same 1200×630 frame as the work card: the poster of the first work recorded at the place (works only, never a person), the name, city/country when known, the first four works and "and N more".
- The card read times out after 2.5 s and falls back to a plain card, like the work card. The page's own description still states the coverage line.
**Outcome**: ✅ Checked on a local prod build against the live DB: Chelsea Market, Admiralty Arch and California (172 works) give 200 + image/png, og/twitter tags present. Many places have no city in `place_facts_at`, so the card often shows no "where" line.

## [2026-12-10] update | Empty world capitals: Wikidata ingest + round-robin web research
**Object**: `scripts/ingest-city-works.mjs` (`--capital`), `roundRobinQueue` in `app/lib/country-works.mjs`, new `scripts/capital-queue.mjs`, `test/country-works.test.mjs`.
**Scenario**: A fresh audit (works within 20 km of each capital) found 105 of 197 capitals with no works at all, 47 with 1–4.
**Decisions**:
- `--capital` reads the country's capital (P36) instead of its top cities, so one run covers every empty country.
- Wikidata alone is thin there (works for 33 of 105 capitals), so the rest comes from web research. The queue goes round-robin (every capital's best work first, then the second…) so a capped nightly budget spreads over countries instead of exhausting one.
**Outcome**: ✅ +191 works; research on 79 queue works for $4.10 gave 194 locations (51 with a point after geocoding). Empty capitals 105 → 92, 1–4 works 47 → 60. The remaining 178 queue works wait for the next nights.

## [2026-12-09] update | Prose area hints get fallback geocoding; corroboration read every row
**Object**: `queriesFor` in `app/lib/nominatim.mjs`; `scripts/geocode-addresses.mjs` (`--work`); `scripts/corroborate-sources.mjs` (ordered paging).
**Scenario**: GoT's web research rows had no points, so yesterday's alias matching could not use them. 9 of 12 had been tried and refused, because web research writes the area as prose followed by city and country ("Near Lake Mývatn, northern Iceland, Mývatn, Iceland") and Nominatim finds nothing for the whole string.
**Decisions**:
- After the existing queries, also try the name with only the last two hint parts, then the name without a trailing landform word (cave, glacier, island, lake, …, closed list), then the name with only the country. Rows with an address hint never get the country-only query, because there the name is a caption ("Jesse Pinkman's house").
- `corroborate-sources.mjs` read 81k rows in offset pages with no `order`, so Postgres was free to repeat some rows and skip others. The freshly placed Mdina Gate was never read. It now orders by id.
**Outcome**: ✅ GoT: 5 of 10 rows placed (Mdina Gate, Azure Window, Grjótagjá, Snæfellsjökull, Vatnajökull). Stranger Things: 1 of 4. The ordered corroboration rerun updated 2,065 rows, against 1,571 for the unordered run 20 minutes earlier, so earlier runs had silently missed rows. Mdina Gate and Azure Window (web research) are now corroborated by moviemaps. GoT's 118 pending moviemaps rows are still single-source.

## [2026-12-08] update | Two sources naming one spot differently now corroborate each other
**Object**: `placeAliases`, `samePlace`, `ALIAS_MATCH_M` in `app/lib/cross-source.mjs`; `isGenericPhrase` in `app/lib/vague-place-name.mjs`; `scripts/corroborate-sources.mjs` (now reads `source_sentence`).
**Scenario**: TASKS asked for a second source for GoT (118 pending moviemaps rows) and Stranger Things (74). Wikidata has none to give: P915 on GoT, its seasons and episodes lists 19 entities, mostly countries, and no place item points back at either series. But our own sources already agree more often than the matcher sees: moviemaps files "Emory University Hospital Smyrna" ('Appears as "Hawkins Memorial Hospital"') and web research files "Hawkins Memorial Hospital (Emory University Hospital Smyrna)" 173 m away.
**Decisions**:
- A row is also known by its trailing-bracket part, the name before the bracket, and its "Appears as" name. Matching on any of those counts only when both rows have points within 300 m. Hopper's Trailer at 550 m stays apart. The full-name match is unchanged and still works without points.
- Aliases that describe rather than name are never used: lower-case brackets ("(parking lot)", "(exterior)") and phrases made only of common nouns ("Parking Lot", "The Old House"). Those are filtered by `isGenericPhrase`, which applies only to these match keys, never to stored names.
**Outcome**: ✅ Dry run against the live queue (81,198 rows): 553 rows gain a corroboration, and 467 pending rows would pass review (192 moviemaps, mostly web_research otherwise). Stranger Things gains 6 and GoT 0, because GoT's web research rows carry no points. Nothing was written yet: `corroborate-sources.mjs` has to run, and then the nightly moderation verifies the rows.

## [2026-12-07] update | Names whose Wikidata entity has no English label
**Object**: `englishLabel`, `labelsQuery`, `labelsFromBindings`, `withEnglishName` in `app/lib/display-language.mjs`; `scripts/translate-display-text.mjs`; `app/api/work/route.js` (`loadTranslations`).
**Scenario**: The verified place Q2970710 (Emily in Paris) showed as "замок де Сонне" on the map and the work card. Its entity has ru/uk/fr/de/es/ca/ga labels and no en or mul, so the English-label lookup found nothing.
**Decisions**:
- Use the English label first, then `mul`. If neither exists, take the Latin-script label shared by the most languages (ties go to fr, de, es, …), prefer the capitalised spelling and capitalise the first letter. "château de Sonnay" (fr, ga) becomes "Château de Sonnay". This is still Wikidata's own name for the place, not a translation (Nikita 07.11: «не переводи»).
- A place that carries a Q-id is read by that id over SPARQL in batches of 100 (method `wikidata-id:Q…`). It is never searched for, because search can only find an entity by its English label.
- `/api/work`, and with it `/work/<slug>`, now reads `text_translations` the same way `/api/map/points` does. Places and candidates lead with the English name, and `name_original` keeps the original script. If the translations read fails, the card shows the original names; it does not fail.
**Outcome**: ✅ 1 rendering written. The map and the Emily in Paris page now say "Château de Sonnay" (checked at 1440 px and 390 px). A full dry run stopped at 45 queue names because the Wikidata API (wbsearchentities) returns 429 from the cloud proxy, so the next run of the script picks those up.

## [2026-12-06] update | City reads use a narrow point table (cold timeouts)

Nikita approved (06.12). Migration `20261206190000_city_reads_use_a_narrow_point_table.sql`,
applied on prod: materialized view `city_points` (id, work_id, place_name, geog; 52k rows,
12 MB, written in geohash order) with a GiST index, refreshed concurrently by the pg_cron
job `refresh-city-points` at :07/:22/:37/:52. `city_catalogue` and `city_catalogue_totals`
read it instead of the 58 MB `location_submissions` heap. Measured as anon: totals for 20
cities 4.9 s / 28k buffers → 0.26 s / 3.1k; Vancouver page 0.52 s → 0.08 s; London count
identical (3,376). A new place reaches city pages within 15 minutes.

## [2026-12-06] update | Lower-case place names get their capitals back
**Object**: new `app/lib/place-display-name.mjs`; used in `submission-places.mjs` (work card + map candidates), `map-points.mjs` (candidate pins), `api/trip/tour`, `promote-submission.mjs` (`bestName`) and `submission-review.mjs` (shared credit pattern).
**Scenario**: 113 queue rows (mostly reelstreets, movielocations) store names in lower case, e.g. "2 rue françois ier, 75008 paris"; 11 of them were already promoted to `places` that way (The Crown's Paris stops). Some lower-case "names" are photo credits: "wikimedia / timsdad", "flickr / paul_si", "istockphoto/espeascod".
**Decisions**:
- Only names with no capital letter at all are re-cased; anything with a capital stays as the source wrote it ("McDonald's", "IJsselmeer", "rue de Rivoli"). Articles/prepositions stay small inside a name, roman numerals go upper ("Pont Alexandre III"), a comma starts a new part ("…, La Défense").
- Photo credits (now also flickr, istockphoto, shutterstock, alamy, getty, unsplash) are not places: no name, the row is not shown, and moderation rejects them as `photo_credit_not_a_place`.
- Promotion picks the printed form, so new places are born with capitals. The 11 existing places were renamed in the DB (PATCH by id+old name; before-snapshot in project files `glorymap-backfill/2026-12-06-place-names/`).
**Outcome**: ✅ The Crown's work page lists "Cours la Reine, 75008 Paris" etc. at 1440 and 390 px; 2335 tests green.

## [2026-12-05] update | "Known for" names the picked work
**Object**: `pickedWorkNotable` in `app/lib/notable-here.mjs`, the "Known for" block in `SceneMapApp.jsx`.
**Scenario**: QA bug (03.11, top open QA line)
**Outcome**: ✅ success
**What happened**: with a work picked, "Known for" said "Nothing here passes your filters" while the work's own pins were on the map. Cause: the queue layer skips a work-scoped view, so `filmsHere` was empty, and the picked work counts as a narrowing filter. Now, once the work's places arrive, the block lists that work with its IMDb rating (the profile's 0–100 score turned back into 0–10) and says "17 places on the map, 6 confirmed" instead of the queue-only "Reported by location guides · unconfirmed". Unconfirmed rows are counted only while "Unconfirmed places" is on, so the number matches the pins.
**Updated**: `test/notable-here.test.mjs`, `TASKS.md`, `docs/media/known-for-picked/`. No paid AI.

## [2026-12-04] update | See a place as the satellite showed it in its film's year (#159)
**Object**: `app/lib/wayback.mjs`, `app/api/wayback/route.js`, the place card and basemap in `SceneMapApp.jsx`.
**Scenario**: feature (#159)
**Outcome**: ✅ success
**What happened**: the place card has "See it as in 2015" when its film has a year. It swaps the map's ground for Esri World Imagery Wayback: the newest release at or before the end of that year (Spectre 2015 → the release of 16 Dec 2015). "Back to today's map" or opening another place turns it off. A film from before 2014 gets the button greyed out with "The satellite archive starts in 2014, so it cannot show this place in 1999", never 2014 pictures under a 1999 label.

Decisions worth keeping: **the label is the release date, not the year asked for**, and it says the pictures were taken on or before that day (a release can carry older imagery; the per-point capture date lives on metadata.maptiles.arcgis.com, which the cloud proxy refuses, so it is not read yet). **Same provider and credit as the Satellite layer**, so no new licence. **A lens, not a basemap**: off by default, off again for each new place, and the layers menu still shows the reader's own choice. The release list (199 releases, 2014-02-20 → 2026) is read on our server from Esri's public config and cached a day.

Cloud check: the tile host `wayback.maptiles.arcgis.com` is refused by the cloud proxy, so Playwright stubbed the tiles and checked the request went to the right release (28163 for Spectre). Real imagery needs a check on production.
**Updated**: `app/globals.css`, `test/wayback.test.mjs`, `docs/media/time-lens/`. No paid AI.

## [2026-12-03] incident | The directory lists its letters even when city totals time out

QA 03.12 on a fresh server: `city_catalogue_totals` timed out twice (first try and retry), the
instance had no last good answer yet, and `/directory` showed "unavailable" with no letter links,
although the letter totals (materialized view, ~0.1 s) had answered. `/api/directory/cities` now
settles the two queries separately and returns the letters with `citiesUnavailable: true`; that
half answer is never kept as the last good one. Cold timeouts on the city disc queries remain;
the DB-side fix is in TASKS.md and needs a prod migration.

## [2026-12-03] update | Follow one character through the story trail (#76)
**Object**: `app/lib/trail-characters.mjs`, `app/api/characters/route.js`, the trail controls in `SceneMapApp.jsx`.
**Scenario**: feature (#76)
**Outcome**: ✅ success
**What happened**: a story trail now offers "Follow a character": chips for the people named in at least two of its visible stops ("The Joker 6 · Batman 5 · Harvey Dent 4 · Jim Gordon 3" on The Dark Knight). Picking one narrows the trail to their scenes, in story order; chapters, both orders, the timeline, share and GeoJSON all work on the narrowed trail.

Decisions worth keeping: **who the characters are comes from Wikidata** (P674, plus the cast's roles P161/P453 and P4633), one SPARQL read cached a day at the edge. **Which scene is whose comes from the scene's own plot line** (the Wikipedia quote it was placed from), matched by case and on word edges, with the "(Wikipedia, <title>)" citation stripped first (it put Harry in every Harry Potter scene). A name part counts only when no other character shares it and it is not a title or common word ("Harry", not "Potter"; "Darcy", not "Mark"). **No model, no column, no migration.** **It cannot spoil**: only revealed scenes carry a beat, so a chip is never offered for someone met only later, and turning the whole trail off takes the chip away.

Measured on real trails: The Dark Knight 4 characters, Batman Begins 3, Skyfall 4, Harry Potter 1; GoldenEye and Bridget Jones none (thin Wikidata data or one mention each), so nothing is shown there.
**Updated**: `app/lib/story-trail.mjs` (a stop carries `plot_beat`), `app/globals.css`, `test/trail-characters.test.mjs`, `docs/media/follow-character/`. No paid AI.

## [2026-12-02] update | A film trip card from your check-ins (#62)
**Object**: `app/lib/trip-reel.mjs`, `app/components/TripCard.jsx`, Profile.
**Scenario**: feature (#62, static collage first)
**Outcome**: ✅ success
**What happened**: the Profile has "Your film trip" once the reader has a real check-in. "Make a trip card" draws a 1080×1350 picture in the browser: "My film trip", "7 places · 6 films · Mar 2026 – Nov 2026", the trip's shape (the visited points joined in the order they were visited), up to three of the reader's own approved photos, the six newest places with their films, and "and N more". It is previewed, then sent through the share sheet or saved (`shareOrDownload`, the same as the then | now card).

Decisions worth keeping: **made on the device, nothing uploaded, nothing stored**: check-ins live only in this browser (place-marks.mjs), and the card exists only when the reader presses the button, which is the opt-in #62 asks for. **Demo check-ins are left out** (somebody else's position), and only approved shots are used. **No map tiles on the card**: the shape is drawn on a plain ground, because a basemap on a picture that leaves the app would need its own credit and licence. A photo that fails to load or will not allow copying is dropped, never the card.

Not done: the server-rendered preview link of #62. Visits never leave the device, so a server cannot draw them without a new table and the reader's consent to store them.
**Updated**: `app/components/shareDiptych.js` (exports `loadImage`, `drawCover`), `app/components/AppSections.jsx`, `app/globals.css`, `test/trip-reel.test.mjs`, `docs/media/trip-card/`. No paid AI.

## [2026-12-02] update | The directory index keeps its last good answer
**Object**: `createDirectoryCitiesHandler` in `app/api/directory/cities/route.js`.
**Scenario**: QA 02.12. After the 01.12 migration, `/directory` still came up empty once. `city_catalogue_totals` for all 59 cities takes 0.6 s warm, but cold it hit the 3 s anon timeout twice in a row, retry included.
**Outcome**: ✅ each server instance reuses its last good answer for 15 minutes and serves it stale (max-age=60) when the database fails. Only a cold instance with no answer yet still returns 502.
**What happened**: the page calls the route in-process on every visit, so the route's edge `Cache-Control` never protected the database. A stale count only understates what we hold, the same policy as before.

## [2026-12-01] update | The slow reads answer inside the 3 s timeout
**Object**: migration `20261201150000_the_slow_reads_answer_inside_the_timeout.sql` (applied on prod): `catalogue_entries` materialized view + pg_cron job `refresh-catalogue-entries`; `catalogue_letter`, `catalogue_letter_totals`, `city_catalogue_totals`, `map_candidate_points_in_view`.
**Scenario**: incident (QA 25.11–01.12: directory, add-a-place and import failed on statement timeouts; 8 in one run on 01.12). Nikita said yes to a prod migration on 01.12.
**Outcome**: ✅ measured on prod, warm, as `anon` (statement_timeout 3 s): `catalogue_letter('n')` 4.7 s → 0.11 s; city totals for three cities 1.8 s → 0.15 s; London map pins 0.84 s → 0.09 s with the same 1000 pins and counts.
**What happened**: three causes. (1) `catalogue_index` groups all of `location_submissions` per call, and `directory_sort_key` sets `search_path`, so Postgres cannot inline it and runs it per work. Now precomputed in `catalogue_entries` (sort key and letter stored, indexed), refreshed concurrently every 15 minutes by pg_cron, so **a new film reaches the directory within 15 minutes**. (2) City totals now look each anchor up with a lateral join through `location_submissions_geog_idx` and count ids, not whole rows. (3) Map pins built each pin's film list with a correlated subquery over the CTE, quadratic per viewport; now one grouped pass, capped at the first 40 films by title.

## [2026-12-01] update | "Your shots" in the profile, and a delete for your own photo (#55)
**Object**: `GET /api/shots?mine=1`, `DELETE /api/shots?id=`, `MyShots` in `VisitorShots.jsx`, `ownShots`/`ownShotLabel` in `place-shots.mjs`.
**Scenario**: feature (#55)
**Outcome**: ✅ success
**What happened**: a signed-in reader's Profile now lists every shot they shared, on every place, newest first (48 at most). Each one shows its place, a plain state ("Shared", "Shared · same view as the film", "Being checked", "Held back for a closer look"), "Open" to its `/shot/<id>` page once shared, and "Delete". Delete asks a second time in the row itself ("Delete for good" / "Keep"), never through a browser dialog. Rejected shots are not listed: their file is already gone.

Decision worth keeping: **the row is deleted before the file.** A row without a file only fails to sign and drops out of every list; a file without a row would sit in storage for good. The delete runs with the service role after `getOwnShot(id, userId)` matches the caller, because `place_shots` has no delete policy and adding one would need a production migration. A shot that is not yours answers 404, the same as a missing one.

Not done: the public "community feed" half of #55. Approved shots are already public on each place and at `/shot/<id>`; a feed across places is a separate page.
**Updated**: `app/api/shots/route.js`, `app/components/AppSections.jsx`, `app/globals.css`, `test/own-shots.test.mjs`, `docs/media/your-shots/`. No paid AI.

## [2026-11-30] update | A recreation is "then | now" only when the AI sees the same view (#59)
**Object**: `app/lib/shot-frame-match.mjs`, `POST /api/shots`, `VisitorShots.jsx`.
**Scenario**: feature (#59)
**Outcome**: ✅ success
**What happened**: a shot shared from "Recreate this shot" used to be stored as `kind: "recreation"` with its film frame just because the visitor pressed the button, and its page and card then printed it as "then | now". Now, once the ordinary check approves the photo, a second Haiku call sees the TMDB frame (fetched on our server, w780, 3 MB cap) and the photo side by side and answers `same_view | same_place | different | unsure` with a confidence and the features it compared. Only `same_view` + `high` + named evidence keeps the shot a recreation; anything else, a failed call included, rewrites the row to `kind: "photo"`, `reference_url: null`. The photo stays on the place either way. A confirmed recreation carries "Same view as the film" on the card, and the uploader is told which way it went. No table or column: the existing `kind` says it.

Gotchas worth keeping: **the Messages API refuses image URL sources from this cloud sandbox** ("Requests sent from a sandbox with restricted network access are not allowed to use URL sources"), so the frame is fetched and sent inline. And the matcher is strict on purpose: three live tries with TMDB backdrops (a crop of the same still, a promo shot, a different film) gave unsure, unsure, different, and none was confirmed. Backdrops are mostly character shots, so a real street recreation is the case that confirms; a missed match only costs the "then | now" pairing, never the photo.
**Updated**: `app/api/shots/route.js` (`matchFrame` dependency), `app/components/SceneMapApp.jsx` (share message), `app/globals.css`, `test/shot-frame-match.test.mjs`, `docs/media/shot-match/`. Paid AI: 4 Haiku calls, about $0.01.

## [2026-11-29] update | "Report this shot", and the shot check that never answered (#61)
**Object**: `app/lib/shot-report.mjs`, `POST /api/shots/report`, `VisitorShots.jsx`, `app/lib/shot-moderation.mjs`.
**Scenario**: feature (#61)
**Outcome**: ✅ success
**What happened**: other people's approved shots on a place card have "Report" with four fixed reasons. Signed-in only, 5 reports a day per account (in memory). Every report sets the shot back to `pending` ("Held after a report: …"), which only its owner sees, so it leaves the map at once. "Offensive" and "Not this place / spam" then get a second AI look, with our fixed label added to the prompt: approve puts it back, reject deletes the file, unsure keeps it hidden. "My photo" (copyright) and "shows me" (privacy) are not re-checked and stay hidden. The reporter is never told what the model thought. An unknown or already hidden id gets the same answer as a held one.

Gotcha worth keeping: **the shot check had never worked with the default model.** A live call on 29.11 showed `claude-haiku-5-5` spending all 120 `max_tokens` on thinking and stopping with no text, so `parseModerationVerdict` read "unsure" and every new shot would have stayed hidden. Production had 0 shots, so nobody was hit. `thinking: {type: "disabled"}` fixes it: the same call answers in ~65 tokens. Any Claude call with a small `max_tokens` needs thinking off or a bigger budget.

Decision worth keeping: **hide first, decide after.** A wrong takedown costs a photo for a while; a wrong refusal leaves somebody's face or photo up. No table was needed: the status column already says "hidden".
**Updated**: `app/api/shots/route.js` (`getShotForReport`), `app/globals.css`, `test/shot-report.test.mjs`, `test/place-shots.test.mjs`, `docs/media/shot-report/`. Paid AI: 4 Haiku calls, about $0.01.

## [2026-11-28] update | The guide says only what our record says (#69)
**Object**: `app/lib/narration-check.mjs`, `/api/tour`, `VoiceGuide.jsx`, the scripted guide in `timed-tour.mjs`.
**Scenario**: feature (#69)
**Outcome**: ✅ success
**What happened**: `/api/tour` now runs `checkTour` on the model's answer before returning it. Every number, and in English every capitalised name that does not open a sentence, must appear in the facts the model was given: place, scene, description, work, city, the work's year, the asked-for length. A stop that fails is replaced by "<place>: <scene>." from our data and marked `factCheck: "replaced"` with the dropped claims. The intro and title are checked the same way (a title only for numbers, since Title Case capitalises every word). The response carries `factCheck: {stops, replaced, …}`. The prompt also says not to add dates, numbers or names. Under the voice guide's controls a line says where the words come from ("Read from our record", "AI-written … and checked against it", or "… replaced"), with a link to the place's source.

Decisions worth keeping: **strict on purpose.** A false alarm costs one plainer sentence; a miss is a made-up fact read aloud at the place it is about. **Names are not checked in other languages**, because a French or Hebrew guide translates and transliterates names, and the check would replace every stop; numbers still are. **The scripted guide is marked `factCheck: "scripted"`** so the voice guide does not call our own words AI-written. Untested live: the cloud has no model key, so the route was checked with a stubbed model and the UI with a mocked `/api/tour`. Also found: `buildAiTour` in SceneMapApp has no caller; the timed tour is the only AI tour path.
**Updated**: `app/globals.css`, `test/narration-check.test.mjs`, `docs/media/fact-check/`.

## [2026-11-27] decision | Build a film trip: paid-tour shapes, measured legs, a car that stays where you parked it
**Object**: `app/lib/film-tour.mjs`, `app/lib/film-tour-templates.mjs`, `app/api/trip/tour/route.js` (`POST /api/trip/tour`), `app/components/FilmTrip.jsx` (Routes section + map layer), `test/film-tour.test.mjs`.
**Scenario**: Nikita (27.11): look at which films get commercial tours, and let people build their own around where they are and how much time they have, not only on foot: drive there, take a ferry to an island. Model-estimated distances keep coming out wrong, so the numbers must be computed.
**Research (operators' listings, 27.11)**: Belfast Game of Thrones coach days run 9–11 h (Dark Hedges, Ballintoy, the Causeway); Dubrovnik is a ~2 h walk, often with the 15-min boat to Lokrum; Edinburgh → Glenfinnan/Glencoe is a ~12 h coach day; the Salzburg Sound of Music bus ~4 h; Wellington Lord of the Rings half-day minibus ~4–5 h; the Albuquerque Breaking Bad trolley ~3.5 h; Hollywood bus tours 2–5 h; Harry Potter London walks 2.5–3 h. The pattern: a hub, a fixed length, one way of moving (walk, or coach with short walks), 5–10 stops of 15–45 min, back to the hub. 13 templates keep that shape; hubs are Wikidata P625, the stops are always ours.
**Decisions**:
- **No model anywhere in a tour.** Straight lines are haversine; a leg's time is the OpenStreetMap router's (`routing.openstreetmap.de`, `routed-foot` / `routed-car`, the host the walking route already uses). A router that fails leaves the leg `estimate`, shown as "≈ estimate, N km straight" and drawn dashed. Parking (5 min) and a ferry queue (30 min) are added on top and named: the router knows neither.
- **Ferries come from the router's own steps** (`mode: "ferry"` in the car and foot profiles), so an island hop is measured, not assumed. There is no free transit router, so "transit" is not offered.
- **The car is tracked.** The first version picked walk or drive per leg and drove from places the car had never been. Now a short hop is walked only near the parked car, the next drive starts with "walk back to the car", and the tour ends with the car.
- **Picking stops:** greedy value-first from each of the top 5 stops plus a value-per-minute pass, two-opt, richest day wins. Value = verified 3 / checked source 2 / unread row 1, + 0.5 per extra film and source. Nearest-only kept Belfast's suburban estates and never reached the Dark Hedges; a single value-first seed sent the Edinburgh day to Durham instead of Glenfinnan.
- **Left out of the pool:** a stop named after the hub ("Dubrovnik"), working sound stages (Titanic Studios, Stone Street; a "Studio Tour" is kept), influences (`inspiration_for`), places not `verified` in the graph, and queue rows already promoted (`place_id` set).
- Measured over budget → drop the stop costing most per value and re-measure (≤3 rounds).
**Outcome**: ✅ 30 tests; checked live against the DB with the router offline (cloud): Belfast 10 h by car = Gosford, Dark Hedges, Larrybane, Ballintoy, Clandeboye, Castle Ward; Edinburgh 12 h = Corrour, Glen Coe, Loch Eilt, Glenfinnan; Dubrovnik 3 h on foot = 7 Old Town stops. Playwright at 1440 and 390 px. The cloud cannot reach the router, so the first measured legs will be seen on production.

## [2026-11-27] update | A shared film or trail link unfurls with its poster (#77 rest)
**Object**: `app/lib/work-share-card.mjs`, `app/work/load-work.js`, `app/work/[slug]/opengraph-image.jsx`, `app/page.jsx` + `app/HomeClient.jsx`.
**Scenario**: feature (#77, the open "OG preview for a trail")
**Outcome**: ✅ success
**What happened**: a link to `/work/<slug>` and the map link "Share trail" sends (`/?work=<uuid>[&trail=walk]`) used to unfurl as a bare "GloryMap". Both now carry a 1200×630 card: the TMDB poster (w500), the title and year, "N places on the map" (or "N unconfirmed places"), the first three place names. The map link's title is "Notting Hill (1999) on the map", or "Walk Notting Hill (1999)" in walking order. Checked against the live DB: Notting Hill, 6 places; an unknown id draws the plain fallback card.

Decisions worth keeping: **the card names places, never scenes or stops in story order**, so a shared trail spoils nothing (same rule as trail-share.mjs). **The map page became a server shell** (`page.jsx` exports `generateMetadata`, the app moved to `HomeClient.jsx`), so `/` is now rendered per request instead of static. Without `?work=` it reads nothing. With it, the preview read races a 2.5 s timer and any failure is the plain preview: the map must open whatever the DB does. **One read per request**: `loadWorkById` is wrapped in React `cache`, shared by the work page, its metadata and its card.
**Updated**: `app/work/[slug]/page.jsx` (metadata with openGraph/twitter), `test/work-share-card.test.mjs`, `docs/media/work-share/`.

## [2026-11-26] decision | Narration streams through a GET, not MediaSource (#65)

- `/api/narration` keeps its POST (whole clip; used to keep a walk offline) and now also answers a GET with the same fields in the query (`narrationUrl()` in `app/lib/narration-stream.mjs`).
- On a miss the route passes OpenAI's `speech.body` through with `tee()`: one branch goes to the listener, the other is read to the end and only then saved to the `tts-cache` bucket. A stream that breaks off is never cached.
- **Why a GET and not MediaSource:** an `<audio>` element pointed at a GET plays MP3 as it arrives in every browser, iPhone Safari included. iPhone Safari has no classic MediaSource, so MediaSource code would have needed a second path there anyway.
- Players (`VoiceGuide.jsx`, `useTellingPlayer.js`): kept walk clip first (#70), then the stream (`startStreamedAudio` resolves on `playing`), then the old POST if the stream errors, is blocked or stays silent for 12 s.
- Checked with Playwright at 1440 and 390 px with a mocked route: the stream plays on GET alone, and a failing GET falls back to POST and still plays. The cloud has no OpenAI key, so time-to-first-sound on real TTS is still to be measured on production.

## [2026-11-25] update | A kept walk can be heard offline: its spoken stops travel with it (#70)

- What a trail says on arrival is known ahead (`trailStopText(stop)`), so when a route is built and its tiles are kept, the same keep fetches each stop's clip from `/api/narration` (up to 12, one at a time) and stores it in the walk cache `glorymap-walk-v1`.
- The Cache API cannot key a POST, so each clip lives under a made-up GET address, `/walk-audio/neutral?t=<encoded text>`. Nothing requests it over the network; `useTellingPlayer` calls `keptWalkClip()` before it asks the server, so a kept stop plays with no signal and costs nothing a second time.
- Clips are kept only when the tiles were: a summary of clips over a map that was not kept would describe an offline walk that does not exist. "Remove offline copy" drops both, as it is one cache.
- Not kept: the "Listen as I walk" tellings. They come from the live nearby feed, so their words are not known before the walk.
- Cost: each keep can be up to 12 TTS calls, but the server caches clips by text in Supabase, so only the first keep of a stop is paid for. Checked with Playwright at 1440 and 390 px (`docs/media/walk-audio/`).

## [2026-11-24] update | A visitor's shot has its own link and preview card (#54)

- `/shot/<id>` is a server-rendered page for one **approved** shot; pending, rejected and unknown ids answer 404, so a link cannot reveal a held-back photo. A failed read answers 500 (same rule as the work page, 21.11).
- `opengraph-image.jsx` beside it draws a 1200×630 card: the photo, or the film frame and the photo side by side for a recreation. The frame is fetched only from `image.tmdb.org`; a reference URL is a reader's text and the server must not fetch whatever was typed.
- The place card's approved shots get "Share": the share sheet on a phone, the clipboard elsewhere.
- No migration: `place_shots` already held everything. Production has 0 shots so far, so the check ran against a stand-in Supabase on localhost (`docs/media/shot-page/`).
- Lib: `app/lib/shot-page.mjs`; loader `loadSharedShot` in `app/api/shots/route.js`. Tests: `test/shot-page.test.mjs`.

## [2026-11-23] update | A kept walk has its own cache, a real size and a remove button (#70)

**What**: since #161 a built route fetched its corridor tiles once, through the service worker into the shared tile cache. That cache is capped at 500 and trims oldest-first, so an afternoon of panning before the walk could evict the walk itself. Now the page writes the corridor into `glorymap-walk-v1` (Cache API, never trimmed, one walk at a time: a new walk replaces it), the service worker reads that cache first for tile hosts, and the card shows the bytes actually stored instead of an estimate, with **Remove offline copy**. The summary lives in localStorage (`glorymap.walk-offline`) and is shown after a reload only while the cache still exists.
**Checked**: Playwright at 1440 and 390 with a mocked vector source and route: 21 and 6 tiles kept (42 kB / 12 kB), the same after a reload, gone after Remove (cache deleted). With the service worker live and the context offline, a tile put in the walk cache came back 200 from it.
**Still open in #70**: the narration audio. A stop's telling is fetched at the stop (`/api/narration` is a POST keyed by text), so keeping it needs the texts decided when the route is built.
**Also**: #47 (Wikipedia prose) was shipped 01.08; its TASKS line was stale and is closed.

## [2026-11-22] update | Small screens, a phone on its side, tablets, and "Add to Home Screen" (#114)

**What**: the touch audit (`pointer: coarse`, every visible control, horizontal overflow, controls past the edge) at 320×568, 360×740, 844×390, 768×1024 and 1024×768. No overflow anywhere, but **44 controls under 44 px**, summed over the five sizes: Filters and My movies (34), the Works/Places tabs (34), the "Known for" rows (28), a film chip's "About" button (26), "Plan a walk" (42). They were all added after the 44 px rule of 04.10 and restyled later in `globals.css`, so the rule lost on order. A new coarse-pointer block at the end of the file restates them; after it, 0. On a phone on its side, "What the pins mean" sat on the layers button: in a window under 500 px tall it moves one column left and the map buttons close up so the last one clears the collapsed sheet.
**Install**: Chromium already called the app installable (`Page.getInstallabilityErrors` empty, the service worker registered). iPhone Safari ignores an SVG manifest icon, so `app/apple-icon.png` (180 px, rendered from `icon.svg` without the rounded corners, which iOS adds itself) and `appleWebApp` metadata (standalone, black-translucent status bar) were added.
**Rule worth keeping**: a 44 px touch rule must come last in the stylesheet or be restated, because any later `.x .y { min-height: 34px }` beats it. `test/small-screens.test.mjs` checks the order.

## [2026-11-21] decision | A work page answers 500, not 404, when the database fails

**What**: `/api/work` swallowed a failed graph read and answered 200 with `work.title: null`; the work page took that for "no such work" and answered 404, which tells a crawler the URL is gone. Now a request by our uuid (`id=`) answers **502** (no-store) when any graph read fails, and `/work/<slug>` reads the route through `readRoute` like the city, place and letter pages: the route's own 404 is "not found", anything else throws and the error boundary answers 500. A TMDB-keyed profile (`film=`/`series=`, the live chips) still answers 200 with its poster and stills, now with `graph_failed: true`.
**Checked (local prod build, live DB)**: Skyfall's page 200; an unknown uuid 404; the same page with a bad service key: API 502, page 500, `film=37724` still 200.

## [2026-11-20] decision | "What's nearby" answers from our own records first

**What**: the browse list (`/api/locations` without `q`) asked one live Wikidata geo query and nothing else; on 18.11 a new spot took 13–18 s and one answered 504, so the list emptied. Now the route reads `location_submissions` (not rejected, with a point) in the circle's box in parallel, through the `location_submissions_mappable_latlng_idx` index (~0.5 s for 400 rows in central London, which holds ~1,600). Once our rows are in, Wikidata gets 6 s to add to them; without any, it gets its full timeout as before. A Wikidata failure with our rows in hand is a warning, not a 502. Logic in `app/lib/nearby-own.mjs`, tests in `test/nearby-own.test.mjs`.
**Measured (local prod build, live DB, 10 km)**: London 17 places, 15 from our queue, Wikidata in time, 7.7 s; Rome 27, all ours, Wikidata "slow", 7.1 s; Nairobi 11 (8 ours), 3.1 s. Response says `queued` and `wikidata: ok|slow|failed`.
**Notes**: a full page (800 rows) means the box is too dense to be fair, since rows come back in index order (south first), so a box a third the size around the centre is asked once. Our rows group with Wikidata's by the work's `wikidata_id`; `isAlreadyShown` (same name within 150 m) drops doubles.

## [2026-11-19] ingest | City pass: every country's top-100 cities and the works shot there
**Object**: `scripts/ingest-city-works.mjs` (new), `cityQueue()` in `app/lib/country-works.mjs`, `--queue` in `scripts/research-locations.mjs`; queues in `/mnt/project-files/glorymap-research/cities/`.
**Scenario**: Nikita: "for each country take its top-100 cities, see which films were shot there, and work through them in batches". The nightly web research went down the IMDb-votes list (875 of ~1000 done), which is Anglo-American by construction.
**Decisions**:
- Cities: Wikidata `P17` country + `P31/P279?` city (Q515), top N by `P1082`. Works per city: `P915` on the city or on a place inside it (`P131`), plus the English Wikipedia's "Films shot in <city>" category through the query service's MediaWiki bridge. One query per city: a whole-country query timed out (Italy, 90 s).
- New works use the country ingest's own rules (film/series type, a TMDB or IMDb id, dedup on all three ids). The queue keeps every work the cities name, held or new, ordered by Wikipedia sitelinks (new works have no IMDb votes).
- `research-locations.mjs --queue` takes the next works of a queue the ledger has not written; `--wikidata` and `--work` now also skip ledgered works unless `--again`.
- The new script names itself with a generic client string (repo URL), not the contact address. Wikidata accepted it.
- Country order: 197 sovereign states, a hand-ordered list of the big film countries first, then by population (`cities/countries.json`). The whole-country film count query timed out.
**Outcome**: ✅ Test 19.11: Wikidata + categories for 10 cities (Rome … Oslo) named 1,142 works, of which the catalogue held 95. Italy's top 10 cities gave 1,017 works with an id, 932 new; 10 written. Research of the queue's first 10 (Ben-Hur, 8½, La Dolce Vita, Roman Holiday…) cost $0.52 and found 90 places, 19 with a point. From the next night: one country's cities a night, then research in that queue's order.

## [2026-11-19] decision | Recreate 2.0: "Coach me" in the live camera (#53)
**Object**: `app/lib/align-coach.mjs`, `app/api/coach/route.js`, the coach row in `app/components/ShotSync.jsx`, `.shotsync-coach` in `app/globals.css`, `test/align-coach.test.mjs`.
**Scenario**: A ghost overlay leaves you to line up by eye. One tap should get a spoken hint like "turn left a bit and step back".
**Decisions**:
- **The model measures and the code decides.** The model returns `dx`/`dy` (where landmarks sit in the camera view against the frame), `scale` and `same_place`, and `movesFromMeasure` turns those into "turn left / tilt down / step back". Asked for directions directly, Sonnet 5.5 got pan backwards, which is the mirror confusion. With signed numbers there is no ambiguity.
- **Model: Opus 5.5 at effort low**, measured on a Before Sunrise frame against crops of itself (~$0.20 for the whole comparison):
  - Opus 5.5 low read the shifted crop as "turn left a bit, step back a bit". That's right, and it costs ~$0.012 a call.
  - Sonnet 5.5 with thinking got the main moves but added a wrong one to most answers, at ~$0.005 a call. With thinking off it missed the shifts.
  - Haiku 5.5 called shifted crops "not the same place".
  - **No model read a 9° roll** (two gave the wrong sign), so roll is left to the grid and horizon line on the device.
  - Tilt is the weakest move: Opus missed it on the top crop.
- Thinking settings that bit: with the default thinking, a 200-token cap was used up by thinking and there was no JSON. Haiku 5.5 takes `thinking: disabled`. Sonnet 5.5 400s on it and needs `between_tools`. Opus 5.5 can't turn thinking off, so we use `output_config.effort: "low"` and `max_tokens: 4000`.
- Spend guard:
  - Signed-in only, verified with Supabase `auth.getUser`.
  - 15 calls a day per account and 60 a day per server instance (`COACH_DAILY_LIMIT`), which caps it at about $0.70 a day.
  - Both caps are in memory, so they reset per instance. A persistent counter needs a table, which means a prod migration.
- Privacy: both pictures are downscaled to 512 px on the device and sent inline. The server stores nothing. The frame must allow CORS, or the coach says it can't see it. The answer is read aloud with the browser's own `speechSynthesis` (free, on the device) rather than paid TTS, and the speaker button turns that off.
**Outcome**: ✅ 10 new tests, 2188 pass, build green. Playwright, with a fake camera and a mocked `/api/coach`:
- Desktop signed out shows "Sign in for the coach" and opens sign-in.
- 390 px signed in sends two ~20 KB JPEGs and shows the answer.
- Taking the photo still works.

## [2026-11-18] decision | Recreate 2.0: a compass guide walks you to the pin (#52)
**Object**: `app/lib/compass.mjs` (bearing, turn, heading from DeviceOrientation, guide text), `app/components/CompassGuide.jsx`, `.compass-guide` in `app/globals.css`, `test/compass.test.mjs`.
**Scenario**: The hardest part of recreating a shot is finding where the camera stood. We have the pin, so the phone's GPS and compass can walk the person there.
**Decisions**:
- One row at the top of the Recreate dialog: "Guide me to the spot" → an arrow that turns with the phone, plus "110 m, turn 90° left" / "straight ahead" / "behind you". Within 20 m (more on a poor GPS fix, up to 40 m) it says "You're at the spot" and hands over to the camera.
- Heading: iOS gives `webkitCompassHeading`; elsewhere only an **absolute** event's alpha is tied to north (`deviceorientationabsolute` on Android Chrome), with the screen rotation added back. A relative alpha is ignored, because it points wherever the phone faced at load.
- `DeviceOrientationEvent.requestPermission()` is asked from the tap. Gotcha: current Chromium has this call too and answers "prompt" or "denied"; only "denied" turns the compass off.
- No compass reading after 2.5 s → fallback "110 m to the north", which is distance plus a map direction. Areas (`display: "area"`, a town or a park) get no guide, because a centroid is not a camera position.
- Not done: the direction and tilt hint at the spot. We store no camera heading or tilt for any place yet, so that needs recreations to save them first.
**Outcome**: ✅ 9 new tests, 2178 pass, build green. Checked in Playwright on desktop and at 390 px with a fake GPS and a dispatched absolute orientation event. All three states work. Screenshots are in `docs/media/compass-guide/`.

## [2026-11-17] decision | Recreate 2.0: an outline ghost and a thirds grid in the live camera (#51)
**Object**: `app/lib/edge-ghost.mjs` (`edgeSize`, `sobelEdges`), `app/components/ShotSync.jsx`, `.shotsync-modes`/`.shotsync-grid` in `app/globals.css`, `test/edge-ghost.test.mjs`.
**Scenario**: The faded photo ghost hides the live scene exactly where you need to see it. Issue #51 asked for an edge map computed on the device, a toggle between the photo and the edges, and an optional thirds grid with a horizon, with no heavy CV library.
**Decisions**:
- A plain 3x3 Sobel on luma, in ~60 lines of JS. The frame is scaled to at most 640 px on its long side first, so it runs once in a few milliseconds on a phone; edges under a magnitude of 80 are dropped so sky and walls stay clean. Lines are cyan (64, 232, 255), which stands out on both daylight and night camera images.
- The edge map keeps the frame's aspect, so it fills the same box as the photo: the ghost's drag/pinch/twist and `snapshotLayout` work unchanged, and "Take photo" draws the outlines into the composite when they are on.
- It needs the frame's pixels, so a host without CORS makes `getImageData` throw. Then the Outlines button turns off with a one-line note, and the photo ghost stays.
- The grid (thirds plus a dashed middle horizon) is CSS over the stage, never drawn into the photo.
**Outcome**: ✅ 4 new tests, 2169 pass, build green; checked with a fake camera on desktop and at 390 px (screenshots in `docs/media/recreate-edges/`).

## [2026-11-16] decision | Open Library reading log as a books source (#92)
**Object**: `MEDIA_SOURCES.openlibrary` in `app/lib/media-sources.mjs`; `parseMediaCsv` aliases in `app/lib/media-library.mjs`; `test/openlibrary-import.test.mjs`.
**Scenario**: Next feature in PRIORITIES: the #92 connectors. Of those still open, Open Library is the only one with a file the reader can download and no key needed: Account → Import and Export → "Export your Reading Log", a CSV. Trakt's JSON export already parses through "Other list". A live Trakt sign-in needs an OAuth app registered by the owner. Kinopoisk has no export and no public API. Last.fm is music.
**What happened**: Open Library became one row in `MEDIA_SOURCES` (kind `book`, 5-star scale, `OL` logo, export link). Its card and export link appear on their own. The parser gained aliases for the log's header (`My Ratings`, `First Publish Year`) and a shared want-to-read filter: Goodreads writes `to-read` in "Exclusive Shelf", Open Library writes `Want to Read` in "Bookshelf". A live API by username was not possible: openlibrary.org is blocked from the cloud egress (403), so the file is the path.
**Outcome**: ✅ 4 tests. In Playwright, with a signed-in session faked in localStorage, a reading-log CSV was uploaded through the Open Library card at 1440 and 390 px. The result: "2 books imported · we hold 1 of them, with 3 places between them", matched against the live catalogue. Screenshots are in `docs/media/openlibrary/`.

## [2026-11-15] decision | The walking guide reads place_class: studios and story settings say so first (#96)
**Object**: `ambientRole`, `roleLeadIn`, `pickAmbient`, `tellingFor` in `app/lib/ambient-walk.mjs`; the role label in `app/components/AmbientGuide.jsx`.
**Scenario**: The next feature after the UX pass. #97 (the numbered story-trail line) was already on the map since #71/#74, and its issue was closed on 2026-10-03, so the TASKS line was stale. The next item was #96/#190: the ambient guide ignored `place_class` and `shot_on_set`. Standing at a lot's gate it would say "X lists this as a filming location", and it said nothing to mark a story setting.
**Decisions**:
- `fictional` is never spoken: there is no "here" to stand in.
- A studio (the row's `shot_on_set`, `studio_interior`, or, for an unclassified row, the point inside a lot's fence from `studio-lots.mjs`) still speaks. It opens with the lot sentence and its access note, e.g. "New York Street, inside Paramount Pictures Studios — a studio lot. The camera was here; what it filmed is set somewhere else. A studio tour goes inside. Book ahead." It also ranks last among the places in range, because within 45 m of a fence the walker is on the street outside.
- `narrative_real` opens with "This place is in the story. The filming may have happened somewhere else."
- The lead-in is a fact we hold for certain (a class or a fence), so it can come before a listing's "Not confirmed yet.". A lead-in never plays on its own: with no sourced sentence, nothing is said.
- An explicit class outranks the fence, the same order `placeRole` uses.
- The screen shows "Studio lot ·" / "Story setting ·" before the confirmed or unconfirmed line.
**Outcome**: ✅ 5 new tests. Checked in Playwright with GPS fixed inside Paramount: the narration request carried the lead-in, and the panel read "Studio lot · Reported by a source · unconfirmed" at 1440 and 390 px. Screenshots are in `docs/media/ambient-roles/`. Still open from #96: the offline tour manifest (#70) and server-side ambient narration with a cache.

## [2026-11-14] decision | Works without a poster: the kind's icon on a neutral tile (UX-11)
**Object**: `.poster-tile.is-blank` in `app/globals.css`; the film chip's fallback tile in `app/components/SceneMapApp.jsx` (`kindIcon`).
**Scenario**: UX pass, item UX-11 from `docs/ux-audit-2026-11-03.md`: a work without a poster showed a gold tile with initials ("G", "RH", "TS"), which read as unfinished artwork.
**What happened**: The fallback tile is now neutral (faint fill, the panel's line colour), and it shows the work's kind icon (film, series or book), the same icon as the kind badge. The `code` initials field was only used by that tile, so it is gone from the fallback films and from the chips built from locations.
**Outcome**: ✅ checked in Playwright at 1440 and 390 px; screenshots in `docs/media/ux-11/`. That closes the UX pass (UX-1..UX-11). Next come the features, in PRIORITIES order.

## [2026-11-13] decision | Desktop: the section rail sits on the left edge, a section replaces the panel (UX-10)
**Object**: `.app-nav`, `.section-sheet`, `.command-panel` in `app/globals.css`; new `--rail-width` token (76px desktop, 0 at 860px and below).
**Scenario**: UX pass, item UX-10 from `docs/ux-audit-2026-11-03.md` (the rail floated between the panel and the map; Routes opened a third column on the right).
**What happened**: On a desktop the rail is a full-height strip on the screen's left edge. The map panel moved right by the rail's width. An open section (Routes, Add, Collection, Profile) now sits exactly where the panel is, and the panel hides while it is open, so the map keeps the same width whatever is open. The place card stays on the right. Phone and tablet layouts are unchanged (the rail width is 0 there and the bottom bar is as before). Pure CSS, no state change.
**Outcome**: ✅ checked in Playwright at 1440 and 390 px; screenshots in `docs/media/ux-10/`.

## [2026-11-13] update | The project scheme: rules, method, skills, hooks, a wiki test

Nikita's "project scheme" kit, applied on top of the existing Codex framework, adding only what was missing.
- New: `docs/RULES.md` (every rule with date and reason, §3 from the project instructions and memory), `docs/agent-method.md`, `.loops/experience.md`, `.claude/commands/ship.md`, skills `gm-knowledge-lookup` (+ `search.sh`) and `gm-harness-reflect`, a SessionStart guardrail count and a Stop reminder in `.claude/settings.json`.
- `test/wiki.test.mjs` (the kit's Python test, ported to `node:test` so CI runs it) found real defects, all fixed: 4 out-of-order log blocks (re-sorted, stable within a day, no line lost), two entries inside the log's "Format:" line, an unindexed page, 5 broken relative links, 4 dangling `[[links]]`. All 43 pages got frontmatter, dates from git history.
- Ingest: [[agent-harness]], [[autonomous-operations]], [[cloud-environment]] (from project memory), [[scenemap-brief]], [[planning-docs]]. Four new guardrails. `AGENTS.md` keeps its full content (Codex reads nothing else) and points at RULES.

## [2026-11-13] Web research live, and street addresses get points

- Nikita said yes: the `web_research` enum value and its evidence check are applied in prod (two migrations, `20261113200000`/`200100`). The 10 test works wrote 102 new rows and 9 second-source confirmations.
- Placed rows need `geocode_license` (`location_submissions_geocode_provenance`): CC0 for Wikidata, "unstated" for a model's point.
- `app/lib/nominatim.mjs` + `scripts/geocode-addresses.mjs`: the address is asked alone first ("Jesse Pinkman's house, 322 16th St" finds nothing, the bare address finds the house). Area results and answers more than 5 km apart are refused. 1 request a second. 48 of 87 research rows placed.
- Nominatim was added to the allowlist mid-session: curl reached it, Node's fetch did not (DNS). `NODE_USE_ENV_PROXY=1` routes fetch through the proxy.

## [2026-11-13] Web research of filming locations

- `app/lib/web-research.mjs` + `scripts/research-locations.mjs`: Haiku 5.5 with `web_search_20260209` reads fan sites, location blogs and wikis for one work at a time and returns places with the page that names each. Rows land as `web_research`, `pending` ("Unconfirmed" on the map when they have a point). A name we already hold from another source becomes a `corroborated_by` entry on that row, which `corroborate-sources.mjs` now keeps on rerun, so the review counts the page as a second source.
- `web_fetch_20260209` is refused for requests from a restricted-network sandbox (400). Search only.
- 8,000 max_tokens truncated 4 of 10 answers; 16,000 plus "do not narrate" fixed all four.
- 10 works cost $0.89 in total (about $0.06 each). They returned 111 places, 20 of them with a point. The model gives street addresses (Breaking Bad: 21 Albuquerque addresses) but rarely coordinates, and we have no street geocoder in the cloud network.
- Coordinates: the gazetteer hit must lie within 40 km of the named city; the model's own point is kept only under the same check.
- The source kind needs two migrations: the enum value, then the evidence check (`else false` refuses unknown kinds). The SQL waits in /mnt/project-files/glorymap-research/ for Nikita's yes.

## [2026-11-13] decision | Picking a work shows ALL its places; "Unconfirmed places" is a map setting; search zooms by size
**Scenario**: Nikita: "even unconfirmed points must be listed, as unconfirmed; maybe a setting to show them on the
map", and "I still don't get how to work by film". Checked on the live DB: picking Twin Peaks over London left
the map on London with nothing of Twin Peaks on it. It has 5 confirmed places and 46 unconfirmed rows, and the
map drew neither (the queue layer skips a work-scoped view; the camera never moved).
**Decisions**:
- Picking a work frames its places once per pick (`boundsOfPositions`), padded around the panel, the rail, the
  phone sheet and the bottom buttons (`paddingForCovers`). The farthest 10% stay on the map but out of the frame
  (Twin Peaks' lone New York pin). A shared link that carries a view is not re-framed.
- The work's unconfirmed rows from `/api/work` are drawn as hollow pins (`workCandidatesAsLocations`) under the
  same "Unconfirmed places" switch, listed in Places, and deduped against its confirmed places (name or ~50 m).
- That switch now also sits at the top of the map's layers menu (same state as the panel switch, which stays).
- Picking a place zooms to its size (`zoomForPlace` / `zoomForBoundingBox`): France z6, London z12, a street z16.
  It used to pan only. Picking a place also clears the picked work: a new question, not a narrower one.
- The OpenStreetMap address lookup is offered under the Wikidata rows every time, not only when they are empty
  (Wikidata never lists "12 Fournier Street"). A street or a house is named as itself, not as its city.
- On a phone, a pick from search closes the sheet so the answer is visible.
**Not done**: a sheet left open past mid-screen is not padded for; antimeridian-spanning works frame the globe.

## [2026-11-13] incident | Coverage audit; country-sized pins off the map; Wikidata locations for the whole catalogue
**Scenario**: Nikita asked whether capitals, US cities, Europe, Game of Thrones and Stranger Things
had been checked. Nobody had checked them. Audit = works with a place within 20 km of the centre.
**Coverage** (after this run): world capitals 204 → 124 empty, 42 with 1–4 works, 21 with 5–19, 17 with 20+
(empty ones are mostly Africa, Asia, Oceania). Top-55 US cities: 1 empty (Mesa), 21 thin. 43 big European
cities: 1 empty (Cologne), 20 thin. GoT: every region is present with correct coordinates (Dubrovnik,
N. Ireland, Iceland, Seville, Girona, Malta, Morocco), but only 27 places are confirmed and 129 are
moviemaps-only "Unconfirmed". Stranger Things: Jackson GA, Atlanta, Vilnius present; 7 confirmed, 74 unconfirmed.
Missing from `works`: Peaky Blinders, The Wire, Succession, Dark, Squid Game. Friends has 0 places.
**Incident**: 86 verified places were whole areas from Wikidata P915 ("Israel" with 12 films, "Spain",
"London" at the centre with 11 films), because resolver places were verified by hand.
**Fix**: `reviewResolvedPlace` (place-review.mjs) + `scripts/review-resolved-places.mjs`: country/city
precision, an area type (settlement, admin entity, archipelago, peninsula, desert, oasis, river, range,
valley, plain, coast) or P2046 > 20 km² stays pending (`area_not_a_spot`); a structure or an
archaeological site stays a spot. `resolve-works.mjs --source any --unlinked` ran over 5,009 works
($0): 1,800 got places, then 366 new spots were verified (Emily in Paris 0 → ~35 in Paris, No Time to Die,
The Last of Us, Wednesday, Money Heist). Snapshot: /mnt/project-files/glorymap-backfill/2026-11-13-coverage/.
**Rule from now on**: after any resolver run, run `review-resolved-places.mjs --write`; never verify
resolver places by hand.

## [2026-11-12] decision | City page: posters, a small map and "Walk <city>" (UX-8)
**Object**: `app/city/[slug]/page.jsx`, `app/api/directory/city/route.js` (`loadPosters`), `cityBox` / `cityMapPoints` in `app/lib/directory.mjs`, `WorkMiniMap` (now takes `center` + `zoom`).
**Scenario**: UX pass, item UX-8 from `docs/ux-audit-2026-11-03.md` (the city page was a text-only list of films).
**What**: Each row shows the work's poster. The `city_catalogue` RPC carries no artwork, so the city route makes one extra `works` read for the ids on the page. That read is optional: if it fails, the list still renders, just without posters. There was no DB migration. Under the title sits a "Walk <city>" button linking to `/?city=<slug>`, and below it the mini-map at zoom 11 on the city's anchor. Its pins come from the same `/api/map/points` handler the big map uses (z12, candidates on), called in-process, with confirmed places first and a cap of 400. A failed map load gives an empty map, never a failed page.
**Copy**: the city line said "named by our sources … candidates, not yet checked" (missed in UX-5). It now says "reported by location guides … not confirmed yet".

## [2026-11-11] update | Scene notes translated, with "Show original"
**Scenario**: Nikita: "все сцены нужно перевести на английский… кнопочку «Показать оригинал» надо оставить".
**Done**: `translate-display-text.mjs --notes --write` rendered every non-Latin scene note on the map
(130 notes, ~$0.13 on Haiku). The card shows the English and a "Show original" toggle
(`TranslatedNote.jsx`), in the pin popup and on the place sheet; the API carries `note_original`.
Names: 102 queue names in Thai/Korean/Japanese/Arabic already carried the source's own English in
brackets ("청담대교 (Cheongdam Bridge)"), now used as is (`method = source-bracket`); 25 names
remain in their own script (no Wikidata match, no bracket). Notes that are English with a quoted
sign in another script are accepted (under 25% non-Latin letters).

## [2026-11-11] decision | Work page leads with poster and a mini-map, lists show 10 then "Show all" (UX-7)
**Object**: `app/work/[slug]/page.jsx`, new `app/components/WorkMiniMap.jsx`, `firstAndRest` / `miniMapPoints` / `mapLinkFor` in `app/lib/work-card.mjs`.
**Scenario**: UX pass, item UX-7 from `docs/ux-audit-2026-11-03.md` (the work page on a phone was 18,700 px of text cards).
**What**: The header now shows the TMDB poster (`work.poster`, already in `/api/work`) beside the title. Under it sits a 220 px MapLibre mini-map with every place that has a coordinate (filled pins = confirmed, rings = unconfirmed) and an "Open <title> on the map" link at the median point. The median is used so one far-off location does not centre the link in the ocean. Every block prints its first 10 rows; the rest stay in the server-rendered HTML behind a `<details>` "Show all N", so they are still indexed.
**Gotchas**: the global `.map-canvas-surface` has `min-height: 100vh`. Inside the mini-map that pushed markers below the 220 px box, so the mini-map resets it to 0. The mini-map also needs `minZoom={0}`, because films shot on several continents cannot fit at the app's default minimum zoom of 3.
**Also**: the candidate sentence "Not yet verified by us." is now "Not confirmed yet.", to match UX-5.

## [2026-11-10] decision | Place card trimmed: no empty hero, one voice button, one maps menu (UX-6)
**Object**: the place card in `app/components/SceneMapApp.jsx`, `app/components/VoiceGuide.jsx`, `voiceToggle` in `app/lib/voice-guide.mjs`, CSS `.sheet-media.is-empty`, `.open-in-maps`.
**Scenario**: UX pass, item UX-6 from `docs/ux-audit-2026-11-03.md`.
**What**: With no picture, the hero shrinks to the title (`.is-empty`) instead of a 180 px black band. The voice guide has one button that does what comes next (Play, Generating…, Pause, Resume). Stop was dropped, because changing or closing the place already stops the audio. Google Maps, Street View and Google Earth now sit behind one "Open in maps" `<details>` menu. "Recreate this shot" was already disabled without a frame; its tooltip now reads "No film frame for this place yet".
**Kept**: "Find place images" and the source link stay as their own rows, because they are not map apps.

## [2026-11-09] decision | Two trust words on screen: Confirmed / Unconfirmed (UX-5)
**Object**: UI copy in `SceneMapApp.jsx`, `AmbientGuide.jsx`, `VoiceGuide.jsx`, `SearchBox.jsx`, `work/[slug]`, `city/[slug]`, and the copy helpers in `place-note`, `work-card`, `map-layer`, `submission-places`, `notable-here`, `ambient-walk`.
**Scenario**: UX pass, item UX-5 from `docs/ux-audit-2026-11-03.md`.
**What**: A visitor now sees only two trust words. "Confirmed" means we checked it. "Unconfirmed" means a source reported it ("Reported by MovieMaps · unconfirmed"). They replace "checked/unchecked", "candidates", "In review" and "not checked by us". Code and DB names stay `checked`/`candidate`; only the visible text changed. "Source checked" stays for the middle state, where the source was reviewed but the spot was not. The place card hides the raw coordinate: the button says "Copy coordinates" and the number sits in its tooltip, and in the failure message if the clipboard is blocked. The city page lost the "centre is 51.5, -0.1 … not a gazetteer" sentence. The voice guide says "Press play for a short AI-narrated story of this place."
**Not changed**: the precision label "Spot not checked yet" (a separate axis: the exact spot, not who reported it), the agent-facing `tripHonestyLine`, and the admin `/review` page.

## [2026-11-08] decision | The route has one home: the Routes section (UX-4)
**Object**: `routePlanner` in `app/components/SceneMapApp.jsx`, `SectionSheet` in `app/components/AppSections.jsx`, `planSummaryLabel` in `app/lib/panel-zones.mjs`.
**Scenario**: UX pass
**Outcome**: ✅ built; tests + Playwright at 1440 and 390 (3 stops → Routes → Build route)
**What happened**: the Routes tab said "No route yet" while the panel's Plan zone held the timed tour, the route card, export and stop list. All of that now lives in the Routes section. The panel keeps the "+" on each place (Places tab) and one line: "Your route · N of 5 stops · km · min" with a "Plan a walk" button.

Decisions worth keeping:
- The planner stays in the map component, which owns its state (tour, route, stops), and is handed to `SectionSheet` as one element, built only while Routes is open.
- Anything in Routes that acts on the map (Build route, Start tour, a stop in the list) returns to the map and closes the phone sheet, so the result is visible.
- The timed tour plans around the map's last area, which the sheet covers; with fewer than 3 places there it says so instead of showing a dead button.
**Updated**: `wiki/log.md`, `TASKS.md`.

## [2026-11-07] decision | Place names come from Wikidata, not from a translator
**Scenario**: Nikita answered the translation question with "сравнивай названия на IMDb, не переводи".
**Decision**: names are not machine-translated. `translate-display-text.mjs` looks each name up on
Wikidata in its own language, keeps a hit within 25 km of the pin (exact label first), and stores
its English label (`method = wikidata:Q…`). IMDb itself is not read: the cloud cannot reach it and
its terms forbid copying its data; Wikidata's English labels are the names English Wikipedia and
IMDb location lists use. Israel: 86 of 87 names matched, $0. Scene notes are only translated with
`--notes` (Claude), so Hebrew notes stay Hebrew until Nikita says otherwise.
Migration `20261107190000` applied to prod with his yes.

## [2026-11-07] decision | Pin cards: IMDb first, posters, English names over the original
**Scenario**: in Jaffa Nikita saw a card titled "יפו", Hebrew notes, and a Wikipedia link as the
only way to the film. He wants the film's own page (IMDb) first, a poster, and every non-Latin
name in English with the original under it.
**Decision**: `/api/map/points` adds `imdb_url`, `poster` (w92) and `source_lang` to each listed
film, and swaps non-Latin names and notes for English renderings from the new
`text_translations` table (key = md5 of the served string). The original rides along as
`name_original` / `note_original`. Renderings are made ahead of time by
`scripts/translate-display-text.mjs` (Haiku, ~$0.003 per 10 strings), never per request. If a
lookup fails the map still draws, in the original language. Between two rows for one film the
English source now wins (`describedFilms`), and a non-English source link says its language.
**Gotcha found**: `sceneNote` dropped every note that merely MENTIONED the place ("…shot in
Jerusalem and Jaffa" under the Jaffa pin), because the "note is just the heading" test used
`contains` both ways. Most Israeli pins showed no notes at all. Now only a note that is the
place name (or part of it) is dropped.

## [2026-11-07] incident | Filled yellow pins never opened; browsed places vanished on zoom
**Scenario**: after #361 Nikita reported (Jaffa, iPhone) that plain yellow dots don't open (rings
do) and the yellow "district" dots disappear when zooming in and out.
**Causes**: (1) `PinLayer` overwrote every feature's `key` with its coordinate, but the browsed
places layer (`searched-places`, the filled pins from `/api/locations`) looks its locations up by
id, so no tap on a filled pin ever matched. (2) Every map move REPLACED the browsed set with the
new 30 results, so pins and city rings came and went with the zoom.
**Fix**: a caller's own `key` wins; a browse now merges into what is drawn (`mergeBrowsed`, newest
first, capped at 300), a new city or title still replaces it; one tap opens one layer's pin.
Playwright over Jaffa, z10..z16: every pin in view opens, browsed pins stay at every zoom.

## [2026-11-07] decision | Hebrew Wikipedia; a named country now removes rivals in the geocoder
**Scenario**: Nikita allowed he.wikipedia.org in the cloud network. The first 10-work test accepted
nothing, for three separate reasons. (1) `he` wasn't in the section tables. (2) The role and intent
gates in wikipedia-extract are English-only, because `\b` is ASCII in JS, so every Hebrew quote failed
`quote_does_not_support_role`. (3) The geocoder refused Jerusalem, Tiberias and the Dead Sea even
in English: Jerusalem has P17 Israel *and* Palestine, and only one was compared. A town of 4,405 in
New York also has a population, so the choice stayed a tie.
**Decision**: a candidate keeps every P17. A country named in `area_hint` now removes the candidates
outside it *before* the choice, and what is left must still win on the old rules. This replaces "the
hint may refuse but never select" for countries only; a city or county hint is still refuse-only.
A hint in a non-Latin script is ignored. Rows still land `pending`.
**Result**: `--only he --again` over 636 works read 216 sections and queued 167 places, 90 of them
with a point; candidates in Israel went from 43 to 94. A one-off re-geocode put points on 71 of 261
older pointless Israeli rows. Haiku cost about $0.09.
**Then**: Haiku often returned the English name for a Hebrew quote ("Jerusalem" for ירושלים), and
75 places were dropped as `quote_is_about_elsewhere`. The prompt now says the name is copied in the
article's own script and never translated. The rerun dropped 2 that way, and the totals became 253
places queued, 136 with a point, and 116 candidates in Israel. Two runs cost about $0.19 together.

## [2026-11-07] incident | Phone map: pins vanished on zoom-out, taps did nothing
**Scenario**: Nikita tried the iPhone app in Tel Aviv: pins disappear when zooming out, a tap on a
pin does nothing, pins carry no names, "Approximate · 4 works" means nothing, and "Listen as I
walk" sits mid-screen.
**Causes found** (Playwright, iPhone 13 viewport, local prod build on the live DB):
- Below z12 `/api/map/points` returns the queue as gridded `candidates`, and `GraphLayer` drew only
  the graph's clusters. The queue is ~99% of the map, so zooming out left a handful of bubbles
  (Tel Aviv z10: 4 drawn, 17 after the fix). Both halves now go into one client-clustered source
  (`bubbleFeatures`), so a cell holding both is one number.
- Clicks were hit-tested at the exact pixel; an unchecked pin below z16 is an 8 px dot. Now the
  nearest feature within 18 px (`nearestHit`, `TAP_SLOP_PX`).
- A checked place's popup had only the badge line; it now lists its films from `/api/place` and
  links to the place page. On a phone (≤639 px) the popup is a bottom sheet.
- `.user-dot` was rendered but never styled, and the search radius was the same dashed amber ring
  as "city only". Both are blue now, and the legend says so.
**Rule**: anything tappable on the map is hit-tested with slop, never at the exact pixel.

## [2026-11-07] incident | Israel on the map; /api/resolve had written no links since 05.08
**Scenario**: Nikita is in Israel and asked for Israeli films and points. Israel had one pin, and
it was Petra, which is in Jordan. Only 12 of 942 Israeli or shot-in-Israel works were in `works`.
**Done**: `scripts/ingest-country-works.mjs --country Q801 --category ...` added 879 works
(`source='wikidata'`, undo: delete by source). `scripts/resolve-works.mjs` runs the
`/api/resolve` handler over them. Result: 23 verified points in Israel and 43 candidates. Tel Aviv,
Jerusalem and Haifa are in the gazetteer at their Wikidata coordinate (`anchor: "wikidata"`), and
the city page says so.
**Incident**: `work_place_links_require_evidence` is a deferred constraint trigger. The route sent
links and their evidence in two PostgREST requests, which means two transactions, so every batch
failed at commit after its places had been upserted. Fixed by the RPC `write_resolved_links`
(migration 20261107000000), the same fix `promote_place` made for the review queue.
**Gotchas (cloud egress)**: en.wikipedia `w/api.php` and rest_v1 answer 429, but `index.php?action=raw`
works, so use `enrich-from-wikipedia.mjs --raw`. Wikimedia answers 429 to the plain UA and 200 to
`CONTACT_USER_AGENT`. he.wikipedia.org is not on the allowlist, and that is where most Israeli
filming detail lives.

## [2026-11-07] decision | Connected services live on the account; Simkl sign-in, Netflix, own list
**Scenario**: Nikita registered a Simkl app (PKCE, client id only, redirect `/auth/simkl` on
glory-map.vercel.app, the old domain and localhost:3000) and asked that all connections be for
signed-in users and attached to their account.
**Decision**: connectors show only when signed in. The Letterboxd handle and the Simkl refresh
token are stored in Supabase `user_metadata` (`letterboxd_handle`, `simkl_refresh_token`), not a new
table, so no migration was needed; the auth listener ignores `USER_UPDATED` so a metadata write never
re-runs library hydration. Simkl token exchange runs server-side (`/api/import/simkl`) because Simkl
documents no CORS. Added Netflix viewing-history CSV (episodes collapse to series) and an "Other
list" CSV/JSON source that also reads Trakt exports. Nikita declined scraping full Letterboxd
profiles (ToS), so by-username stays RSS-only.
**Caveat**: the refresh token rides in the JWT via user_metadata. Read-only scope; move it to a
server table if more sensitive tokens arrive.

## [2026-11-07] decision | First run: "Filmed around you", then "add my films"
**Scenario**: Nikita: the first launch should open where you are, say what was filmed
nearby (Palermo → The Godfather, Taormina → the station scene), and only then offer to
connect your own list. Later the same question from a button on the map.
**Decision**: the guest welcome text is replaced by `HereSheet`: top works within 20 km
of the reader (60 km when fewer than 3), ranked like "Known for", each at its nearest
place with a distance; a tap opens that pin. "Add my films to the map" → sign-in → the
poster deck. The ✨ map button opens it for the current map centre. Logic in
`app/lib/around-here.mjs`.
**Gotchas**: (1) `applyLocationResults` closed any open card when a slow /api/locations
answer landed, so a pin tapped right after locating snapped shut; a map point the reader
opened now survives. (2) A reloaded `?lat=&lng=` map was labelled "London"; it is now
"this area". Data is thin outside the big cities (Taormina has no Godfather row yet).

## [2026-11-07] decision | Phone: search field on the map, walk control at the bottom (UX-3)
**Object**: `.map-search` in `app/components/SceneMapApp.jsx` + `app/globals.css`, `SearchBox` (`inputRef`), the ≤860 px `.walk-controls` rule.
**Scenario**: UX pass, phone
**Outcome**: ✅ built; Playwright at 390, 768 and 1440 against the live DB
**What happened**: on a phone the search sat behind "Search & filters" at the bottom while "Listen as I walk" took the top of the map. Now a search field floats at the top of the map (≤860 px, sheet closed), and the walk control sits at the bottom left above the collapsed sheet.

Decisions worth keeping:
- The field on the map is a button that opens the sheet with the sheet's own search focused: one search box and one suggestion list, not two. It opens with `flushSync` and focuses in the same tap, because the field is `display:none` while the sheet is closed and iOS only raises the keyboard for a focus inside the gesture.
- The bottom of a phone is contested (place card, legend). The walk controls step aside while either is open and come back when it closes; the search field steps aside for the place card, which reaches the top in landscape.
- "Only my films" moved under the search field (top 68 px).
**Updated**: `wiki/log.md`, `TASKS.md`.

## [2026-11-07] decision | The map opens where the reader is standing
**Scenario**: Nikita: "запускать карту в том месте, где мы находимся, запросить доступ к GPS".
**Decision**: on open the app asks for the position once and centres on it, unless the
URL names a place (`?city=` / `?lat=&lng=`): a shared link opens where it points. A
refusal, a timeout or no GPS leaves London and says nothing; the locate button stays.
A fix that lands after the reader opened a pin or picked a city is dropped.
**Gotcha**: a cross-country `flyTo` (London → Tel Aviv) took ~9 s, and the map searched
nothing until it landed, while the interrupted pan reported London in between. `FlyTo`
now jumps when the target is over 200 km away. iOS: `NSLocationWhenInUseUsageDescription`
was already in `mobile/ios/App/App/Info.plist`; the WKWebView may ask a second time for
the site itself (a native Geolocation plugin would fix that, not done).

## [2026-11-07] decision | First run cut down: one welcome for guests, a poster deck after sign-in (UX-9)
**Object**: `app/lib/onboarding.mjs`, `app/components/Onboarding.jsx`, the sign-in hydration in `SceneMapApp.jsx`.
**Scenario**: Nikita tried the iPhone app. Four intro screens and a 60-card, four-way deck (Like / Already know / Save / Not interested) were too much. He missed the Skip button, didn't notice the swipes, and couldn't tell what his answers did. After he signed in he was shown the whole tour again.
**Decision**: a guest sees ONE welcome screen ("the map shows all of them; sign in to pick your own films"), with Skip pinned in the top corner. Picking films belongs to an account: after sign-in with an empty library the deck is offered once per device (`deckOffered`). The deck now has two answers, right = "On my map" and left = "Not for me", spelled out under the card and on two big buttons, and it deals 20 posters, not 60. A signed-in reader with a library opens on "Only my films" once per page load; a guest keeps the whole map.
**Why the tour repeated**: the email link and Google sign-in open in Safari (see the iPhone app entry), a separate storage with no first-run record. The welcome now holds back when storage has a Supabase session (`sb-*-auth-token`) or the URL carries `code=` / `access_token=` / `token_hash=`, and a welcome still open when the session arrives is closed.
**Kept**: old records with "known"/"saved" answers still count as "mine".

## [2026-11-07] decision | Linking Letterboxd / IMDb accounts: RSS by username now, Trakt/Simkl later
**Scenario**: Nikita asked for a way to connect Letterboxd or IMDb beyond file export.
**Findings**: Letterboxd API is private, approval-only. IMDb has no user API; ratings/watchlist
export needs the user's login, and scraping is against its Conditions of Use. Letterboxd's public
RSS (`letterboxd.com/{user}/rss/`) is official, carries `tmdb:movieId`, but only the recent diary.
Trakt and Simkl have real OAuth APIs and import from Letterboxd/IMDb, so they are the only "real
account link" path for IMDb; Trakt's terms say personal non-commercial use, Simkl is free under
$150/month revenue (OAuth PKCE, needs a client id registered by the owner).
**Decision**: shipped "Link Letterboxd by username" (PR #349): `GET /api/import/letterboxd-feed`,
handle kept in localStorage, quiet re-sync once per visit after the account settles. ZIP stays the
first full fill. Not verified against live Letterboxd from Vercel (cloud proxy blocks it); the UI
falls back to "upload the ZIP" if Letterboxd refuses.
**Next**: a Simkl or Trakt OAuth connector if Nikita registers an app (covers IMDb too).

## [2026-11-06] decision | Native iPhone app: a Capacitor shell over the live site
**Object**: `mobile/` (own `package.json`, Capacitor 8 iOS project, SPM, no CocoaPods).
**Scenario**: Nikita wants a real iPhone app, not "add to Home Screen".
**Decision**: the app loads `https://codex-hackathon-starter.vercel.app` via `server.url` instead of bundling a static export. The app has server routes (`app/api/**`), so a static export can't work, and remote mode means every merge to `main` reaches the phone without a rebuild. Native side: icon, dark splash, Info.plist permission strings (camera, location, photos, mic), offline page `mobile/www/index.html`.
**Install**: Mac + Xcode + free Apple ID (re-install every 7 days), or TestFlight with a $99/yr account. Steps in `mobile/README.md`. Can't be built in a cloud session (no Xcode on Linux).
**Gotchas**: Google blocks OAuth inside embedded web views and the email link opens in Safari, so sign-in doesn't carry into the app yet (needs ASWebAuthenticationSession + URL scheme). The service worker doesn't run in WKWebView, so no offline map in the app.

## [2026-11-05] decision | Pin soup on the map: one bubble per area, quiet unchecked pins (UX-1)
**Object**: `app/lib/pin-style.mjs`, `app/components/map/layers.jsx` (`PinLayer` quiet/clustered), `app/components/GraphLayer.jsx`, `useGeoJsonLayer` (source options).
**Scenario**: map / UX pass
**Outcome**: ✅ built; tests + Playwright at 1440 and 390 against the live DB (z12–z15 over central London)
**What happened**: at city zoom the map drew the graph and the queue as two layers of full-size circles stacked on each other. They are now one MapLibre GeoJSON source with clustering on.

Decisions worth keeping:
- **Zoom bands (MapLibre zooms):** the server still clusters below z12. From z12 to z14 the client clusters (`clusterMaxZoom 14`, radius 48 px), one numbered bubble per area. At z15 bubbles split; unchecked pins are 4 px dots without a number. From z16 everything is full size. Checked, selected and highlighted pins never shrink.
- **Checked and unchecked cluster together.** Two layers meant two sets of bubbles overlapping. A bubble is filled when it holds at least one checked place, hollow when it holds only queue rows, violet when it holds a studio lot, ringed when it holds the highlighted film or the open pin.
- A point that is both a graph place and a queue row is drawn once, as the place.
- Found on the way: graph places were drawn hollow (they carried no `checked`), studio lots in the graph were amber (the graph says studio with `badge`, the pin reads `depicts_elsewhere`), and a click on a graph pin opened nothing (`PinLayer` keeps only drawn properties, so the lookup by `place_id` never matched). All three fixed; picks now go by the "lat,lng" key.
- Known trade-off: a notable place's name is hidden while its pin is inside a bubble. Selection and highlight call `setData` on the clustered source; fine at a few thousand points, switch to feature-state if it ever lags.
**Updated**: `wiki/log.md`, `TASKS.md`.

## [2026-11-04] decision | "Then | now" share card from the recreate dialog (#54)
**Object**: `app/lib/diptych.mjs`, `app/components/shareDiptych.js`, the recreate dialog.
**Scenario**: recreate-shot / sharing
**Outcome**: ✅ built; tests + Playwright (desktop download, phone share sheet emulated)
**What happened**: once a photo is chosen against a reference (film frame or a visitor's shot), the dialog offers "Share then | now card": a 1200×750 JPEG, the two halves side by side with a footer naming the work and place. On a phone it opens the share sheet with the file; elsewhere it downloads.

Decisions worth keeping:
- The left half is credited **on the card itself** (re-posts cannot drop it), by its real source: TMDB only when the URL is on tmdb.org, "a visitor's photo" for visitors' shots, a generic credit otherwise.
- The card is made as soon as the photo is set, not on the click: `navigator.share` needs the click's user activation, and two image loads can use it up (iOS then refuses).
- The OG image through `next/og` from the issue is **not built**: a link preview needs the user's photo on a public URL, and their photo stays in the browser unless they share it to the place. It fits once a shared visitor shot has its own page.
**Updated**: `wiki/log.md`.

## [2026-11-03] audit | UX audit of web and phone; the UX pass goes first in the queue
**Object**: `docs/ux-audit-2026-11-03.md`, `TASKS.md`, `ROADMAP.md`, place card CSS.
**Scenario**: audit
**Outcome**: ✅ success
**What happened**: Playwright at 1440×900 and 390×844 on a local prod build, four lenses (UX flow, visual, mobile-first, newcomer). Main finding: the screen shows everything at once (pin soup, 12-block panel, search hidden on the phone, routes in two places, engineering words). Fixed now: the desktop place card ran off the top of the screen (bottom-anchored, no height cap, overflow hidden) and covered the map buttons. UX-1…UX-11 are queued at the top of `TASKS.md`; new features wait for UX-1…UX-5.
**Updated**: `TASKS.md` became the real queue for the daily feature routine (it was still the hackathon template).

## [2026-11-03] update | Whole catalogue's stills classified on Haiku; London trails on Opus
**Object**: `scripts/classify-stills.mjs --all`, `scripts/fill-story-trails.mjs`, `app/api/trail/route.js`.
**Scenario**: data enrichment (paid, Nikita chose Haiku for stills)
**Outcome**: ✅ success
**What happened**: `classify-stills --all` on claude-haiku-5-5 went through all 5,691 pending works with a TMDB id in about 1h45m (concurrency 6): 5,384 films judged, 122,641 images, 62,554 kept as frames, 305 with no TMDB images, 2 failed. It cost **$9.26**, about $0.0017 per film. Story trails on Opus for London: 8 of 10 new films (Dark Knight, Theory of Everything, Atonement, Paddington, About a Boy, National Treasure 2, Match Point, Spectre) for $0.74, about $0.09 per film. American Werewolf and Pirates 4 kept getting 429 from Wikipedia.

Gotchas: from the shared cloud egress both the Wikipedia and Wikidata action APIs answer 429 "too many requests". The trail route now falls back to `rest.php/v1/page` (plot cut from the source) and `Special:EntityData`. Those rate-limit too, but less often. The Dark Knight trail shows junk "places" in the DB (Harvey Dent, Lau, Bridge, Commissioner Leob), and those need cleaning at the source.
**Updated**: `scripts/classify-stills.mjs`, `app/api/trail/route.js`, `app/lib/plot-order.mjs`.

## [2026-11-03] experiment | Claude pilot: still classification on 10 films, Opus vs Haiku
**Object**: `scripts/classify-stills.mjs`, `app/lib/still-classify.mjs`.
**Scenario**: data enrichment (paid)
**Outcome**: ✅ stills done · ⏸ story trails blocked on network
**What happened**: Opus 5.5 judged 247 TMDB images across 9 films (1 had none) for $0.73, about $0.003 per image or $0.08 per film. Haiku 5.5 re-judged 144 of those images without writing for $0.0105 (about 40x cheaper) and agreed on 142. Both disagreements were real frames that Haiku rejected and Opus kept. About 5.7k works with a TMDB id still have no verdicts: roughly $460 on Opus, $20 on Haiku.

Gotcha: from a network-restricted cloud sandbox the Claude API refuses image URL sources (400 "not allowed to use URL sources"), so the Claude classifier now downloads each image and sends it as base64. Story trails need `en.wikipedia.org` for the plot, which the cloud allowlist does not include yet (403), so that half of the pilot waits on it. `pendingWorks` claims to order by place count but has no ORDER BY, so the queue is arbitrary.
**Updated**: `app/lib/still-classify.mjs`, `app/api/enrich/stills/route.js`, `test/still-classify.test.mjs`.

## [2026-11-03] update | Routine QA: sitemaps, 404 on a DB timeout, the work chip
**Object**: `app/sitemap.js`, `app/lib/page-load.mjs`, city/place/letter pages, `app/lib/filter-url.mjs`.
**Scenario**: QA (desktop 1366 + phone 390, local prod build on the live DB)
**Outcome**: ✅ fixed three, three left in `TASKS.md`
**What happened**: the build prerenders all 27 sitemap letters at once and the DB answers part of the burst with a statement timeout; 10 of 27 shipped empty (b, s, t, d…). Now a 502 is asked again twice. The SEO pages treated any failed route as "not found", so a timeout gave 404 (crawlers drop the URL); now only the route's own 404 is a 404, anything else is a 500. Picking a work from search labelled the filter chip "One work" when the work was not among the graph's works in view; the picked title is the fallback now.
Gotcha: a fresh cloud container may come up without `node_modules` (34 suites fail on `@supabase/supabase-js`); run `npm ci` before reading the test result.

## [2026-11-03] update | "Harvey Dent" was never a place: the trail cut stop names at the apostrophe
**Object**: `app/lib/plot-order.mjs`, `app/lib/vague-place-name.mjs`, `submission-review.mjs`, `promote-submission.mjs`, live `scenes`.
**Scenario**: data quality
**Outcome**: ✅ success
**What happened**: The Dark Knight's story trail showed stops called "Harvey Dent", "Lau" and "Bridge". The `places` table was clean; the junk was in `scenes.act_or_chapter`. `appearsAsName` used one character class for every quote mark, so `Appears as "Harvey Dent's Office"` ended at the apostrophe. 43 of 209 live scene labels were wrong (Bridget, Jenny, Juliet, Mark Darcy, Silva, "Buckingham Palace (king"…), and were rewritten from the guide line with the fixed parser (snapshot in `/mnt/project-files/glorymap-backfill/2026-11-03-junk-places/`). A guide label that is one common noun ("Bridge", "Street", "Funeral") now falls back to the real place name.

The same one-word check is now an ingest refusal (`vague_not_a_place`) and `bestName` skips it. Measured on the 55k-row queue before choosing one word only: a rule over every word of a name refused "Tower Bridge", "Park Lane" and "Victory Square". One word refuses 41 pending rows and no verified ones.

Claude Haiku also read all 2,908 places, looking for character names, titles and vague words ($0.83). It flagged 6, and none was junk. Two were false alarms: "Waiting for the Interurban" is a Seattle sculpture and "Newbridge Memo" a Welsh hall. The other four are real pins with vague names, so I renamed them rather than hid them: "Railway Station, Carnforth", "Cloisters, Temple, London", "The Lake, Central Park", "Humanities Wing, University of Toronto Scarborough". Nothing was hidden. The verdicts and the before-names are in the snapshot folder.
**Updated**: code + tests, 43 live scene rows.

## [2026-11-03] update | TMDB ids by title from the cloud, four pins moved, and Claude as a provider
**Object**: `works.tmdb_id/poster_path`, `places` (4 rows), `app/lib/model-client.mjs`, `app/api/enrich/stills/route.js`.
**Scenario**: data + tooling
**Outcome**: ✅ success
**What happened**: The cloud environment now holds `SUPABASE_SERVICE_ROLE_KEY`, `TMDB_API_READ_ACCESS_TOKEN` and `ANTHROPIC_API_KEY`, and allows Supabase, TMDB and Wikidata. The title-and-year TMDB search (PR #337's rules) re-ran from the cloud: 874 candidates. Before writing, the 68 whose year differed by one were dropped. A spot check showed most were other works with the same title (Birdman 2014 matched a 2015 Birdman, and the series Community matched a film). 806 were written, 778 of them with a poster. `tmdb_id` now covers 5,725 of 7,063 works. The snapshot and the held-back list are in `/mnt/project-files/glorymap-backfill/`. Four pins moved to Wikidata coordinates, with the old values in `pre_snap_*`: two NYPL Fifth Avenue rows, Ham House and Friedhof der Namenlosen.

Claude is now a third provider. A careful task (story trails) and still classification go to Claude when its key is set. A cheap task stays on OpenRouter, so the key never silently moves a catalogue job onto a paid model. The default model is `claude-opus-5-5`, set by `ANTHROPIC_MODEL`. A cheaper one is the owner's call after a measured run. `scripts/fill-story-trails.mjs` and the new `scripts/classify-stills.mjs` end with the run's cost in dollars.

Gotchas: Node's `fetch` in the cloud needs `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`. The `places.wikidata_id` column is unique, and another row already holds the NYPL Q-id, so a duplicate place exists there.
**Updated**: `.env.example`, `wiki/log.md`.

## [2026-11-03] decision | Visitors' shots on a place, and "recreate" any shot (#157)
**Object**: `place_shots` table + private `place-shots` bucket (migration `20261103100000`, **not applied**), `app/api/shots/route.js`, `app/lib/place-shots.mjs`, `app/lib/shot-moderation.mjs`, `app/components/VisitorShots.jsx`, the recreate dialog.
**Scenario**: imagery / community
**Outcome**: 🟡 built and tested offline + Playwright with mocked API; waiting on the owner's yes to apply the migration
**What happened**: Nikita asked (2026-11-03) that readers can add their own shots to a place, and recreate either the film frame or somebody else's shot. The card now has a "Visitors' shots" strip; each shot has "Recreate", and "Add your shot" opens the same dialog without a reference. Sharing needs sign-in.

Decisions worth keeping:
- A shot belongs to the **place** (`loc_wikidata_id`), not the film. A pin with no stable id has no shots.
- Upload goes browser → private bucket under `<uid>/`, then `POST /api/shots` records it under the reader's token (RLS) as `pending`. The browser re-encodes through a canvas, which strips EXIF/GPS. Approved shots are served through 1-hour signed URLs.
- No manual moderation (owner, 2026-10-13): Claude Haiku looks at the **image only**. approve → public, reject → row rejected and the file deleted, unsure/failed/over the limit → stays pending, visible to its author ("held back for a closer look"). Place and work names stay out of the prompt, because the browser supplies them and they could carry instructions.
- Spend guard: 200 checks per UTC day across all users (`SHOT_MODERATION_DAILY_LIMIT`), 20 shares per account per day.
- Not built: re-checking pending shots later, and a "delete my shot" button (the storage policy already allows it).
**Updated**: `wiki/log.md`, `.env.example`.

## [2026-11-03] decision | Then/now wipe on the place card (#57)
**Object**: `app/components/ThenNowWipe.jsx`, `app/lib/then-now-wipe.mjs`, place card in `SceneMapApp.jsx`.
**Scenario**: imagery
**Outcome**: ✅ success (tests + desktop/390 px Playwright, frame mocked)
**What happened**: when a card has both a matched film frame and a "place today" photo, the two are shown as one 16:9 wipe with a draggable divider instead of side by side. With only one image, or with either URL known broken, the old pair stays, because a wipe over half an error icon is worse than the pair that already says what is missing.

Decisions worth keeping:
- Keyboard and screen readers drive a native `<input type=range>` under the image (it takes no pointer events); the drag lives on the wrapper. `touch-action: pan-y` keeps vertical swipes scrolling the sheet.
- A touch never jumps the divider on touch-down, only on a sideways move: a scroll that starts on the image must not move it. A mouse click does jump.
- Both captions (frame source, Commons credit) stay under the wipe; attribution travels with the layout.
- No alignment step: there is no vision-verified camera alignment in the data to use. The wipe uses only frames that already passed the matcher, so it is honest but rare. Issue #57's comment still applies: matched frames with wide shots of the location are the bottleneck, not the UI.
**Updated**: `wiki/log.md`.

## [2026-11-03] decision | What the AI cannot decide goes to a person, with what is wrong with it
**Object**: `app/lib/suggestion-ai-review.mjs` (`readSource`, `problems`), `app/api/review/suggestions/ai/route.js`, `/review`, column `ai_problems`.
**Scenario**: feature
**Outcome**: ⚠️ ready, still not switched on
**What happened**: The owner: an unclear source still has to be dealt with; what the AI can't settle stays for manual moderation, and the checker should see what is wrong with each one. The model now returns `problems` (one sentence each) beside its verdict, and code adds what it can see itself: no source link, the work not in the graph, the source not opening, the source page not naming the place. The server now **opens the reader's source** (public http(s) hosts only, no IPs or internal names, redirects re-checked, 8 s, first 8k characters of text) and the model reads the page. An "unsure" row stays pending with `ai_problems`, and `/review` shows them on the card. A confident pass whose page does not name the place goes to a person instead of the map.
**Updated**: as listed, plus `test/suggestion-ai-review.test.mjs` and `app/globals.css`.

## [2026-10-18] update | TMDB ids for the catalogue, through Wikidata
**Object**: `works.tmdb_id`, `poster_path`, `backdrop_path` (production).
**Scenario**: data backfill (owner's go, 18.10)
**Outcome**: ✅ success
**What happened**: ran the fixed `/api/enrich/artwork` handler in-process over every work with a Wikidata id and no poster: 100 batches, 5,919 checked. 4,826 got a TMDB id and a poster, 587 are not on TMDB (stamped, so they are not asked again), and 9 hit a TMDB error and stay queued. Works with a TMDB id went from 565 to 4,919. Pilot first, on the 12 works of the live check: all 10 films right, both books correctly left alone. A random sample of 8 matched TMDB on title and year. A snapshot of the 5,460 rows as they were was taken before the run, for rollback. 2,135 films and series still have no id; most of them have no Wikidata id.

The 24 pin fixes from the audit were already in production when this ran, written at 14:39 UTC by someone else, exactly at the audited coordinates with `pre_snap_*` kept, so they were not written again.
**Updated**: production `works`.

## [2026-10-18] update | Every pin checked against Wikidata and Nominatim (read-only)
**Object**: `app/lib/pin-audit.mjs`, `scripts/audit-place-pins.mjs`, `data/pin-audit/`.
**Scenario**: data quality (live content check follow-up)
**Outcome**: ⚠️ audit done, 24 fixes waiting for a write
**What happened**: checked all 2,908 places. 1,846 of the 1,856 places with a Q-id stand within 150 m of their Wikidata P625. Of the 1,052 without one, 377 match Nominatim within 300 m. That leaves 24 clear fixes, both Shard rows among them (about 800 m, off the Tower of London), and 157 rows for a person.

Decisions worth keeping: the first unfiltered pass would have moved "Dorchester Hotel" onto a bus stop, "Caesar's Palace" onto a monorail station, "Alabama Hills" onto a trail and "The Old Mitre" 40 km to another pub. So a geocoder fix needs all of these: an exact name, no stand-in type, an area in the query, a move under 5 km, and a point or a building as the answer. A street is never moved onto one of its segments. Whitehall's pin, for one, sits on its north end and is right. Wikidata's `maxlag` answers 200 with no entities, and the first run read that as "no coordinate" for 1,589 places. The fixes are not written: the service key is not on the Mac and auto mode refuses a production-write script, so `docs/content-fixes-apply.md` is the spec for the owner's command.
**Updated**: `app/lib/pin-audit.mjs`, `scripts/audit-place-pins.mjs`, `test/pin-audit.test.mjs`, `docs/content-fixes-apply.md`, `data/pin-audit/{fixes,ambiguous}.csv`.

## [2026-10-18] incident | Live content check: 12 works, 7 cities, against the real services
**Object**: `/api/work`, `/api/trip/plan`, `/api/tour`, `/api/scenes`, `/api/film-image`, `/api/enrich/stills`, `/api/trail`, `/api/route`.
**Scenario**: QA against live TMDB, Wikidata, Wikipedia, OpenAI and Supabase. Writes were blocked at the fetch layer, and trail and stills ran dry with in-memory stores.
**Outcome**: ⚠️ four bugs fixed, data gaps listed
**What happened**: fixed four things. (1) A verified trip-plan stop named no film, because `map_points_in_view` returns no titles. So a library filter refused every graph place: in Rome, a Roman Holiday + To Rome with Love list got 3 unchecked rows instead of the Spanish Steps, the Trevi Fountain and Piazza del Popolo. The route now reads `work_place_links` for the places in view, and the library matches any film at a stop. (2) An unknown-precision pin (`none`) was refused as "an area — none precision". It now says the pin's precision is unknown. (3) `/api/work` cached a failed graph read as `public, max-age=3600`. (4) `/api/tour` on gpt-5-nano spent 3,000 of 3,000 tokens on reasoning and always returned 422 "truncated". Cheap-tier gpt-5 calls now send `reasoning_effort: "low"`.

Data gaps, not fixed here because they need DB writes: 9 of 12 works have no `tmdb_id` (no poster, no stills); duplicate graph places with an address suffix (Casa de Pilatos ×2, Plaza de España ×2, Villa del Balbianello ×2, Broadgate Tower ×2, Carlo IV ×2); The Shard pinned on the Tower of London; five London rows on the city centroid at Charing Cross; 113 verified London places graded `none`, so a plain London plan is all queue rows. `/api/film-image` matches only pairs Wikidata lists in P915, so graph-verified pairs (Roman Holiday at the Spanish Steps) never get a frame.
**Updated**: `app/api/{trip/plan,work}/route.js`, `app/lib/{trip-plan,model-client}.mjs`, tests.

## [2026-10-13] update | Sixteen cities checked against the live graph: unconfirmed pins and plaques on the wrong film
**Object**: `app/lib/map-points.mjs`, `app/lib/map-layer.mjs`, `app/lib/plaque-source.mjs`.
**Scenario**: content audit + bugfix
**Outcome**: ⚠️ partial — code fixed; the wrong links already in production are listed, not deleted
**What happened**: the cloud reaches no Supabase/Wikidata/TMDB, but the Supabase MCP reads production, so the map RPCs (`map_points_in_view`, `map_candidate_points_in_view`) were called directly for Edinburgh, Prague, Rome, Tokyo, Reykjavik, Dubrovnik, Marrakech, Sydney, Budapest, Wellington, Istanbul, Havana, Mumbai, Berlin, Oxford and Seville (≈12×9 km box, z14). Graph pins: Berlin 16, Prague 11, Rome 9, Oxford 9, Edinburgh 8, Seville 7; Dubrovnik, Wellington, Havana and Mumbai 0 (queue rows only).

Found:
1. `pointBadge` called every `none` place `exact`, so 860 unconfirmed places read "Filmed here" with a raw "none" under them. Eight different Vienna places (Votivkirche, Zollamtssteg…) share one coordinate in the Prater; Parliament Square and Trafalgar Square share one too. New `unconfirmed` badge, same rule as `isPinnable`.
2. `matchPlaque` ignored the plaque's years and verb, which `chooseWork` already used: The Wicked Lady 1983 on Gainsborough Studios 1924–1949 (#8600), The Saint 1997 film for Roger Moore's 1962–9 TV series (#2361), the film You Only Live Twice for Fleming writing the novel (#3288).
3. Not fixed: 643 pairs of places at an identical coordinate; 156 share a name head ("Casa de Pilatos" + "Casa de Pilatos, Plaza de Pilatos, Seville"), so one film shows two pins. Books: only 4 have narrative links.
**Updated**: as listed, plus tests.

## [2026-10-13] decision | A model pre-checks readers' suggestions; nobody reviews by hand for now
**Object**: `app/lib/suggestion-ai-review.mjs`, `app/api/review/suggestions/ai/route.js`, columns `ai_reviewed_at` / `ai_note` in `20261013000100_reader_suggestions_reviewed.sql`.
**Scenario**: feature
**Outcome**: ⚠️ ready, not switched on: no schedule calls the route, the migrations are not applied
**What happened**: The owner chose: no manual moderation and no mail about it; an AI checks first, a person maybe later. `/review` stays built and unused. `POST /api/review/suggestions/ai` (ENRICH_TOKEN, careful tier) takes the oldest unseen pending suggestions. Obvious junk (a link in the name, no letters, a character repeated) is rejected without a model. Otherwise the model sees the suggestion and up to five candidate works from `search_works`, and answers pass / reject / unsure with a confidence. Code decides what that may become: a pass needs confidence ≥ 0.85, a candidate work_id and the reader's source link, and enters `location_submissions` as **`pending`**, so the map shows it as an unchecked candidate. A model's judgement is a filter, not a check, so it never writes `verified` into the queue. A reject needs confidence ≥ 0.8 and gives the reader its reason. Anything else is stamped `ai_reviewed_at` and waits. A failed call stamps nothing, so the next run retries it.

Open choice for later: a suggestion without a source link can never pass, because the queue's `source_url` is NOT NULL and every fact must cite something.
**Updated**: as listed, plus `app/lib/suggestion-review.mjs` (`promoteSuggestion`, queue status as a parameter) and `test/suggestion-ai-review.test.mjs`.

## [2026-10-13] update | Readers' suggestions get a review page: /review
**Object**: `app/review/page.jsx`, `app/components/SuggestionReview.jsx`, `app/api/review/suggestions/route.js`, `app/lib/suggestion-review.mjs`, migrations `20261013000000_reader_is_a_source.sql` and `20261013000100_reader_suggestions_reviewed.sql`.
**Scenario**: feature
**Outcome**: ⚠️ code ready; both migrations (after 20261012000000) and `MODERATOR_EMAILS` still have to reach production
**What happened**: The review step the previous entry left open. A moderator is a signed-in account whose confirmed email is in `MODERATOR_EMAILS`; unset means the route answers 503, not that it opens. The route reads and writes under the service role, because RLS lets only the author see a suggestion. Verify needs a work from the graph (picked through `/api/search`) and a web page that backs the claim; it inserts a `location_submissions` row with the new source kind `reader`, status `verified`, and links the suggestion to it (`submission_id`, `reviewed_by`, `reviewed_at`). A place the queue already holds for that work is linked, not duplicated, because (work_id, place_key) is unique. Reject needs a reason, and the reader's Add list now shows it ("Not accepted · …") or "Checked · it is on the map". Only a still-pending row is updated, so two moderators cannot both decide one. Checked on Postgres 16 with stubbed `auth.uid()`: a reader still cannot set `reviewed_by` or update anything; a `reader` queue row without `source_record_id` is refused.
**Updated**: as listed, plus `app/components/AppSections.jsx`, `app/lib/submission-places.mjs` (label for the new kind), `.env.example`, `test/suggestion-review.test.mjs`.

## [2026-10-13] update | Mobile design review at 360–430 px
**Object**: `app/globals.css`, `app/components/AppSections.jsx`, `app/components/SceneMapApp.jsx`.
**Scenario**: design review (phone)
**Outcome**: ✅ success
**What happened**: drove every phone screen in Playwright at 360, 390 and 430 px and fixed what was broken. The film strip is one sideways row of equal 112 px cards with a two-line title. The "+" beside each place no longer hangs out of the panel (its 34 px column now grows to the 44 px touch size). The "Locations" header lost the border it borrowed from the sections. "My location" got back its background. Opening a place puts the panel away, and pulling the panel up hides the place card until it goes down again, so two bottom sheets never stack. The section bar's active pill sits inside the bar. Empty Routes and Collection offer "Find places on the map". Radios are gold.

Gotcha worth keeping: `.section-row` was two different things. The panel's header row (flex, space-between) and the sections' bordered list row (#22) shared the class, so the later rule boxed the "Locations" header. The list row is now `.section-list > .section-row`. Pick a new class name before reusing one in `globals.css`; it is 5k lines and one cascade.
**Updated**: `wiki/log.md`.

## [2026-10-13] update | The voice guide takes the tone of the work's genre
**Object**: `app/lib/voice-guide.mjs`, `app/api/genres/route.js`, `VoiceGuide.jsx`.
**Scenario**: feature (#68)
**Outcome**: ✅ success
**What happened**: five genre tones join the two narrators: Noir detective, Suspense, Epic storyteller, Light and playful, Tender. Each has its own voice and instructions for manner, emotion and pace. The narrator select now opens on "Match the work", which asks `/api/genres` for the work's TMDB genres and picks a tone. Any named narrator overrides it, and "Warm guide" switches the tones off.

Decisions worth keeping: **the order is the tactful part.** Crime and mystery come before comedy, and horror gets suspense rather than a scream. **Drama, documentary and history match nothing** and keep the warm guide, because a documentary narrated "epically" tells the story wrong. **Genres are not stored**: there is no column, and a tone must not need a migration. The route caches TMDB's answer for a week at the edge, and any failure is "no genre", never an error. Every genre tone says it is original and imitates no actor. The TMDB credential dance moved from `/api/artwork` to `app/lib/tmdb-request.mjs` so both routes share it.
**Updated**: `app/api/artwork/route.js`, `app/lib/tmdb-request.mjs`, `test/genre-voice.test.mjs`, `test/voice-guide.test.mjs`.

## [2026-10-13] update | The tour guide writes and speaks in 57 languages
**Object**: `app/lib/guide-language.mjs`, `/api/tour`, `/api/narration`, the "Tour by time and place" card.
**Scenario**: feature (#67)
**Outcome**: ✅ success
**What happened**: a "Guide language" select on the timed-tour card. It defaults to the browser's first language we support, and a choice is kept in localStorage. `/api/tour` takes `language` and tells the model to write the title, intro and stops in it. `/api/narration` takes `language` and adds "Speak in X" to the narrator's instructions. A non-English guide that fails is asked for once more in English before the scripted guide, and the card says so.

Decisions worth keeping: **place names, street names and titles stay as the data spells them**, because a translated street name is one nobody on the street will recognise. **English clips keep their old cache keys**, because the language joins the TTS key only when it is not English. **Only the tour's own story is spoken in the tour's language**: the spoiler-free line and place descriptions are our English data, so they are spoken in English.
**Updated**: `app/api/tour/route.js`, `app/api/narration/route.js`, `app/lib/{tour-schema,timed-tour,voice-guide,tts-cache}.mjs`, `app/components/{SceneMapApp,VoiceGuide}.jsx`, `app/globals.css`, tests.

## [2026-10-13] update | The walk opens in Google Maps and leaves as GPX
**Object**: `app/lib/route-export.mjs`, the route card.
**Scenario**: feature (#191, item 2)
**Outcome**: ✅ success
**What happened**: under the route card, once there are two stops: "Open in Google Maps" (walking directions, stops in route order as origin, waypoints, destination) and "GPX" (numbered waypoints plus the drawn track, for Komoot, OsmAnd, Organic Maps). Both read only what is already on screen, so they work on a restored offline walk too.

Gotcha worth keeping: **Google's directions URL takes at most 9 waypoints** (11 stops in all). Past that the link is not offered rather than silently dropping stops; GPX has no limit. The route itself is capped at 5 stops today, so this only matters if that cap moves.
**Updated**: `app/components/SceneMapApp.jsx`, `app/globals.css`, `test/route-export.test.mjs`.

## [2026-10-13] update | The story trail gets a timeline
**Object**: `app/lib/trail-scrubber.mjs`, the trail controls over the map.
**Scenario**: feature (#75)
**Outcome**: ✅ success
**What happened**: a slider under the trail's order switch runs through its stops in story order. Moving it (by drag, arrow keys or touch) centres the map on that scene's place, marks that stop, and the caption reads "3 of 4 · scene 3 · Westbourne Park Road" plus the graph's sentence for the place.

Decision worth keeping: **the slider cannot pass the reader's progress, and no code enforces it.** An unreached scene comes from `/api/scenes` with no place and no coordinates, so it never becomes a stop and never reaches the slider. A second check would only be something to keep in sync. Still open in #75: the scene's frame and audio moment, which need a verified frame (#107) and narration.
**Updated**: `app/components/SceneMapApp.jsx`, `app/globals.css`, `test/trail-scrubber.test.mjs`.

## [2026-10-13] update | A story trail can be shared as a link, and taken away as GeoJSON
**Object**: `app/lib/trail-share.mjs`, the trail controls over the map.
**Scenario**: feature (#77)
**Outcome**: ✅ success
**What happened**: two buttons under the trail's order switch. "Share trail" uses the phone's share sheet or copies the link. The link is the page's own address (it already names the work and the map) plus `trail=walk` when walking order is on, and a link opened with it starts in that order. "GeoJSON" downloads the stops in story order with the dashed story line, for Google My Maps, uMap or a GPS app.

Decision worth keeping: **the spoiler switch is never in the link.** The sender may be looking at the whole plot; the person who opens it starts spoiler-safe and decides. The file holds what the sender's screen holds. An OG preview image for a trail is still open in #77.
**Updated**: `app/components/SceneMapApp.jsx`, `app/globals.css`, `test/trail-share.test.mjs`.

## [2026-10-13] update | Sign in by email link, and a way in on phones
**Object**: `app/lib/email-sign-in.mjs`, the account panel, Profile.
**Scenario**: feature (#108)
**Outcome**: ✅ success
**What happened**: the account panel takes an email address under the Google and Facebook buttons and Supabase sends a sign-in link (`signInWithOtp`, redirect back to the page's origin). No OAuth client is needed for it. Profile has a neutral "Sign in" button that opens the same panel.

Gotcha worth keeping: on phones the header has no account button at all, so before this there was **no way to sign in on a phone**. Production needs the Email provider on in Supabase Auth (on by default) and the site origin in its redirect allow-list, which Google sign-in already relies on. Apple stays open in #108 (it needs a paid developer account).
**Updated**: `app/components/SceneMapApp.jsx`, `app/components/AppSections.jsx`, `app/globals.css`, `test/email-sign-in.test.mjs`.

## [2026-10-13] update | Goodreads joins the library, and books are matched only against books
**Object**: `app/lib/media-sources.mjs`, `app/lib/media-library.mjs`, `app/lib/library-match.mjs`, `app/lib/cloud-library.mjs`.
**Scenario**: feature (#92, connector slice)
**Outcome**: ✅ success
**What happened**: a third card in "My library" takes the Goodreads "Export Library" CSV, processed in the browser like the other two. Rows on the `to-read` shelf are skipped (the library is what you have read). The year is "Original Publication Year", not the edition. "My Rating" 0 means unrated and stays null. The series suffix Goodreads appends, "(Harry Potter, #1)", is dropped so the title meets the catalogue's.

Gotcha worth keeping: a library row now carries `kind: "book"` when it is a book, and every matcher (`matchOne`, `libraryEntryFor`, the merge key) keeps books and everything else apart. Without that, "Dune" the novel lit up "Dune" the film whenever one side had no year. Rows with no `kind` are films, which is every library saved before this. Trakt and Last.fm need API keys, Kinopoisk has no export, so they stay open in #92.
**Updated**: the files above, `app/components/SceneMapApp.jsx`, `app/globals.css`, `test/goodreads-import.test.mjs`.

## [2026-10-12] decision | "Add a place" goes to review for signed-in readers, hidden until checked
**Object**: `reader_place_suggestions` (migration `20261012000000_suggestions_from_signed_in_readers.sql`), `app/lib/suggestions.mjs`, the Add view.
**Scenario**: feature
**Outcome**: ✅ success; the migration was applied to production on 2026-10-13
**What happened**: The owner chose: sign-in required, nothing public until verified. A signed-in reader's suggestion is inserted from the browser under their own token into `reader_place_suggestions`, which is its own table on purpose: `location_submissions` is read by the map, the work card, the directory and title search with `status <> 'rejected'`, so a pending row there would be public within minutes. RLS: insert only as yourself and only `pending`; select only your own; no update/delete; anon has no grants. A trigger caps 20 per reader per 24 h. Without an account a suggestion stays on the device, and the Add view says to sign in. Checked against Postgres 16 with stubbed `auth.uid()`: cross-user insert, self-verify, anon read/write, update/delete all refused; the 21st row in a day is refused.

Still open: the review step (promote a verified row into `location_submissions` and set `submission_id`) runs under the service role and has no UI yet.
**Updated**: as listed, plus `app/components/AppSections.jsx` and `test/suggestions.test.mjs`.

## [2026-10-11] update | Claude Code can work on the repo from cloud sessions (Projects)
**Object**: `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/session-start.sh`.
**Scenario**: tooling
**Outcome**: ✅ success
**What happened**: `CLAUDE.md` imports `AGENTS.md` and adds commands, a code map and the cloud-session differences. A SessionStart hook (cloud only) runs `npm ci` and seeds `.env.local` from `.env.example`. Verified in a fresh container: hook from scratch, then `npm test` 1830/1830 and `npm run build` green.

Gotcha worth keeping: the default cloud network reaches only package registries. Supabase, Wikidata, Wikipedia, TMDB and OpenAI are refused by the proxy, so `/api/map/works` returns 502 there while the page itself serves 200. The fix is the environment's network allowlist, not code.
**Updated**: `CLAUDE.md`, `.claude/`.

## [2026-10-11] update | ShotSync: the film frame over the live camera
**Object**: `app/components/ShotSync.jsx`, `app/lib/shot-sync.mjs`, the Recreate dialog.
**Scenario**: feature
**Outcome**: ✅ success, checked with Chromium's fake camera; a real phone is still to try
**What happened**: #50. "Recreate this shot" opens on a live rear camera with the frame as a ghost (opacity slider, one finger drags, two pinch and twist, wheel zooms on desktop), then "Take photo" composes the picture on the device. Upload stays one tap away, and "Compare then / now" hands the clean shot to the old side-by-side view. The camera code is lazy-loaded and the camera stops when the dialog closes.

Worth keeping: the photo is drawn at the camera's own resolution for the part the screen showed (`snapshotLayout`), so what was lined up on screen is where it lands in the file. A frame from a host without CORS would taint the canvas; then the photo is saved without the ghost and the UI says so. `facingMode` is `ideal`, not `exact`, or laptops fail with OverconstrainedError.
**Updated**: as listed, plus `app/globals.css` and `test/shot-sync.test.mjs`.

## [2026-10-04] update | The map gets sections, visits, Glory — and "Add" stays on the device on purpose
**Object**: `app/components/AppSections.jsx`, `app/lib/place-marks.mjs`, `app/lib/suggestions.mjs`, the place card.
**Scenario**: feature
**Outcome**: ✅ success
**What happened**: #23, #19 and #22 closed. The place card has "Want to visit", "I'm here" and the distance from you. "I'm here" only counts within 150 m with a fix better than 120 m (the walk's own accuracy gate). The demo location never counts, except through the button labelled "I'm here · demo", whose visits stay marked demo. Glory (50 per place), level (every 150) and the "First place" achievement are **derived from the visits, never stored**, so a place cannot pay twice and the numbers cannot drift. A bottom bar on phones (a rail on desktop) opens Map / Routes / Add / Collection / Profile without resetting the city, the open place or the route.

Gotcha worth keeping: one place reaches the map under several ids (Somerset House is Q1344889 on one film's row and another id on the next). Marks are matched by key **and** by `isDuplicatePlace`, or a place visited for one film reads unvisited for the next.

**Open decision (owner's):** "Add a place" saves the suggestion on the device and says "review is not open yet". `location_submissions` is drawn on the public map as unchecked places, so a public write path into it is a spam/abuse decision, not a UI one. Wire it in `suggestions.mjs` / the `onSuggestions` handler once decided.
**Code changes**: #319, #320, #321.
**Updated**: `app/components/AppSections.jsx`, `app/lib/place-marks.mjs`, `app/lib/suggestions.mjs`, `app/components/SceneMapApp.jsx`, `app/globals.css`.

## [2026-10-04] update | Re-measured on seven screens: on phones the place list had been 0 px tall
**Object**: `app/globals.css` (#114).
**Scenario**: bugfix
**Outcome**: ⚠️ partial — the device-only checks remain
**What happened**: The open phone sheet is a flex column, and the two sections that scroll themselves (film strip, location list) had `min-height: auto` = 0, so flex squeezed them to 4 px and 0 px. The list of places was simply not on a phone screen. Fixed with `flex-shrink: 0` on the open sheet's children. Also: a side sheet between 640 and 860 px (map visible with the panel open went 5% → 44% landscape, 21% → 48% tablet), the walk column no longer swallows drags (`pointer-events`), and ≥44 px touch targets under `pointer: coarse` (22 → 0 at 393 px).

Rule worth keeping: measure with the audit (horizontal overflow, controls under 44 px, share of points where a touch lands on the map canvas), not by eye. Still open in #114: sheet swipe, soft keyboard, notch safe areas — they need a real phone.
**Code changes**: #318.
**Updated**: `app/globals.css`.

## [2026-10-03] update | Tech debt #81–#88 cleared, and one identity on every outbound request
**Object**: `app/lib/ai-route.mjs`, `app/lib/user-agent.mjs`, `app/lib/upstream-error.mjs`, `app/lib/timed-tour.mjs`, `app/lib/place-dedup.mjs`.
**Scenario**: refactor
**Outcome**: ✅ success
**What happened**: Six tech-debt issues and #84 closed, behaviour unchanged (each checked against the old code where it mattered). Decisions worth keeping:
- **User-Agent:** one version, two identities. The owner's e-mail goes **only** to the three Wikimedia clients that already sent it (Wikimedia 403s a placeholder contact). Overpass, OSRM, Nominatim, TMDB and OMDb get the site URL only. `test/user-agent.test.mjs` holds both rules.
- **Model routes** log `{name, status}` of a failure, never the provider's message (it can carry the prompt or account details).
- **`isDuplicatePlace`** (same entity, same name, or ≤ 50 m) is the one rule for "already on the map", used by discover and by the visit marks.
- **The `routeRequestId` race:** two places cleared the route by hand without bumping the id, so a stale route could land. Always go through `invalidateRoute()`.
**Code changes**: #310, #312–#317.
**Updated**: as listed.

## [2026-10-03] update | Place precision: what `none` really meant, and how a building or street confirms it
**Object**: `places.geocode_precision`, `app/lib/building-snap.mjs`, `app/lib/street-confirm.mjs`, `scripts/snap-places.mjs`.
**Scenario**: bugfix
**Outcome**: ⚠️ partial — ~820 places still unconfirmed, waiting on Overpass
**What happened**: 40 of the 164 places story trails stop at were `none`, i.e. never confirmed, **not** city centroids. Three causes:
1. Promotion called a point `point` only for `wikidata_id`, missing `geocode_source = 'wikidata'` + Q-id; migration `a_wikidata_coordinate_is_a_point` fixed 162 places.
2. Names carry their address after a comma, so the building never confirmed them; the head before the comma is compared now, plus `addr:housenumber`/`addr:street`, plus the one confirming building among neighbours.
3. A street has no footprint; a vague pin within 30 m of the OSM road of that name becomes `street` without moving (`places.osm_street_id`).

Gotchas: `namesMatch` lets any one extra word through, so "London" confirmed "Momento London" (rolled back from `pre_snap_*`). A vague place now needs an exact name, or one extra word that is "the" or a kind of building. Overpass `out geom tags` drops a relation's members, so relation buildings (Senate House) need `out geom`.

Result: walkable London trail stops 80 → 97. To continue: `node --env-file=.env.local scripts/snap-places.mjs --limit 1000`, best at a quiet hour (two hours handled only 66 places).
**Code changes**: #308, #309.
**Updated**: as listed, plus two migrations under `supabase/migrations/20261003*`.

## [2026-10-03] update | Story trails: plot order, walking order, city chapters
**Object**: `app/api/trail/route.js`, `app/lib/plot-order.mjs`, `app/lib/trail-order.mjs`, `app/lib/trail-chapters.mjs`.
**Scenario**: feature
**Outcome**: ✅ success
**What happened**: The order of scenes no longer comes from a model's memory, which was measured to give three orders in three runs. The model copies a verbatim quote from the Wikipedia plot, and the code orders scenes by where that quote sits. There are 3 passes, a union of the results, one stop per spot (40 m), and links are written by `place_scene_on_link`. `scripts/fill-story-trails.mjs` filled 40 London films. A switch between story and walking order follows (shortest path, routed per walkable run; legs over 3 km are rides). City chapters (stops chained within 50 km) mean no line runs between cities, and the walk happens one city at a time. #73, #74 and #97 are closed.

Measured, worth remembering: 10 of 12 London trails with 3+ walkable stops have a leg over 3 km. A London story trail is a day out with rides, and the UI says so.
The redo deleted 6 old unsourced "is set at" links (Skyfall ×5, Harry Potter ×1). They could be restored with a P840 source.
**Code changes**: #304–#307, #311.
**Updated**: as listed.

## [2026-09-22] update | 52 plaques read by hand: 26 were never filming locations

**Object**: `work_place_links` (migration `20260922030000_a_plaque_says_what_kind_of_place_it_is.sql`, applied to production)
**Scenario**: bugfix · **Outcome**: ✅ 26 corrected; ⚠️ 5 wrong-work links left for the owner
**What happened**: After the cards began quoting the plaques, the kind beneath each quote was
still `filming_location` for all 52 — the kind that decides the card's block and whether a route
may stop there. Each inscription was read and decided by link id: 21 really are filming places,
14 are where the work was written or its maker lived (`author_place`), 3 an actor or crew member
(`artist_place`), 2 events of the story (`narrative_location`), 4 where an idea came from
(`inspiration_for`), 1 a house built to copy Tara (`replica`), 2 Gainsborough Studios
(`studio_of`). Checked on live cards: Crime and Punishment and Tolkien's three plaques now sit
under "Through the people who made it". Five links attach a plaque to a different work of the
same title — the matcher ignores the year — and are recorded in the handoff for deletion.
**Code changes**: the migration, applied through the Supabase MCP under its name.
**Updated**: wiki/handoff.md, wiki/log.md.

## [2026-09-22] incident | The enrichment spent most of each day reading Wikipedia for nothing

**Object**: `app/lib/model-client.mjs`, `scripts/enrich-from-wikipedia.mjs`, `scripts/enrich-loop.sh`
**Scenario**: incident · **Outcome**: ✅ fixed; the ceiling itself is a cost decision
**What happened**: The free model's daily allowance ran out on the morning of 21.09 and every
call after that got `429 … free-models-per-day-high-balance`. The script treated it like a
momentarily busy endpoint: it left the work unstamped and went on to the next one, so for
most of every day it fetched Wikipedia articles and threw them away — 15,386 refusals against
983 extractions by 22.09. The run still converged (3,661 works left of 5,216; 3,716 Wikipedia
rows, from 1,172), because most works need no model. Now `dailyQuotaSpent` tells the daily
refusal from a busy one; the script finishes the current work, stops, and exits 75; the
supervisor waits for 00:05 UTC, or an hour if a run after that is refused again. Checked in
isolation with a stand-in that exits 75. The same check found the machine had rebooted and
the LaunchAgent had brought the run back on its own. The "~60 hours" in the handoff was
wrong and is replaced by what the quota allows.
**Code changes**: this PR.
**Updated**: wiki/handoff.md (pace), wiki/log.md.

## [2026-09-22] update | A fact says what its source said — and stops claiming novels were filmed

**Object**: `app/lib/promote-submission.mjs`, `scripts/promote-verified.mjs`, `promote_place` (migration `20260922020000_a_fact_says_what_its_source_said.sql`, applied to production), `scripts/backfill-link-statements.mjs`
**Scenario**: bugfix · **Outcome**: ✅ success, checked on live cards
**What happened**: `work_place_links.statement` is the sentence a card prints verbatim; all
4,688 links had none, so cards fell back to a template from the relation kind, and every
promoted row is a `filming_location`. Production said "Crime and Punishment was filmed at 14
ulitsa Kaznacheiskaia" and "Finnegans Wake was filmed at 6 Alexandra Terrace" — the plaques
there say the novels were written. Promotion now carries the source's own sentence where we
may print it: plaques and Wikipedia only, since the fan sites are facts-not-prose by the
owner's MovieMaps ruling. The dry run caught two of our own artefacts before anything was
written: a wikitext bullet ("* Hankley en Surrey, Angleterre", 10 of 2,576 Wikipedia rows) and
apostrophes doubled by the plaque ingest's SQL escaping (3 of 53) — the first is refused, the
second restored. 57 links backfilled; the live cards for Crime and Punishment, Finnegans Wake,
Brief Encounter and Skyfall now quote their sources. The plaques' relation kind is still
`filming_location`; recorded in the handoff as the next step.
**Code changes**: this PR; the promotion function applied through the Supabase MCP under the migration's name.
**Updated**: wiki/handoff.md (built-and-not-wired), wiki/log.md.

## [2026-09-21] rule-change | A Q-id our own geocoder chose no longer counts as a second source

**Object**: `app/lib/submission-review.mjs`, `scripts/review-submissions.mjs`, `scripts/promote-verified.mjs`
**Scenario**: rule-change · **Outcome**: ✅ success
**What happened**: Per the owner, 2026-09-21: the review stops counting `wikidata_entity` when
a row's `wikidata_id` equals its own `geocode_source_id`. The resolver asks what sits at a row's
coordinate under its name; for a row our geocoder placed, that coordinate came from the same
entity, so the answer is an echo, not evidence. 530 rows in the queue carried one (472
Wikipedia, 57 MovieMaps, 1 Fandom). Replayed: 473 pending rows that the next `--write` would
have verified now stay pending, Clifton Village among them; 12 verified keep it on a real
second signal. 41 places already promoted on the echo alone are left as they are — `--write`
never demotes, they are almost all right, and taking them down is recorded in the handoff as
the owner's call. Both scripts now read the geocode columns, without which a missing column
would read as "not an echo".
**Code changes**: 7b33052 (#293).
**Updated**: wiki/handoff.md (owner decisions).

## [2026-09-21] update | Six changes of the day that reached `main` without a line here

**Object**: the enrichment agent, the geocoder, the directory, the inverted search, the live title search
**Scenario**: feature · bugfix · **Outcome**: ✅ success, each verified on a preview or production
**What happened**: Written after the fact so the chronicle has no gap; each PR carries the
measurements.
- **The enrichment survives the machine** — 94a9958 (#269) a single-instance lock and a
  LaunchAgent, 2c072f9 (#270) its keys copied out of a scratch worktree to `~/.glorymap.env`,
  4c15522 (#271) a supervisor a signal can stop (bash defers traps until the foreground command
  ends). launchd was seen respawning it after a kill.
- **`geocode_cache` can be written** — f0373d9 (#277) `geocode-submissions --write`. Probes then
  showed the bulk pass is not the lever it looked like: 1.5–5% of pointless rows place, because
  what is left is what no gazetteer holds. The full pass was not run.
- **One venue per city line** — ae54428 (#281). 113 of 2,701 lines showed a venue twice; after,
  1. `samePlaceWritten`, not `place-dedup` as the handoff had said, and "and N more" subtracts
  every spelling.
- **A coordinate is not a place** — 600417a (#284). The inverted search refuses pages whose
  description's head noun names an event or company; 2 refusals in 317 live candidates.
- **One-word titles are searched as titles** — d819c34 (#287). Only as `''Title''`: Up 10 → 0,
  Jaws 0 → Martha's Vineyard; and a failed fan-out no longer empties the search.
- **Psycho is found** — d8a84a6 (#288). A typed Wikidata search as the last resort, after our
  own records, exact title only; Heat still answered by our records.

## [2026-09-21] update | Clifton is refused by distance — and two things broken on the way, one of them mine

**Object**: `app/lib/geocode-wikidata.mjs`, `app/lib/geocode-client.mjs`
**Scenario**: bugfix · **Outcome**: ✅ fixed for new geocoding; three wrong rows remain in the queue

**The fix.** "Clifton Village", hint "Bristol, England", resolved to Clifton in Nottingham
because the chain and the hint agree on England. The stricter name rule refused 127 correct
rows, because a chain can be silent about a town as well as name a different one. Measured
over 925 placed Wikipedia rows, 48 have a chain silent about their hint's town, and the right
pins among them sit within 80 km of it; the wrong ones at 188 (Clifton), 309 (Saint
Francisville, placed in Illinois for "Louisiana") and 704 km (Milton Academy, placed in
Wisconsin for "Cambridge, Massachusetts"). The geocoder now looks the town up — only for
those winners, only point-like towns that AGREE with the rest of the hint — and refuses past
150 km. Replayed with the real functions: 5 refusals, 3 of them real errors, 1 a source that
contradicts itself, 1 a right pin under a wrong hint. The first version refused Leavesden
too: a far Windsor with a one-line chain testified for a hint that was itself wrong, which is
why a town must now agree rather than merely not contradict. A second slip was caught by the
tests, not the data: `haversineKm` takes `[lat, lng]` pairs, objects gave NaN, and `NaN > 150`
is false — a check that could never have refused anything.

**Found on the way: 472 circular Q-ids** — written by this session's resolver run the same
morning. Recorded under the owner's open decisions in the handoff, with the two ways out.

**Found on the way, and caused here: the main checkout lost its packages.** Checking #288 by
running the route locally, this session put a `node_modules` symlink into its worktree;
`.gitignore` said `node_modules/`, which matches directories only, so `git add -A` committed
it; fast-forwarding the main checkout replaced its real (ignored) `node_modules` with the
link, which there points at itself. Another session fixed the repository in #289. The main
checkout's packages were restored with `npm ci --offline` from the lockfile and the local
cache, before the enrichment agent — which runs from the main checkout and holds its modules
only in memory until its current attempt ends — needed them again.

## [2026-09-21] update | The juror scenario, re-run: 23 of 24, and the one that failed was one we had fixed

**Object**: `app/api/search/route.js`, `app/lib/work-search.mjs`, `app/components/SearchBox.jsx`
**Scenario**: bugfix · **Outcome**: ✅ fixed and verified on a preview deployment, then on production

The graph grew from 70 places to 2,908 today and three sessions shipped into the same
surfaces, so the owner's acceptance test was run again rather than assumed: 24 famous titles
through `/api/search`, the box a juror types into.

**23 of 24 put the right film first**, median 402 ms. Eight carry no verified place yet and
all eight open onto cards with labelled candidates. **Spirited Away failed**, and it is one of
the three titles the August fix was made on. It is not in our catalogue; the box offered The
Sacred Spirit, Spirit Glitch, Cast Away, Far and Away, Breaking Away, Since You Went Away and
Suspiria. The live lookup on submit still finds it and still puts it in Japan — checked in the
browser — but the dropdown never said the film was missing, because its note to that effect was
written for zero rows and `search_works` never returns zero: it returns its nearest spellings.

`match` already knew. It is set only when what was typed is the visible start of a word in a
title, after the index's own accent folding, so "amelie" holds Amélie and "skyfal" holds
Skyfall. No row with a match means nothing we hold is called that. The route now returns that as
`held`; the box says it first and gives a button, since "press Enter" is no instruction on a
phone and there was no mouse path to the live lookup at all.

Verified on the PR's preview deployment by driving the page: the note appears for Spirited Away
above the look-alikes, the button fires `/api/locations?q=Spirited+Away`, the list closes and
the card reads "Spirited Away is set in Japan"; for Skyfall, "amelie" and "matrix" the note does
not appear and the right film is first. Then on production: `held` false for Spirited Away over
seven rows, true for Skyfall.

**The August list of 24 was never recorded**, so this run could not repeat it exactly. This is
the list, and it should be the fixed one from here on — the number after each is the verified
place count the dropdown showed on 21.09:

| | | |
|---|---|---|
| Parasite 0 | Spirited Away — *not held* | Skyfall 39 |
| The Godfather 15 | Titanic 0 | Harry Potter and the Philosopher's Stone 25 |
| The Lord of the Rings: The Fellowship of the Ring 2 | Star Wars 5 *(Episode II first)* | Inception 8 |
| The Dark Knight 27 | Pulp Fiction 0 | Forrest Gump 2 |
| The Shawshank Redemption 0 | Amélie 1 | La La Land 3 |
| Casablanca 0 | Jurassic Park 0 | The Matrix 1 |
| Notting Hill 4 | Mamma Mia! 0 | Game of Thrones 27 |
| Breaking Bad 1 | Roman Holiday 2 | Back to the Future 9 |

"Star Wars" puts Episode II first, which is a film called Star Wars but probably not the one a
juror means; it is recorded here rather than fixed, because which Star Wars is "the" Star Wars
is a ranking question and not a bug.

## [2026-09-21] ingest | The enrichment was resumable and nothing was resuming it

**Object**: `scripts/enrich-loop.sh` (new), `wiki/handoff.md`
**Scenario**: ingest · **Outcome**: ✅ the 5,216-work Wikipedia enrichment is running again,
under a supervisor, from the env file that can actually write
**Code changes**: this commit

The run started on 16.09 was gone with the machine that rebooted under it, and the handoff
said so. Restarting it found two things the handoff had wrong, both of the kind that cost an
afternoon rather than a minute.

**The env file named in the restart command cannot run the script.** `--env-file=.env.local`
points at the main clone's July team file: two public Supabase values, `OPENAI_API_KEY`,
`TMDB_API_KEY`. The run died in two seconds on *"Missing: SUPABASE_SERVICE_ROLE_KEY"* — and
that was the lucky half. The unlucky half is that `OPENAI_API_KEY` is enough for
`model-client` to choose OpenAI `gpt-5-nano`, so had the service key been there too, the
catalogue would have carried on being extracted by a different model than the 264 works
before it, and nothing anywhere would have said so. The file that works — service key,
`OPENROUTER_API_KEY`, `MODEL_REQUESTS_PER_MINUTE=18` — lives in the
`glorymap-modules-integration-2296ab` worktree. Its `ref` claim was decoded and checked
against `quvxxqxowathrcyshhwj` before use, because a second Supabase project on this account
would have accepted the writes silently.

**Then Wikidata answered the first request with a ~500-second replica lag.** Five maxlag
retries are 30+60+90+120+150s, the lag grew through all of them (489 → 508 → 529), and the
sixth throws — on the entity batch that happens before any work is read, so the run would
have ended having done nothing. That is the third distinct way this job has died with work
left (reboot, laptop asleep, lagged replica) and the first two are already in the handoff.
Each one is survived by running the script again, which is why `scripts/enrich-loop.sh` now
does: retry every two minutes, stop only on the script's own `Nothing to enrich.`, choose
the env file by which one holds a `service_role` key for this project, and give up after ten
runs that die inside ninety seconds — because that shape is configuration, not weather, and
a loop would only hide it.

Live at the restart, and quoted with its time because the queue is a snapshot: **5,216
works unstamped** (20.09, 23:00 UTC), unchanged from the handoff's count, so nothing was
lost and nothing was redone. Sixteen minutes later, with the fix in: **5,212**, and the log
reading `Revenge → editions: en, fr, de → "Production" → 2186 chars`. The run is reading and
the stamp is landing.

**The incident had a second face and there it was real.** `/api/cities/suggest` is SPARQL
against the same query service, so while the ingest was being refused over a lag it does not
care about, the city half of the search box was genuinely degraded — the deploy's own smoke
step printed `{"query":"lond","suggestions":[],"unavailable":true}` after 6.3s (23:14 UTC),
and a minute later the endpoint answered London `Q84` with coordinates on a cache MISS.
Nothing to fix: that is the fallback working. Worth knowing so the next session does not
read `unavailable: true` in a smoke log as a broken route.

## [2026-09-12] ingest | Fandom had produced no pins at all, and two halves of it were not talking

**Object**: `scripts/ingest-fandom.mjs`, `scripts/geocode-submissions.mjs`,
`app/lib/place-name-head.mjs`
**Scenario**: ingest · **Outcome**: ✅ Fandom goes from 0 placed rows to 11; the ingest reads
the pages Wikidata names; four wikis instead of two
**Code changes**: this commit

Asked what was next for Fandom, the measurement answered something nobody had asked:
**every row it had ever produced was invisible.** 158 rows sat `pending` with no coordinate
and 146 had never been through a geocoder at all. The ingest sets `lat: null` on purpose —
*"a point invented during an import is a guess buried where nobody looks"* — and that is
right, but the other half, a pass that asks a gazetteer, had never been run for this source.

**All 242 wikis were probed.** Four yield rows — lotr 22, jamesbond 18, gameofthrones 8,
ghostbusters 6 — and 230 give nothing. The number that explains it: **150 of the 234
reachable wikis hold exactly one of our works.** They are wikis of single franchises,
single series, even single distributors. `memory-alpha` and `jedipedia` refuse themselves on
licence.

**Adding ghostbusters then yielded zero, and that exposed the real gap.** Discovery asks
Wikidata for the exact page of each work (P6262); the ingest asked the wiki's search engine
for "filming location" and took what came back. Six rows to one pass and none to the other,
on the same day, from the same wiki.

Fixed — and the fix immediately exposed its own second half: the pages arrived and all four
were dropped as *matching no work*. **The ingest was throwing away knowledge it already
held**, re-deriving the work from the page title when the mapping had just told it. That is
not only recall: "Ghostbusters (2016 Movie)" now attaches to the right film through its IMDb
id, where a title match could have handed it to the 1984 one.

**The work's own placed rows are an area the row never had to name.** Fandom's failure was
`no_area_to_check_against` (58) and `area_unknown` (14) — intrinsic, because a Fandom table
names the country the SCENE is set in, not where the camera was, and the ingest is right not
to hand that to a geocoder. But those rows belong to 15 works and **all 15 already hold
placed rows**, 217 points between them. Somerset House for Dr. No is checked against the
twenty other London points that film already has.

Allowed where `area_hint` is not: `near` must come from the request rather than from a
model, and this comes from the catalogue. It is a sanity check, not a precision tool — a
film shoots across continents, so a sibling says "somewhere this film was" and nothing
narrower.

One more gate had to move: `no_area_to_check_against` is returned by `splitPlacePhrase` and
ended the row **before** the anchor could be reached. Those 58 were exactly the rows the
anchor was built for.

| | before | after |
|---|---|---|
| accepted | 1 of 158 (0.6%) | **12 of 237 (5.1%)** |
| `no_area_to_check_against` | 58 | **0** |
| `area_unknown` | 14 | **0** |
| by sibling anchor | — | **10** |

What remains is `head_unknown` at 193, and it is the source's own shape: Fandom names things
like "Gary Rowe's house" and "CMGN Hamburg Printing Factory", which no gazetteer holds.

---

## [2026-09-12] fix | A finished wiki is written before the next one is touched

**Object**: `scripts/ingest-fandom.mjs`
**Scenario**: fix · **Outcome**: ✅ rows land as the pass runs; a failure costs one wiki, not
the run
**Code changes**: this commit

The ingest pushed every row into one array and upserted after the last wiki. On seven wikis
that was merely invisible — nothing reached the queue until the whole pass finished, so
there was no way to watch it work, and "show me what landed" could only be answered
afterwards. On seventy it would be worse: a failure on the last wiki discards the hours and
the model calls spent on the first sixty-nine, and **a model call is the one thing here that
cannot be repeated for free**.

**A size threshold alone is not the fix, and the first attempt proved it.** Flushing at 200
rows changed nothing on a run yielding sixty-eight: the buffer never reached the threshold
and every row still rode to the end. The unit that matters is not "enough rows" but **work
already done**, and a wiki is the smallest boundary worth paying a write for. Both now
apply — the threshold keeps batches large where volume is high, the wiki boundary bounds
what a failure can cost.

The duplicate collapse moved with it. `place_key` is generated as `lower(btrim(place_name))`
and the unique index is `(work_id, place_key)`, so a batch holding the same pair twice
fails — that collapse is now **per batch**, which is where the constraint actually bites.
Across batches the upsert's own conflict clause handles it.

**A failed batch no longer throws away the wikis behind it — and no longer passes for
success either.** It is counted, printed with `!!`, named in the final line as
`INCOMPLETE: N batch(es) failed`, and sets a non-zero exit code. A run that loses rows and
reports success is the failure this file has met three times now.

`enrich-from-wikipedia` needed nothing: its write already sits inside the per-work loop.

---

## [2026-09-12] ingest | 28 works could be enriched from Wikipedia; now 5,480 can

**Object**: `app/lib/wikidata-sparql.mjs` (new), `scripts/backfill-wikidata-ids.mjs` (new),
`scripts/discover-fandom.mjs`
**Scenario**: ingest · **Outcome**: ✅ 5,452 works given a Wikidata id — film coverage 0.2% →
75.8%
**Code changes**: this commit

**This was the constraint the whole Wikipedia side had been living under, and it was not a
parser.** `enrich-from-wikipedia.mjs` selects on `wikidata_id is not null`. The table held
7,063 works, 6,044 of them carrying an IMDb id — and **28** carrying a Wikidata id. Nine
books and sixteen films were the entire universe that pipeline could ever see. Every
improvement made to it this week applied to twenty-eight rows.

The id is not looked up by title. It is joined on the IMDb id already in the row, through
Wikidata's **P345** — the same property `fandom-discovery` uses. Measured on a sample of 400
before running: **393 matched (98.3%)**, 391 of them to a single item.

| kind | works | with a Wikidata id | |
|---|---|---|---|
| film | 6,403 | **4,855** | 0.2% → 75.8% |
| series | 651 | **616** | → 94.6% |
| book | 9 | 9 | 100% |

**Nothing was guessed.** An IMDb id matching more than one Wikidata item is skipped and
counted: The X-Files, Torchwood, Most Haunted, Gunsmoke — ids naming both a series and
something beside it. Taking the first would write a plausible id about a different thing and
nothing downstream could ever tell. A work already carrying an id is never overwritten, and
the update is a per-row statement rather than an upsert, which would carry every other
column along and let a null overwrite real data.

**A test found a bug in the retry I had just written.** The client threw on a 4xx to skip
the retries, and its own `catch` two lines below caught that throw and retried anyway — the
early exit swallowed by the handler it was escaping. Nothing looked wrong from outside; a
malformed query was merely reported three times slower. A flag replaces the throw.

The paced, retrying client now lives in one place. `discover-fandom` carried a copy with the
same swallowed-throw bug and now imports the shared one.

---

## [2026-09-12] incident | Wikipedia enrichment wrote nothing for five weeks, and said so every time

**Object**: `scripts/enrich-from-wikipedia.mjs`, `app/lib/wikipedia-source.mjs`,
`app/lib/wikipedia-extract.mjs`
**Scenario**: incident · **Outcome**: ✅ the pipeline writes again; first `author_place`
rows in the queue; one wrong coordinate withdrawn
**Code changes**: this commit

Running the enrichment over the catalogue's nine books turned up four separate things, and
only the last is about books.

**1. The pipeline had been dead since 04.08.** `provenance_is_required` dropped the default
on `location_submissions.source_license` and left the column NOT NULL. This script never set
it. Every work since has failed with *"null value in column source_license"* — logged per
work, the run continuing past it, the exit code zero. **The last row this source stored is
dated 03.08**, the day before the migration. Five weeks, and nothing looked broken.

The licence now comes off the same credit as the permalink, because it belongs to the
EDITION the sentence was copied from — a French quote under the English article's licence is
the same error as under its permalink, which the code already guarded. `source_url` is
likewise NOT NULL and was being sent as `?? null`; a row with no attribution is now skipped
**and counted out loud**, because dropping it silently is the quieter version of this bug.

**2. A book is not made on a set.** `chooseSection` looked for "Production" and "Filming",
so every book resolved to *no production section* — nine works unreachable. Their articles
say "Background", "Background and composition", "Concept and creation", "Genèse et
rédaction", "Entstehung". A second rank table per edition, chosen by the work's kind.

**3. The multi-language pass earned itself, measurably.** Six of nine books yielded a
section and **three only through a non-English edition**: Oliver Twist and Mrs Dalloway have
nothing about their writing in English and do in French; The Lord of the Rings' French
section is longer than its English one; Paddington has no English article at all.

**4. My own gate was one word short — for the third time.** The model found Bognor
correctly, role `author`, quoting *"Joyce completed another four short sketches in July and
August 1923, while holidaying in Bognor."* `sentenceSupportsRole` threw it away: the list
held `sketched` and not `sketches`, and no `completed` at all.

Three misses of the same shape now — `production was based`, the curly apostrophe, this.
**The lesson is the shape, not the words added.** Making a work is described with an
ordinary, wide vocabulary, so the list must err long: a dropped true claim costs a place, an
over-wide one costs a reviewer a rejection, and every row is reviewed anyway.

**What landed: two rows, both `author_place`, the first in the queue.** Bognor and Paris,
from Finnegans Wake.

**And one of them was pinned in the wrong country.** Bognor was geocoded to
**44.67, −80.83 — Bognor, Ontario**, while `area_hint` said England. The hint exists for
exactly this: its own comment says *"Cambridge is unresolvable, Cambridge, England is not"*.
It is collected and never passed. The same shape as the dead `preferred` language argument:
a disambiguator designed, built and never wired.

It is not a one-line fix, and the rule it runs into is a good one — `createGeocoder`'s `near`
is documented as *"the only thing allowed to break a homonym tie, and it comes from the
request rather than from a model"*, and `area_hint` is model-written. So the hint must not
SELECT a candidate. It could honestly **refuse** one: a candidate whose country contradicts
the hint is a coordinate we should decline rather than store. That needs the country in the
gazetteer query, which it does not currently return.

Not done here. The wrong coordinate was withdrawn from the live row by hand, the name kept,
the reason recorded — which is what the schema intends for a place we cannot locate.

---

## [2026-09-12] fix | The edition in the work's own language was never read

**Object**: `app/lib/wikipedia-source.mjs`
**Scenario**: fix · **Outcome**: ✅ Lost in Translation now reads the Japanese article;
before, it could not have
**Code changes**: this commit

Owner's rule: when reading Wikipedia, read several languages — the editions carry different
content. The multi-language pass already existed. What did not work was choosing WHICH.

`languagesForWork(entity, { preferred })` has taken that argument since it was written, and
the comment above it explains why the work's own edition goes second — English first as the
best-covered, then the language the work is actually in. **The caller never passed it.** The
parameter was dead, and after English the order was simply whatever `SUPPORTED_LANGUAGES`
happened to list: en, fr, de, ru, es, it, ja, pl.

With a cap of three editions per work, that means **`ja` and `pl` were never reached at
all** — and Lost in Translation, a film set and shot entirely in Tokyo, was read in French
and German while its Japanese article went untouched.

Wikidata answers it directly. **P364 is the original language of the work**, verified
against the live API: Der Untergang carries Q188, Q7737, Q9067 — German, Russian, Hungarian —
so a work can have several, and they are read in the order the work states them, not in the
order our list happens to. P495 (country of origin) is the fallback for works with no P364.

Two things deliberately refused. A multilingual country implies nothing: Switzerland and
Belgium are absent from the country map rather than guessed at, and both are real cases in a
film catalogue. And a work with no usable signal is an ordinary answer — English leads
anyway.

**The bug that hid this one.** `buildEntitiesUrl` asked Wikidata for `props=sitelinks/urls`
and nothing else, so even a caller that passed `preferred` would have had no claims to
compute it from. Dead parameter, absent data: each made the other invisible.

Measured after, on four works from the queue: Lost in Translation → **en, ja, fr**;
Harry Potter, You Only Live Twice, The Wicker Man → en, fr, de, which is correct for all
three.

---

## [2026-09-12] incident | The prose pass ran, and three of its four failures were ours

**Object**: `app/lib/model-client.mjs`, `app/lib/wikipedia-extract.mjs`,
`app/lib/fandom-source.mjs`, `scripts/ingest-fandom.mjs`
**Scenario**: incident · **Outcome**: ✅ 49 rows including the first from prose; three gates
added or repaired, each from an observed failure
**Code changes**: this commit

The key arrived and the prose pass ran for the first time. It failed four times before it
worked, and only one of those was the model's fault.

**1. The default model 404s.** `google/gemma-4-26b-a4b-it:free` answers *"No endpoints found
that can handle the requested parameters"* — it still advertises `response_format` but no
longer `structured_outputs`, and a schema request needs the latter. Nothing here changed;
OpenRouter's catalogue did. Re-measured against the REAL extraction schema,
`liquid/lfm-2.5-2.6b:free` read 4 of 4 places and told filming from authorship, where
`nvidia/nemotron-3-super-120b-a12b:free` and `dots-studio/dots-3-note-preview:free` each
managed 2 and missed every author place. A 2.6B model beating a 120B one is the argument for
testing the real schema rather than a toy one.

**2. One apostrophe was losing true places.** The café Rowling wrote in was discarded as
`quote_not_in_source` because the model typed `Nicolson's` where the page has `Nicolson’s`.
The gate already folds whitespace on the reasoning that a newline becoming a space is not
paraphrase; curly punctuation is the same. Every WORD must still match.

**3. We paid to read an in-universe list.** On `dcextendeduniverse/Suicide Squad` the chosen
section is `==Locations==` — the world of the film, *"Earth → Africa (map) → Asia
(flashbacks)"*. The model honestly returned twenty places quoting *"Iceland (file,
post-credit scene)"* and every one was refused downstream. **The refusal worked; the spend
did not.** The list parser already refuses a bare "Locations"; the prose path now refuses it
too, before the call rather than after.

**4. The role gate is weaker than it looked, and this is the one to remember.**
`harrypotter/Half-Blood Prince` has a Filming section largely about locations **never
used** — *"filming may move from the UK"*, *"reported filming will take place in New
Zealand"*, *"particularly keen on Ireland"*. The model returned New Zealand and Ireland as
filming locations, and `sentenceSupportsRole` **passed them**, because each sentence does
contain the word "filming".

That is the limit of that gate, and naming it mattered more than patching it: the giveaway
is not the vocabulary of production but the vocabulary of **intention** — a modal, a future
tense, a report of somebody's plan. `sentenceClaimsIntentNotFact` drops those, and on the
live page it removed four claims and kept one. It cannot be complete and is not meant to be;
what remains is why every row still lands `pending` with `lat: null`.

**Result: 49 rows across jamesbond and harrypotter**, including the first ever produced from
prose. The queue is a review queue, not a publication.

---

## [2026-09-12] decision | A work is not only a film, and a place is not only where a camera stood

**Object**: `app/lib/wikipedia-extract.mjs`, `app/lib/fandom-source.mjs`,
`scripts/enrich-from-wikipedia.mjs`, `scripts/ingest-fandom.mjs`,
`supabase/migrations/20260912000000_submission_relation_kind.sql`
**Scenario**: decision · **Outcome**: ✅ author places reach the queue as their own kind;
fictional places refused structurally rather than by prompt
**Code changes**: this commit

Owner's rule, 12.09: we work with books as well as films, and a place tied to a work is not
only where it was shot. If Rowling wrote in a particular Edinburgh café and took character
names off the stones in Greyfriars Kirkyard, those are real places a reader can walk to and
they belong on the map.

**This was already the project's own position, carried nowhere.** `relation_kind` in the
content graph has held `author_place` since July, and [[three-axes]] names this exact case —
*"a fan naming the café J.K. Rowling wrote in"* — as **the common shape of the best
material**, measured against operator itineraries where we cover 8 of the 47 Edinburgh Harry
Potter stops. But `location_submissions` had no such column, so every row arriving through
the review queue was implicitly a filming location, and `acceptExtraction` dropped anything
whose `is_filming_location` was not true.

So: a `place_role` on the extraction, mapped to a relation kind in the accept pass; a
`relation_kind` column on the queue defaulting to `filming_location`, which is not a guess
about the existing rows but what they are.

**Widening the roles widened a hole, and a test found it before the model did.** Asked only
for filming locations, a model returning Hogwarts is obviously wrong. Asked for "places tied
to the work", the same answer starts to look arguable — and *"Hogwarts is the school at the
centre of the series"* passed every check: verbatim quote, names the place, accepted role.
Nothing structural refused it.

The code cannot know Hogwarts is fictional. What it can insist on is that the **sentence**
says something was made, shot or written there, which a sentence describing a place inside
the story does not. `sentenceSupportsRole` is the same shape as `sentenceMentionsPlace`: the
quote is real, and this asks whether it is real about this kind of claim. The vocabulary is
deliberately generous — a dropped true claim costs one place, an accepted fictional one puts
Hogwarts in a queue a person then has to clean.

**Two things that stopped the rehearsal, both backwards.** `--dry-run` skipped the model
entirely, so the one thing you most want to see before writing to the queue was the one
thing you could not see without writing to it; prose is opt-in via `--prose N` already, and
`--dry-run` now decides whether rows are *stored*, not whether they are read. And the script
demanded `SUPABASE_SERVICE_ROLE_KEY` even for a dry run that only reads `works` — the safe
rehearsal needed the dangerous credential. A dry run takes the anon key.

**The prose run itself did not happen.** `OPENAI_API_KEY` in `.env.local` is the placeholder
`sk-YOUR-KEY` and the API answers 401; there is no OpenRouter key either. Everything up to
the model call is verified against live pages: the rehearsal on MCU and DCEU found five
prose candidates — Inhumans, Wonder Woman 1984, The Flash, Justice League, Suicide Squad —
matched them to works and reached the request. A real key is the only thing missing.

---

## [2026-09-11] decision | Fandom's "only two wikis" was the parser's shape, not Fandom's content

**Object**: `app/lib/fandom-source.mjs`, `scripts/ingest-fandom.mjs`
**Scenario**: decision · **Outcome**: ✅ lists read as well as tables; prose named as the
real bottleneck and left for a pass that can afford it
**Code changes**: this commit

Owner's request: read everything on Fandom, not just Bond and LOTR — any work, film or book
or cartoon, anything tied to a place.

**First the measurement, because it overturned the premise.** 48 pages across six wikis,
11.09: 26 carry a filming-location section, but only **4** keep it as a wikitext table —
which is all `parseLocationTable` could read. The July note recording "harrypotter 0,
marvelcinematicuniverse 0" was measuring tables, and both wikis do carry the content.

Ten more pages looked like lists and twelve were prose. But **most of the "lists" are a
single bullet wrapping a whole paragraph** — Skyfall's is 800 characters about road
closures, Driftmark's is a paragraph naming St Michael's Mount inside it. Taking those would
hand a geocoder a paragraph.

So the list parser reads only what is genuinely a list, and refuses on three grounds: over
120 characters, a predicate verb, or a full stop after a real word. That last test had to be
rewritten — the first version refused "Keash Mountain, Ballymote, Co. Sligo" because ". S"
looked like a sentence, and place names are full of abbreviations. The word before the stop
must be four letters or more, which keeps Co., St., Mt. and Rd.

**A list is only read under a heading that says the places are real.** A table is safe
because a column header says which side is which; a list has no such marker, and on a fan
wiki a bare "Locations" means Tatooine and Winterfell. Same refusal the table parser already
makes when it cannot identify a shooting column. Rows from a list come back unpaired, because
"Istanbul, Turkey – Pinewood Studios" could be read either way round.

**Measured gain, stated plainly: 6 pages → 9, and 56 rows → 62 on the same sample.** Modest.
The honest finding is the other one: **the bulk of Fandom's location content is prose**, and
prose costs a model call per page — the thing this project has avoided everywhere
(`tools/scraperai`: the model runs once per page type, not once per page).

**On reading all of Fandom.** The wiki index (`api/v1/Wikis/List`) is behind a Cloudflare
challenge and answers 403; getting past it would be bot-detection evasion and was not
attempted. Per-wiki `api.php` is open and is what this uses. Scale, measured the same day:
Star Wars alone holds 228,668 articles, Doctor Who 111,233, Disney 56,638 — about 494,000
across six wikis, roughly four days of continuous fetching at the crawler's own 0.7s pacing.
Fandom has on the order of 250,000 communities. Enumerating them is not the shape of the
answer; asking each wiki's search for the pages that carry filming locations is one request
per wiki instead of one per article.

---

## [2026-09-11] decision | The services become a registry, so a third one is a row

**Object**: `app/lib/media-sources.mjs` (new), `media-library.mjs`, `cloud-library.mjs`,
`content-graph.mjs`, `SceneMapApp.jsx`
**Scenario**: decision · **Outcome**: ✅ one list of services, and a test that fails if a
gate keeps its own
**Code changes**: this commit

Owner's requirement: *"сервис должен быть готов к разного рода оценкам"* — by default a
ten-point rating, and anything else converted into it. The conversion already worked; what
was not true was "ready".

**The pair of services was written out independently in seven places**: the CSV parser's
allow-list, the cloud normaliser's filter, the scale table, the legacy migration's
letterboxd-or-imdb guess, the file input's `accept`, the ZIP check, and the two connector
cards. Adding a third meant finding all seven, and missing one does not throw — it puts a
whole library on the wrong scale, which is precisely the failure the previous commit existed
to prevent.

Now one registry, each service declaring its scale, label, blurb, accepted files and whether
it hands you an archive. The connector cards render from it. The migration reads each row's
scale from the sources it carries (`storedScale`) rather than asking whether it is
Letterboxd, and when the sources disagree it assumes the row is already converted —
under-converting leaves a number too low, which is wrong but in range and fixed by
re-importing, where doubling a 9 gives an 18 that is off the scale and unrecoverable.

**The database was already built for this.** `user_library_items.source` has a check
constraint naming letterboxd, imdb, trakt, kinopoisk, goodreads, openlibrary, lastfm and
manual. The schema anticipated the general case a year before the client did.

The server-side import converts too now. What it cannot do is record the scale —
`user_library_items` has no column for it — so rows written before today are indistinguishable
from rows written after. Survivable only because nothing reads that table; a reader arriving
there needs a `rating_scale` column and a backfill first. Not done here: adding a column to
production is not this change's business.

---

## [2026-09-11] decision | One rating scale in the library, and it is out of ten

**Object**: `app/lib/media-library.mjs`, `app/lib/library-view.mjs`,
`app/lib/cloud-library.mjs`, `app/components/SceneMapApp.jsx`,
`scripts/seed-demo-library.mjs`
**Scenario**: decision · **Outcome**: ✅ 2,798 IMDb ratings seeded, half-stars converted
rather than mixed
**Code changes**: this commit

The owner's list moved from Letterboxd to IMDb — the IMDb account is now an Amazon account,
and the ratings export is the one thing that still comes straight from IMDb rather than
through an Amazon data request. The new export is **2,798 titles, every one of them
scored**: IMDb's ratings list holds only what you rated, so there is no watched-and-unrated
tail like Letterboxd's 15 of 2,422.

**The bug this would have introduced if the file were just dropped in.** Letterboxd rates
0.5–5 and IMDb 1–10, and the library merges rows from both services into one
(`sources: ["letterboxd", "imdb"]`). Held raw, 4.5★ and 9/10 — the same opinion — are two
different numbers to every comparison: a "rated 4 and up" bar passes an IMDb 4, which is a
film the reader disliked, and a sort puts a 5 meaning best-possible next to a 5 meaning
mediocre. There is no later point that could tell them apart, because the merge has already
happened.

So the conversion is done **once, in the parser**, and the library holds one number meaning
one thing. Ten is the scale kept because it is the finer of the two: every half-star is a
whole number out of ten and nothing is lost, where halving IMDb would round 7 and 8 onto the
same 3.5★.

**The migration needed a marker, not a heuristic.** Every reader has a half-star library in
localStorage and in `user_media_libraries`. A migration that doubled "any Letterboxd row of
5 or less" would, run a second time, walk a genuine 0.5★ to 1 and then to 2 — and it runs on
every read. `ratingScale` on the row says whether it has been converted, so the second pass
is a no-op. Tested by upgrading three times and asserting the numbers do not move.

**The reader's bar now runs the whole scale, where the public one is narrowed to 5–9.** Not
inconsistency — the off position. Zero sits one step left of the range so the control reads
as one line from "everything" to "only the best", and on a scale stepping by one, one step
below 1 is exactly 0. Starting at 6 would put the off position on 5, a real rating the
reader could then not ask for. Measured on the export, "this and up" gives 96.7% at 5,
86.6% at 6, 51.4% at 7, 12.8% at 8, 1.9% at 9 and 0.3% at 10 — so 1 through 4 is 92 of 2,798
films, a bar almost nobody sets, and the honest shape of a ten-point scale.

The label is **"7/10", never "7★"** — a bare star beside a 7 reads as seven stars out of
five.

**Still on five**: `app/lib/connectors/letterboxd-rss.mjs` reads `letterboxd:memberRating`
raw. It writes server-side library rows and never reaches the client library the filters
read, so the two scales cannot meet today. If that connector is ever wired into the panel it
must convert first.

---

## [2026-09-11] fix | Two switches for one idea, and no way to tell if the library was loaded

**Object**: `app/components/SceneMapApp.jsx`, `app/globals.css`
**Scenario**: fix · **Outcome**: ✅ one "only my films", and the map says which set it is
showing
**Code changes**: this commit

The owner could not tell whether his own list was loaded or whether the map was showing
every film we hold — *"не могу понять, подгружена ли моя база фильмов или нет"* — and
nothing on screen answered it.

**There were TWO "only my films" switches**, for one idea, in two different parts of the
interface. `libraryMapOnly` narrowed the searched works and the chips; `candidatesMineOnly`
narrowed the queue pins, from **three levels deep** — Grounded places → Unchecked candidates
→ a checkbox. Turning one on left the other off, so the map was half-filtered and nothing
said so. That is the whole reason the question could not be answered by looking.

One switch now, `mineOnly`, driving every layer, and it sits at the top of the panel rather
than inside it.

**And the state is stated, in both directions.** A filter that silently narrows a map is
what was being complained about, so the control says which set is on screen:

  no list      "No list loaded — the map is showing every film we hold." + a way to import
  loaded, off  "Your list is loaded: 2,422 films. The map is showing everything."
  loaded, on   "2 of 5 here are on your list — the map is narrowed to them."

The empty case is deliberate. "No list yet" was the more confusing of the two silences —
a reader with nothing imported saw the same interface as one whose import had failed.

**1,333 tests, all passing.**

## [2026-09-11] update | The trip agent is a Claude agent, so the transport is MCP

**Object**: `mcp/glorymap-server.mjs`, `scripts/seed-demo-library.mjs`,
`app/components/SceneMapApp.jsx`
**Scenario**: feature · **Outcome**: ✅ six tools an agent can call, and a real library in
local dev
**Code changes**: this commit

[[trip-agent-bridge]] built `POST /api/trip/plan` on 10.09 and **deliberately did not guess
the transport** — an MCP session, a third-party product, a custom GPT and something still
being written want four different wrappers. The owner answered it on 11.09: it is a Claude
agent. **The guess that was avoided cost nothing, and the answer took one sentence.**

Six tools — `places_near`, `places_along_route`, `film_places`, `place_details`,
`search_titles`, `plan_day` — and they **call the deployed API rather than the database**.
Every honesty rule lives in those routes, and a server that re-derived them would drift
invisibly: an agent cannot see that the pin it was handed should have been hollow. Read-only,
no credential, nothing the site does not already show — which also keeps it clear of #191.

**The caveat travels as words, because an agent has no pin to look at.** `status`,
`said_by`, `source_url` and `studio_lot` on every row, and a `note` on every response. In
Los Angeles the graph holds one verified place against 5,266 queue rows, so this is not a
corner case.

**One rule is looser here than in the graph, deliberately.** `namesMatch` refuses "Frolic
Room" against "Frolic Room, Hollywood Boulevard, Hollywood" — it allows one extra word, and
that is right where it is used, merging INTO the graph, where a wrong merge is a false claim.
Here it is a list handed to an agent and nothing is written, so `sameSpotName` adds a
prefix-within-150 m rule. Measured on the first real call: **six stops along Hollywood
Boulevard were four places** — Frolic Room went from two entries of one film to one of two,
Grauman's Chinese Theatre from 21 + 2 to 22. El Capitan Theatre and "El Capitan Theater"
stay separate, and should: matching across a spelling difference is the fuzzy comparison
this project refuses.

**And a real library in local dev**, so the owner can test "only my films" without importing
2,422 rows every time. Two guards: it never runs when `NODE_ENV` is production, and it never
overwrites a list somebody imported. `public/demo-library.json` is **gitignored** — a watch
history is personal and this repository is public — and the script uses the same parser the
browser importer does, because a demo built by another code path tests something no reader
runs.

Verified: a cleared browser seeds 2,422 films by itself, the map shows **72 pins / 63 films**
and **21 pins / 23 films** with the switch on, and the note agrees with the panel.

**Two bugs of my own on the way.** The seeding effect went in above the `useState` that
declares `library` and killed the component with *"Cannot access 'library' before
initialization"* — the file already carries a comment about that exact hazard from a
previous occurrence. And the filter note counted the CHIPS while the reader was looking at
the PINS: *"0 of 5 here are on your list"* beside a panel reading *"23 films in view"*, which
is the header contradicting the thing it heads for the third time in this codebase.

**1,333 tests, all passing.**

## [2026-09-11] ingest | 5,495 IMDb ratings, two rating filters, and a Russian label on an English page

**Object**: `scripts/ingest-imdb-ratings.mjs`, `app/lib/library-view.mjs`,
`app/lib/location-search.mjs`, `supabase/migrations/20260911000659_map_points_carry_the_public_rating.sql`
**Scenario**: ingest + feature + fix · **Outcome**: ✅ `work_ratings` 32 → **5,495**
**Code changes**: this commit

**A public rating filter was impossible and now is not.** `work_ratings` held **32 rows
across 12 works** out of 7,063; of the 1,642 works with a Los Angeles row, exactly one
carried a rating. That is why the first rating filter could only be the reader's own.

The source is **IMDb's own published dataset** — `title.ratings.tsv.gz`, 8.6 MB, 1.7 million
rows, keyed by the `tconst` that is already our `imdb_id`. [[source-evaluation]] refused the
IMDb *site* in July and still does; what it explicitly allowed is this — *"bulk metadata via
IMDb's own published datasets"*. Nothing reads a page; the stored `source_url` is a link a
reader can check, and linking is not extracting.

**5,495 of the 6,044 works with an IMDb id matched**, and **1,519 of the 1,642 Los Angeles
works** now carry a rating (92.5%), 355 of them at 7.5 or better. Rows below **100 votes**
are skipped: a 9.1 from seven people is not an opinion, and letting it outrank a famous
title would make the filter worse than none.

**Two bars, not one**, because "films I rated 4★ AND the world rated 7.5" is a real question
and neither answers it alone. The reader's own needs a library; IMDb's works for anybody.
Both are asked of the same film, and both treat **unrated as failing** — 123 of the Los
Angeles works have no IMDb score, and letting them through a "7.5 and up" filter would put
unknown films among the ones asked for. Null is not a score.

**And a Russian title on an English page.** `location-search.mjs` asked Wikidata for labels
in **`"en,ru"`** — the label service walks that list in order, so any entity without an
English label fell through to Russian, which is how "Форрест Гамп" appeared on the Paramount
card. Every other query in this project asks for `"en"` alone; this one was the outlier. It
is `"en,mul"` now — Wikidata's language-agnostic label, a name rather than a translation
into somebody else's.

**The owner's rule, recorded where the change was made:** this is a DISPLAY preference and
never a filter. Other languages come in a later revision, and until then nothing may
DISCARD non-English text — where a source wrote in its own language, that wording is the
original and is kept verbatim. The 15 Cyrillic sentences in the queue are somebody's actual
words about a place, and stripping them to tidy a page would be throwing away evidence.

Measured while looking: **zero** Cyrillic titles in `works`, 3 place names and 15 sentences
in 44,032 queue rows. The Russian on screen was never our data — it was what we asked
Wikidata for.

**1,333 tests, all passing** (4 new).

## [2026-09-11] update | One pin, a vector basemap, and a card you can close

**Object**: `app/lib/map-pin.mjs`, `app/lib/map-layers.mjs`, `app/components/SceneMapApp.jsx`,
`app/components/GraphLayer.jsx`
**Scenario**: fix + feature · **Outcome**: ✅ one vocabulary, a sharp basemap, and the zoom
left alone
**Code changes**: this commit

Five complaints from the owner, every one of them right.

**"Слои выглядят ужасно, как будто очень не современная карта низкого разрешения."** It
was, and the cause was not taste. CARTO's URL ended `{z}/{x}/{y}{r}.png`, and Leaflet
expands `{r}` to `@2x` on a high-DPI screen — **we had been serving retina tiles without
knowing it.** OSM's standard tileset has no @2x, so every tile arrived at 256 px and was
stretched to 512. Inverting them for a dark theme made it worse: `invert()` on a bitmap
muddies every colour it touches.

The dark layer is now **vector**, from OpenFreeMap: free, **no key, no signup, no usage
limit**, rendered on the client, so it is sharp at any zoom and any density by construction.
Its `dark` style is a dark-matter descendant — background `rgb(12,12,12)` — which is the
look CARTO had. `maplibre-gl` is ~800 kB and only this layer needs it, so it is imported
lazily; a reader on satellite never downloads it. **A raster layer holds the ground
underneath until the vector style reports itself painted**, because WebGL can fail where
raster never would and a map with no backdrop is worse than a blurry one.

**"Почему одни жёлтые ромбики, а другие кружочки? Не понимаешь, что это означает."** The
map had grown **three pin systems from three code paths** — an amber diamond for a searched
work's places, a filled circle for the graph, a hollow circle for the queue — three shapes
for one idea. [[map-pin]] is now the only place that decides what a pin means, and what
varies is what actually differs: **the number of films** (printed on it, and its size),
**whether we checked it** (filled against outlined), **what kind of place** (amber, violet
for a studio lot), and **whether it is selected** (a ring, which never changes the other
three).

The legend was replaced with it. The old one listed four nouns — "Filmed here /
Approximate / Studio / Set here" — beside four dots that matched none of the three shapes
on screen. It is sentences now, and there is a test that fails if any row shrinks back to a
label.

**"Просто цифру показывать на этой точке."** Done, and it needed the grouping shipped
earlier: 566 of the 2,024 Los Angeles points carry more than one film. One film prints
nothing — a "1" on every pin is noise, and the number exists to mark the points that hide
something.

**"Нажимаешь — карта отъезжает и отдаляется."** `RecenterOnSelection` flew to a hardcoded
zoom 12 for a centre and 14 for a place, so clicking a pin at street level threw the reader
back out to city level. **The zoom is the reader's.** It now pans only when the target is
outside the middle 60% of the view, and never changes zoom; clicking a candidate pin moves
the map not at all, since the pin is on screen by definition. The clicked pin also marks
itself — "непонятно, на что ты нажал" was true, because the popup opened over a cluster
where every pin still looked the same.

**"Карточку убрать нельзя, крестика нет."** There was no way out of the location card: no
close control, and clicking the map did not dismiss it. It has a cross now, Escape closes
it, and a click on empty map does too — Leaflet fires `click` on the map only when nothing
on it was hit, so it cannot dismiss the card out from under the thing that just opened it.

**"Большая жёлтая зона — не понимаю, что это значит."** The dashed ring means the place is
known only to the city or region — a dot on Istanbul's centre would invent a doorway no
source ever claimed. It has always meant that and nothing ever said so; it is in the legend
now.

**1,329 tests, all passing** (10 new). Verified locally: 66 pins, **zero diamonds**, numbers
on 12 of them, "107 films · 159 places in view" in the panel, and the popup on the busiest
point reading "Former Ambassador Hotel · 60 films".

**Paid the `next build` toll a third time.** Running it while `next dev` is up corrupts the
shared `.next`; it is in [[handoff-local]], and three times in one session is not bad luck.

## [2026-09-11] update | One pin per place, and the films that were hidden under it

**Object**: `supabase/migrations/20260910231448_one_pin_per_point_carries_its_films.sql`,
`app/lib/films-in-view.mjs`, `app/lib/map-points.mjs`, `app/lib/map-layer.mjs`,
`app/components/GraphLayer.jsx`, `app/components/SceneMapApp.jsx`
**Scenario**: feature · **Outcome**: ✅ 71% of the Los Angeles rows stop being invisible
**Code changes**: this commit

**Measured over Los Angeles: 5,266 queue rows sit on 2,024 distinct coordinates.** 566 of
those points carry more than one film, and **3,750 rows — 71% of everything we hold there —
were drawn on top of each other.** The busiest coordinate is the Millennium Biltmore Hotel
with **96 films**; the RMS Queen Mary has 88, the former Ambassador Hotel 60, Griffith
Observatory 40. The map drew the topmost and hid the rest.

One feature per ROW was the wrong shape twice over: it hides the data, and it wastes the
response cap — 5,266 rows against a 1,000-row ceiling truncates two thirds of the city,
where 2,024 points fits. **Grouping before the limit** is the same lesson as
`MAX_ROWS_PER_RESPONSE`: a cap applied to the wrong unit throws away what it should never
have counted.

**Grouped on the exact coordinate and no closer.** Two entrances of one studio fifty metres
apart stay two pins — merging them would invent an agreement the sources never had. This
collapses only rows that already carry the identical point.

The pin is now **sized by how many films sit on it** (logarithmically, for the reason the
clusters already are), carries the count as a label, and opens a **list of the films** —
which before the grouping was unreachable, because every film after the first was drawn
underneath the one you could see.

**And the other half of the question.** The map answered "what happened at THIS point" and
never "what is in this view", which is what somebody asks while panning across a city.
`films-in-view.mjs` groups the drawn features by work — 1,304 rows across 291 films in the
owner's Los Angeles set, and a list repeating "Blade Runner" eleven times is not a list of
films — and the panel offers **posters or titles**, because browsing and looking for one are
different tasks. It lists what was DRAWN, so the studio-lot and library switches narrow it
too: a panel listing films the map had just removed would be the "header contradicting the
thing it heads" bug all over again.

**Two bugs found while verifying it**, both real and neither cosmetic:

- **A map constructed before its container is laid out stays broken forever.** Leaflet
  measures once; `getBounds()` then returns a box with `west === east`, every layer asks the
  server about a viewport of zero area, and the answer is honestly empty. A `ResizeObserver`
  alone does not save it — the size never CHANGES — so the measurement is retried on mount
  until it is non-zero, with `setTimeout` rather than `requestAnimationFrame` because rAF
  does not run in a tab that is not painting, which is exactly the case. `viewportQuery` now
  refuses a zero-area box outright, so the layer keeps what it had instead of replacing real
  pins with an empty answer.
- **`/?city=los-angeles` landed the reader in Notting Hill.** `activeLocation` seeded from
  the London demo and `RecenterOnSelection` flies to it at zoom 14, stealing the map from the
  address that was opened — under a header still reading "Los Angeles".

Verified against live data: **461 films · 804 places in view, 249 pins** over downtown Los
Angeles, and the API returning the Millennium Biltmore with its 96 films.

**1,319 tests, all passing** (11 new).

**Paid the same toll twice:** `npm run build` while `next dev` was running, which corrupts
the shared `.next` and breaks the dev server with `Cannot find module './5873.js'`. It is in
[[handoff-local]] and I did it anyway, on both halves of this session.

## [2026-09-11] fix | The map said API KEY REQUIRED, stopped at zoom 17, and opened empty

**Object**: `app/lib/map-layers.mjs`, `app/components/SceneMapApp.jsx`, `app/globals.css`
**Scenario**: fix · **Outcome**: ✅ no watermark, zoom to 19, and the map shows what we hold
**Code changes**: this commit

Four separate faults, reported as "локально я не вижу ничего, очень мало точек, всё
ограничено".

**1. CARTO stopped being free.** Every tile it serves without a key now arrives with
`API KEY REQUIRED / carto.com/basemaps/apikey` burned diagonally into the PNG. Not a 403 —
**a 200 with the words painted into the image**, so every check said the tiles were fine
while the map looked broken. The legacy `cartodb-basemaps-*.global.ssl.fastly.net`
endpoint is watermarked identically.

Esri's Dark Gray Canvas was the obvious swap and fails where it matters: clean at city
zoom, and at z18 it returns a light grey tile reading *"Map data not yet available"* —
z18-19 being exactly where somebody stands at a doorway comparing it with a frame. Every
other provider (Stadia, Thunderforest, MapTiler, Jawg, CARTO's own free tier) needs an
account.

So the dark layer is now **OpenStreetMap's own tiles inverted in the browser** — same
tiles as the street layer, same attribution, one CSS filter on the tile pane. `saturate`
is down to 0.35 because inverting OSM turns parks magenta and water orange, and
`hue-rotate(180deg)` only half-corrects it. **The real limit, stated rather than
discovered later:** OSM's tile policy is for low-volume use; at scale this needs a key or
self-hosting, and only the `url` changes.

**2. `maxZoom` was 17**, one or two steps short of the product's own purpose. OSM and Esri
both serve 19; the map goes to 19 and each layer caps at what its provider has.

**3. Both layers defaulted OFF**, so the map opened showing nothing and the reader had to
find two switches. The argument for off was that the queue changes what the map claims;
measured, the opposite is true — the graph holds **70 places in the world** against
**32,138 located queue rows**, so a map without it shows one pin for the whole Los Angeles
basin, and *"we have nothing here"* is the more misleading impression. **The honesty is
carried by the rendering, not the default**: hollow grey against filled amber, "In review"
in every popup, and the note above the switch.

**4. And a real bug underneath all of it.** `mapSearchRadiusKm` throws on a non-positive
distance — correctly, a search radius of nothing is not a question — but a map that has
not been laid out reports a zero-size viewport, and the throw happens **inside a
`setTimeout`, so it is uncaught and kills the whole update**. Every layer kept whatever it
had and never asked again. Three uncaught errors in the console and no other symptom. The
caller now skips a degenerate viewport and waits for the resize that follows — the same
shape as the zero-sized-container bug in [[place-card]].

A `ResizeObserver` now calls `invalidateSize()` when the container changes size on its own
— a panel opening, a phone rotating — because Leaflet only re-measures on a WINDOW resize.
Deliberately **not** `debounceMoveend: true`: that option suppresses the `moveend` the
layers refetch on, and a map that re-measures silently keeps drawing pins from the old
viewport.

**1,307 tests, all passing.**

## [2026-09-10] update | The map had no address, so it could only ever open on London

**Object**: `app/lib/map-url.mjs`, `app/components/SceneMapApp.jsx`, `test/map-url.test.mjs`
**Scenario**: feature · **Outcome**: ✅ `/?city=los-angeles` opens the map there
**Code changes**: this commit

Found while trying to show the owner his own Los Angeles data: **the map always opens on
London and there is no way to link anywhere else.** `londonCenter` and `Q84` are hard-coded
initial state and nothing read the URL. Every other surface got an address — a work in
#146, a city and the directory in #158, a place in #129 — and the main one never did.

It costs most for the person actually travelling. "Open my map on Los Angeles" is now a
link; before it was four clicks through a dropdown where the city sits **below four films
of the same name**, at y=939 in a 720-pixel viewport, so it has to be scrolled to.

A **city slug is preferred to a coordinate** for the reason [[directory]] gives: it
survives the anchor being re-measured, and `?city=los-angeles` says what it means where
`?lat=34.0597` does not. A raw coordinate is still accepted — the map can be dragged
anywhere and Wikidata knows far more cities than the gazetteer does.

Two details worth keeping:

- **The exclusion had to move with it.** `cityWikidataId` starts as Q84 to keep London out
  of London's own results; a map opened elsewhere must not carry it, or the city it opened
  on is filtered out of its own answer.
- **`replaceState`, never `pushState`.** A map is dragged continuously and every nudge would
  otherwise become a history entry the back button walks through.

Read in the state initialiser rather than an effect, so the first fetch already asks about
the right city instead of loading London and then moving.

**1,307 tests, all passing** (12 new).

## [2026-09-10] fix | 562 cards said "no places recorded" about works we hold rows for

**Object**: `app/api/work/route.js`, `app/lib/submission-places.mjs`, `app/work/[slug]/page.jsx`
**Scenario**: fix · **Outcome**: ✅ 10,981 unlocated rows reach a card for the first time
**Code changes**: this commit

Found by looking for the 155 Fandom rows that had just been written and not finding them.
The card's candidate loader carried `.not("lat", "is", null)`, so a row without a
coordinate was dropped before it reached anything.

Measured against production: **10,981 unlocated rows across 1,506 works, and 562 of those
works have nothing else.** Those 562 cards printed *"No places recorded for this work yet"*
about works we hold rows for. It is not only Fandom — most of MovieLocations and nearly all
of ReelStreets have no point, because **nobody has ever run a geocoder over this queue**
([[queue-review]]). The rows are not wrong; they are unlocated.

**The card is a LIST, not a map.** A name, a sentence and a link to whoever said it are all
readable without a point. The map path filters on a coordinate on its own, where it
genuinely needs one.

Two things keep it honest. Located rows lead — the query orders `lat nulls last` so the 200
it fetches and the 60 the card prints are the mappable ones first — and review state still
outranks a coordinate, because it is the stronger signal. And a row without one says so:
*"No coordinate yet — not on the map"*, rather than leaving a reader to hunt for a pin that
was never there.

**1,295 tests, all passing** (3 new).

## [2026-09-10] ingest | Fandom, refused in July and taken in September — the refusal was the mistake

**Object**: `app/lib/fandom-source.mjs`, `scripts/ingest-fandom.mjs`,
`supabase/migrations/20260910172513_fandom_is_a_source.sql`,
`…173157_fandom_must_carry_a_revision.sql`
**Scenario**: ingest + a reversed decision · **Outcome**: ✅ 155 candidate rows, 147 of them
carrying a story↔real pairing
**Code changes**: this commit

The owner asked for fan wikis, I argued against it citing [[source-evaluation]], and he
reaffirmed. He was right and the July refusal contained a real inconsistency.

**The refusal applied a standard nothing else in the corpus is held to.** Its decisive
argument was that a Fandom row is an anonymous, unsourced claim. That is equally true of
the **30,147 MovieMaps rows, 8,062 ReelStreets and 5,580 MovieLocations** already in the
queue — all fan projects — taken under the owner's rule of 05.08: take the source, mark it
unverified, do not throw the candidate away. His argument on 10.09 was that film-location
knowledge is fan-produced by nature; measured against our own corpus, that is just true.

**And it looked in the wrong place.** July checked the "Filming locations" CATEGORY and
found it empty on three wikis. The category is empty; the content is in tables inside film
articles. Re-measured over 14 sampled pages per wiki: jamesbond 6 pages with a table (~70
rows), lotr 2 (24), and harrypotter / marvelcinematicuniverse / breakingbad / twinpeaks
zero. **So this is hundreds of rows, not thousands** — and its worth is in what it is, not
how much: the place in the STORY beside the place the camera stood.

> El Gran Palacio Hotel, Havana, in Die Another Day → Playa de La Caleta, Cádiz
> Cuban roadside in GoldenEye → a road near Punta Garza, Puerto Rico
> Hamburg Airport in Tomorrow Never Dies → Stansted

**Four refusals are built into the reader, and three of them came from being wrong first.**
Reading by header rather than position, because three wikis produce three tables that agree
on no column order. Refusing to pair two bullet lists — Skyfall's row lists seven in-film
locations beside one soundstage, and zipping them produced *"Istanbul was filmed at Pinewood
Studios"*, which nobody claimed; one story with several real places IS a pair, so the rule
turns on the story side alone. Keeping a region on the side its header assigns it to — the
Bond column "Country and region" is where the SCENE is set, so the row reading "Russia" has
its shooting location at an altiport in **France**, and using it as an area hint would
search the wrong country. And refusing cells that name nothing: `Same`, `TBA`, `—`, *"some
interior shots are studio"* — `Same` being the dangerous one, since taking it literally
attaches the previous row's address to a different scene.

**The schema caught a real gap and was right to.** `location_submissions_evidence_for_kind`
ends in `ELSE false`, so a new source is refused until it declares its evidence. It rejected
the first write because the revision id was living inside the permalink string where no
query could reach it. Fandom is now held to Wikipedia's rule — `source_sentence` and
`source_revid` — because it is the same kind of source, and on a fan wiki an anonymous edit
can move a location overnight, which makes the pinned revision more important, not less.

Unchanged from July and not negotiable: **no images** (the site licence covers text; the
images are studio material under an anonymous fair-use claim), and **no non-commercial
wiki** — memory-alpha is CC-BY-NC, minecraft CC BY-NC-SA, and the licence is read live per
wiki with text and URL required to agree, because on Minecraft they do not.

Measured honestly: only **1 of 155 rows** carries a citation of its own. Across the Bond
sample it was 3 refs in 70 rows. So the "the fan already cited an independent source"
answer to July's objection is the exception, not the rule — it is carried because when it
is there it turns a name into a checkable claim.

**1,292 tests, all passing** (29 new).

## [2026-09-10] ingest | The catalogue has years, and 36 of the owner's matches were wrong

**Object**: `scripts/backfill-work-years.mjs`, `app/lib/media-library.mjs`,
`test/backfill-work-years.test.mjs` · **works.year**: 1,022 → **6,705 of 7,063 (94.9%)**
**Scenario**: ingest + fix · **Outcome**: ✅ 5,683 years written, 36 false library matches
removed
**Code changes**: this commit

`workIsInLibrary` pairs a catalogue work with a Letterboxd row on a normalised title AND a
year, where a year missing on either side counts as agreement. **1,022 of 7,063 works
carried a year**, so for 6,041 the match was title-only — and the collisions were not
hypothetical. Measured against the owner's own export afterwards: of 327 works with a Los
Angeles row that matched his library, **36 were the wrong film.** Batman 1966 against his
1989, Fargo the 2014 series against his 1996 film, Star Trek 1966 against 2009, Mission:
Impossible, The A-Team, King Kong, The Fugitive, 3:10 to Yuma.

**The source is TMDB `find` by IMDb id.** 6,038 of the 6,041 year-less works carry an IMDb
id and only 12 carry a TMDB id, so the IMDb id is the key we have; on the same 30 works
TMDB answered 28 and Wikidata's P345 → P577 answered 19. IMDb itself is never read — the id
is a lookup key, not a page ([[source-evaluation]]).

**The measurement that changed the design, and nearly stopped the write.** A year we write
can be WORSE than the null it replaces: a null makes the match loose, a wrong year makes it
fail. 298 backfilled years compared against the same reader's export came back exact 266
(89.3%), off by one 9 (3.0%), off by two or more 24 (8.1%).

Those two groups are different things, and reading them as one number would have been the
mistake. **Off by one is one film with two true dates** — Letterboxd dates a film by its
first public showing, TMDB by its primary release, so Kingsman is 2014/2015 and Reservoir
Dogs 1991/1992 with neither side wrong. **Off by two or more is a different film.** So
`YEAR_TOLERANCE = 1`: wide enough to hold a premiere and its release together, narrow
enough to keep 1984's Ghostbusters away from 2016's. It costs about one case in three
hundred — The Evil Dead premiered 1981 and released 1983 — and widening to two would
recover that one while re-merging four genuinely different films.

358 works still have no year: TMDB does not know them by their id. They keep the loose
match, which is the only thing a null can do.

**1,217 tests, all passing** (11 new). Note for anyone reading the earlier Los Angeles
figures: the owner's LA film count drops **326 → 291**, because 35 of them were never his
films.

## [2026-09-10] fix | The empty sitemap that claimed a letter was empty

**Object**: `app/sitemap.js`, `test/sitemap.test.mjs`, `.claude/launch.json`
**Scenario**: fix (#158) · **Outcome**: ✅ done — `/sitemap/zzz.xml` 404s in both `next dev`
and `next start`, all 27 real files still 200
**Code changes**: this commit

Left standing by the previous entry and asked for straight after it. `/sitemap/<anything>.xml`
answered 200 with an empty `<urlset>`: Next hands the sitemap function whatever `<id>.xml`
was asked for and validates nothing, unlike the image route beside it, which checks its own
`generateImageMetadata`. An empty `<urlset>` is not "no such file" — it is the claim that
nothing is filed under that letter.

**Both fixes were measured against a real server rather than reasoned about**, and they are
not equivalent:

| | `next dev` | `next start` |
|---|---|---|
| `dynamicParams = false` | `zzz` → **200** | `zzz` → 404 |
| `notFound()` | `zzz` → 404 | `zzz` → 404 |

The loader emits `generateStaticParams` for this route only when `NODE_ENV` is production, so
in dev there is no list for `dynamicParams` to check against. The idiomatic one-liner would
have left the bug alive in the only mode anybody looks at it in. The guard is the same
`notFound()` `/place/[slug]` gives a dead address.

**`import { notFound } from "next/navigation.js"` — the extension is deliberate.** `next`
ships no exports map, so the extensionless specifier resolves only under a bundler, and this
module is imported directly by node in the tests. Writing it the usual way fails the whole
suite file at import time, which is loud enough to be safe.

`.claude/launch.json` gained `scenemap-start` (`next start` on 3100), because this is a
difference `next dev` cannot show you. Two tests: an id nobody generated is refused, and
every id `generateSitemaps()` names is served — the second matters more, since a guard that
disagreed with the list would 404 all 27 files at once while still building cleanly.

---

## [2026-09-10] update | The list sorts by the only rating we actually have

**Object**: `app/lib/library-view.mjs`, `app/lib/media-library.mjs`,
`app/components/SceneMapApp.jsx`, `test/library-view.test.mjs`
**Scenario**: feature (Los Angeles) · **Outcome**: ✅ order and a bar, both from the
reader's own scores
**Code changes**: this commit

The owner asked to sort the films by rating, high first. Measuring first decided what that
could mean: **`work_ratings` holds 32 rows across 12 works out of 7,063**, and of the 1,642
works with a Los Angeles row **exactly one** carries a rating. A real Letterboxd export
holds **2,407 ratings for 2,422 films**, and all 326 of the owner's Los Angeles films are
rated. So sorting by a public score would order 1,641 films by null, and the rating this
product has is the reader's own.

It was already parsed, merged and stored — `ratings.csv` has been read since the ZIP
importer shipped, and the My-movies panel prints it. **Nothing on the map had ever read
it.** The fifth time in this project that finished, correct work was invisible because it
never reached the live path.

All of it is decided in the browser, and can only be: the library never reaches the server
([[personal-library]]), so no endpoint can order by it. The candidate pins share **the same
predicate** as the chips rather than a parallel one — a panel counting one set while the map
drew another is the bug [[place-card]] already fixed once for the viewport count.

Four rules, each with a reason:

- **Unrated is null, never zero.** Sorted as 0 it would sit below a film the reader actively
  disliked, which says something they did not. It sinks below every rated film instead.
- **A minimum rating implies "my list only"** — it cannot mean anything else, and silently
  dropping every film not in the library would read as an outage. The control says so.
- **Every comparison falls through to the title.** 3.5★ is the most common score in a real
  export and 39.8% of works hold one place, so ties are the normal case; without a final
  key the list reshuffles between renders.
- **The default stays "how much we hold".** A stranger with no library gets what there is
  to go and see, and the rating option is not offered until there is a library behind it.

`libraryEntryFor` was extracted so the sort and the filter cannot disagree about which row
matched; `workIsInLibrary` is now that question with the answer thrown away.

**1,201 tests, all passing** (18 new). Verified in the browser against a library with a
spread of scores: by places the five London chips are alphabetical, by rating they are
5★ → 4.5★ → 3★ → 2.5★ → unrated, and a 4.5★ bar leaves two.

## [2026-09-10] update | The sitemap had 27 files and no door: robots.txt and an index

**Object**: `app/robots.js`, `app/sitemap.xml/route.js`, `app/lib/site-url.mjs`,
`app/sitemap.js`, `test/sitemap.test.mjs`
**Scenario**: fix (#158) · **Outcome**: ✅ done — `/robots.txt` and `/sitemap.xml` answer 200
on production, the index names all 27 files
**Code changes**: this commit

Found while verifying the place URLs of the previous entry. Production, 10.09:
`/sitemap/a.xml` answered 200 with 498 URLs, `/sitemap.xml` answered 404 and `/robots.txt`
answered 404. `generateSitemaps` serves the split at `/sitemap/<id>.xml` and serves nothing
at `/sitemap.xml`, so the split that keeps each file small is what made the whole set
unreachable from the root. Four weeks of a sitemap nothing was told about.

**The index takes its list from `generateSitemaps()` and not from a second walk over the
alphabet.** A list written twice is two lists that disagree the day a letter is added, and
both ways of disagreeing are bad: a file the index skips is crawled by nobody, a file it
invents is a 404 handed to a crawler. Tested as one list, not as 27 strings.

**robots.txt disallows nothing, on purpose.** `Disallow: /api/` is the obvious line — 31
handlers that answer JSON and are not pages — and it would cost the home page: Google's
renderer obeys robots.txt for a page's own requests, and the map at `/` fetches
`/api/catalogue` after it mounts. Nothing links those endpoints anyway. The decision is a
test so that it is not "fixed" later.

The canonical origin moved to `app/lib/site-url.mjs`, because three files now need it and
`VERCEL_URL` is the wrong answer in all three: it is the deployment's hostname, so a sitemap
built from it publishes, on every preview, a list of URLs that die with the deployment.

**Known and unchanged:** `/sitemap/<anything>.xml` answers 200 with an empty `<urlset>` —
`zzz`, `qqq`, `1` — because the metadata route matches any id. A soft 404 that claims
"nothing is filed under this letter". Nothing links to those URLs and the index names only
the real 27, so it was left alone rather than changed blind. Suite: 1,188 after rebasing onto #175, five of them new here.

---

## [2026-09-10] update | Los Angeles: the map had one pin for a city with 5,266

**Object**: `app/lib/studio-lots.mjs`, `app/lib/map-points.mjs`, `app/lib/map-layer.mjs`,
`app/components/GraphLayer.jsx`, `app/components/SceneMapApp.jsx`,
`supabase/migrations/20260910061500_the_queue_reaches_the_map.sql`
**Scenario**: feature (Los Angeles) · **Outcome**: ✅ the queue reaches the map, and a
backlot no longer looks like an address
**Code changes**: this commit

The owner is going to Los Angeles and wanted the product to work there. Two things were
wrong and only one of them was the one being asked about.

**`/api/map/points` over the whole Los Angeles basin returned ONE feature** — the city of
Los Angeles itself, precision `city`. The queue holds **5,266 located rows there across
1,642 works**, and `map_points_in_view` reads `places`, which holds 70 rows worldwide. The
map is the product's main surface and it had been drawing 70 places while 32,148 located
rows sat one table away. The film card got its door to that queue in #158 and the per-film
map path got one on 05.08; the browsable map was the last surface without one.

`map_candidate_points_in_view` / `map_candidate_clusters_in_view` mirror the existing pair
deliberately — same viewport arithmetic, same antimeridian case, same zoom threshold — so
the two layers cannot disagree about what "in view" means. Candidates ride in their own
collection, never mixed into `features`: appending them would have made every existing
reader of that response start counting unchecked rows as places, silently, on the day this
shipped. They carry no `confidence` and no `confidence_band` — those are answers the review
produces, and a null one puts an unexamined row in the same vocabulary as something we
checked.

**A silent truncation found by looking.** The RPC returned 2,000 rows and the API answered
with exactly 1,000: PostgREST caps a response at `db-max-rows` and says nothing — no header,
no error — so a ceiling of `MAX_MAP_POINTS = 2000` could never be reached and
`truncated: length >= 2000` could never be true. **The map would have drawn 1,000 of 4,729
and looked complete.** That is the failure #158 already paid for once. The ceiling is now
the number that can actually arrive.

**The thing actually asked for: which films were shot on the lots, and which in the city.**
Deciding that by name is the `/studio/i` mistake [[work-profile]] already paid for, and
measured on these 5,266 rows it fails both ways — it matches Disney **Hall** (a Gehry
concert hall), the **Hilton Universal** City (a hotel across the road) and **Culver** City
High School, and misses New York City Backlot, Courthouse Square and Hennesy Street, which
are inside Paramount, Universal and Warner Bros. respectively.

So a lot is a **polygon**, from OpenStreetMap, 25 of them, 668 points. A radius fails on the
first case tried and so does the bounding box: the Hilton is inside Universal's box and
outside Universal, and there is a test that says so. Two details the data forced — a
relation with an `outer` ring means it (Universal's other 103 members are buildings, and
using them would put the backlot streets outside the lot), and Paramount's has no outer at
all, its six members being the parcels the lot is assembled from. Simplification to 2.2 m
and rounding to five decimals were both checked against all 5,266 rows first: **no row
changes which lot it is in.**

**212 of 5,266 — 4.0% — are inside a lot**, and the low number is the honest finding.
MovieMaps and MovieLocations are filming-location databases; nobody lists "Stage 16" as a
location. What we hold answers *"where in Los Angeles can I go stand"* and barely answers
*"which films were made on the lots"*. The 212 are mostly backlots standing in for real
places, which is exactly the set that would otherwise mislead.

**Filters, because the owner asked to choose.** Three switches over the new layer: the
queue itself, studio lots, and *only films from my list*. The last is decided **in the
browser** and can only be: the library lives in localStorage and never reaches the server
([[personal-library]]), so the server hands over every row in the viewport and a predicate
drops the rest. `work_year` was added to the RPC for it.

**And one overclaim corrected on the way past.** Every city page said "1,322 films with
3,907 places **recorded**". `city_catalogue` reads `location_submissions` — every number on
a city page is a count of unchecked queue rows, and "recorded" is the word this project
uses for the 70 places it stands behind. The count stays; the verb changed.

**Not done, deliberately: nothing was promoted to a fact.** Cross-source agreement looked
like a way to verify — 265 Los Angeles pairs where two different sources name the same
place for the same film — until the distances were measured: **166 of them are 0 m apart**,
which is one coordinate copied, not two observations. [[queue-review]] measured and
discarded that same check in August. Only 99 pairs are independent geocodes, and even those
are two sites agreeing on a name, not evidence a shoot happened.

**1,169 tests, all passing** (33 new). Verified locally against production: 464 candidate
pins over Los Angeles in the running app, *The Big Lebowski* with no studio badge at all,
and *Back to the Future*'s Courthouse Square reading "Appears as Downtown Hill Valley".

## [2026-09-10] update | The 70 place pages are in the sitemap, and only the ones that exist

**Object**: `app/api/directory/places/route.js`, `app/sitemap.js`, `test/sitemap.test.mjs`,
`test/directory-api.test.mjs`
**Scenario**: feature (#129 step 4, into #158) · **Outcome**: ✅ done — file `a` carries 498
entries, 70 of them places, and all 70 were opened
**Code changes**: this commit

`/place/<slug>` shipped with a page and no enumeration. The sitemap builds its URLs by
calling route handlers and the same path functions the pages parse — that is what makes a
sitemap entry unable to 404 — and places had no listing route to call, so 70 pages were
invisible to anything that finds pages by being told about them.

**A place row is not a place page, and the listing has to know the difference.** The page is
`place_facts_at()`, which 404s a place with no facts, while `/api/resolve` writes `places`
and the links that make facts in two separate statements — and has been observed to fail
between them (the 42P10 incident). Measured 10.09: 70 place rows, 92 facts, and all 70 rows
carry one, so the filter drops nothing today. It is there for the day it does: without it the
sitemap gains a 404 instead of losing a URL, which is the one thing this file exists to
prevent.

**Not a migration, and that was the fork.** One `exists (select 1 from place_facts ...)`
would say it in a single query, the shape `catalogue_letter` already uses. PostgREST cannot
reach it from here — `place_facts` is a `union all` view and carries no foreign key it can
infer, so the embed answers PGRST200 — so the join would need new DDL, and a function that
reaches production later than the code turns the route into a 502 and the sitemap into a
silently empty one. Two bounded reads over 70 rows is the cheaper mistake: a page of places,
then the fact ids for that page only, so the cost is tied to the page size and not to the
graph.

**Verified against the real database, not only against fakes.** All 70 URLs were resolved
through `/api/place`: 70 of 70 answered 200. File `b` carries no places — they ride on the
first file with the other fixed pages, because a place has no letter to be filed under.

**The sitemap had no test at all until now.** It has seven, and they run with Supabase
deliberately unconfigured so the film half stops at a 503 rather than at the network. Suite:
1,150 (was 1,136).

---

## [2026-09-02] update | The place card has a reader, and both ends of one table now agree

**Object**: `app/place/[slug]/page.jsx`, `app/api/place/route.js`, `app/lib/place-url.mjs`,
`app/lib/place-card.mjs`, `supabase/migrations/20260902081645_facts_in_a_stable_order.sql`
**Scenario**: feature (#129, step 4) · **Outcome**: ✅ done — `grep -rn "place_facts" app/`
now answers
**Code changes**: this commit

The other half of [[handoff-local]], written locally as that page argued it should be: the
page renders against the real database in a second, and the four cases it named were
checked by opening them rather than by deploying and reading a smoke step.

**The acceptance case renders.** Trafalgar Square: three films, three facts, not merged, and
each opens a different Wikidata entry. Old Royal Naval College: a film and a series at one
building. Pinewood: three films at a soundstage, and the page says *"The camera was here.
What it filmed is set somewhere else."* before the rows — a film card can leave that to a row
label because the reader arrived asking about the film; a place card cannot, because they
arrived asking about the address.

**Every fact opens its OWN source, which needed a second table.** `place_facts_at` returns
the evidence COUNT and not the rows, and a count cannot satisfy #129's second acceptance
line. `place_evidence` is read once per card, keyed by the fact ids that just arrived. It
matters more here than on a film card: there every row pointed at the same film's entry,
while here the three sources are three different pages and are the thing that tells three
facts apart. A fact with nothing behind it prints *"No source recorded for this one"* rather
than borrowing the place's own entry — 8 of the graph's 92 links are exactly that.

**A defect the page found by existing.** London holds four Skyfall facts: one filming fact
and three narrative facts, one per scene. `place_facts_at` ordered by distance and subject
name, which ties on all four, so the rows arrived in whatever order the scan produced —
scene 9, the filming fact, scene 2, scene 7 — and could differ on reload. `work_facts` ties
the same way on place name. **Both ends of one table could therefore order the same four
facts differently, which is precisely what #129's last acceptance line rules out.** Both are
now tie-broken on `narrative_order nulls first, stated_year, fact_id`; the migration is
applied to production and verified by reloading the page.

The scene is also printed, because those three rows are otherwise identical on screen —
same subject, same relation, no stated sentence — and one line printed three times reads as
a rendering bug rather than as three different scenes.

**The two addresses share one parser.** `placeIdFromSlug` is `workIdFromSlug`; the separator
is exported rather than copied. Two copies of a URL rule are two things that can drift while
every link already sent assumes they agree.

**Both ends are wired.** A work card's place rows link to the place page; a place page's
subjects link back to their cards. Candidates deliberately do not: a queue row's id is not a
place id, and linking it would send a reader to a 404 while implying we hold a place we have
not agreed to hold.

**1,133 tests, all passing** (32 new). Distance 1 and 2 render nothing because `creators`
still holds zero rows; the blocks are built anyway and `placeBlocks` prints no heading over
an empty one.

## [2026-09-02] update | The place card has its query; the reader is handed to a local session

**Object**: `supabase/migrations/20260902075615_place_card_facts.sql`,
`wiki/handoff-local.md`
**Scenario**: feature (#129, step 4) · **Outcome**: ⚠️ partial — the query ships, the
reader does not
**Code changes**: this commit

**`place_facts` has existed since 08.08 with no reader at all**, which is the failure this
project names in its own handoff: finished work that never reaches the live path. Step 4 of
#129 is the reader, and it starts with the query the work card's twin needs.

`place_facts_at(uuid)` enters `place_facts` from the place's end exactly as
`work_facts(uuid)` enters it from the work's, and returns the same columns on purpose — so
`placeSummary()` can shape a row from either without knowing which end it came from. One
column is added: `subject_kind`, because a work card's subjects are all one work while a
place card's are a film, a series and a person, and the reader has to know which before
deciding whether a name is a link. `work_count` is deliberately absent: it would be a count
over the rows the caller just received, and a number derived twice from one source is a
number that can disagree with itself.

**Verified live on the case #129 names in its acceptance.** Trafalgar Square returns three
facts — 28 Days Later, Love Actually, V for Vendetta — each with its own evidence row,
unmerged. Across the graph: 92 facts, 70 places, **11 places with more than one fact and 6
with facts from more than one subject** (2026-09-02, 07:54 UTC). Six is a small number and
it is the one that matters: those six are pages no work card can show.

**Every one of those facts is distance 0**, because `creators` still holds zero rows. The
lower blocks should be built and must not be called verified.

**The reader is handed over rather than half-written**, and [[handoff-local]] carries it:
the file-by-file plan with the decisions already made, the real place ids to open, the scope
rule (only the 70 graph places have a page; a queue candidate has none), and the acceptance.

**Why it is handed to a LOCAL session.** From the cloud container the Supabase REST host,
Wikidata, Nominatim and the production domain all answer `000` — the egress proxy refuses
CONNECT — so a page cannot be opened against real data at all; the only way to see a live
answer was to deploy and read the production smoke step, one round trip per look. The MCP
servers work there, which is how this migration was applied and checked, and that is enough
for a query and not enough for a card.

**Object**: `wiki/handoff.md`
**Scenario**: docs · **Outcome**: ✅ success
**Code changes**: this commit

The three parts of the critical path — #145, #158, #160 — are all shipped and verified on
production, so the page that opens every session had to stop describing them as next steps.
`main` is `e8d783a`, the surfaces are three and they link to each other, and what was the
numbered list is now one paragraph of what changed plus the three issues actually left.

Four corrections that are worth more than the renumbering:

**"Supabase IS reachable from this machine" and "nothing is reachable from this machine"
are both true, of different containers.** Measured from the cloud container: the Supabase
REST host, `www.wikidata.org`, `query.wikidata.org`, Nominatim and the production domain
itself all answer `000`, because the egress proxy refuses CONNECT — while the Supabase,
GitHub and Vercel MCP servers work fine, since those are not egress from that container.
The rule is now to test the specific host from your own session rather than trust either
note, and to verify through the smoke step and the MCP when the host is blocked.

**Some sessions have no `gh` CLI**, so the deploy instructions now carry their MCP
equivalents — `actions_run_trigger` / `list_workflow_jobs` / `get_job_logs`. The point that
does not change: merging does not deploy, so fire the workflow and read its log.

**The deploy step that prints what production answers is documented as an instrument, not
as a nicety.** It found the Olympics ranked above Derry within a minute of shipping, and on
a container that cannot reach Wikidata it is the only way to see a live answer at all.

**Two tests report `cancelled` and always have.** `artwork-api.test.mjs`, "Promise
resolution is still pending but the event loop has already resolved", reproducing on a clean
`main`. Named in the state table so the next session does not spend an hour on 1,099/1,101.

And one trap: `pkill -f "next start"` matches the shell running it, kills itself, reports
success, and leaves the old server serving the previous build.

## [2026-08-19] update | The place card in two tabs, and three bugs that only looking could find

**Object**: `app/lib/place-card.mjs`, `app/components/SceneMapApp.jsx`, `app/globals.css`
**Scenario**: feature (#160) · **Outcome**: ✅ success
**Code changes**: this commit

**The card is Details / Route**, the coordinate is copyable, and the panel counts places and
films apart. No Discussion tab: #157 is not built, and a tab that opens onto nothing is the
padding this project refuses elsewhere.

**Three defects, each found by opening the page rather than by reading the diff.** The card
rendered BOTH tabs at once, because the browser's own `[hidden] { display: none }` is a bare
attribute selector and any class setting `display` outranks it — route controls sat under
the voice guide. The panel printed "No places in view" over a map drawing five pins, because
Leaflet answers `getBounds()` on a zero-sized container with a degenerate box, and a box with
no height is a map that has not been laid out rather than a viewport holding nothing. And the
heading contradicted its own list: counting the viewport while listing the whole selection
put "6 places from 4 films" above ten rows.

**One old defect surfaced by the new layout.** `.wide-button` never had a disabled
appearance while `.primary-button` did, so a button that refuses to act looked exactly like
one that would. It has always been true of "Recreate this shot" with no reference image; the
Route tab simply put "Build route" in front of the reader every time.

**The count is deliberately not debounced and the fetch still is.** One is a network request
per gesture and the other is a filter over a list already in memory; debouncing the count
would leave the panel describing the previous viewport for 400 ms after every drag.

**Copy failure is said out loud.** `navigator.clipboard` is undefined outside a secure
context and rejects while the document is unfocused — verified live, where the write was
refused and the card said so rather than doing nothing.

**Verification.** 1,101 tests (+19). Driven live: the tabs switch and only one panel renders,
the copied string is byte-for-byte what the card prints, adding this place turns the button
into "Remove from route" and marks the tab, and dragging the map moves the heading and the
list together (10 → 4 → 12, rows matching each time).

**Updated**: `wiki/concepts/place-card.md` (new), `wiki/index.md`, `wiki/handoff.md`,
`test/place-card.test.mjs`

## [2026-08-19] incident | Two sessions built #158 at the same time, and the other one was better

**Object**: `app/components/SceneMapApp.jsx`, `.github/workflows/deploy-production.yml`
**Scenario**: process · **Outcome**: ⚠️ partial — a day of work discarded, two gaps in the
surviving version closed
**Code changes**: this commit

**A whole directory was built here and thrown away, and that is the right outcome.** This
session shipped #145 and its follow-up, then started #158 from the same handoff line that
another session was already working from. By the time the branch was pushed, `main` held
`9439a5a` — a directory with letter pages, city pages, a derived gazetteer, migrations and
a sitemap. Mine had a works list and an honest refusal of the city half. Theirs answered
the city half properly. **The duplicate was dropped in full rather than merged**: two
implementations of one surface is worse than either.

Both sessions reached the same finding independently, which is worth recording because it
is the finding that decides the whole feature: **a name in an address is a label, only a
point is an identity.** Measured here: 32,148 located rows carry 17,709 distinct
`area_hint` values, "London" (440) sitting beside "2601 Lougheed Highway, Coquitlam, BC V3C
5X9, Canada" (132). Measured there, more usefully: "London" as a name spreads 10,959 km.
The conclusion is the same and their answer — a disc with a measured anchor — is the one
that ships.

**What survived from this branch is two gaps in theirs**, both instances of the failure
this project keeps repeating — finished work that never reaches the live path:

- **The directory had a way back to the map and no way in from it.** The card links to
  `/directory`; the map, which is where every visitor lands, did not. "Browse everything"
  now sits beside "Use my location".
- **The production smoke step did not know the new surface exists.** It now asks for
  `/directory`, `/directory/films/s` and `/api/directory/films` by name, so a deploy that
  leaves the directory 500ing fails loudly rather than quietly.

**The process lesson, and it is not "coordinate better" — it is cheaper than that.** The
handoff already warns that another session runs in the same production database. It now
also has to warn that another session takes the same NEXT STEP: the numbered list at the
bottom of the handoff is read by everybody who starts, and nothing marks an item as taken.
**Before starting a numbered item, fetch and look at what `main` and the open PRs already
contain** — a `git fetch origin && git log --oneline HEAD..origin/main` costs one second
and would have cost this session nothing.

## [2026-08-19] update | A city is a point and a radius, and the catalogue almost pointed at 6,378 empty rooms

**Object**: `app/lib/{city-gazetteer,directory,submission-places,work-card}.mjs`,
`app/api/directory/{cities,city,films}/route.js`, `app/{directory,city}/**`, `app/sitemap.js`,
`app/api/work/route.js`, `supabase/migrations/2026081820*.sql`, `scripts/build-city-gazetteer.sql`
**Scenario**: feature (#158) · **Outcome**: ✅ success
**Code changes**: this commit

**The product had two surfaces and now has three.** 6,392 works and 32,148 located rows had
no URL between them; there is now an index, 27 letter pages addressing every work, and 56
city pages, all server-rendered and in a sitemap.

**The decision the whole feature rests on is a refusal to trust a name.** Grouping the
located rows by the city written in their address gives "London" a spread of 10,959 km
(London, Ontario), "Richmond" 8,097 km, 48 works under "Ontario" — a province — and 80 under
"Unnamed Road". So a city page is a **disc**: a measured anchor and a 20 km radius, with the
name as decoration. It is the third time this project has learned that a name is not an
identifier, after `Bowie` on Overpass and `wbsearchentities` on Skyfall.

**Each rule in the gazetteer cost a measurement.** A country is the component that comes
LAST — Canada 1.000, France 0.912, Ireland 0.813 against Vancouver 0.000 — and without that
test "Canada" wins 902 names, lands on Vancouver's own coordinate and **shadows Vancouver off
the list**. The anchor is the MEDIAN, because the mean puts Paris in the Atlantic and the
densest point moves London to Greenwich, where 51 rows share one coordinate. A venue is a
name written always the same way, which is what removes "Mini Hollywood", "Bryant Park" and
"Bonneville Salt Flats", each arriving with 40-53 works looking like a small town. And of two
candidates within 40 km only the more-named survives — without it Westminster, Lambeth, St.
James's and City of Westminster each return **the same 656 works as London** and each gets
its own page, which is precisely the padded directory the issue asks us not to build.

**Paris is added by hand and marked.** It fails the spread rule because two thirds of the
rows naming it are in Texas and Ontario. Loosening the rule enough to admit it also admits
"s/n" — Spanish for "no street number" — which takes 87 works and shadows Madrid. One
exception, stated, beat a threshold that lets in nonsense.

**The lie that nearly shipped, and it was found by clicking one link.** The directory is
built on the queue; the film card is built on the graph. The graph holds **92 facts across 15
works** and the catalogue holds **6,392** — so **14 of 6,392** rows led anywhere. Every other
row pointed at a card reading "No places recorded for this work yet", which is a worse answer
to #158 than no directory at all. The card now shows the queue on the map's terms since
05.08: labelled a candidate, linked to its source, kept out of `placeBlocks` entirely rather
than given a distance, because a fact has an identity and a subject and a queue row has
neither. The header counts them apart — *23 places · 15 filmed on location · 62 unverified
candidates* — and the block says "60 of 62" when it cannot print them all.

**Two smaller measurements worth keeping.** Filing the A-Z on the raw `title_norm` put
**1,427 of 6,392 works under T**, because half our sources write "The Dark Knight" and half
write "Bulls, The"; stripping only a LEADING article fixes both conventions at once and T
fell to 330. And the index first read "6,392 films with 20,296 places" — a global work count
beside a count of only what sits near a listed city. Two halves of one sentence have to be
measured over one set of rows.

**Verification.** 1,082 tests (+45), and every page driven live against production data from
this machine — the directory index, London (656 films, Killing Eve first with 78 places),
the `#` letter page, a page past the end folding back to the first, and both card states:
a work with only candidates and Skyfall with 23 facts beside 62 candidates. Supabase turned
out to be reachable from here, contrary to the note in the handoff.

**Updated**: `wiki/concepts/directory.md` (new), `wiki/index.md`, `wiki/handoff.md`,
`app/globals.css`, `test/{directory,directory-api,submission-places}.test.mjs`

## [2026-08-18] incident | The first live answer put the Olympics above Derry

**Object**: `app/lib/city-search.mjs`, `test/city-search.test.mjs`
**Scenario**: bugfix · **Outcome**: ✅ success
**Code changes**: this commit

**The smoke step added an hour earlier earned its keep on its first run.** Production
answered `/api/cities/suggest?q=lond` in 1.10 s with London first and its radius correctly
23 km from the stated area — and with **the 2012 Summer Olympics second, above Derry**.
An Olympiad carries a venue coordinate and 200 Wikipedias, `isPlaceType` only knows about
shipwrecks, and fame is the sort key, so it sailed through every filter the box has.

**A thing that happened is not a thing that is, and one property says so.** A city has no
start time. Candidates carrying P580 or P585 are dropped — no taxonomy, no subclass walk,
nothing that could cost the 65 seconds the closure once did.

The same answer also offered the University of London above Derry, which is a ranking
problem rather than a filter one: a settlement or an administrative area states how many
live there or how big it is, and a university, a bridge and a pub state neither. **Cities
and places, in that order** — inhabited first, fame only ordering within each band.

Worth naming plainly, because it is the third time this project has learned it: **this
class of defect is invisible to review and obvious to one live request.** The inverted
search has the same open note — "Eurovision Young Musicians 2018" for Harry Potter in
Edinburgh — found the same way. The development machine can reach neither Wikidata nor
Supabase nor the production domain, so a step that curls production after deploying is the
only instrument there is.

**Updated**: `wiki/concepts/search-box.md`

## [2026-08-18] update | One search box, and the city half could not be Nominatim

**Object**: `app/lib/city-search.mjs`, `app/api/cities/suggest/route.js`,
`app/components/{SearchBox.jsx,SceneMapApp.jsx}`, `app/lib/work-search.mjs`
**Scenario**: feature (#145) · **Outcome**: ✅ success
**Code changes**: this commit

**Two fields became one, and the interesting half of the work was not the merge.** A city
field and a title field sat next to each other, each hitting a different service, neither
able to suggest the other's kind. The box now answers both, grouped — films and books
first, cities and places under their own heading — with the kind obvious at a glance and
one keyboard walk through the two groups.

**The design rule is the refusal to average two latencies.** `/api/search` is one indexed
query on our own database; the gazetteer is a network call. Awaiting them together makes
the fast half as slow as the slow one on every keystroke, so they are two requests with
two debounces (140 ms and 320 ms) and two groups that paint independently. Films are
listed FIRST for a reason that is correctness rather than taste: the slower group must
grow the list downward, or its arrival pushes the row under the cursor out from under it.
For the same reason the cursor is held by KEY and not by index, and every request carries
a serial as well as an abort — an abort and a resolve can race, and the loser still calls
`setState`.

**The city half could not be built on the endpoint that already existed, and that is the
decision worth keeping.** `/api/cities` asks Nominatim, which is fine as it stands — one
request per submitted form. A type-ahead is a different act: the OSMF usage policy names
auto-complete search on the public instance as unacceptable use outright, the same policy
that already cost us the bulk path ([[geocoding-cascade]]). So suggestions come from
Wikidata through `wikibase:mwapi`: CC0, nothing owed, and the same entity search
Wikidata's own box runs. **Nominatim was not deleted and was not made a per-keystroke
fallback either** — that would hammer it on exactly the queries Wikidata cannot answer.
It sits behind one row, "Look “x” up as a place", offered when the gazetteer finds
nothing or does not answer. One request, clicked for.

**Two rules were inherited rather than re-derived, and both are already paid for.** No
`P279*` closure — 65 seconds and a 504 for a single name, measured in July; requiring a
coordinate does most of that work and `isPlaceType` drops the shipwrecks. And ranking by
`wikibase:sitelinks` rather than by label match, because `wbsearchentities` ranks by
string similarity and nothing else: London Q84 carries ~400 sitelinks against London,
Ontario's ~94, the same signal that stops "Skyfall" resolving to a lyric video.

**A failing gazetteer is a state, not an error.** The route answers 200 with
`unavailable: true`, so the box degrades into the search that existed before #145 instead
of into an error nobody can act on. Each empty state names which kind was searched.

**And the box now has somewhere to lead.** Every film row carries a real link to its card
at `/work/<slug>--<uuid>` — built by `workPath`, the function the page itself parses, so
the two cannot drift. Clicking the row still shows the film on the map: that is the
[[demo-path]], and a search box attached to a map should not navigate away from it.

**Verification, and its limit.** 1,037 tests (16 new), and the box driven with Playwright
against a production build: the film group paints while the city request is still open,
the city group appends below without moving the cursor, ArrowDown walks both groups as
one list, `aria-activedescendant` follows, Escape closes. What ran live here was the
DEGRADED path — Wikidata, Nominatim and Supabase are all unreachable from this machine
(filtered egress), so the ranking is covered by fixtures and the live shape is verified on
production after the deploy. The two `cancelled` results in `artwork-api.test.mjs` are
older than this change and reproduce on `main`.

**One step added to the production deploy**, because the verification this project keeps
having to do by hand is the one nothing automated: a deployment that succeeded is not a
site that answers, and a green commit status can belong to a Preview. The workflow now
asks the production domain by name after deploying and prints what `/api/search` and
`/api/cities/suggest` return. It is also the only way this session could see the WDQS
query answer at all — every external host is filtered from the development machine.

**Updated**: `wiki/concepts/search-box.md` (new), `wiki/index.md`,
`test/{city-search,work-search}.test.mjs`, `app/globals.css`,
`.github/workflows/deploy-production.yml`

## [2026-08-08] update | The scrape goes on a timer, and dry-run stops lying

**Object**: `scripts/refresh-sources.sh`, `.gitignore`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: this commit

**One command now does the whole pass**, and it is safe on a timer because every
piece under it is incremental and idempotent: the harvesters compare each site's
own `<lastmod>` (or the WordPress API's `modified_after`) against the watermark
in `data/*/state.json` and fingerprint what they extracted, so a page that was
merely re-rendered is not re-read; the ingests upsert on `(work_id, place_key)`.
A run with nothing to do does nothing and says so.

**Two things a scheduled job must get right that a hand-run script can ignore.**
The Wikidata pass takes about 21 hours at a polite query rate, so without a lock
the next night's run would start on top of it and both would crawl the same
sites — `flock` holds the whole pipeline, with an atomic `mkdir` fallback because
macOS has no `flock(1)`. And cron gets a near-empty PATH and no shell profile, so
node, python and the keys are resolved explicitly rather than assumed. The
resolver takes 1,200 pins per run rather than all 27,000: it skips what it has
already answered, so a nightly slice drains the backlog over weeks without ever
holding the slot.

**`--dry-run` was lying twice, and both were found by the run timing out rather
than answering.** It promised to decide nothing and write nothing, but reached
only as far as the ingests — the harvesters still crawled three sites and spent
model calls before deciding to write nothing. And the resolver's own dry mode
skips the write while still querying WDQS, which is correct alone and wrong
inside a pipeline check: 1,200 pins at a polite rate is an hour to prove a step
is wired. Harvest and extract are now skipped explicitly under `--dry-run`, and
the resolver's budget drops to five. Seventy seconds, seven steps, no failures.

A failed step does not end the run — one site being down must not cost the other
two and every ingest — but failures are named at the end and the exit code is
non-zero. A scheduled job that fails quietly is worse than one that never ran:
the data looks fresh and is not.

**Updated**: `.gitignore` (the lock the job holds)

## [2026-08-08] incident | Cross-source matching found a defect in 54% of a source

**Object**: `tools/scraperai/movielocations.py`, `app/lib/{cross-source,wikidata-resolve}.mjs`,
`scripts/{corroborate-sources,resolve-wikidata}.mjs`,
`supabase/migrations/20260807213453`
**Scenario**: bugfix · **Outcome**: ✅ success
**Code changes**: this commit

**Nothing from three scrapes can reach the map, and measuring why came first.**
`place-review.mjs` weights `wikidata_entity` at 0.6 against a 0.6 threshold, so a
canonical entity is the only single signal that verifies — and `cited_source +
coordinate_agreement` combine by noisy-OR to 0.5875, just under. Not one of
44,088 submissions had a Q-id. A second wall sits in front of that one:
`disqualification()` refuses any row without a coordinate, and 13,819 have none.

**So: resolve pins to Wikidata by coordinate AND name.** Measured properly
before committing to a 21-hour run — 196 real pins, four candidate rules scored
on one fetch so they stayed comparable. The surprise was that "one name contains
the other" resolves FEWER than strict equality: a substring catches neighbours,
the case turns ambiguous, and an ambiguous case is correctly discarded. The
chosen rule drops a generic word only when BOTH names carry one, which is what
stops "Victoria Park" collapsing onto "Victoria". 28.1%, and the ceiling is the
data: 138 of 196 had some entity within 150 m but the rest are genuine
neighbours, and Wikidata holds no entry for an ordinary house.

**Cross-source corroboration earned its keep before writing a row.** Among pairs
it declined, rows appeared like `Skyfall location: Silva escapes into the
underground system: Ventilator …` — a whole caption sitting where a place name
belongs. The movie-locations regex demanded "filming location" or "film
location"; the site also writes plain "<Film> location:", and every one of those
failed to split. **3,125 of 5,783 rows, 54% of the source**, shipped yesterday,
past tests and past review, living a day in the database. Tests only checked
captions of the format that was anticipated. Fixed with one optional word,
re-parsed from cache with no network at all, the broken rows deleted (all
`pending`, nothing referencing them) and the source re-ingested: median place
name 84 → 37 characters, zero unsplit captions.

Corroboration itself is modest — 89 rows gain agreement, 81 of them a coordinate
they lacked — because sources write the same address very differently. Loosening
that match is the next real task, and it is judgement at a scale of thousands
rather than a rule.

**Updated**: `test/cross-source.test.mjs`, `wiki/concepts/movielocations-source.md`

## [2026-08-08] incident | The names were not the problem, and the first diagnosis said they were

**Object**: `app/lib/place-name-head.mjs`, `scripts/geocode-submissions.mjs`,
`app/lib/submission-review.mjs`, `wiki/concepts/queue-review.md`
**Scenario**: bug · **Outcome**: ✅ corrected

Earlier today this log said 13,841 rows had no coordinate because their `place_name` was a
caption — 47% of movie-locations names past twelve words, 54% carrying the `<Film>
location:` prefix the extractor was meant to cut. **Re-measured before starting the
repair: 71 of 5,580 and zero.** Another branch fixed its extractor and re-ingested the
source in the hours between. The repair being asked for had already happened.

What the first measurement never checked is one column:

```
moviemaps      geocode_source = moviemaps        30,147
open_plaques   geocode_source = open_plaques         53
permit_record  geocode_source = opendata_paris       10
reelstreets    geocode_source = reelstreets          27
reelstreets    geocode_source = NULL               8,035
movielocations geocode_source = NULL               5,580
```

**No geocoder has ever been run on this queue.** Every located row got its point from the
source it was scraped from. The 13,637 pointless rows were never blocked by their names.

**And the 508 long ReelStreets names are not captions either.** They are written
descriptions of where a camera stood — *"Bristol Temple Meads station on Station Approach
off Bath Road in Bristol, Avon"* — precise, deliberate, and unanswerable by a gazetteer.
A different problem with a different fix.

So the work became: turn a written location into something a gazetteer can answer.
Measured on 120 rows —

| asked | resolves |
|---|---|
| the name as stored | 0.8% |
| the first comma clause alone | **31.7%** |
| head + area, kept only if the head landed inside the area | **8.3%** |

**The middle number is the trap.** Dropping the comma clause throws away the
disambiguator, and the 31.7% includes Zorba (a restaurant on Leinster Gardens) in
Colorado, St John's Square in Malta, the Federal Reserve Bank in Dallas and the Union
League Club of Chicago in New York. `chooseCandidate` cannot catch these: it reports
`unique` for a lone result wherever on earth it is, because its job is choosing between
candidates, not checking one against the world.

So the clause becomes the **area**, resolved separately, and the head is kept only if it
landed within the same 100 km the geocoder already uses for a hint. Trying areas
**most-specific-first** doubled the yield on its own (3.3% → 8.3%): a country centroid
confirms nothing at a hundred kilometres, and anchoring "Kladruby Monastery, Kladruby,
Czech Republic" to the country rejects a correct row that the village next door confirms.

Two refusals earned their place the same way: `head_is_a_common_noun` ("the alley at the
corner of…" reduces to "alley", which Wikidata places in Israel) and
`road_is_a_line_not_a_point` ("A82 at Rannoch Moor…" reduces to "A82", whose point is the
road's southern end in Glasgow — 80 km away, on the right road and in the wrong place).

**The lesson for the handoff:** a measurement of a shared production table is a snapshot,
not a fact. Two numbers in this log were already stale when they were written, and both
were stale because another branch was working the same rows.

## [2026-08-08] decision | The queue got its first verdicts, and the count that mattered was not 30,257

**Object**: `app/lib/submission-review.mjs`, `scripts/review-submissions.mjs`,
`app/api/locations/route.js`, `app/lib/submission-places.mjs`
**Scenario**: feature · **Outcome**: ✅ success

"30,257 rows, zero reviewed" reads as a clicking problem. Measured before writing
anything, it is not one, and three numbers say why.

**The 30,257 geolocated rows are 30,153 MovieMaps rows and 104 others.** Their names are
clean — 22 characters on average, two rows over twelve words in the whole set — and their
coordinates are one per place: **3,187 of 3,313 name-clusters hold exactly ONE distinct
point**. So the obvious offline check, "do the rows agree with each other", proves
nothing; they are the same number copied, not independent observations. Everything that
would actually settle such a row needs the network.

**13,841 rows have no coordinate, and mostly cannot get one, because the name is a
caption.** 47% of movie-locations names run past twelve words and 54% still carry the
`<Film> location:` prefix the extractor was meant to cut — which is why **zero** of its
5,783 rows are geocoded, and reelstreets has 27 of 8,063. That is our extraction failing,
not the source lying, and the review says so per row instead of burying it.

**So a human queue of 30,257 rows is not a product** — the reviewer would hold no more
information than we do. What shipped is the verdict itself: mechanical refusals, a
source-class rule for claims a stranger can already check, and the weighted path for the
signals the resolver in another branch is producing.

**Applied to production: 90 verified, 914 rejected.** 53 plaques (the sentence is
engraved on a wall at the coordinate — nothing else in the corpus is checkable that
cheaply), 10 filming permits (the city that issued it is the authority), 27 rows carrying
both a resolved Q-id and a statement. Rejected: 161 rows named "Google Maps" and kin —
the caption of a map link — and 753 whose name is a photo credit, "Wikimedia /
Alexanderm14".

**Two rules were wrong first, and the live data said so both times.**

`wikidata_entity` is a CLAIM signal in `place-review.mjs` and that is right there and
wrong here. For a place discovered from a work's Wikidata statement, the entity IS the
claim. For a queue row the Q-id is found the other way round — by asking what sits at the
coordinate the scraper gave — so it proves the BUILDING exists and says nothing about
whether a film was shot in it. It also scores 0.6, exactly the threshold, so without the
correction 29 rows would have published "filmed here" on the strength of "this address is
real".

And `cited_source` first demanded that the sentence name the place it was filed under.
Checked against real rows it was wrong in both directions: *"Bridge used in the first
episode of series 1"* PASSED for Vauxhall Bridge on the word "bridge", while *"Jim wakes
up from a coma in an abandoned hospital"* FAILED for Central Middlesex Hospital, which is
a real statement about a real row. Prose does not repeat its own heading. What is worth
excluding is the row that states nothing at all — `Source: Wikipedia`, `Source: IMDb` —
and that is what it does now.

**A verified row would have vanished off the map.** `/api/locations` filtered
`status = 'pending'`, so believing a submission deleted it. Now it filters *not rejected*,
and a checked row reads "Source checked" with the reason instead of "not yet verified by
us". It is still a candidate and still outside the graph, and the card says both.

**Only the decisive verdicts are stored.** A pending row's reason — no signal yet, no
coordinate, the name is a caption — is derived and goes stale the moment a Q-id lands or
the extractor is fixed. Writing 42,884 of those would stamp `reviewed_at` on rows nobody
decided anything about, and the queue would report itself as reviewed when all that
happened was a label. One script run re-derives them.

**Reversible in one statement**, and the script prints the full breakdown every run.

## [2026-08-08] incident | Another session is live in the same production database

**Object**: `location_submissions`
**Scenario**: chore · **Outcome**: ⚠️ carried forward

Found while measuring the queue: the worktree `skype-ai-openrouter-movie-maps-bffab0`
applied `submission_resolution_and_corroboration` to production at 21:34 — ten minutes
after this session's own migration — and is running a Wikidata resolver against the queue
right now. Its columns `wikidata_id` and `corroborated_by` exist in the live database and
in **no file**; the count of resolved rows went 0 → 20 → 34 across three measurements
forty minutes apart, and the table lost 210 rows to its deduplication in the same window.

**That migration is deliberately NOT captured into `supabase/migrations/` here**, unlike
the thirteen captured earlier today: it belongs to a branch that has not merged, and
committing it from this side would collide with its own PR. It is drift with a known
owner, which is a different thing from drift with none.

Practical consequence for anyone measuring the queue: **quote the time.** Numbers in this
log entry and in `submission-review.mjs` are as of 08.08 and were already moving as they
were written.

## [2026-08-08] incident | The graph could not be written to, and had not been since 31 July

**Object**: `app/api/resolve/route.js`, `supabase/migrations/20260808010100_*`
**Scenario**: bug · **Outcome**: ✅ fixed · #129

Found while working #129 on paper, not while looking for it.

`20260731234121_scene_links_allow_revisits` replaced `unique (work_id, place_id,
relation_kind)` with two **partial** unique indexes so a story could revisit a place
across scenes. The reasoning in that migration is careful and right about NULLs on
Postgres 14. It missed that PostgREST sends `ON CONFLICT (work_id, place_id,
relation_kind)` with **no WHERE clause**, and Postgres cannot infer a partial index from a
bare inference clause. Probed against production:

```
ERROR 42P10: there is no unique or exclusion constraint matching the ON CONFLICT
specification
```

`/api/resolve` is the only write path into the canonical graph. It has been failing on
that upsert for eight days — *after* the Wikidata round-trips succeed, so the route looks
like it is working. The graph has stood at **92 links and 70 places** the whole time while
the review queue grew to 44,098 rows, and nothing reported it.

**Fixed by a FULL index with `nulls not distinct`** — Postgres 15 gained it, this database
is 17.6. Inference works again and the guarantee the split protected is intact: two
scene-less rows for the same triple still collide, because their NULLs no longer compare
as distinct. Verified by probing the real database inside a rolled-back transaction.

**The lesson, and it is the second time this project has paid for it:** a schema change
that is correct in SQL can still break the client that talks to it. `on_conflict` is a
promise about an index shape, and nothing in the database tells you who relies on it.

## [2026-08-08] decision | A fact has its own identity, its own payload and its own sentence

**Object**: `supabase/migrations/20260808010000_*`, `20260808010100_*`,
`app/lib/facts.mjs`, `app/lib/work-profile.mjs`, `app/api/work/route.js`
**Scenario**: feature · **Outcome**: ✅ success · #129 · [[fact-architecture]]

Step 1 of #129 asked for the schema to be worked through **on paper** first, against real
examples. Ten were written out and six of them could not be expressed —
[[fact-architecture]] holds the table. They cluster: every one appears the moment a source
states **a specific claim, with a date, in a sentence**, which is exactly what plaques
(#125) and music (#128) are.

**Break 1 — one row per (work, place, kind).** Abbey Road plus The Beatles plus "recorded
here" was one row for twelve recordings. A fact now carries `about` (which album, which
episode, which scene) and `about` is part of the uniqueness key, so two facts of the same
kind at one place are legal when they are about different things and still illegal when
they are not. Proved on the live database, rolled back: three facts of the same kind at
one place, told apart by `about`.

**Break 2 — a fact about a person pinned to a work.** Rowling's café was seven rows, one
per book, with the evidence copied seven times, and the eighth book would have made it
eight. `creator_place_links` now exists with the same evidence contract the work facts got
on 05.08: no source, no fact, checked at commit. It reaches a work through
`work_creators`, and `work_facts()` uses `exists` rather than a join so a person who both
wrote and directed does not contribute every fact twice. Proved live: two roles, one fact
on the card.

**And the sentence.** `placeRole()` builds the card's phrase from the relation kind, which
was the only option while a fact was a bare Wikidata triple. A plaque hands over the whole
sentence already written on the wall, and turning *"J. K. Rowling wrote some of the early
chapters of Harry Potter in the rooms on the first floor of this building"* into "Where the
author worked" throws away the part somebody crossed a city to read. Stored wording is now
printed **verbatim** — trimmed and nothing else, because a quote that has been tidied
cannot be checked against the wall it came from.

**Degree of separation, computed once in SQL.** 0 the work itself, 1 its people, 2 what
influenced it. 0 and 1 may enter a route; 2 is "nearby, and here is why". Without it,
"Harry Potter places" becomes "places connected to anything Rowling ever touched" without
anybody deciding to make it so.

**Not done, deliberately:** `work_place_links` was NOT renamed — eight stored functions
reference it by name and function bodies do not follow `ALTER TABLE RENAME`, so a rename
would silently break every map RPC on the demo path. And #129's single polymorphic fact
table was not built: two typed tables keep the foreign keys, and the `place_facts` view
gives the one read surface the proposal was really after.

Wired, not shelved: `/api/work` now answers from `work_facts()` in one call. 874 tests.

## [2026-08-08] update | Thirteen migrations existed in production and in no file

**Object**: `supabase/migrations/` (13 new files)
**Scenario**: chore · **Outcome**: ✅ success

The handoff warns that "the database has rules the repo does not describe". Measured:
`supabase_migrations.schema_migrations` held **13 migrations with no file** —
`map_points_rpc_geometry_bbox`, `map_works_with_poster`, `map_works_with_ratings`,
`works_mc_path`, `tts_cache_bucket`, `place_frames`, `scene_links_allow_revisits`,
`scene_stop_precision`, `works_source`, and the reelstreets and movielocations pairs.

All 13 are now files, verbatim, under their live version numbers with a header saying
where they came from. One of them turned out to contain the outage above, which is the
argument for doing this at all: a rule you cannot read is a rule you cannot check.

`scenemap_initial_schema` (14th) was deliberately **not** captured — its tables are
dropped by `content_graph`, so the file would recreate dead history, and its comments are
in Russian, which the repo does not allow.

## [2026-08-07] ingest | movie-locations.com, and three defects caught at the door

**Object**: `tools/scraperai/{movielocations,crawler}.py`,
`app/lib/movielocations-source.mjs`, `scripts/ingest-movielocations{,-works}.mjs`,
`scripts/ingest-reelstreets.mjs`, `supabase/migrations/20260807165200|165213`
**Scenario**: ingest · **Outcome**: ✅ success
**Code changes**: this commit

**A fifth source that needs no model at all.** movie-locations.com writes its
captions as "<film> filming location: <scene>: <address>", so a regex finds the
place during the scrape — no rate limit, no 14 hours, no chance of an invented
place. 1,870 films, 6,200 locations, every one photographed, every film with a
year. 657 works created and 5,783 submissions across 1,474 works.

**1,590 of 1,870 films matched, 85%, against ReelStreets' 7.5% on its first
run.** The matcher is the same one, unchanged. What changed is the catalogue: it
had already grown past 7,000 works, so a new source finally has something to
attach to. Worth remembering when judging the next source by its match rate.

**Three defects, none of which announced itself.** 519 of 1,870 records — 28% —
arrived as mojibake because the site declares UTF-8 in a `<meta>` tag and sends
no charset header, so `requests` follows RFC 2616 and assumes ISO-8859-1. "Léon"
was on its way into the catalogue as "LÃ©on", and the cache held the mis-decoded
text too, so it had to be dropped and the site re-harvested. The crawler now
trusts the header when it says something and the document when it does not,
which is right for every site rather than this one.

The other two were caught by their own output. A bracketed alternative title —
"Harry Potter And The Philosopher's Stone (…Sorcerer's Stone)" — did not match
the work we already hold and was proposed for creation, which is exactly the
duplicate the works ingest is written timidly to avoid. And the ingest died on
"ON CONFLICT DO UPDATE command cannot affect row a second time" because this
site lists "Transformers: The Last Knight" twice, both entries matched one work,
and `(work_id, place_key)` is a global key while the dedup was per film. The
ReelStreets ingest carried the same latent bug and was fixed with it; it had
simply not met a collision yet.

**A concurrent session added a sixth kind while this landed.** `open_plaques`
rewrote the same evidence constraint. Verified against the live database before
shipping: all six kinds appear in both the enum and the constraint, so neither
session's branch was lost.

**Updated**: `wiki/concepts/movielocations-source.md` (new), `wiki/index.md`,
`test/movielocations-source.test.mjs`

## [2026-08-07] decision | Handoff rewritten to the state that actually exists

**Object**: `wiki/handoff.md`, `wiki/sources/commemorative-plaques.md`
**Scenario**: chore · **Outcome**: ✅ success

The handoff a session leaves behind is read by someone with no memory of it, so it is
worth only as much as its worst wrong number. Three were wrong and are corrected.

**"811 titles we do not hold" was never a measurement.** It came from a Title Case sweep
that also produced "The Hospital" and "Junior High School". The honest figure is **49
candidates, 13 resolvable** — and the difference matters because 811 makes plaques look
like the next volume lever when they are not. The page said it, the source page said it,
and both now say what was measured.

**The next volume lever is the person path, and it is blocked on an empty table.** 2,952
plaques name 1,479 creative people with Wikipedia links; reaching their works needs
`creators` / `work_creators`, which hold nothing. That is a SOURCE problem, not a rules
problem, and calling it correctly is what stops the next session from tuning a matcher
that is already right.

**The queue is the largest unfinished thing in the project**: 30,257 geolocated rows
across 6,075 works, **zero reviewed**. Showing them as clearly-labelled candidates was
this session's fix and it buys time; it is not a decision per row, and the handoff now
says so in those words.

Also recorded where it will be found: a merge into `main` does not reliably deploy
production and `commits/<sha>/status` goes green on the Preview check; constraints exist
in the live database that no migration in git describes; and the Open Plaques dump ships
its own Null Island.

## [2026-08-06] ingest | ReelStreets: prose a model had to read, and a 20/min ceiling

**Object**: `tools/scraperai/{reelstreets,extract_places,state}.py`,
`app/lib/reelstreets-source.mjs`, `scripts/ingest-reelstreets{,-works}.mjs`,
`supabase/migrations/20260806143719|143733`
**Scenario**: ingest · **Outcome**: ⚠️ partial — 465 of 3,536 films extracted so far
**Code changes**: this commit

**A fourth source, and the first whose addresses are sentences.** ReelStreets
gives 3,536 films and 95,258 captures with no IMDb id and no coordinate; only
1.5% of captions end in anything postcode-shaped, and one of the samples is a
studio set rather than a place. So a model reads the place out of each caption —
once per film, batching ~25, so 3,536 calls rather than 95,258 — and names it
only. The geocoding cascade locates, separately. What ReelStreets has that
nothing else does is 53,126 photographs of the place as it is today.

**Three failures worth writing down, all of which only appear at scale.** An
early prompt asked for a `kind` field beside the place; on films with 40+
captions the free model silently stopped emitting it and every real place was
recorded as unknown — 0% real, and it looked like a working run. Removing the
redundancy rather than working around it took it to 89%. Malformed JSON
reproduced byte for byte on retry at temperature 0, so batches now **split**
instead of repeat. And `Connection error` was landing in the "model could not
serialise this" branch, discarding 110 captions across 8 films before anyone
noticed; transient errors now back off and retry.

**The 20/min ceiling is per account, not per model.** OpenRouter's
`free-models-per-min` is a shared bucket, so switching to another free model —
including the cheap Chinese ones — changes nothing. Paid options were measured
rather than chosen off the price list: `ling-2.6-flash` is twenty times cheaper
than `qwen3.7-flash` and matches its recall, but drops the postcode, which is the
difference between an address a geocoder resolves and a street name repeated
across a city. The free model keeps it, so free won on quality as well as cost —
at 4 films a minute, 14 hours.

**Incremental collection, per Nikita 2026-08-06.** Both sites expose the right
signal — MovieMaps dates every sitemap entry, ReelStreets' API takes
`modified_after` — but timestamps lie in both directions, so `state.py` also
fingerprints what was extracted. The ReelStreets fingerprint covers the captions
alone, so a film that merely gained a photograph is not re-read by the model.
That is where it pays: a full pass is 14 hours, forty changed captions is
seconds.

Result: 354 works created, 8,063 submissions across 380 works, all `pending`,
every one with imagery. The works ingest creates only where no work with that
title exists, because with no external id there is no unique index to lean on —
verified after the fact that none of the catalogue's 159 duplicate
`(title_norm, year)` groups involves a row it created.

**Updated**: `wiki/concepts/reelstreets-source.md` (new), `wiki/index.md`,
`.gitignore`, `test/reelstreets-source.test.mjs`, `scripts/set-openrouter-key.sh`

## [2026-08-05] ingest | MovieMaps: 18k geocoded places, and a licence nobody wrote

**Object**: `tools/scraperai/`, `app/lib/moviemaps-source.mjs`,
`scripts/ingest-moviemaps.mjs`, `scripts/ingest-moviemaps-works.mjs`,
`scripts/check-service-key.mjs`, `supabase/migrations/20260805003943|003954|120555`
**Scenario**: ingest · **Outcome**: ✅ success
**Code changes**: `d1d9077`, `b5720e6`, `9f8540b`, `cbffe3f`

**The coordinates were never in the HTML.** MovieMaps draws its map client-side, so a
parser reading the rendered page gets names and no points. Every detail page ends with
the call the site makes to its own JavaScript — `moviemaps.loadPublic('MovieDetail', …)`
— carrying coordinates, city, country, Street View camera pose and the fictional name
each place plays. One movie page geocodes an entire film. Reading that instead of the
markup is the difference between a gazetteer with invisible holes and 18,048 locations
where **every single one** has both a coordinate and a street address. Full harvest:
24,089 pages, 0 errors, 102 minutes, 90,764 frames.

**The site publishes no licence at all** — /about, /terms, /legal and /copyright all 404.
So every row carries `source_license = 'unstated'`: not a guess at a permissive one, and
not the `CC BY-SA 4.0` default removed when [[film-permits]] landed, for exactly this
reason. A MovieMaps row is a lead, not licensed content. Its 90,738 frame links are
stored for the **reviewer** and never enter `work_images` — that is the Film-Grab
refusal in [[moviemaps-source]]'s sibling page applied, not waived: a permissive footer
grants nothing when the copyright is the studio's, and here there is not even a footer.

**A CASE with no ELSE let a whole source owe no evidence.** Adding `moviemaps` to
`submission_source_kind` opened a hole in the provenance rule written one migration
earlier: the evidence CHECK is a CASE over `source_kind` with no ELSE, a CASE that
matches nothing returns NULL, and a CHECK treats NULL as **passed**. Every moviemaps row
would have satisfied the rule by not being named in it. It now ends in `else false`.

Two more worth keeping. **A check that ran a select proved nothing** — `works` is
publicly readable, so the anon key passed the "can this key write" test; it now probes a
write and reads the JWT's own role claim. And **`works.source` had to exist before the
import**, because the catalogue was 15 deliberate rows and became 6,044; without the
column nobody could later tell a curated work from a scraped one.

Result: 6,029 works (5,380 films, 649 series) and 30,170 submissions, all `pending`,
reconciling exactly with the harvest — 30,386 links less 216 duplicate place keys. The 15
curated rows kept their `wikidata_id` and `tmdb_id`; the works ingest inserts and never
updates.

**Updated**: `wiki/concepts/moviemaps-source.md` (new), `wiki/index.md`,
`wiki/sources/source-evaluation.md`, `.gitignore`, `test/moviemaps-source.test.mjs`

## [2026-08-05] ingest | Titles on plaques became works, and the rules that made them true

**Object**: `app/lib/plaque-title-resolve.mjs`
**Scenario**: feature · **Outcome**: ✅ success · #125

The plaque ingest could only link to works we already held, and that was the ceiling: of
853 titles named on plaques stating production, **811 were works we did not have**. This
resolves the title in Wikidata and creates the work carrying its q-id from birth.

**The extractor first.** A crude Title Case sweep produced those 811, and they include
"The Hospital", "Junior High School" and "Town & Country". Tightened to quoted strings
and titles introduced by their kind ("the classic film X"), the same 140 plaques yield
**49 candidates** — a number small enough to be checked by eye, which is the point.

**Then three rules, and each was added because the previous version was wrong in a way
that looked right:**

| rule | resolved | wrong among them |
|---|---|---|
| exact title + is a film/series/book | 27 | 7 |
| + the year written on the wall | 18 | ~4 |
| + the title beside the claim | **13** | **0** |

The instructive failures: **"The Lady Vanishes"** resolved to the 1976 remake although
the plaque is about Gainsborough Studios **1924-1949**; **"Taj Mahal"** to a 1963 film
although the plaque names a hangar in San Antonio; **"Decoration Day"** to a 1990 film
although the plaque is about a cemetery tradition. Two years on a plaque are a RANGE, not
two points — that is how The Wicked Lady (1945) was being rejected while the 1983 remake
was not. And with no year at all, a match is only safe when exactly one work carries the
title, because there is nothing to disambiguate with.

**The verb chooses the kind.** "Zane Grey, the prolific author of western novels, lived
here … Riders of the Purple Sage" is about the NOVEL; the 1918 adaptation would have the
author writing a film he never made.

**Written to the database, and the upsert matters as much as the insert.** Five of the
thirteen already existed here under an IMDb id or a unique title, so they were ENRICHED
with their Wikidata id rather than duplicated; eight are new. Works carrying a Wikidata
id went from **15 to 28**. A title matching two of our rows is left alone — guessing
which is the 1945 film is the mistake the year rule exists to prevent.

**Live:** 53 plaque rows across 40 works. The new ones answer on production — The Wicker
Man at Whithorn Library, You Only Live Twice at the Duck Inn where Fleming wrote it,
Dial M For Murder at Ifield Green, Finnegans Wake at Bognor Regis, Crime and Punishment
at Dostoevsky's flat on Kaznacheiskaya.

## [2026-08-05] ingest | Plaques on the map: 43 places where the quote is on the wall

**Object**: `app/lib/plaque-source.mjs`, `scripts/ingest-plaques.mjs`,
`supabase/migrations/20260807020000_*`, `20260807020100_*`
**Scenario**: feature · **Outcome**: ✅ success · #125, PR #138

Coverage work, and the honest headline is that **plaques raise quality, not volume**.
47,064 plaques carry a coordinate; after the rules, 50 of them state something about a
work we hold, and 43 rows survived deduplication into the live queue across 31 works.

**The rules ARE the feature, and each was measured on the whole world dump:**

| rule | hits |
|---|---|
| normalised substring | 4,643 — "the club", "the beach", "the office" |
| + case-sensitive on the original text | 346 |
| + the claim word within sixty characters | **46, and they are real** |

Without the last one a pub called The Crown is the series The Crown, and a
cinematographer's credit list ("Among his film credits are Oklahoma, Doctor Dolittle,
The Graduate") becomes four filming locations nobody claimed.

**Refused before anything else:** 6,269 Stolpersteine and kindred memorials, 1,413 of
them inside the phrase "lived here" — the phrase a naive filter keeps.

**Three faults in the data itself**, each now a guard with a test. The dump carries
**Null Island**: the Majestic Cinema in Leeds arrives as `latitude 0.0` with a correct
longitude, and `finiteOrNull` cannot catch it because 0 is finite and a legal latitude.
Some rows name the place `?`. And `organisations` is a JSON array written as text, which
rendered as "Plaque erected by []".

**Stored: the claim SENTENCE, not the wall.** The One Tun's inscription runs to nine
hundred characters about saffron crops with the Oliver Twist claim in the first line —
the same rule the Wikipedia extractor already follows, for the same reason.

**Live now:** Midsomer Murders gained five pubs, Groundhog Day three Woodstock landmarks,
plus Brief Encounter at Carnforth Station, The Railway Children at Oakworth, The Wicker
Man, A Clockwork Orange, Billy Liar, Gainsborough Studios, Local Hero at the Pennan Inn,
Moby Dick at Youghal.

**Two paths measured and NOT taken**, so nobody re-measures them. Matching a person's
plaque to their works through Wikidata gives 1,547 works for the 25 most-plaqued people
and only **11 of ours** once the kind has to agree — Dickens wrote the NOVEL Oliver Twist
and our row is the film. And the ceiling is not the matcher: of 853 titles named on
plaques that state production, **811 are works we do not hold**. The lever for volume is
creating those works from an identifier, not widening this filter.

**Drift again:** the live evidence CHECK already carried `reelstreets` and
`movielocations` branches that exist in no committed migration. Rewriting the constraint
from what the repo knew was rejected by 8,063 rows — a constraint is written against the
database that exists.

## [2026-08-05] update | Coverage measured, and the map stopped hiding what we already know

**Object**: `app/api/locations/route.js`
**Scenario**: bugfix · **Outcome**: ✅ success
**Code changes**: `#136`

The owner asked how many works have fewer than five places. The answer led straight to a
bug that was hiding a third of the base.

**The queue, exactly.** 6,394 works have rows; **78.7% have fewer than five geolocated
places**, the median is 2 and the mean 4.7. The distribution is a long thin tail: 5.3%
have none, **39.8% have exactly one**, 17.1% have two, 16.5% three or four, and only 8.3%
have ten or more. Split by kind: films 82.5% under five (median 2), series 45.5% (median
5, and one series holds 961).

**But the map answers from three sources**, so the queue's number is not what a person
sees. Measured end to end on production, fourteen works drawn at random from the thin
buckets: live sources ADDED places to ten of the fourteen — Altered States went from 3 to
16, The Invisible Man from 1 to 6.

**And four of the fourteen returned nothing at all**, although we hold their places. The
queue was only ever consulted after Wikidata had identified the work, so when Wikidata
does not know the title — "The Drive of Life" is not there under that name, "Wild West
Tech" is a television documentary our records call a film and the type check refuses
every candidate — the product stayed silent about places it already had. The same failure
this session keeps finding: work that never reaches the live path.

Both empty paths now ask our own records first, matched on title and kind, labelled
"matched by title" on every card, with `matched_work` saying "from our own records — not
identified in Wikidata".

**After: 0 empty of 14** (was 4), and the juror scenario is 0 empty of 24 with a median
of 1.26s.

**Deployment lesson, and it cost the verification.** See [[deployment-pipeline]]: of four
merges into `main` in forty minutes only two produced a Production deployment, and
`gh api commits/<sha>/status` goes green on the PREVIEW check. Production was serving an
hour-old commit while the poll said success. Ask for the environment by name, and use
`gh workflow run "Deploy production"` when it has not fired.

## [2026-08-05] rule-change | English everywhere, including GitHub

**Object**: `AGENTS.md`, `wiki/log.md`, four issues and seven pull requests
**Scenario**: decision · **Outcome**: ✅ success

Owner's instruction (05.08): **the project is in English — the repository AND GitHub.**
This replaces the earlier convention recorded in the handoff, "repo in English, GitHub
issues in Russian", which was followed for issues #125, #127, #128, #129 and for the
titles and bodies of PRs #122, #123, #126, #130–#133. All of them are rewritten.

Five log entries written earlier today in Russian are translated here as well, along
with `wiki/index.md` and the correction note in `wiki/sources/source-evaluation.md`.

**What stays in Cyrillic, deliberately.** It is data, not prose:
`wikipedia-source.mjs` holds the Russian section names the extractor queries
("работа над картиной", "съёмки" …) — removing them removes a language edition; and
`place-dedup.mjs`, `place-precision.md` and two tests use "Красная площадь" as the
example that proves the name normaliser keeps non-Latin alphabets instead of emptying
them. Both would be broken by translation, not improved.

**Merge commit subjects on `main` are still Russian** — seven of them, from today. They
are rewritable only by rewriting the branch's history, which is destructive and is the
owner's call.

## [2026-08-05] decision | The queue reached the map, and the owner ruled on MovieMaps

**Object**: `app/lib/submission-places.mjs`, `app/api/locations/route.js`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: `#132`

The owner set the bar: the prototype must be FULLY working — not a demo on fifty films,
but the whole base we collected. Measuring the gap showed how far off that was.

**The measurement.** The database holds **38,270 submissions, every one `pending`, 30,212
with a coordinate, across 6,054 works** — and **no route in `app/` reads
`location_submissions`**. The live map answered from Wikidata alone, so a title search
found places for **15** works while the ingest had facts for six thousand. Everything
previous sessions pulled in was sitting in the dark.

**The bridge is the IMDb id.** A work matched in Wikidata carries P345; the ingested works
carry `imdb_id` — 6,041 of them, covering 30,189 geolocated rows. Wikidata q-ids cannot do
it: only 15 of our works have one.

**They arrive as candidates.** Hollow pin, "not yet verified by us", link to the source —
the same treatment the inverted search got the same day. They never enter `places` or the
graph. Bounded: nearest to the viewport first, twelve per work (Person of Interest alone
has 961 rows), deduplicated against both earlier searches.

**On production:** Notting Hill 10→15, The Dark Knight 14→26, Inception 20→34, Sense8
2→14, Harry Potter 17→26. Parasite, which has no P915 at all in Wikidata, got a real
Seoul street from the queue.

**The owner's decision on MovieMaps.** The session that ingested those 30,161 rows wrote
in its own research: "A MovieMaps row is a lead: strong enough to put in front of a
reviewer, not licensed". Showing publicly is a different act from storing, so it was
asked rather than assumed. The decision: **show them as unverified candidates.**

The grounds, all measured: moviemaps.org has **no terms page at all** — `/terms`,
`/legal` and `/copyright` are 404, so no prohibition exists to honour (which is what
separates it from reelstreets, whose terms exist and forbid); we take **facts** — a place
name and a coordinate — not their prose or their images; every row is labelled unverified
and links back; the project is not commercial.

## [2026-08-05] update | The juror scenario: 24 favourite films, three empty maps, zero after the fix

**Object**: `app/lib/location-search.mjs`, `app/api/locations/route.js`
**Scenario**: bugfix · **Outcome**: ✅ success

The owner stated the demo's acceptance in one sentence: **someone on the jury names their
favourite film, we type it in, and it is there — with no doubt that we have it.** Measured
on production before touching anything, 24 well-known titles: **three came back empty** —
Parasite, Spirited Away, Skyfall. The causes were different and both were worth fixing.

**First: the wrong entity wins.** `wbsearchentities` ranks by label match and nothing
else. "Skyfall" returns Adele's song, her lyric video and the soundtrack — **the film is
not in the top eight at all**; "Parasite" returns a parasitology journal, two video games
and the biological concept. The type check does not save it: a music video IS a film in
Wikidata's hierarchy, so the lyric video passes and answers with nothing.

What separates them is fame — sitelink counts: Skyfall film 78 against song 36 and video
2; Parasite film 81 against the concept 46; Spirited Away film 109. The candidate list is
now 15 deep and ordered by `wikibase:sitelinks` before the type check. **Type still has
the last word** — a famous song can lead the list and still be refused for not being a
film. This also closes the handoff's long-standing "Skyfall resolves to Adele's lyric
video": 0 places before, 20 after, 13 of them in London.

**Second: the work genuinely has no places.** Spirited Away and Parasite carry no P915 at
all — one is animation, the other built its sets. An empty map does not read as "nobody
recorded the locations", it reads as "we do not have that film", which is the one
impression this product cannot afford. There is now a ladder: narrative location (P840),
then country of origin (P495), each rung saying what it is — "Parasite is set in South
Korea. No exact filming locations are recorded for it yet". A country renders as an area,
never a doorway.

**After: empty for 0 of 24.** 824 tests green.

## [2026-08-05] rule-change | Not a commercial project — which changes some refusals and not others

**Object**: `wiki/sources/source-evaluation.md`, issue #127
**Scenario**: decision · **Outcome**: ✅ success

The owner clarified (05.08): **this is a student demo and it is not sold.** The goal is to
show a jury what can be built with AI, not to reach a market. So the note "SuperPoint and
SuperGlue are refused over their non-commercial licence" was written under a wrong premise
and is withdrawn.

**What that changes.** Restrictions of LICENCE TYPE — CC BY-NC, non-commercial model
weights — stop being blockers while nothing is sold: SuperPoint/SuperGlue, MusicBrainz
supplementary data (CC BY-NC-SA), non-commercial Fandom wikis. Their conditions are
honoured as written — attribution, share-alike — and the whole thing is revisited the
moment selling is discussed.

**What it does NOT change, and the difference is the point.** A prohibition in terms of
use forbids the ACT, not the earnings: scraping IMDb, MovieMaps or Reelstreets stays
forbidden whether or not money changes hands. And "the source has no rights to grant"
(Film-Grab and similar frame corpora) stays too: non-commercial use of somebody else's
work without rights is still use without rights.

The rule in one line: **a licence says on what terms you may; a site's terms say whether
you may at all.** The first depends on commerce, the second does not.

The practical gain is modest — ALIKED + LightGlue under Apache/BSD already cover what
SuperPoint/SuperGlue do. The real gain is elsewhere: Fandom's stop lists open up as DATA
rather than only as a recall benchmark.

## [2026-08-05] decision | Four directions the owner set: photo verification, music, facts, plaques

**Object**: issues #125, #127, #128, #129
**Scenario**: research · **Outcome**: ✅ success — researched and recorded, no code started

Everything below was measured with live queries and licences read at the source.

**#127 — verifying a place from photographs.** The headline: ready technology covers
exactly half. Locating a photograph is solved and free — **MegaLoc** (MIT, CVPR 2025),
**LightGlue** (Apache-2.0) + **ALIKED** (BSD-3), hloc, StreetCLIP. The other half is
solved nowhere and is our product: those systems answer "where was this shot" with a
probability, while our question is "is it true that film X was shot at address Y, and what
proves it". The difference is practical: we hold a hypothesis (far cheaper than searching
the planet), we need a **countable number of matched points** rather than a model's
opinion, and we are **allowed to answer "we don't know"**. Half the pipeline is already
written: `scene-frame-match`, `still-classify`, `mapillary` (with `compass_angle`),
`building-snap`, `place-review`, `grounding`, `isMatchablePlace`.

**#128 — music as a kind of work.** The owner decided we take it. Measured: Wikidata's
`P483 recorded at` gives **5,464 recordings whose studio has a coordinate** (every early
Beatles track → Abbey Road), music videos with `P915` number 111, UK plaques with a
musical subject 1,248. MusicBrainz: core data CC0, supplementary CC BY-NC-SA. Personal
library: **Last.fm reads a listening history from a nickname with no user auth**
([[personal-collections-matrix]]); Spotify allows five test users in dev mode; Apple Music
wants $99.

**#129 — the architecture of facts, and this is the important one.** The schema expresses
half of what the product needs, and both breaks are visible without code. First:
`unique (work_id, place_id, relation_kind)` **forbids a second fact of the same kind** —
Abbey Road and The Beatles is one row for twelve recordings. Second: a fact about a person
is pinned to a work — Rowling's café is seven rows with the same evidence copied seven
times, because `creator_place_links` does not exist. Proposed: one fact table with two
kinds of subject, so the work card and the place card become one query read from
different ends. Plus a **degree of separation** (0 about the work, 1 about its person, 2
about what influenced it) visible in the interface — without it, "Harry Potter places"
quietly becomes "places connected to anything Rowling ever touched".

**Updated**: `wiki/sources/commemorative-plaques.md` (#125 recorded separately)

## [2026-08-05] ingest | Plaques on facades: the quote is already written on the wall

**Object**: `wiki/sources/commemorative-plaques.md`, issue #125
**Scenario**: research · **Outcome**: ✅ success

The owner's observation: the round plaques in London and Edinburgh say "filmed here",
"recorded here", "written here". Checked with live queries — the source exists and it is
better than anything before it.

**Open Plaques, licensed PDDL — public domain.** Stronger than the ODbL and CC BY-SA this
project already relies on. Dumps in CSV/JSON/GeoJSON; they ask people not to crawl.
55,115 plaques, **47,064 with a coordinate**; the UK holds 17,371 and every one carries
its inscription. A second, independent source is OSM (`memorial=plaque`): London 1,844,
Edinburgh 172, through the same Overpass that already backs `/api/access`.

**Why it fits perfectly:** the project's rule is a quote checked verbatim, and here the
quote IS the object — it is already in the `inscription` field. And it lands on "where it
was written or made": the Rowling plaque in Edinburgh, `My Beautiful Laundrette ... was
filmed on this road`, `Hunky Dory & Ziggy Stardust ... were recorded here`, Bowie in
Berlin. Plaques are also building precision at a street address — the rung Wikidata almost
never gives.

**Ours by subject role (UK):** film 538, music 1,248, books 1,802, 3,187 unique.

**Two refusals, both measured, both coded before anything else.** The dump contains
**6,269 Stolpersteine** and similar memorials to victims of Nazism, 1,413 of them inside
the phrase "lived here / wohnte" — they do not go into a walking tour, and they are
excluded explicitly and with a test. And a name is not an identifier: `Bowie` over the
world dump returns a hundred Texas markers about Jim Bowie and Bowie County.

**Open question for the owner:** music is a new kind of work. `work_kind` knows
film/series/book, musicians are the largest group of plaque subjects, and "this album was
recorded here" is neither a filming location nor a narrative one.

## [2026-08-05] decision | Shipped, and a merge turns out to be a release

**Object**: `wiki/entities/deployment-pipeline.md`
**Scenario**: deploy · **Outcome**: ✅ success

PR #122 merged into `main` (`ea91220`) and the three wired modules are live at
https://codex-hackathon-starter.vercel.app — verified on production, not on a preview:
"Harry Potter" from Edinburgh returns 18 places, 8 candidates including Greyfriars
Kirkyard, 15 pins and 3 areas; `/api/access` answers the V&A "open" with its hours and
Doune Castle "unknown".

**The wiki was wrong about what a merge does.** It said production was manual only,
behind a GitHub Actions workflow with a confirmation environment. Measured on this
merge: within seconds GitHub recorded a Vercel deployment in the environment
**`Production`**, and the production URL served a route that did not exist before the
merge. The Git integration is connected, `main` is a production branch, and anyone
merging a PR is shipping to users with nothing gating it.

Also recorded: the Vercel CLI on this machine is logged into a different account
(`nikita-8024`, team `kitpos`) than the one that owns this project
(`walklikeaman1904`), so `vercel ls --scope walklikeaman1904` answers "scope does not
exist" — which reads like a missing project and is a missing login.

## [2026-08-05] incident | Security advisor: what was ours, and what we cannot touch

**Object**: `supabase/migrations/20260805013939_security_advisor_findings.sql`
**Scenario**: security · **Outcome**: ⚠️ partial — 1 ERROR left open, cannot be fixed from our role

Two ERRORs and twenty warnings in the Supabase linter, which the owner was being
notified about. Sorted by whether a stranger with the anon key can do anything with
them, and fixed where the answer was yes.

**Fixed and verified live.** `links_without_evidence` ran with its OWNER's rights —
a view without `security_invoker` bypasses the caller's row-level rules, and nothing
about that view needs it. Ten functions had no fixed `search_path`, and `map_points_in_view`
and friends are called with the ANON key from the browser, so "whatever `places` the
session points at" is a real question. `search_path` is `public, extensions, pg_catalog` —
`extensions` is in the list against the day PostGIS is moved. Plus: the redundant
SELECT policy on `user_library_items` dropped (the FOR ALL policy already covered it),
`auth.uid()` wrapped in a subselect so it is evaluated once instead of per row, and the
three foreign keys that had no covering index.

Advisor after: security 2 ERROR + 19 WARN → **1 ERROR + 9 WARN**; performance 7 WARN → 0.
Verified as `anon` after the change: map_points 17, map_works 14, clusters 11,
remote_points 10, search_works 1 — and the same four routes answer 200 in production.

**What we cannot touch, and did not pretend to.** `spatial_ref_sys` is PostGIS's own
table, owned by `supabase_admin`. From `postgres` we cannot enable RLS on it, cannot
revoke another grantor's grants, and cannot `set role supabase_admin` — all three
attempted against the live database and verified afterwards to have changed nothing.
So the remaining ERROR is real in a specific way worth writing down: **`anon` can
DELETE from the SRID registry through PostgREST.** It is PostGIS reference data rather
than ours, and it is still writable by anybody holding the public key.

The one action that would clear it and the three `extension_in_public` warnings is
getting the extensions out of `public` — and PostGIS does not support `ALTER EXTENSION
… SET SCHEMA`, while dropping and recreating would take `places.centroid` (geography)
and `places.frame_embedding` (vector) with it. That is a database for a linter score.
Left for Supabase support, or for the next project to install extensions correctly.

**Drift found on the way.** Two migrations — `moviemaps_source_kind` and
`moviemaps_evidence` — were applied to the live database through the MCP by another
session and exist in NO branch of this repo. Recovered from
`supabase_migrations.schema_migrations` and committed, so a fresh environment is no
longer missing a CHECK constraint the production database enforces.

## [2026-08-05] update | Three finished modules reached the live path

**Object**: `app/lib/inverted-places.mjs`, `app/api/access/route.js`,
`app/api/locations/route.js`, `app/lib/place-search.mjs`, `app/lib/place-grade.mjs`,
`app/lib/place-access.mjs`, `app/lib/timed-tour.mjs`, `app/components/SceneMapApp.jsx`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: `a7b8ba0`, `bbf4f7a`, `d962a03`

The handoff named the project's most repeated failure — finished, correct work that
never reaches the live path, now five times over — and listed three modules in that
state. All three are called now. 819 tests (was 788), production build clean, each
change verified in a browser.

**The inverted search finds Greyfriars.** Two ordering bugs, both invisible until it
ran. A work's title is usually also its main character's name, so "Harry Potter"
arrived twice and spent two of the six branches — pushing out Lord Voldemort, the ONE
name that graveyard's article contains. And Wikidata returns characters in no order,
so the budget went to the wrong ones in both directions: ranked now by class and by
sitelink count, DESCENDING for invented names (Voldemort was ninth of eleven) and
ASCENDING for real people, because George Washington is an Outlander character and his
273 sitelinks are about him. `wikibase:sitelinks` rather than a COUNT: 698ms vs 2,765ms.
Edinburgh, "Harry Potter": 4 places before, 18 after, 8 of them candidates.

**Nothing arrives as a claim.** A hit says only that a place's article mentions the
work — which is exactly what Thomas Riddell's grave is — so candidates get a hollow
pin, an "unverified" note and a link to the article. Turning one into a claim needs a
quoted sentence checked verbatim; that is still the next step.

**A route now says whether you can get in**, and the design was decided by measuring
first: of twelve stops from tours selling today, OSM knows about four, all in cities
(3 of 4 in London, 0 of 5 in rural Scotland). So `isRoutable` was applied where it
holds — closed is never routed to, confirmed beats unknown in the ranking — and an
unconfirmed stop is carried with its own sentence rather than deleted. Two ways to read
a neighbour's tags as this place's were found by running it: the nearest named feature
to Greyfriars is a gravestone 8 m away, and `namesMatch` accepts one extra word, which
printed "Notting Hill Bookshop" hours as Notting Hill's access.

**A place located to an island is drawn as one.** GROUP_CONCAT over P31, finest type
wins. Three gaps found by watching the live map: candidates have no P31 at all (fixed
with Wikipedia's `pageterms`, so Edinburgh stops being a dot), everything after " in "
is where a place is rather than what it is ("faculty in City of Edinburgh" made a
university building a settlement), and four missing words — "area of", "kirkyard",
"zoo", "market".

**Corrected**: this project believed Greyfriars Kirkyard carried `opening_hours: 24/7`.
It carries no access tag; that reading was the loose-name-match trap, measured twice.

**Updated**: `wiki/concepts/three-axes.md`, `wiki/handoff.md`

## [2026-08-05] rule-change | Provenance is enforced by the database, not by habit

**Object**: `supabase/migrations/20260805010000_provenance_is_required.sql`
**Scenario**: rule-change · **Outcome**: ✅ success
**Code changes**: `4032311`

Owner's rule: when we enrich, we keep the source — which site, which page — so a claim
can always be traced back. It was already the convention and it was already broken.
Measured before writing anything: **92 links, 8 with no evidence row at all.** Checked
against Wikidata, five correspond to real P840 statements and **three do not exist
there** — Skyfall→Hashima Island, Skyfall→National Gallery, Harry Potter→London Zoo.

Those three are probably TRUE — Hashima is the acknowledged model for Silva's island,
the zoo is the snake scene — and that is the argument. With no recorded source there is
no way to tell a right row from a wrong one, and "probably true" is the state this
project exists to refuse.

`place_evidence` now requires an identifiable source (a URL or a statement ref; a
snippet describes a source and cannot replace one), and `work_place_links` requires at
least one evidence row via a **deferred** constraint trigger, so link and evidence write
in one transaction as they actually do. Verified live both ways. Both are `not valid`
rather than retroactive and `links_without_evidence` lists the debt: validating would
fail on rows nobody can now source, deleting them would destroy probably-correct facts,
and an invented citation is worse than visible debt.

Subtlety worth the entry: a deferrable-initially-deferred trigger fires at COMMIT and
cannot be caught by an exception block in the same transaction. The first test reported
the rule was not working when it was.

**Updated**: `wiki/concepts/place-precision.md`

## [2026-08-05] update | Three axes for judging a place, and two relations it could not express

**Object**: `app/lib/place-grade.mjs`, `app/lib/place-access.mjs`,
`app/lib/work-profile.mjs`, `app/lib/scene-frame-match.mjs`,
`supabase/migrations/20260805000000_inspiration_and_replica.sql`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: `f31316b`, `f214602`, `68c8f0d`

**Precision became its own axis** (owner, 2026-08-04): a source saying a film was shot
on an island does not put the island on the map as a point, but as an area where the
exact spot is unknown. Evidence and precision are orthogonal and are never multiplied —
a single number cannot say which is missing, and the fixes are opposite. Fan knowledge
is kept: thin evidence marks a precise place unconfirmed, never hides it.

**Then access became a third axis**, because precision and access disagree in BOTH
directions. Culross and Falkland are villages — coarse precision — and are the two most
walkable stops on a real Outlander itinerary. Midhope Castle is building-precision and
is a ticketed gate on a private estate with an interior shut to everyone. Showing and
routing are therefore different promises: `canShow` admits an unknown, `isRoutable`
refuses it, aimed at the one case where a self-guided map is worse than a coach.

**Two relations the map had to lie about.** `inspiration_for` — Thomas Riddell's grave
is not a filming location and is not where the story is set; the inverted search already
found it and there was nowhere to put the answer. `replica` — the Green Dragon and
Bagshot Row's interior were built for visitors and never shot in. Carried through to
`placeRole` rather than stopping at the schema, and `isMatchablePlace` now refuses all
three never-filmed kinds: a vision model comparing a frame to the Green Dragon would
agree enthusiastically and be entirely wrong, because it was built to look like that.

Three services this session have now reported failure inside a success: Wikimedia's
error in a 200 body, OpenRouter's silently ignored schema, and Overpass answering "the
server is probably too busy" with HTTP 200 and an HTML page.

**Updated**: `wiki/concepts/three-axes.md` (new), `wiki/index.md`

## [2026-08-05] update | The viewport is the question, and the inverted search

**Object**: `app/lib/place-search.mjs`, `app/lib/nearby.mjs`,
`app/api/locations/route.js`, `app/components/SceneMapApp.jsx`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: `cf204f9`, `2ee4984`

**The inverted search** finds places whose OWN article mentions a work — the category
that lives on the place's page and nowhere else. Three things had to be right and each
was found by measurement: filter geographically inside the query (`nearcoord:` gave 10
of 10 results with coordinates where a plain search gave 2 of 50), use the REGEX form of
`insource` (the quoted form misses "Rowling's"), and fan out to the work's characters
(neither "Harry Potter" nor "Rowling" reaches Greyfriars — the article links only to
[[Lord Voldemort]]). And one trap: CirrusSearch's own `OR` between insource clauses
returns ZERO rather than erroring, so the alternation lives inside one regex.

Verified general: Dracula in Whitby returns the Abbey, St Mary's Church and the 199
Steps; The Hound of the Baskervilles in London returns Scotland Yard and Highgate
Cemetery.

**Zooming out now widens the search**, which needed four separate fixes: minZoom was 11
so a country could not be shown at all; the search refreshed on drag and not on zoom;
the radius capped at 50km and the API rejected more; and a viewport change cleared the
work query, so searching a film and zooming dropped the film. Measured on Edinburgh:
15km→8 places, 120km→10, 500km→15.

**Updated**: `wiki/concepts/three-axes.md`

## [2026-08-04] update | Two features that were finished and unreachable

**Object**: `app/components/SceneMapApp.jsx`, `app/lib/location-search.mjs`,
`app/api/locations/route.js`, `app/globals.css`
**Scenario**: bugfix · **Outcome**: ✅ success
**Code changes**: `157574d`, `b072401`

**The personal library could not be opened without an account.** Both halves of it were
written and correct — verified against a real 2,422-film Letterboxd export, parsed in
52ms, with `workIsInLibrary` matching 8 of our 12 works and all four misses being real
absences. What did not exist was a door: the header button sent an anonymous visitor
straight to Google OAuth, and the import UI and the map filter both live inside that
panel. The library is stored under a guest key, so guest use was always the intent.

The filter also sat three clicks and a redirect away from the map it filters. It now
sits above the work chips and appears only once there is a list to filter by. This was
the **fourth** time in this project that finished work was invisible because it never
reached the live path, after posters, ratings and three audio features.

**A title search was trapped by the current city.** Typing "Notting Hill" while looking
at Paris returned an empty map — 1 place from London, 0 from Paris; "Amélie" the mirror
image. A radius answers "what is near me", which is right for a place search and wrong
for a title search: somebody typing a film name is asking where that film is. The radius
now decides what counts as *here*, not what exists, and the map moves to the results
when the current city has none. From London, "Amélie" went from 0 places to five.

Surfaced and not fixed: "Skyfall" still resolves to Adele's lyric video rather than the
film, and per-work Wikidata place lists are thin — one place for Notting Hill.

**Updated**: `wiki/concepts/personal-library.md`, `wiki/concepts/location-discovery.md`

## [2026-08-03] ingest | Filming permits — the first primary source in the project

**Object**: `app/lib/film-permits.mjs`, `scripts/ingest-film-permits.mjs`,
`supabase/migrations/20260803000000_submission_source_kind.sql`
**Scenario**: feature · **Outcome**: ✅ success
**Code changes**: `72c5f2e`

Every other source here is somebody's **account** of where a film was shot. A permit
record is not an account: the city granted permission to shoot at an address on a date,
and the record is the primary document. No prose to extract, no gazetteer round trip,
**no model call**, and no coordinate for anything to invent.

Verified live on Paris: **14,760 records, ODbL**, published by the city's own Direction
des Affaires Culturelles. It found The Crown in our existing works with no new data — ten
Paris addresses from the 2022 shoot, among them souterrain Alexandre III, place Vendôme
and place de la Concorde. A walkable route where every stop is a municipal record.

They still land as `pending`. A permit is authorisation, and productions abandon
locations, so this is a different KIND of evidence from a sentence, not a stronger grade
of the same kind. The queue could not express that: `source_revid` and `source_sentence`
were both NOT NULL and both are Wikipedia concepts, and `source_license` carried
`default 'CC BY-SA 4.0'` — true while Wikipedia was the only writer, and **a false
statement in the database** the moment anything else wrote. ODbL is share-alike on the
database itself, which is not a licence you can infer.

The coverage window matters more than the count: the Paris set begins in **2016**, so it
holds Emily in Paris (255 locations) and nothing at all for Amélie. An empty answer for a
classic is the correct answer.

One correction: the title guard first demanded two words, which silently skipped
"Skyfall", "Amélie" and "Parasite" for a risk `titleMatches` already covered. Correctness
lives in the match, not in the query.

Checked the neighbours too. San Francisco is a straight second instance. **New York fits
the pipe and not the product** — MOME withholds production names, so the dataset cannot
answer "which film shot here".

**Updated**: `wiki/concepts/film-permits.md` (new), `wiki/index.md`

## [2026-08-03] decision | Fandom and IMDb, looked at and refused

**Object**: N/A — source evaluation
**Scenario**: rule-change · **Outcome**: ✅ success
**Code changes**: none — the value is in not building it

**IMDb has no paid path.** Beyond the scraping prohibition and the non-commercial user
licence, IMDb **does not own most of the photos** — its own terms say "IMDb *or its
content suppliers*". There is no licensing department to ask, because the rights are not
IMDb's to sell.

**Fandom fails on evidence before it fails on licence.** Licences vary per wiki, verified
live: Memory Alpha is CC-BY-NC and Minecraft CC BY-NC-SA. A correction to the obvious
advice — "read the licence from `url`, not `text`" fails on its own example, since
Minecraft declares NC in the text while pointing at the farm-default URL.

But the decisive reason is different. The "Filming locations" category is **empty on the
Bond, LOTR and Harry Potter wikis**. And a Fandom row would satisfy the *letter* of our
guarantee — named page, verbatim quote, permalink — while the claim underneath is
anonymous and unsourced. Verifying it means finding a real source, at which point that
source is the citation and Fandom contributed a name.

Recorded because a refusal is worth as much as a build: without this the same appealing
idea returns every few weeks and gets researched again.

**The trap worth remembering**: our homonym rule refuses Cambridge-vs-Cambridge, where
there is real ambiguity. It does nothing against **Derry, Gotham, Springfield, Amity** —
fictional places that resolve to exactly one real settlement, confidently. A fictional
place that geocodes cleanly is the best-looking row in the queue. Exposure is currently
low because narrative places only map into our own closed list, but this is what waits
for the books branch.

**Updated**: `wiki/sources/source-evaluation.md` (new)

## [2026-08-03] update | Model calls moved to free providers, and the geocoder rebuilt

**Object**: `app/lib/model-client.mjs`, `app/lib/geocode-wikidata.mjs`,
`app/lib/geocode-client.mjs`, `app/api/trail/route.js`, `app/api/tour/route.js`,
`app/lib/wikipedia-source.mjs`, `app/lib/wikipedia-extract.mjs`
**Scenario**: feature + bugfix · **Outcome**: ✅ success
**Code changes**: `8a9fd8f`, `d91f2f5`, `3ee0774`, `d19c6d1`, `2fab406`, `23ab2fa`

**The provider swap was not the change it looked like.** OpenRouter's `/responses`
endpoint exists — but returns HTTP 200 with `status: "completed"` while **ignoring the
schema entirely**, answering with the model's reasoning prose. A structured-output
request that succeeds and returns unstructured text is the worst failure available.
`chat/completions` honours it, and both providers accept that shape, so there is one code
path. Enrichment, trail and tour now run on `google/gemma-4-26b-a4b-it:free` — the only
free model that survived the real extraction schema.

The **tier** is named at the call site, never inferred from the environment: a careful
task must not land on a free endpoint because someone added a free key.

**The geocoder never actually worked.** The class filter `wdt:P31/wdt:P279* wd:Q618123`
was correct and cost **65 seconds and HTTP 504 for a SINGLE name**. Batch size was never
the problem. Four more defects behind it, each a case of naming the right action and not
taking it — the retry plan said "shrink" and the caller skipped; the `near` hint resolved
"Istanbul" to a **pub in Manchester**; a ratio rule for population picked the state of
Australia for "Victoria" among 110 candidates.

**Reading several language editions is not redundancy.** French carries "Tournage" and
Japanese "ロケーション" inside sections English lacks. Measured: English alone gave 25
places and 14 coordinates; adding French and German gave 32 and 17 — including Pinewood
and Longcross Studios and Buachaille Etive Mòr.

Two test harnesses turned out weaker than production. `/api/tour` had **no test at all**,
and migrating it left a dangling `response.model` that reached a live request. The trail
harness handed back `output_parsed` directly and so never exercised the schema — its
fixture was missing a required field.

**Updated**: `wiki/concepts/model-providers.md` (new),
`wiki/concepts/geocoding-cascade.md`, `wiki/index.md`

## [2026-08-02] update | The discovery path stopped inventing coordinates (#121)

**Object**: `app/lib/location-discovery-schema.mjs`, `app/api/locations/discover/route.js`,
`app/lib/geocode-client.mjs`, `app/lib/wikipedia-source.mjs`, `scripts/enrich-from-wikipedia.mjs`
**Scenario**: bugfix + rule-change · **Outcome**: ✅ success
**Code changes**: `29ca3f8`, `b3ec14c`

**#121 — we were asking the model where places are.** The web-research path had `lat` and
`lng` in its output schema and an instruction reading "Give precise coordinates for the
named public place". That is the one thing this project exists not to do, and it had been
shipping to the live map: results were labelled "sourced places" beside genuinely verified
Wikidata points.

Worse than the invention was what it did to everything downstream. The radius check
confirmed only that the made-up point was *plausibly located*; the identity string
`web-<slug>-<lat>-<lng>` baked it in; the dedup compared invented positions. **A recalled
coordinate has no identity, only a position** — so the same place found twice became two
places.

The model now returns a name and its citation, and names become points through the same
Wikidata geocoder [[wikipedia-enrichment]] uses. The city being viewed became a real
disambiguation hint — and it comes from the request, never from the model. A name the
geocoder refuses is returned as `unplaced` and reported in the UI, because "found three,
could place one" and "found one" are different statements and silence read as the wrong
one. Identity became the Q-id, so a place found by both paths is now recognised as one
place. New: [[geocoding-cascade]].

**A lagged replica is not a missing page.** The first real enrichment run died on its
first call with `maxlag: Waiting for wdqs1013: 7.95 seconds lagged` — from a call that
sits *outside* the per-work error handling, so a few seconds of routine replication lag
abandoned the whole run. Wikimedia answers both a missing article and a lagged replica
with HTTP 200 and an error body; the script treated them alike. They are opposite
problems, and the same mistake as conflating 504 with 429 in the geocoder a day earlier.

Measured rather than guessed: the response carries `retry-after: 5` alongside
`x-database-lag: 8`, so the suggested delay is a floor, not a promise — repeating it
unchanged asks the same question five times against a lag that is not moving. The
threshold moved off 5 for a reason that is about us, not about them: five is the value for
a bot making **edits**, and we read article titles that change on the scale of years, so
being turned away by an eight-second-stale replica protects nothing. 30 still refuses a
real incident, which runs to minutes.

**Updated**: `wiki/concepts/geocoding-cascade.md` (new),
`wiki/concepts/wikipedia-enrichment.md` (new), `wiki/concepts/location-discovery.md`,
`wiki/index.md`

## [2026-08-01] update | Wikipedia prose became a third source, behind a review queue (#47)

**Object**: `app/lib/wikipedia-source.mjs`, `app/lib/wikipedia-extract.mjs`,
`app/lib/geocode-wikidata.mjs`, `scripts/enrich-from-wikipedia.mjs`
**Scenario**: feature · **Outcome**: ⚠️ partial — built and verified against the live
APIs; the extraction step has not yet run on real films (needs `OPENAI_API_KEY` locally)
**Code changes**: `198c86d`, `7d53d2b`, `fab9aa3`, `69e56fe`

Wikidata's P915 covers a few thousand films; thousands more describe where they were shot
only in their article's "Production" section. This is the first path where a place enters
the graph without a canonical statement behind it, so everything it produces arrives as
`pending` in `location_submissions` — nothing reaches the map unreviewed.

Two rules are built into the shape rather than bolted on. The extraction schema has **no
coordinate field**, so the model cannot supply a point — a stronger guarantee than telling
it not to guess, and the rule #121 then retrofitted onto [[location-discovery]]. And every
returned sentence must appear **verbatim** in the prose we supplied or its location is
dropped, because the scene matcher demanded a model justify itself, received a fluent and
specific justification, and shipped a fabricated match. *Demanding evidence is not the same
as checking it.*

Several external constraints turned out to be the opposite of a reasonable guess, and were
verified live: a default User-Agent gets HTTP 403, not a throttle; `action=parse&section=`
takes the section's `index` and index is **not** `number` (on "Lost in Translation" it is
8 versus 4, and passing the wrong one silently returns different prose); errors arrive
with HTTP 200. On the geocoder, a 40-name batch returns HTTP 504 — reduced to 8.

Refusing is the feature: two genuinely different places sharing a name are **not** resolved
by taking the more populous one. Many accepted places therefore queue without a coordinate,
which is intended — the claim is still real and reviewable.

**Known gaps**: books have no "Production" section, so the thinnest works get nothing; only
tier 1 of [[geocoding-cascade]] exists; the submissions queue has no review UI yet.

**Updated**: `wiki/concepts/wikipedia-enrichment.md` (new)

## [2026-07-28] update | Write routes closed, walk mode surfaced, story trail joined up

- **#120 — the write routes were open.** Six of them wrote to the database and spent
  real money with no authentication, all holding the service-role key so RLS never
  constrained them. Closed behind a token, verified on production: 401 without and
  with a wrong token, 200 with the right one. Two properties matter more than the
  mechanism — it **fails closed** (a missing token shuts the route, because "no
  secret configured, so let everyone in" is how a guard silently stops guarding), and
  the comparison is constant-time. The guard runs before the body is read, so an
  unauthorised request costs zero model calls; the tests assert that with stores that
  throw if reached.
- **#114 turned out to be a decision, not a layout pass.** The rule: **features about
  being outside live on the map, not in the panel.** The panel is for choosing what to
  see; the map is for walking. That one sentence released #63 and #64, whose logic had
  been written, tested and invisible for weeks because each new thing queued behind
  "where does it go in the panel?".
  * Placement then took two corrections, both the *same bug the issue was about*: a
    floating control landing on a panel. Bottom-left sat under the command panel on
    desktop; the phone bottom is contested by BOTH the location sheet and the collapsed
    panel, so there it takes the top edge — the only free one.
- **#71 — the blocker was never the UI.** The extractor named places as the STORY does
  ("Notting Hill Bookshop", "William Thacker's flat"), which is right for a story and
  unmappable for us. Fixed by handing the model the places we already hold and letting
  it pick one **or none**.
  * It named them correctly and then left `known_place` null in 21 of 22 cases — so the
    link now also matches the scene's own name against the *same closed list*. Not
    fuzzy matching smuggled back in: "Diagon Alley" and "Hogwarts" still find nothing.
  * Backfilled the existing scenes in SQL rather than re-extracting — the names were
    already ours, so paying the model again would have bought nothing.
  * A schema constraint had to go: `(work_id, place_id, relation_kind)` unique forbade
    Skyfall visiting London in scenes 2, 7 and 9. A plot that doubles back is exactly
    what the dashed numbered line exists to show. Split into two partial indexes so
    work-level uniqueness still holds.
  * Result: Skyfall has a real 7-stop trail — Istanbul → London → National Gallery →
    Shanghai → Hashima Island → London → London. Gaps at 5 and 8 are Macau and the
    lodge, which we do not hold; only places we have become stops.
  * The trail then drew ONE stop, and the spoiler shield was right: at progress 0 the
    server withholds unreached scenes' coordinates entirely, so a plot cannot leak
    through the shape of a line. Safety is only usable with a way out, so there is one
    control that states its cost in the label. 1 stop → 7 on opt-in.

### The worktree rewound again, and the test count caught it

- Mid-session `git status` showed HEAD back at the commit this session STARTED from.
  Everything since had vanished from the working copy, and the last half hour of edits
  had been written against stale files — the `trail/route.js` in front of me had no
  #120 guard in it.
- **What caught it: the test count fell 588 → 388.** Exactly the signal that caught the
  same failure once before (280 → 130). Nothing else looked wrong.
- Nothing was lost: every commit had been pushed, so `origin/main` held all of it.
  Recovery was stash → `reset --hard origin/main` → pop, then checking that BOTH the
  guard and the new work survived the merge before trusting it.
- Also: `git push` after the reset went to the branch, not main — the same rewind. Worth
  checking `git branch --show-current` after any hard reset here.
- Standing lesson: **a falling test count is the tripwire for this repo.** Run the whole
  suite, not one file, and read the total.

## [2026-07-28] update | Film profile, verified frames, and a fabricated match

- The film profile (#107, #110) shipped: poster, scores that link back to the page
  they were read from, every place we hold with its precision badge, and the film's
  images. Reachable from the live chips AND from the graph layer — the latter
  matters more, since the graph holds the works with the most places and the
  profile could not reach them at first.
- **Two features turned out to be built but wired into the wrong panel.** Posters
  and then ratings both existed and worked, but rendered only inside the "Grounded
  places" layer, so nobody looking at a film ever saw them. Third occurrence of
  the same shape — worth watching for: work lands in the graph layer and never
  reaches the live path people actually use.
- **The studio test was a regex on the place NAME** (`/studio/i`), which calls the
  "Studio Ghibli Museum" a soundstage and misses any lot without the word. The
  resolver had already derived `place_class` from P31 ancestry; the profile uses
  that. Direct violation of the project's own rule, sitting one join away from the
  right answer.

### Frames: three tiers, and what each is allowed to claim

- **Tier B — "from the film"**: TMDB files production stills and promotional key
  art under one `backdrops` list. My first fix filtered on the language marker and
  I shipped it as solving the problem. **It does not.** Verified on production:
  Skyfall's stills list was byte-for-byte identical before and after, because its
  gun-barrel art is textless too — a silhouette honestly contains no text. It is
  simply not a frame from the film, and no metadata field carries that.
  * The real answer is to look at the picture. A deliberately narrow question —
    "is this a photographic frame?" with no place involved — so it is cheap and
    **permanently cacheable**: every image is paid for once, ever. Rejections are
    stored too; without a negative row the same poster is re-judged every visit.
  * Result across 12 films: 144 images judged, **69 real frames — 48%**. So more
    than half of what the gallery had been showing was marketing.
  * The Crown scored 0/12. Checked by eye before accepting it: three-panel cast
    composites and posed press photography under a portrait of the Queen. Correct.
- **Tier A — "shot HERE"**: this is the product's central claim and the easiest
  thing to get wrong, because a model asked "does this match?" finds a way to
  agree. The design assumes NO: only places precise enough for the question to
  mean anything, only with a reference photograph, never a studio, only high
  confidence, and the evidence is a NOT NULL column.
- **It still fabricated one.** First production run matched a misty Scottish road
  to Hankley Common, a sandy Surrey heath, justified by *"sandy dirt road leading
  uphill, sparse trees and white surveying posts"*. That frame has a PAVED road,
  no trees and no posts — it had described the REFERENCE photo and asserted those
  features were in the frame. Because the sentence was fluent and specific, every
  gate passed it. **Demanding evidence is not the same as checking it.**
  * Fixed by re-examining the claim with **only the frame in view**. With nothing
    to conflate it with, "is this visible here?" becomes answerable. Phrased to
    refute, lists what it cannot see BEFORE the verdict, and told that merely
    plausible is not visible. It immediately caught 4 fabrications including that
    one, naming exactly what I had seen was absent.

### Why tier A currently yields nothing

- Zero matches across 12 places, and the honest reading is that the SOURCE is
  wrong, not the matcher: in 8 of 12 the first pass itself declined.
- The pool was also starved by my own cap. Skyfall has **98 images on TMDB and I
  judged 12** — and the top twelve by vote count are the worst twelve, because
  posters and cast hero shots are what people vote on. Harry Potter's four
  verified frames were character close-ups: three children in a train doorway,
  no location in shot at all.
- Raised to 48 per film in batches of 12 (indices are how a verdict finds its
  image, so each batch is numbered locally). Skyfall went 4 → 18 frames, Harry
  Potter 4 → 9. Re-ran the matcher: **still zero.**
- Conclusion to carry forward: a film's TMDB gallery is a marketing asset chosen
  to sell the film through its actors, not a location survey. Tier A is sound and
  refuses correctly; it needs a different source of frames. Deliberately did NOT
  loosen the thresholds to manufacture a positive — that would reinstate exactly
  the failure just removed.
- No false match exists in production; the one bad row was deleted from
  `pre_snap`-style provenance columns' sibling, `place_frames`.

## [2026-07-27] incident | The map was dead in production for every visitor

- Reported from an iPhone screenshot: the whole app showed "Something went wrong".
  Not a regression from that day's work — the identical error and the identical
  chunk hash were reproduced on a deployment predating it, so it had been live
  for some time. The `/api/map/points` endpoint was healthy the entire time;
  the crash was purely client-side.
- Cause: `SceneMapApp` threw `Cannot access 'activeLocation' before
  initialization` on render, and the error boundary swallowed the entire app.
  The image-attribution effect (#60) sat ~60 lines ABOVE the `useState` that
  declares `activeLocation`, and **a dependency array is evaluated during render,
  at the point its hook call appears** — so `[activeLocation?.now]` touched the
  binding while it was still in the temporal dead zone.
- The trap: **optional chaining does not protect against TDZ.** `activeLocation?.now`
  reads as if it guards the access, but the dead zone rejects touching the binding
  at all, not just reading a property off it. The code looks defensive and is not.
- Three gaps let it ship and kept it hidden:
  * `next build` compiles it happily — this is a runtime error, so a green build
    proves nothing about it.
  * The repo has **no linter at all** (which is why every build carries
    `--no-lint`); `no-use-before-define` would have caught it instantly.
  * Minified, the message is `Cannot access 'tf' before initialization` in a
    vendor chunk — unreadable, and it points nowhere near the real file. Running
    `next dev` and reading the console gave the exact file and line in seconds.
- Guard: `test/hook-order.test.mjs` walks every `use…()` call to its final
  argument and fails when a dependency array names a binding declared further
  down the file. It handles inline and multi-line arrays and skips strings and
  comments so brackets cannot be miscounted. Verified by reverting the fix — it
  reproduces the exact finding — and it found no other instances.
- Worth remembering: a screenshot of a broken UI is a better bug report than any
  green test suite. 453 tests passed while the app was completely unusable.

## [2026-07-27] update | Building-footprint snap (#45) + place dedup (#46)

- Both shipped to production. Both were reshaped by checking real data before
  writing the feature, and in both cases the naive version would have destroyed
  information rather than added it.
- **#46 dedup**: the brief asked to group places by proximity + name. Queried the
  live graph first: the six closest pairs we hold are all DIFFERENT places — the
  National Gallery stands *on* Trafalgar Square (95 m), Aldwych station *on* the
  Strand (227 m), and "London" is a CITY centroid that lands 100 m from Trafalgar
  Square. A "within N metres" rule merges all six. The London pair is the
  dangerous one: it converts a source that said only *"London"* into one claiming
  Trafalgar Square.
  * So three rules, all required: distinct Wikidata entities stay distinct
    (Wikidata already decided they are different things), precision buckets never
    mix (a city centroid is a different KIND of claim from a building), and names
    must agree. Verified on production: **63 places → 63 groups, 0 merges.**
  * Merging is deliberately non-transitive — a candidate joins a group only if it
    matches every member, or a chain of 40 m hops would swallow a whole street.
  * Places needed their own name normaliser: `normalizeWorkTitle` folds to
    `a-z0-9`, which empties "Красная площадь" and "東京タワー" entirely and would
    have silently disabled dedup for most of the world.
- **#45 footprint snap**: containment decides before proximity. A point inside
  exactly one footprint identifies that building, which is what makes this work in
  a dense street — Selfridges had **six** candidates within 60 m. Only when nothing
  contains the point does a lone nearby building count; anything else is ambiguous,
  and an ambiguous snap is not a snap.
- Four things only production could teach:
  * **Shanghai snapped `city` → `building`** and moved 16 m, because a city
    centroid happens to fall inside a tower. That is the exact fabrication this
    project exists to refuse. Fix: a place known only to its city or country must
    be confirmed by the building's NAME. Gloucester Cathedral inside a footprint
    OSM also calls "Gloucester Cathedral" is evidence; Shanghai inside an unrelated
    tower is a coincidence. The bad row was reverted from `pre_snap_*` — which is
    why those columns exist.
  * Overpass **429s the request straight after a successful one**. A 1.5 s pause
    lost 3 of 6 places, so the base pause is 5 s (measured, not guessed) and a 429
    now doubles it for the rest of the run instead of being logged and forgotten.
  * The area centroid had to be computed against a local origin: cross products of
    raw degrees resolve a 40 m building to ~1e-8 and lose it to floating-point
    cancellation.
  * A centroid can fall OUTSIDE its own footprint — a U-shaped building's centre is
    in the courtyard — so it is rejected when it does, and a snap that would drag
    the pin >100 m (an airport, a campus) is refused outright.
- Live results: Gloucester Cathedral `city`→`building` on `way/88313379`,
  Leadenhall Market (4 m), London Zoo (14 m), Harrow School (57 m). Correct
  refusals: London and Istanbul (cities), Alnwick Castle and Goathland station
  (multi-building complexes), Glen Nevis and Japan (no buildings at all),
  Trafalgar Square (a square, not a building).
- The pre-snap coordinate is always kept, so every moved pin stays provable and
  reversible. OSM is ODbL — attribution ships with every snapped coordinate.

## [2026-07-25] update | Geo-triggered narration (#63) + story trail extraction (#71)

- PR #119 merged and live. Together these make a tour something you WALK rather
  than something you read.
- **#63 geo-trigger**: three constraints drove the design.
  * Autoplay is blocked until the user gestures, so playbackState has a
    "needs-unlock" state and the UI asks for one tap up front. Without it the
    walker reaches the first stop and hears silence — with nothing to tap, because
    the promise is that no tapping is needed.
  * Each stop speaks ONCE: fixes arrive constantly and GPS jitters across the radius
    boundary, so without de-duplication the narration restarts every few seconds
    while standing still.
  * A fix with stated accuracy worse than 120 m fires nothing — a trigger is a claim
    about where you are. An UNREPORTED accuracy is trusted, since some browsers omit
    it and refusing those would break the feature.
  * One narration at a time (the nearest): two guides talking over each other is
    worse than a slightly late second one. A 12 m movement threshold stops jitter
    from draining the battery.
- **#71 story trail**: walking a work in STORY order rather than by geographic
  convenience — stop 3 is what happens after stop 2 even if it means walking back
  past stop 1.
  * The extraction schema has NO coordinate field, so the model cannot invent a pin
    even by accident; it proposes a place NAME and the resolver does the rest.
  * sequence_index is explicit — array order survives neither a model response nor a
    database insert. Duplicates are dropped and the trail RENUMBERED 1..N so gaps do
    not become holes in the walk.
  * A missing spoiler_tier defaults to the scene's own position: guessing "safe"
    would show someone the ending.
  * A fictional setting stays a scene but never gets a coordinate.
  * POST /api/trail caches into the scenes table; an empty extraction is returned
    honestly and NOT cached, since caching "nothing" would permanently mark a work
    as having no story.
- **Verified live end to end on Notting Hill**: first call extracted 6 scenes
  (correctly flagging William's flat and Bella's house as fictional settings while
  The Savoy and Hampstead Heath are real); second call returned cached in 0.8s with
  no model call; and #72's protection then worked on REAL data — progress 0 revealed
  0 of 6 with every beat hidden, progress 1 revealed all 6.
- This closes the loop opened last round: the spoiler machinery finally has scenes
  to protect.
- 383/383 green. UI placement for both deferred to #114.

## [2026-07-25] update | TTS cache (#66 closed) + walk mode foundations (#64)

- PR #118 merged and live. Two halves of the same walk: the guide must be instant
  and free to replay, and it must keep working while someone is actually walking.
- **#66 TTS cache**: key = hash(text, voice, model) in a public-read Supabase
  bucket, so a hit is served by the CDN and never touches the model. Invalidation
  needs no purge step — editing a narration changes the hash, so the stale clip is
  simply never requested again.
  * Verified on production: first call 3.34s "miss" (generated, paid), second call
    1.17s "hit" (free), byte-identical output.
  * Losing the cache must never mean losing the feature: a storage read that throws,
    or a deployment without the service-role key, falls through to generation. The
    write is not awaited and its failure is logged, never surfaced.
  * Path segments strip dots (traversal), and key parts are joined with a separator
    that cannot appear in them, so ("ab","c") and ("a","bc") cannot collide.
  * /api/narration converted to the DI-factory style used by the other routes; the
    two existing narration tests still pass unchanged.
- **#64 walk mode** (logic + hook; UI placement deferred): with the screen off,
  browsers throttle watchPosition, so geo-triggers stop firing and the guide goes
  silent exactly when needed.
  * app/lib/walk-mode.mjs: stops are followed IN ORDER (nearest-first would march
    the walker back and forth), arrival is a 35 m radius (GPS noise), and ETA rounds
    to NEAREST with a one-minute floor — rounding up called an 80 m stroll "2 min",
    and an ETA that is obviously wrong stops being read.
  * useWakeLock: the browser RELEASES the lock whenever the page hides and does not
    restore it, so the hook re-acquires on visibilitychange. Without that, walk mode
    dies after the first glance at another app — the failure it exists to prevent.
    A denied lock is reported, not thrown; support is detectable so the UI can say
    the screen may dim.
  * The banner and toggle are deliberately NOT in the side panel yet — per the rule
    added after the mobile incident, nothing new goes there until its phone home is
    decided (#114).
- 351/351 green.

## [2026-07-25] update | Place-photo source cascade (#56 closed) + worktree fallback fixed

- PR #116 merged and live. "The place today" now comes from a cascade whose ORDER
  is a licensing decision: Mapillary (CC BY-SA, storable, reports compass_angle) →
  Wikimedia Commons (per-file, storable) → Street View (NOT storable — Google's
  terms forbid caching the imagery, so it is a live embed only and can never enter
  a saved before/after composition). Sources are never mixed, so the credit shown
  always matches where the image came from.
- Ranking is distance PLUS a facing penalty capped at 90: a photo of the wrong wall
  is not a photo of the place however close it was taken. That is the whole point
  of compass_angle.
- Mapillary preview URLs carry a TTL, so the module keeps the IMAGE ID, never the
  URL — a stored URL silently stops resolving.
- The #60 fail-safe now does real work: a Commons file with no author or licence
  falls through to the next source instead of appearing uncredited.
- Verified live: Trafalgar Square → "CGP Grey · CC BY 2.0", storable, 10 Commons
  candidates; Mapillary degrades cleanly to 0 with no token.
- **Third sighting of the same trap**: an ABSENT lat/lng became 0,0 because
  Number(null) is 0, so a coordinate-less request would have searched the Gulf of
  Guinea. Already fixed in the resolver and the map viewport parser; guarded here
  and pinned by a test. Worth treating as a repo-wide rule: never Number() a query
  parameter without rejecting absent values first.
- MAPILLARY_TOKEN / GOOGLE_MAPS_EMBED_KEY are optional — those tiers are skipped
  rather than failing when unset.
- **Environment fix**: the agent worktree kept being restored to its own branch
  (claude/hackathon-prep-<id>), silently rewinding the tree to the session's first
  commit; once that meant editing stale files, caught only because the test count
  fell from 280 to 130. That branch now points at main, so the restore is a no-op.
  Recorded in .loops/guardrails.md.
- 308/308 green.

## [2026-07-25] update | Image attribution — one credit component, fail-safe by default (#60 closed)

- PR #115 merged and live. Became urgent with this week's TMDB posters and OMDb
  ratings: both require a credit we were not showing.
- **The rule**: an image whose attribution we cannot state is NOT shown — the same
  principle as the map, where we never display what we cannot source.
- app/lib/attribution.mjs (pure, 9 tests): one normalised shape per source
  {source, author, license, license_url, source_url, notice}. isDisplayable() is
  the gate — a PER-FILE licensed source (Commons, Mapillary) missing its author or
  licence is refused, because republishing a photo without the credit its licence
  requires is a breach, not a missing caption. An unknown host is refused too.
- app/lib/commons-metadata.mjs (pure + injectable fetch, 10 tests): Commons
  licences are per FILE, so knowing an image came from Commons is not permission to
  publish it. Fetches author + licence from extmetadata and strips the HTML Commons
  wraps them in. Missing fields come back missing, never invented.
- GET /api/attribution returns an EMPTY map on failure, so the client keeps the
  image hidden rather than showing it uncredited.
- The two terms-required notices (TMDB non-endorsement; OMDb/IMDb/RT/Metacritic
  marks) now render once per page.
- **Bug only the real API could reveal**: the endpoint took a comma-separated
  `urls` list, but Commons filenames routinely contain commas ("Trafalgar Square,
  London 2 - Jun 2009.jpg"), so the URL was torn in half and the lookup silently
  returned nothing — the photo would have stayed uncredited for an invisible
  reason. Now repeated `url` params, with a regression test.
- Verified on production: Diliff / CC BY-SA 3.0 with its licence link.
- 290/290 green.

## [2026-07-25] incident | The map was invisible on a phone (32px on an iPhone 15 Pro)

- Reported from a real device: "the map is covered by menus". Measured against a
  393x852 viewport it was worse than it sounded — .command-panel 42vh (358px) plus
  .location-sheet 50vh (426px) plus 36px of gaps left **32px** for the map, while
  the panel's own content was 1268px tall.
- **Cause is process, not CSS.** Every feature added lately (layer legend, cover
  grid, work card, type-ahead) went into the same side panel. On a desktop the
  column just grows downward and nobody notices; on a phone it eats the screen.
- Fix (PR #113): on <=860px the panel is a BOTTOM sheet, collapsed to a handle by
  default — ~796px of map instead of 32. Expanded it overlays at 78vh, which is
  fine because the user asked for it. One CSS rule hides everything but the
  handle, so no markup was restructured, and desktop is untouched.
- **app/layout.jsx had NO viewport export at all**, so viewport-fit=cover was never
  set and env(safe-area-inset-*) resolved to zero — the sheet sat under the home
  indicator on a notched iPhone. Added with themeColor. Zoom deliberately NOT
  blocked: preventing magnification on a map is an accessibility failure.
- Also hit the repo's own guardrail while verifying: running `npm run build` while
  `next dev` was live corrupted .next (they share it) and the dev server 500'd.
  Fixed with rm -rf .next. The guardrail is in [[deployment-pipeline]] — worth
  re-reading before reaching for a build during a browser check.
- Systemic follow-up opened as **#114**: tablet and landscape layouts, 44px touch
  targets, on-screen keyboard, and PWA/installable — plus the rule that nothing
  new goes into the side panel until its phone home is decided.
- Verification limit: the preview pane reports a 0x0 viewport, so rules and
  behaviour were verified through the CSSOM, not pixels on a real screen.
- 271/271 green; deployed and confirmed live (safe-area-inset, panel-handle and
  viewport-fit=cover all present in the production bundle).

## [2026-07-25] update | IMDb-style type-ahead search over the graph

- PR #112 merged and live. Typing two characters already puts the obvious answer
  first, with the typed characters highlighted.
- **Ranking, not matching, is the hard part.** Trigram similarity ALONE ranks badly
  for short input — "sky" scores Sherlock and Skyfall almost alike, because
  similarity is dominated by length. search_works() scores exact and prefix hits
  explicitly ABOVE fuzzy ones (4.0 exact / 3.0 title-prefix / 2.0 word-prefix /
  1.x similarity), so similarity only breaks ties.
- Verified on production: sky→Skyfall, pot→Harry Potter, crown→The Crown, the typo
  skyfal→Skyfall, and zzzqq→nothing rather than a wrong guess.
- Matching runs on title_norm, backed by the GIN trigram index that already
  existed. No LIKE pattern is built from user input: starts_with()/strpos() take
  the query as a value, so a title containing % or _ cannot change the match.
- app/lib/work-search.mjs (pure, 9 tests): the query is folded by the SAME
  normalizeWorkTitle that produced title_norm, so "amelie" finds "Amélie".
  **Bug the tests caught**: highlighting means mapping a match found in the folded
  title back onto the original one. The first attempt re-normalised growing
  prefixes to find the offset — wrong, because the normaliser trims and collapses
  whitespace, so prefix lengths are not monotonic. It passed for "Skyfall" and
  failed for "Harry Potter". Now a per-character index map; tests on "Amélie" and
  "WALL·E" pin it.
- GET /api/search answers from the persistent graph. An empty query returns an
  empty list WITHOUT touching the database — still typing is not an error.
- WorkSearchBox: debounced, AbortController per keystroke, arrows wrap, Enter picks
  the highlighted row instead of submitting, Escape closes, combobox/listbox ARIA.
- It WRAPS the old search rather than replacing it: picking a grounded work shows
  it on the map, while submitting still runs the live Wikidata search, so titles
  we have not grounded yet stay findable.
- 271/271 green.

## [2026-07-25] update | Ratings (IMDb / RT / Metacritic) with source links; keys unblocked

- PR #111 merged and deployed. **32 ratings across 12 works, every one linking back
  to its source.** Verified on production: Skyfall → IMDb 7.8/10, RT 92%,
  Metacritic 81/100, all three clickable.
- Chain: work.wikidata_id → P345 (imdb id) + P1258 (RT path) + P1712 (Metacritic
  path) → OMDb → ratings. OMDb is a licensed aggregator and returns all three
  scores in one call, but NOT their URLs — hence the Wikidata paths.
- Two rules in app/lib/work-ratings.mjs (pure, 12 tests):
  * never restate a score in a scale its source did not use (IMDb "7.8/10" is not
    shown as "78%"); scores normalise to 0..100 only for sorting;
  * an unparseable score becomes null, never 0 — a missing rating and a rating of
    zero are different claims. Same reason a place with no coordinate stays NULL.
- Links are built only from validated identifiers, so a malformed path cannot make
  a chip point somewhere unrelated.
- **Owner supplied the two missing keys**: SUPABASE_SERVICE_ROLE_KEY (which
  unblocked /api/enrich/*, /api/resolve and /api/import/letterboxd — all three had
  been 503 in production) and an OMDb key, stored sensitive in Vercel.
- Artwork enrichment now runs unattended too; it reports "3 checked, 0 enriched"
  because only books remain, which have no TMDB entry.
- vercel.json: github.silent — every push had made vercel[bot] comment on the PR,
  and every comment became an email. Deployment status stays visible in checks.
- 258/258 green.

## [2026-07-25] update | Real film covers from TMDB + neutral Login button

- PR #109 merged, deployed, and the artwork pass run: **12 of 12 films/series now
  carry a real poster**; the 3 books are correctly skipped (no TMDB entry).
- **Source decision — TMDB, not an IMDb scraper.** The owner asked whether to pull
  posters like IMDb has, via third-party GitHub scrapers if necessary. We don't:
  IMDb's terms forbid extracting their content, the poster art is studio-licensed,
  and a scraper repo breaks on the next markup change. TMDB is the licensed
  official API, we already had a token and tmdb-images.mjs, and image.tmdb.org
  serves files with NO key — so only the path is stored and the client picks the size.
- Chain: work.wikidata_id → P4947 (film) / P4983 (series) → tmdb_id → poster_path.
  All 12 works had a TMDB id in Wikidata (verified live).
- app/lib/work-artwork.mjs (pure, 7 tests): kind picks the property so a movie id is
  never read as a TV id; only canonical /path.jpg passes, so nothing malformed can
  reach an img src; a failed lookup never nulls out existing artwork.
- POST /api/enrich/artwork, idempotent (loads only works with poster_path null),
  plus **?dry=1** which reports what would be written without touching the DB.
- **Blocker found**: `SUPABASE_SERVICE_ROLE_KEY` is not set in Vercel at all, so every
  service-role write route (/api/enrich/artwork, /api/resolve, /api/import/letterboxd)
  fails with 503 in production. The dry-run path plus a direct MCP write was used to
  land the posters; the key is still needed for these routes to work unattended.
- Login button: now a neutral "Login" with a generic icon instead of
  "Login with Google", which pinned one provider before the user chose. Full
  provider picker is #108.
- New issues: **#107** film stills + geolocation from a frame, **#108** login flow.
- 246/246 green. Verified on production: 12 covers render, CDN serves them keyless.

## [2026-07-24] update | Production deployed with the graph layer; CI deploy path half-fixed

- Production now runs the post-env-fix build. Verified on the live domain:
  /api/map/points → 28 London points, 3 studios (Elstree, Pinewood, Leavesden),
  2 approximate (Esher, London), 6 fictional; /api/map/works → 14; world z3 → 24
  clusters over 63 points; and the "Login with Google" button is enabled again,
  which is the visible proof the browser Supabase client initialises.
- The `Deploy production` workflow FAILED twice first: its GitHub secrets were
  never set, so it ran `vercel pull --token=""` and stopped immediately.
  `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` are now set (identifiers, not
  credentials). **`VERCEL_TOKEN` is still missing** — minting and storing a
  credential is the owner's call, not the agent's.
- **Resolved same day**: the owner minted and stored VERCEL_TOKEN, and the workflow
  then ran GREEN end to end (all six steps) — the CI production-deploy path now
  works. The CLI path remains a fallback. Verified live afterwards: 28 map points,
  14 works, no error.
- Local Vercel CLI updated 52.0.0 → 57.0.0 (52 loops on `env add ... preview`).

## [2026-07-24] incident | Vercel env: NEXT_PUBLIC_SUPABASE_* were sensitive, breaking the client

- Symptom: the graph endpoints returned 502 `graph_query_failed` on every
  deployment, while the same RPCs returned correct data when called directly with
  either key type — so the database was never the problem.
- **Root cause**: both `NEXT_PUBLIC_SUPABASE_URL` and `..._ANON_KEY` were stored as
  **sensitive** variables (the `vercel env add` default on Production and Preview).
  Vercel withholds sensitive values from the BUILD, so a `NEXT_PUBLIC_*` value is
  never inlined into the client bundle — a scan of every production chunk found no
  `supabase.co` at all, meaning the browser client was `null` and login / cloud
  library were quietly dead. Server routes still read `process.env` at runtime, so
  they got *something* and failed later — hence 502 instead of an honest 503.
- Fix: removed and re-added both variables for Production, Preview and Development
  with `--no-sensitive`. Verified with `vercel env pull` that the values are now
  readable (a sensitive value pulls back EMPTY — that is how the cause was found).
- Two CLI traps hit on the way, both recorded in [[deployment-pipeline]]:
  `vercel env rm NAME preview` removed the variable for **all** environments (one
  entry covered both), and CLI 52 loops on `env add ... preview` even with the
  flags it suggests — `npx vercel@latest` works.
- Verified on a fresh preview deployment: /api/map/points → 28 London points, 3
  studios, 6 fictional; /api/map/works → 14; and the "Login with Google" button is
  enabled again, which is the visible proof the browser client initialises.
- **Production still runs the pre-fix build.** Its variables are correct now, but
  the value is baked at build time, so it needs a manual production deploy
  (workflow_dispatch + confirm_production) — deliberately a human decision.

## [2026-07-24] update | Step 3 slice 3c — layer filters + KNN nearest, #94 closed

- PR #106 merged. The graph layer is now navigable, not just visible.
- Migration: remote_points (KNN via the geography <-> operator — the FIRST thing
  that actually uses the centroid GiST index, since the viewport filter
  deliberately moved to lat/lng) and map_works (works that HAVE a mappable place).
- /api/map/points returns `nearest` when and ONLY when the viewport is empty: a
  blank map reads as "there is nothing", when the honest answer is "nothing HERE
  — the nearest is 141 km that way". A populated viewport never pays for it.
- GET /api/map/works: real options for the "this work" filter. A work whose only
  places are fictional (The Lord of the Rings) is correctly absent — 14 of 15.
- UI: kind chips + a work selector that CASCADES from the kind filter (changing
  the kind clears a now-orphaned selection) + clickable nearest hints.
- parseKindsParam extracted so both endpoints share one validation and the same
  refusal to silently widen.
- Verified live: works=14 (Skyfall 16, 28 Days Later 13, HP 10); kinds=book →
  Mrs Dalloway + Oliver Twist; empty view near Manchester → Lake District 141 km;
  Skyfall in London → 8 points incl. Pinewood; kinds=nope → 400. In the browser
  the work list narrows 14 → 2 on the Book chip and the nearest hint renders.
- Applied the overload lesson: verified each function has exactly ONE signature
  after applying.
- 239/239 green. **Open for the owner**: the Vercel PREVIEW env still returns 502
  graph_query_failed for the graph endpoints; the DB is sound (RPCs return
  correct data for both key types), so its NEXT_PUBLIC_SUPABASE_* point elsewhere.

## [2026-07-24] update | Step 3 slice 3b — grounded-places layer on the map

- PR #105 merged. The content graph is now ON the map, not just in JSON.
- **Scope decision**: the layer is ADDITIVE, behind a toggle. The graph holds 70
  places from 15 works while /api/locations answers for any city via live
  Wikidata, so switching the map over wholesale (as #94 words it) would make
  searching e.g. Paris come back nearly empty — a demo-path regression.
- app/lib/map-layer.mjs (pure, 13 tests): BADGE_STYLES / pointStyle / clusterStyle
  / viewportQuery / pointSummary. What a pin MEANS is decided and tested here,
  not inside a Leaflet callback.
- app/components/GraphLayer.jsx: CircleMarkers on a shared L.canvas() renderer,
  debounced refetch, AbortController, cluster bubbles that zoom in on click.
- SceneMapApp: "Grounded places" toggle, a legend per badge, and the
  "Fictional — not on the map" strip.
- Honesty in the styling: filmed-here / studio / a book's setting / a city
  centroid are four different claims. Colour alone can't carry it (exact and
  approximate share the amber), so approximate is ALSO larger, dashed and faded —
  it must read as a region, never a doorstep. A test pins that.
- Cluster bubbles use a LOG scale: a test caught that sqrt*3 saturated at ~45,
  so clusters of 50 and 5000 were drawn identically.
- **Fixed the long-standing Leaflet crash** ([[nearby-geolocation]] recorded it as
  an environment gotcha): animated moves interpolate through the container size,
  and at zero size that yields NaN → Leaflet throws → the WHOLE app fell into the
  error boundary over an animation nobody could see. moveMap() degrades to a
  non-animated setView; fitBounds guarded the same way.
- **Stale RPC overloads**: `create or replace function` only replaces an EXACT
  signature, so adding p_kinds/p_limit/p_max_clusters in the fixes migration
  created OVERLOADS and left the ORIGINAL buggy functions live and callable
  (geography bbox, no evidence gate, antimeridian inversion) — and made the call
  ambiguous for PostgREST. Dropped. Changing a parameter list is a DROP, not a
  replace; verify with pg_get_function_identity_arguments after applying.
- /api/map/points now returns a coarse reason code (graph_auth_rejected /
  graph_schema_mismatch / graph_query_failed) so a deployment failure is
  diagnosable without exposing the key or the SQL.
- **Open issue for the owner**: the Vercel PREVIEW deployment returns 502
  `graph_query_failed` for /api/map/points, while the same RPCs return correct
  data when called directly with either the legacy anon key or the publishable
  key. The database side is sound, so the preview environment's
  NEXT_PUBLIC_SUPABASE_URL / ANON_KEY appear to point elsewhere. Values are not
  readable from here — needs checking in Vercel project settings.
- Verification limit: the canvas pins themselves were NOT visually confirmed —
  the preview pane reports a 0x0 viewport (for local AND remote URLs), so the
  map's bounds are degenerate. Needs a real browser.
- 236/236 green. Remaining in #94: layer filters wired to the UI (the API already
  takes workId/kinds) and KNN remote_points.

## [2026-07-24] update | Step 3 slice 3a — map reads from the graph + first graph data

- PR #104 merged. The map's READ path now serves the persistent graph, not live
  SPARQL: a viewport is one indexed query. Client rendering is the next slice.
- **The graph was empty**, so "read from the graph" would have blanked the map.
  Ran the Step 2 resolver over 15 verified works → 70 places / 84 links / 154
  evidence, seeded into the shared project. This is also the first real exercise
  of the resolver's write path — persisted counts match its local plan exactly.
- supabase/migrations/20260724000000_map_points_rpc.sql + ...010000_map_points_fixes.sql:
  map_points_in_view / map_clusters_in_view / fictional_places / place_is_mappable.
- app/lib/map-points.mjs (pure parseMapQuery / buildMapResponse / pointBadge) +
  app/api/map/points/route.js (DI factory, anon client — the graph is public-read).
  Points carry place_class, confidence, precision, shot_on_set and a badge
  (exact / approximate / studio / narrative) so the UI can be honest.
- Verified live in a browser: world z3 → 24 clusters over 63 points; London z13 →
  28 points; Pinewood/Elstree/Leavesden badged studio; London & Esher badged
  approximate; all six Tolkien realms in the fictional strip, never a pin.
- **Bugs found (2 by tests, 11 by adversarial review, all fixed).** The critical
  one: the viewport filtered on `places.centroid`, which NO write path fills —
  the resolver's upsert sets only lat/lng, so any place written after the seed had
  centroid NULL, and `NULL && box` is NULL, not false → a fully evidenced point
  vanished behind a 200. centroid is now a GENERATED column and the bbox filters
  on lat/lng. Also: no evidence requirement in SQL (now mirrors
  grounding.isPublishable incl. agrees=false); least/greatest inverted an
  antimeridian-crossing viewport into its complement; invalid workId/kinds failed
  OPEN to the whole graph; bbox in geography space (a world envelope is
  degenerate, st_area=0 → zoom-out showed zero points); and `Number(null) === 0`
  coercing a missing bbox and a coordinate-less row to a valid 0,0.
- 19 tests added, 222/222 green. Remaining in #94: canvas + supercluster client,
  layers, fictional strip in the UI.

## [2026-07-24] update | Step 2 — Location Resolution Engine (Stage 0 + 1), #93 closed

- PR #103 merged. The spine: an imported work now becomes map-ready places.
  Stage 0 reads Wikidata location claims (P915 film/series, P840 book), Stage 1
  classifies by P31→P279* ancestry, POST /api/resolve write-throughs to
  places / work_place_links / place_evidence.
- app/lib/location-resolver.mjs: pure classifyPlace / buildResolutionPlan /
  missingEvidenceRows + injectable fetchWikidataEntities / fetchTypeGraph /
  resolveWorkPlaces. Deliberately does NOT use normalizeWikidataLocations —
  it drops coordinate-less rows ([[wikidata]]), which would delete every
  fictional place. Reads the entity primitives instead.
- location-search.mjs: typeAncestry extracted from workMatchesTypeGraph (now a
  thin wrapper); entityText/entityCoordinate exported; entityCoordinate rejects
  non-Earth globes and keeps Wikidata's own P625 precision.
- **The spec was wrong**: issue #93 and ARCHITECTURE said studio→Q1107679, which
  is *animation studio*. Verified live — real studios (Pinewood, Shepperton,
  Cinecittà, Babelsberg) are P31→Q375336; Q21550789 is the separate building
  sense that does not reach it. With the spec value a soundstage shoot would have
  been recorded as a real street. ARCHITECTURE.md corrected.
- Classification never uses names: isStudioLocation is a name regex and only
  raises a QA flag ([[film-imagery]] uses it for its own purpose).
- Built via a judge panel (3 designs × 3 judges, winner "entity-primitives"
  33.7/40) then a 4-lens adversarial review: 22 findings reviewed, **19
  confirmed and all fixed**, incl. 4 critical — non-Earth P625 pinned on Earth
  (the Moon is 0,0 → Null Island; Mars lng 0..360 → batch-wide 502), duplicate
  location statements → Postgres cardinality violation, type-graph node budget
  failing OPEN (severed fiction chain → real pin), and shared-place class
  depending on iteration order.
- Live-validated on 5 real works: 24 places / 24 links / 48 evidence; Leavesden →
  studio_interior with its own coords; 9 fictional places all coordinate-free;
  Moon/Mars targets refused. 43 tests, 203/203 green.
- Next: Step 3 (#94) render the map from the graph; Stages 2-4 stay deferred.

## [2026-07-23] update | Step 1 slice 1c — external-id → Wikidata QID cross-walk

- #92 (Step 1): the id cross-walk. PR #102 merged. The join Step 2 (#93 Location
  Resolution Engine) needs to turn an imported work into its Wikidata entity.
- app/lib/connectors/wikidata-crosswalk.mjs: pure builders/parser
  (crosswalkCandidates / buildCrosswalkSparql / parseCrosswalkResults /
  resolveWorkQids) + injectable fetch wrapper (crosswalkWikidataIds), same
  pure/route split as letterboxd-rss.mjs. Reuses wikidataId / isWikidataId from
  [[wikidata]] (location-search.mjs). One batched SPARQL VALUES query per set.
- Properties live-verified vs query.wikidata.org: P4947 TMDb movie / P4983 TV,
  P345 IMDb, P212/P957 ISBN-13/10, P436 release group / P4404 recording.
  works.kind picks the property (tmdb never misread as a TV id).
- Injection defense: property from a hard-coded allow-list only; each value
  passes a per-type format regex then isSparqlLiteralSafe (rejects
  quote/backslash/control), re-checked in the builder. resolveWorkQids is
  deterministic (smallest QID) and flags conflicts (ISBN edition splits, id
  disagreement). ISBN is best-effort (Wikidata hyphenation + sparse coverage).
- Built research-first + adversarial-review workflow: a research fan-out
  (repo conventions + live-verified properties), then a 3-lens review whose 6
  confirmed findings (1 correctness + 5 mutation-verified coverage) were all
  fixed before merge. 19 module tests, 160/160 suite green.
- Remaining in #92: connectors (Trakt / Kinopoisk / Goodreads / Open Library /
  Last.fm) reuse this cross-walk; then #93 wires works → Wikidata → locations.

## [2026-07-23] update | Step 1 slice 1b — Letterboxd import route (write layer)

- #92 (Step 1): the write path on top of slice 1a's pure core. PR #101 merged.
- app/api/import/letterboxd/route.js: POST fetches a member's RSS with a browser
  User-Agent (bare server request 403s), parses watched films, upserts canonical
  works by tmdb_id (service role → shared graph) + this user's user_library_items
  (auth.uid()). DI-factory createLetterboxdImportHandler (env / fetchImpl /
  resolveUserId / createWriter) mirrors createFilmImageHandler — 8 handler tests,
  no live Supabase or network. 141/141 green.
- Migration works_unique_ids: plain (non-partial) unique indexes on
  works(tmdb_id/imdb_id/isbn/mbid) so imports upsert-or-get by external id.
  Non-partial because a partial index can't be an `on conflict (col)` target.
  Applied to the shared project.
- Not browser-verifiable: needs SUPABASE_SERVICE_ROLE_KEY + a signed-in user,
  so the DB-write path runs only in prod (like OpenAI/TMDB) — [[deployment-pipeline]].
- Remaining in #92: id cross-walk (tmdb/imdb/isbn/mbid → wikidata_id) for
  connectors without a ready tmdb id, then Trakt / Kinopoisk / Goodreads /
  Open Library / Last.fm connectors.

## [2026-07-23] update | Step 1 slice 1a — import funnel core (Letterboxd RSS)

- Started #92 (Step 1): pure, reusable core of the import funnel. PR #100 merged.
- app/lib/connectors/letterboxd-rss.mjs: parse letterboxd.com/{handle}/rss/ →
  watched films; each carries a ready tmdb:movieId so it joins straight to the
  TMDB-keyed graph, no id cross-walk needed. Handle validation + feed-URL builder.
- app/lib/content-graph.mjs: normalizeWorkTitle (NFKD + strip accents so
  "Amélie"=="Amelie" — stricter than media-library's), works-row mapping,
  dedup by natural key, per-user library items. 12 tests, 133/133 green.
- Remaining in #92 (noted on the issue): /api/import/letterboxd route
  (service-role write + user auth, DI handler) + id cross-walk + more connectors.

## [2026-07-23] update | content_graph migration applied + geo.mjs consolidation

- Applied the content_graph migration to the shared Supabase (owner-authorized):
  8 graph tables (creators/works/work_creators/places/scenes/work_place_links/
  place_evidence/user_library_items) with RLS. Verified live: anon reads the graph
  (200), anon write blocked (42501), per-user library isolated. Dropped the empty
  superseded locations/scenes. Step 0 fully done → #91 closed, Steps 1-2 unblocked.
  Advisory: spatial_ref_sys (PostGIS system table, 8500 SRID rows) has RLS off —
  expected and must stay off (enabling it breaks spatial functions).
- Consolidated the haversine (×4) + Earth radius (×4) + coord validators (×3) into
  one pure app/lib/geo.mjs (PR #99, closes #80). Bit-identical delegation → existing
  exact-value tests pass unchanged; +6 geo tests. 121/121 tests, build green.

## [2026-07-23] update | Step 0 merged + cloud-save race fixed (by priority)

- Merged PR #89 (Step 0): grounding.mjs + content_graph migration file + 13 tests
  now on main. NOTE: the migration is NOT yet applied to the shared Supabase DB —
  that remains the gated action to unblock backbone Steps 1-2 (issue #91).
- Fixed #83 (★★★★ real data-loss bug, PR #98): the debounced cloud-library save
  cancelled the pending timeout but not the in-flight request, so a stale save
  could overwrite a newer one. New pure app/lib/coalesce.mjs serializes saves
  (last-write-wins, no overlap), 4 unit tests. 115/115 tests, build green.
- Next parallel-safe ★★★★ items available without the DB migration: #80 (geo.mjs),
  #60 (attribution component).

## [2026-07-23] decision | Grand architecture — grounded content-to-map engine

- 5-architect + skeptic design pass → ARCHITECTURE.md (root): the full-scope
  engine where every point is evidence-backed, never invented; studio/street/
  fiction distinguished at the schema level.
- Locked 5 foundational decisions (resolve the data-model divergence): one
  canonical `places` + `work_place_links` + a single `place_evidence` ledger; one
  `place_class` enum (P31 BFS, not name-match); one `grounding.mjs` confidence
  fn + threshold; globally-shared graph ("my library" = JOIN via
  user_library_items, service_role writes); persisted-first runtime.
- Location Resolution Engine spine: cheap→expensive cascade (Wikidata canonical +
  P31 classification = MVP; web_search + GeoCLIP + Mapillary/Commons grounding =
  one deferred growth module). Free-tier-first; only web_search + vision/TTS cost.
- ROADMAP: added Phase F · Foundation (Steps 0-6). Created architecture epics
  #90-#97. Step 0 shipped as PR #89 (grounding.mjs + content_graph migration +
  13 tests; migration is review-only, applying to shared DB is a gated step).

## [2026-07-22] update | Code audit + render-crash hardening

- Confirmed no unmerged work: 28 PRs merged, 0 open; the many "ahead" remote
  branches are stale post-merge branches (history rewrite artifact), each maps
  to a merged PR, no code file on any branch is missing from main.
- Ran a multi-dimension code audit (dead code, duplication, correctness,
  simplification, test gaps) with adversarial per-finding verification: 28
  confirmed, 3 rejected. Baseline 98/98 tests green.
- Fixed + merged the correctness cluster (PR #78): onError no longer removes
  React-managed DOM nodes (broken URLs tracked in state), out-of-range
  coordinates filtered, `flyTo` guarded by `isLatLng`, and a root
  `app/error.jsx` error boundary turns any uncaught client throw into a
  recoverable "Try again" card instead of a blank SPA (verified in browser).
- Fixed + merged hygiene (PR #79): removed 8 dead exports; pinned cities/
  locations to `runtime="nodejs"` (locations uses node:crypto transitively).
- Filed the remaining audit findings as Russian tech-debt issues #80–#88
  (haversine ×4 → geo.mjs, OpenAI-route helper, buildTimedTour split,
  cloud-save race, test gaps, route dedup, etc.).
- Note: the preview pane can't render Leaflet (0-size container → flyTo NaN),
  so live map verification uses the prod site; the error boundary now covers it.

## [2026-07-22] decision | Roadmap + backlog for post-hackathon development

- Ran a 5-area competitor/approach study (imagery, AI tours, recreate-the-shot,
  exact locations, plot routes) → `wiki/sources/feature-research.md`.
- Published `ROADMAP.md`: 5 themed phases (Precision & Trust, Recreate 2.0,
  Living Imagery, AI Guide on the Move, Story Trails) + a parallel Product Polish
  track, mapped to GitHub Milestones 1–6.
- Created 34 backlog issues (#44–#77) with theme/priority/size labels, each
  attached to its phase milestone; the 4 existing MVP issues joined Phase 0.
- Closed stale kickoff/role issues #1–5. Added labels: P1/P2/P3, size-S/M/L,
  7 theme labels, roadmap.
- Legal load-bearing notes captured: Street View can't be cached (live-embed
  only), Mapillary CC BY-SA, film stills hotlink-not-archive, EXIF strip on
  upload, web geofencing is foreground-only (Wake Lock now, Capacitor later).

## [2026-07-22] update | Make Google Login visible on the main screen

- Signed-out visitors now see a prominent `Login with Google` control in the main GloryMap header; it launches Supabase OAuth directly instead of hiding authentication inside `My movies`.
- After authentication, the same control becomes `My movies` and opens the account-backed personal library.

## [2026-07-22] decision | Use GPT-5 nano for low-cost API features

- Text tour generation, web-assisted location research, and film-frame vision matching now default to `gpt-5-nano`; local environment overrides use the same model without exposing the API key.
- Location research is limited to exactly one low-context web-search call. A real request confirmed that `reasoning: low` plus a 3,000-token ceiling completes Structured Outputs, while the previous 1,400-token ceiling ended before the parsed response.
- Kept speech generation on the dedicated `gpt-4o-mini-tts` path because audio pricing and capabilities are separate from text and vision models.
- Verified 98 tests, the production build, a real structured tour, conservative vision rejection, and a real web-assisted discovery response from `gpt-5-nano`.

## [2026-07-22] decision | Ship means a complete production release

- An explicit owner command `ship` now authorizes the full release chain: scoped commit, push, PR readiness, checks, merge to `main`, production deploy, and public verification.
- Preview-only delivery is not considered shipped; production remains preview-only when the owner has not explicitly said `ship`.

## [2026-07-22] incident | Reject mismatched TMDB artwork and stale scene capabilities

- Live TMDB and GPT-5.6 Terra checks exposed two failure modes: signed location capabilities could remain stale in a public cache, and a first-pass matcher could describe the present-day reference image instead of the shortlisted film frame.
- Signed `/api/locations` responses are now private and uncached; scene matching requires photographic, logo-free evidence plus a second exact-file verification pass that receives only the shortlisted TMDB files.
- The conservative fallback is intentional: if the exact location cannot be verified, the API returns `no_high_confidence_match` and the UI shows `No verified scene match` instead of attaching unrelated artwork.
- Verified 98 tests, the production build, private `Cache-Control`, a live OpenAI/TMDB request, and the production UI at `http://localhost:3000` without exposing credentials.

## [2026-07-22] update | Described film frames per verified location

- The scene matcher now returns up to three distinct TMDB frames with the verified place name, a physical location type, and a short OpenAI Vision description; the legacy top-level `image_url` remains for compatibility.
- Streets, venues, buildings, and landscapes still require high-confidence visual evidence. An explicitly named studio can group representative production frames, but every description must state that the exact set or soundstage is not visually verified.
- The location sheet keeps the first frame in the then/now comparison and shows additional matches in a bounded gallery; no database schema or arbitrary image scraping was added.
- Verified 96 tests, the production build, desktop/mobile layout, and a clean browser console. The local environment has no TMDB credential, so a real Vision gallery still requires the configured preview or production environment.

## [2026-07-22] update | Account-backed personal libraries

- Supabase Auth adds Google and Facebook OAuth entry points to the existing Personal Library without uploading source ZIP/CSV files.
- Guest imports remain local; after login they merge with the user's device and cloud libraries and sync as a normalized JSON list protected by user-scoped RLS.
- Added the database migration, client-side sync boundary, provider setup documentation, and regression tests for cloud payload validation and user-scoped reads/writes.

## [2026-07-22] ingest | Wiki rebuilt as a knowledge graph + collections matrix

- Read the entire codebase (6 parallel readers: frontend, API, libs, tests,
  history) and rebuilt the wiki: filled in the overview, 9 entities and 7
  concepts with cross-referencing [[links]] — the repository reads like an
  Obsidian graph.
- Recorded easily forgotten facts: Supabase is created but not used at
  runtime; production deploy is manual only, through a GitHub gate; preview
  has no OPENAI_API_KEY; negative film-image responses come back as 200 + reason.
- Added sources/personal-collections-matrix.md: live-verified research on
  "where to read personal collections from" (Letterboxd RSS with a ready-made
  tmdb-ID, Trakt without OAuth, Kinopoisk/MyShows for RU, Goodreads RSS; Spotify
  dev mode — 5 users) + ideas about film frames (IMDb is off-limits; fallback is
   TMDB episode stills, Fanart.tv) and "paste your Letterboxd handle". Owner's
   decision: ideas for now, not in progress.

## [2026-07-22] update | Devpost Codex and GPT-5.6 evidence

- Supplemented the product-focused README with the Devpost-required setup, judge test path, and evidence-backed descriptions of Codex and GPT-5.6 usage.
- Clarified which collection integrations work today versus the longer-term product vision and switched the demo link to the stable production alias.
- Verified the claims against current routes and dependencies, then ran all 89 tests, a successful production build, and a clean documentation secret scan.

## [2026-07-22] update | Retire alternate-agent references

- GitHub permissions and Contributors API confirmed that the retired agent is neither a collaborator nor a listed contributor.
- Removed its current references from tracked files and retired its already-merged remote branch.
- Historical commit trailers were left intact because rewriting shared history would require a disruptive force-push and is unnecessary for the current contributor list.

## [2026-07-22] update | README architecture and Codex development story

- The README now includes reproducible local-run instructions and a verification path for evaluating the project.
- Documented in detail the confirmed full-stack architecture, privacy boundaries, the API and external sources, the branch-based GitHub process, and the staging/production Actions.
- The Codex and GPT-5.6 section separates the collaborative development process from the model's use inside GloryMap features; video-creation requirements were intentionally not added.

## [2026-07-22] update | Product-only public README

- The README focuses on user pain, GloryMap's value, and the path from a personal collection to a real route.
- Removed internal preparation elements: the elevator-pitch label, import format, test metrics, API/env, local development, and the agent process.
- The key feature is called out separately: films, series, and books from personal collections appear on the map when there are meaningful locations in the selected city.

## [2026-07-22] update | Emotional story-first elevator pitch

- The README pitch now opens with an emotional connection to the films, series, and books that accompany a person for years.
- The product vision describes a single personal map for libraries from Letterboxd, Netflix, Prime Video, Goodreads, and Kindle, without reducing the idea to the mechanics of a single ZIP import.

## [2026-07-22] update | Product README and elevator pitch

- The root README was changed from a hackathon starter kit description to an English-language GloryMap product page.
- Added an elevator pitch, live demo, a verifiable demo flow, features, architecture, privacy model, API/env reference, limitations, and roadmap.
- The text uses confirmed results from Letterboxd browser checks and does not promise city coverage that is absent from the sources.

## [2026-07-22] update | Restore scene-matcher candidate recall

- Production checks reproduced `no_high_confidence_match` across three current London film/location pairs; the request pipeline and signed capabilities were healthy.
- The matcher inspected only the six most popular TMDB backdrops even when a plausible location frame appeared later in the gallery, so the relevant image could never reach vision.
- Expanded the same single low-detail vision request to a bounded 24 candidates without weakening the high-confidence gate; the matcher now uses the canonical Wikidata relationship while allowing a present-day exterior and filmed interior to be different views of the same place.
- Versioned the matcher URL to bypass stale cached no-match responses and added a regression for a verified match at index 10.
- Verified `npm test` (89/89), the production build, and `git diff --check` on current `main`.

## [2026-07-22] update | Letterboxd ZIP drives the personal map

- The Personal Library accepts a full Letterboxd ZIP and reads the root `watched.csv` and `ratings.csv` locally; the archive and the list are not sent to the server.
- After import, the map automatically shows the intersection of the personal library with the available locations of the selected city; the filter can be turned off in the library panel.
- A real export imported 2,422 films and 2,407 ratings; the current London data contained 3 films and 6 locations.
- The ZIP is limited to 25 MB and the extracted CSVs to 10 MB; standalone Letterboxd/IMDb CSVs still work. `npm test` (62/62) and `npm run build` are green.

## [2026-07-21] update | Location-specific film scene matching

- Replaced the per-film top-backdrop lookup with a conservative OpenAI Vision comparison between a canonical Wikidata place photo and up to six TMDB candidates.
- A film image is now returned only for a high-confidence visual match; uncertain, failed, or unconfigured matches render an honest placeholder and keep the exact Bing Images fallback.
- Client and CDN caches are keyed by the verified film-location pair, so two locations from the same film no longer share a result; canonical redirects, server-issued capabilities, and per-client origin limits protect the paid matcher.
- Verified 87 unit/API tests, a live canonical Wikidata pair, the production build, the no-secret API response, and the live-data card in Chromium. A live vision call still requires the server-only TMDB and OpenAI keys in the deployment.

## [2026-07-21] update | Map drag refreshes visible locations

- Leaflet previously changed only its internal viewport on drag, while `/api/locations` still depended on the unchanged React city center, so no follow-up request was made.
- A user `dragend` now updates a separate browse center and viewport-sized radius, cancels stale nearby requests, and reloads pins without reacting to programmatic marker or route movement.
- Viewport refresh preserves an existing route and keeps the current location selected only when it remains in the new result set.
- Verified on current `main` with 64 tests, the production build, and a real production-mode browser: the initial 10-place request was followed by exactly one changed-center request returning 9 places; the `1 / 5` route remained and the console had no errors.

## [2026-07-21] decision | Staging and production deployment gates

- A merged pull request to `main` creates a Vercel Preview tracked by the GitHub `staging` environment.
- Production deployment is manual, requires explicit confirmation, and runs through the GitHub `production` environment approval boundary.
- Both workflows deploy prebuilt artifacts with `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID`; no credentials are stored in the repository.

## [2026-07-21] incident | Sparse-location research rejected before web search

- Production testing after PR #32 found that sparse book results stayed at one coarse Wikidata place because `/api/locations/discover` returned `502` before running web search.
- The discovery Zod schema emitted unsupported JSON Schema `format: "uri"`; OpenAI Structured Outputs supports selected formats but not `uri`.
- Kept the source URL as a bounded string in the model schema while retaining the stricter application check that only exact URLs from consulted web-search sources are accepted. Added a regression test and verified 58 tests plus the production build locally.
- Real production browser checks returned 13 `Mission: Impossible – Fallout` locations in Paris and three `The Crown` locations in Greater London, with relation descriptions and source links. The preview environment has no `OPENAI_API_KEY`, so the sparse-result research fix requires one post-merge production check.

## [2026-07-21] update | Filter unresolved Wikidata labels

- Excluded records whose work or place label begins with an unresolved Wikidata QID, including television-series (`Q6769811`) entries without a human-readable name.

## [2026-07-21] update | Multi-place story search across cities

- Fixed the Wikidata pair limit so duplicate release/image rows no longer consume the result window before distinct work-location pairs are selected.
- Added city-bounds-aware title search for films, series, and books. Known works use the faster Wikidata entity API; sparse results can be supplemented only by in-city, directly cited web research.
- Location cards now explain whether a place is a filming location or story setting, include the place description, and link to the supporting Wikidata or research source.
- Rebased onto current `main` while preserving nearby geolocation, timed tours, voice guide, TMDB imagery, recreate-the-shot, and the GloryMap brand. Verified 57 tests, the production build, 16 nearby London places, and 13 `Mission: Impossible – Fallout` places in Paris in a real browser.

## [2026-07-21] decision | Product renamed to GloryMap

- Renamed the active product brand, page metadata, accessibility copy and routing User-Agent from SceneMap to GloryMap.
- Preserved historical logs, raw context, internal component names and existing `scenemap-*` localStorage keys for traceability and backward compatibility.

## [2026-07-21] update | Correct image PR synced with current main

- Resolved PR #24 conflicts with the books/series, nearby-location, timed-tour, voice-guide, and recreate-the-shot changes from current `main` without rewriting branch history.
- Preserved TMDB IDs only for films, HTTPS Commons place images, and the balanced Film/Series/Book API response.
- Recreate-the-shot opens only with a real reference image; the combined branch is covered by the final PR checks.

## [2026-07-21] update | Nearby search integrated with timed and voice tours

- Integrated current `main` and its #17 nearby-radius flow while preserving city/geolocation tour planning, books and series, recreate-the-shot, real walking routes, and OpenAI MP3 narration.
- Verified the resolved component with 38 unit tests, a production build, and a real browser flow: geolocation found National Gallery at 101 m, the timed planner built five stops at 4.7 km / 63 min, and the voice guide played the generated narration.

## [2026-07-21] update | Timed nearby tours and OpenAI voice guide

- Added 30/60/120-minute tour planning from a searched city or browser geolocation. The deterministic planner combines duplicate works at one physical place, chooses 3–5 nearby stops, and accepts only walking-router results within the 15% budget tolerance.
- `Start tour` transfers the planned stops into the existing route and rebuilds them through `/api/route`; the route handler now supports both merged request contracts and returns normalized plus legacy metrics.
- AI adds short original stories when available; verified location descriptions remain a deterministic fallback when `OPENAI_API_KEY` or the AI service is unavailable.
- Added server-side `gpt-4o-mini-tts` MP3 narration with Play, Pause/Resume, Stop, spoiler-free copy, high-quality `marin` and `cedar` voices, and automatic stop on location changes. `OPENAI_API_KEY` never reaches the browser.
- Verified with 30 unit tests, a production build, real `gpt-5.6-terra` timed tours, a real 89 KB OpenAI MP3, Play/Pause/Resume/Stop, automatic stop on location change, a post-merge 5-stop route (4.7 km, 63 min), deterministic AI-off fallback, geolocation, and a clean-console normal browser flow.

## [2026-07-21] update | Books and series in the live map

- Expanded the Wikidata endpoint to return films and television series by filming location (`P915`), plus books by narrative location (`P840`), all restricted to the selected map area.
- The map balances returned work types and labels every result, map pin, list entry, and detail card as Film, Series, or Book.

## [2026-07-21] update | Local recreate-the-shot demo

- Added the issue #21 mobile flow from each location card: local photo upload, adjustable overlay, then/now comparison, reset, and repeat upload.
- User images remain browser-only object URLs; the flow has no upload request or persistent storage.
- Verified the complete flow at 390 px in Chromium, including a long live-location title, keyboard opacity control, reset/re-upload, zero mutating network requests, all unit tests, and a production build.

## [2026-07-21] update | Correct film and place image sources

- Stopped reusing the Wikimedia place photo as the film image in live location cards; missing film media now renders an explicit placeholder instead of a misleading duplicate.
- Added Wikidata TMDB IDs and a server-only cached TMDB image endpoint, while keeping Commons images on HTTPS for the current-place side of the comparison.
- Verified seven unit tests, the production build, the no-token fallback in a real browser, and the distinct film/place image flow with an intercepted TMDB response.

## [2026-07-21] update | AI-guided film tour

- Added server-only `POST /api/tour`: OpenAI Responses API with `gpt-5.6-terra` returns an English tour through Structured Outputs.
- The model receives only the selected film and up to five current verified SceneMap locations, whether live Wikidata or fallback; schema and post-validation reject unknown, missing, or duplicated stops.
- The English-only UI shows the AI story and builds a real walking route in the suggested order while preserving city search, location image search, and the manual 3–5 stop route.
- Verified with 9 unit tests, a production build, a real API call, and browser AI/manual paths with a clean console.

## [2026-07-21] update | English location image search integrated

- Integrated PR #13 on top of the personal-library branch while preserving the English-only UI contract.
- Location cards now open a focused Bing Images query built from the film, place and scene without API keys.

## [2026-07-21] update | English-only UI review fix

- Translated all user-facing copy, accessibility labels, loading text, metadata, and API error messages under `app/` to English in response to PR #13 review feedback.
- Verified zero Cyrillic strings remain under `app/`, all four unit tests pass, the production build succeeds, and the live-data card plus image-search link work in an isolated browser session.

## [2026-07-21] update | Location image search

- Added a "Find scenes filmed here" action to every location card; it builds a focused image-search query from the film, place, and scene and opens Bing Images in a new tab.
- Kept the demo independent from API keys and embedded third-party results; verified the production build, unit tests, two location-specific queries, and the external search flow in a real browser.

## [2026-07-21] update | Letterboxd and IMDb personal movie library

- Replaced title-only connector matching with schema-aware Letterboxd and IMDb CSV parsing for titles, years, personal ratings, dates, URLs and IMDb IDs.
- Imports from both services merge into one searchable library, deduplicate matching movies and persist locally without account passwords or server uploads.
- Synced current `origin/main`, restored English-only app copy, passed 7 tests and `next build`, and verified an IMDb import with two persisted movies in a real browser.
- The live Wikidata request took 25–43 seconds during browser smoke; the deterministic fallback map remained interactive while it loaded.

## [2026-07-21] update | City search for the live film map

- Added a city-search control with London as the default. It geocodes only a submitted city query, recenters the map, and reloads nearby Wikidata filming locations.
- The city endpoint uses server-side cached Nominatim requests with an identifying User-Agent; no user location or search history is stored.
- Verified the flow by switching the local app from London to Paris and receiving Paris-area film locations.

## [2026-07-21] decision | IMDb integration deferred

- Removed the Check-ins CSV import and IMDb-specific API filtering. IMDb does not offer a supported personal-account API, and the project does not use scraping.

## [2026-07-21] update | SceneMap frontend consumes live locations API

- The map now fetches `/api/locations` on load for the London viewport and replaces its demo pins, film chips, location list, card, and route inputs with Wikidata results.
- The static London set remains a client-side fallback when the upstream request fails, so the MVP demo path stays available without persisting data.
- Verified visually in the local app: live film locations and Commons imagery render in the map and location card.

## [2026-07-21] update | Live Wikidata film-location API

- Added `GET /api/locations` for SceneMap. It requests Wikidata directly using the visible map center (`lat`, `lng`), `radius` in kilometres, and `limit`; defaults target London.
- The response normalizes film/location Wikidata IDs, labels, year, coordinates, and Commons image URL. Results are deduplicated per film-location pair and HTTP-cached for one hour.
- No Wikidata data is persisted in Supabase; the endpoint was verified with a live London request returning HTTP 200 and three coordinate-bearing locations.

## [2026-07-21] update | Real walking routes

- Added a server-side proxy to the public OpenStreetMap foot-routing service with validated coordinates, an 8-second timeout, and a clearly labeled straight-line fallback.
- The map now fits and draws the returned street geometry; the route summary uses router distance and duration and includes source attribution.
- Verified with 4 unit tests, a production build, a live API request, and the browser flow from 3 selected stops to a 13.1 km / 174 min London walking route.

## [2026-07-21] incident | First Vercel deploy targeted production

- The `feature/scenemap-skeleton` branch was pushed at commit `dd17ac7`; local and Vercel builds are green.
- The first `vercel deploy --yes` after creating the project unexpectedly got the `production` target even though the command ran without `--prod`; the deployment is Ready and returns HTTP 200 at `https://codex-hackathon-starter-lac.vercel.app`.
- The GitHub Login Connection in Vercel is not configured, so the automatic Git integration did not connect; the manual CLI deploy worked. An explicit `--target=preview` for new projects was added to the guardrails.

## [2026-07-21] update | SceneMap skeleton slice 1

- Recorded the brief in `Context/brief-scenemap-design.md` and filled in the "Project" block in `AGENTS.md`.
- Assembled the first MVP slice: a dark Leaflet map of London, 10 hardcoded film-location pins, a location card, a list of points, and a local route line after adding 3 stops.
- The Supabase schema and tables were not created; the next slice is the data contract + seed/API.

## [2026-07-21] update | Codebase mapped for GSD initialization

- Created the seven reference documents in `.planning/codebase/`.
- Verified that every document is substantive and contains no detected secret patterns.
- Mapping commit: `734d97e` on `feature/gsd-project-setup`.
