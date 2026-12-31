# Task board

Codex reads this file at the start of a session — here you can see who's working on
what and what's next. Keep it short and up to date; write the branch next to the task.
The working rules are in `TEAMWORK.md`. Update the board yourself after `/ship`.

## Project

- **Building:** GloryMap — a map of places from favorite films and walking cinema routes.
- **Demo path:** pick films → open a location on the map of London → add 3 points → build a walking route.

## Roles (write yourself in at the kickoff)

- Integrator / main: @—
- Backend (Supabase): @—
- Frontend: @—
- Demo and deploy: @—

## Data contract

<tables, fields, the shape of the API response — agree before splitting up work>

## To do: the queue the daily feature routine works from (top first)

Updated 2026-11-03 after the UX audit ([docs/ux-audit-2026-11-03.md](docs/ux-audit-2026-11-03.md)).
Take the first unchecked line that has no open PR. One line = one PR, checked on
1440 px and 390 px with Playwright, screenshots in the PR.

**UX pass (P1), before any new feature:**
- [x] UX-1 Pin soup: real clustering below zoom ~14, unchecked pins as small dots or off by default (one clustered layer for graph + queue; dots at z15)
- [x] UX-2 Left panel / phone sheet: 12 blocks → Search, Results (Works / Places), Plan; filters behind one chip; legal text to Profile
- [x] UX-3 Phone: search field floating on the map; "Listen as I walk" off the top of the map
- [x] UX-3b Phone pass after Nikita tried the iPhone app (2026-11-07): the queue's bubbles drawn when zoomed out, ~36 px tap target, film titles under pins from z15, a popup that lists the films (a sheet on a phone), plain badge words, a blue "you" dot and radius, walk button on the legend's row
- [x] UX-4 One home for routes: stop list, build route and timed tour all in the Routes section
- [x] UX-5 Copy pass: no engineering words ("candidates", "unchecked", "gazetteer", raw coordinates)

**UX pass (P2):**
- [x] UX-6 Place card: no empty hero, Recreate disabled without a frame, one Play/Pause, one "Open in maps" menu
- [x] UX-7 Work page: poster + mini-map on top, first 10 places then "Show all"
- [x] UX-8 City page: posters, small map, "Walk London" call to action
- [x] UX-9 Onboarding: one welcome screen for guests, a 20-poster left/right deck after sign-in, Skip in the top corner, no repeat after sign-in
- [x] UX-10 Desktop: section rail on the screen edge, sections replace the left panel
- [x] UX-11 Works without a poster: kind icon on a neutral tile
- [x] UX-12 Work picked from search frames ALL its places (incl. its unconfirmed ones); "Unconfirmed places" in the map's layers menu; places zoom by size; address lookup always offered (2026-11-13)

**Features, after the UX pass (order from PRIORITIES.md):**
- [x] #57 + #157 then/now wipe and visitors' shots (PR #340)
- [x] #48 AI pre-moderation of suggestions (PR #327)
- [x] #97 story trail: the numbered polyline on the map (already shipped in #71/#74, `StoryTrail.jsx`; issue closed 2026-10-03, line was stale)
- [x] #96 / #190 ambient audio that reads place_class: fictional never speaks, a studio lot or a story setting says so first (2026-11-15)
- [x] #92 Letterboxd linked by username (public RSS, re-syncs on open) (PR #349)
- [x] #92 Simkl sign-in, Netflix CSV, own CSV/JSON list; connections only for signed-in users, kept on the account (PR #357)
- [x] #92 Open Library reading-log CSV, as a books source beside Goodreads (2026-11-16)
- [ ] #92 connectors left: Trakt live sign-in (needs a Trakt OAuth app; its JSON export already works through "Other list"), Kinopoisk (no export or public API), Last.fm (music, unclear fit)
- [ ] #95 growth: budgeted web search + GeoCLIP grounding. Web search runs nightly (data routine); GeoCLIP is blocked in the cloud (huggingface.co answers 403), so it needs the allowlist or a Mac run
- [x] #47 Wikipedia-prose enrichment: shipped 2026-08-01 (`scripts/enrich-from-wikipedia.mjs`, source kind `wikipedia`, ~7.4k rows; Hebrew read 07.11). Line was stale, closed 23.11
- [x] Recreate 2.0 #51: outline ghost (Sobel edges on the device), Photo/Outlines switch, thirds grid with a horizon line (2026-11-17)
- [x] Recreate 2.0 #52: compass guide to the pin (GPS + compass arrow, distance and map direction without a compass, "You're at the spot") (2026-11-18)
- [x] Recreate 2.0 #53: "Coach me" in the live camera, one Opus 5.5 call per tap (pan + distance + tilt, read aloud on the device), signed-in only, 15 a day per account, 60 a day per server (2026-11-19)
- [x] #54 rest (24.11): a public page for a visitor's approved shot, `/shot/<id>`, with its own preview card (then | now for a recreation with a TMDB frame) and "Share" on each approved shot of the place card. Pending, rejected and unknown ids answer 404; a failed read answers 500
- [x] Build a film trip (27.11): 13 templates shaped like the paid film tours (Belfast GoT coast, Dubrovnik, Glenfinnan, Salzburg, Wellington, Albuquerque…), or the films on the map; from the hub or where you are; 2–12 h; on foot or foot + car with ferries. Every leg measured by the OpenStreetMap router or marked as an estimate. Left: confirm car/ferry legs on production; a transit mode needs a transit router; multi-day trips
- [ ] Recreate 2.0: #52 rest, the camera direction and tilt at the spot (needs recreations to save heading + tilt first)
- [ ] #53 rest: a persistent coach counter (in-memory caps reset per server instance; a table needs a prod migration)
- [x] #114 rest (22.11): measured at 320, 360, 844×390, 768 and 1024 with the touch audit; 44 small controls (summed over the five sizes) → 0, the pin key no longer covers the layers button on its side, iPhone home-screen icon + standalone tags; Chromium reports the app installable. Still device-only: sheet swipe, soft keyboard, notch
- [x] #70 rest (25.11): a kept walk also keeps its spoken stops. The trail's arrival sentences (`trailStopText`, up to 12) are fetched through /api/narration when the route is built and stored in the walk's cache under `/walk-audio/neutral?t=<text>`; the walk's voice looks there first, so a stop is heard without a signal. The card says "N map tiles and M spoken stops kept". 23.11: tiles in their own cache, real size, "Remove offline copy". Not kept: "Listen as I walk" tellings, which depend on the live nearby feed
- [x] #65 streaming narration (26.11): /api/narration also answers a GET, streamed as OpenAI speaks (`speech.body.tee()`, one copy to the listener, one to the TTS cache once the stream ends). The voice guide and the walk's voice point an `<audio>` element at it, so sound starts at the first bytes; a stream that errors or stays silent 12 s falls back to the whole-clip POST
- [x] #77 rest (27.11): a shared link to a work unfurls with a picture. `/work/<slug>` has a preview card (poster, title, "N places on the map", the first three place names, never a scene), and the map link that "Share trail" sends (`/?work=<uuid>`) carries the same card and a title ("Walk Notting Hill (1999)" for walking order). The map page is now a server shell over the client app; its preview read gives up after 2.5 s and falls back to the plain GloryMap preview
- [x] #69 fact-checked narration (28.11): the tour guide's words are checked against the facts it was given (`narration-check.mjs`). A stop that adds a year, a figure or (in English) a name nobody supplied is read as a plain line from our record instead; the title and intro the same way. The voice guide says where its words come from, links the place's source, and says when the AI's line was replaced. Not yet: Wikipedia prose or a verified frame as extra facts for the prompt
- [x] #61 report a visitor's shot (29.11): "Report" on other people's approved shots, signed-in, 5 a day per account. A report hides the shot at once; "offensive" and "not this place" get a second AI look with the report in mind (fine comes back, bad is deleted, unsure stays hidden); "my photo" and "shows me" stay hidden. No table, no manual review. Also fixed: the AI check of every new shot never answered (Haiku 5.5 thought through all 120 tokens), so every shot would have stayed hidden; thinking is now off for that call
- [x] #59 (30.11): a recreation is shown as "then | now" only when a second AI look (film frame and photo side by side) says it is the same view, with high confidence and named evidence. Otherwise the shot stays on the place as a plain photo (`kind` → photo, frame link dropped); a confirmed one carries "Same view as the film". Not done: EXIF geotags for a rough first placement (the browser strips EXIF on upload on purpose)
- [x] #55 (01.12): "Your shots" in the Profile, for signed-in readers: every shot you shared on any place, with its state, "Open" to its public page once shared, and "Delete" (asked twice in the row; row first, then the file). Not done: a public feed of recent shots across places
- [x] #159 (04.12): "See it as in <year>" on the place card: Esri World Imagery Wayback, the newest release at or before the film's year, labelled with the release date. Before 2014 the button is off with the reason. Not done: the per-point capture date (Esri's metadata host is refused in the cloud), checking real tiles on production
- [x] #76 (03.12): "Follow a character" on the story trail. Characters from Wikidata (P674 + cast roles), a scene is theirs when its plot line names them; only people named in 2+ visible stops get a chip, so it never spoils. Thin for works whose Wikidata lists few characters
- [x] #62 (02.12): "Your film trip" in the Profile: a 1080×1350 card drawn on the device from real check-ins (demo ones left out) and the reader's own approved photos: the counts and dates, the trip's shape in visiting order (no map tiles), the newest places with their films. Preview, then share sheet or download; nothing is uploaded or stored. Not done: a server-rendered link with a preview card (visits never leave the device)

**Growth (Nikita 2026-12-16), take in this order:**
- [x] G-1 Series season by season (16.12): `research-locations.mjs --seasons` asks one call per season for series with 3+ seasons (Wikidata P2437, else TMDB `number_of_seasons`; cap 10), each call told what the earlier ones found. Test on 3 series for $1.22: The Crown 1 → 72 locations (30 with a point), Peaky Blinders 4 → 50 (15), Stranger Things 13 → 25 (1); 135 new rows, 8 confirmations. Next: the nightly research routine can run `--seasons --top N` over the most-watched series
- [x] G-2 A reader's tip on a place (22.12; **live since 25.12**, migration applied with Nikita's yes; 23.12: no insert policy any more, the API inserts with the service role): "Tips from visitors" on the place card and the place page, signed-in only, 8–280 chars, no links/e-mails/phones, Haiku text check (approve / reject / hold), author sees own pending tip and can remove it (soft `removed`, still counts to the 10/day cap). Missed checks: `node scripts/recheck-pending-tips.mjs` in the nightly data run. Keyed by Wikidata Q-id; a place without one has tips on its place page only. Hidden (503) until the table exists
- [x] G-3 One discussion per place (23.12; **live since 25.12**): "Discussion" under the place page, signed-in, one level of replies, Haiku text check, author name = first word of the display name (never the e-mail), remove your own (soft `removed`, counts to the 20/day cap). "Report" (offensive / spam / personal details) hides at once and asks the model again with the reason. Missed checks: `recheck-pending-tips.mjs --comments` nightly. Not on the map card (page only). Reports cap is in memory per instance, like shots
- [x] G-4 Facts about a place with their source (17.12): "About this place" on the place page (what it is, architect, style, built, opened, heritage status), each line linked to its Wikidata statement, plus "Also filmed here, per Wikidata" (P915 works the page does not list, linked to our work page when we hold it). Live SPARQL, cached a day, streamed. Still open: plaque texts, readers' facts through the G-2 check, and a backfill linking P915 works we already hold to their places (needs Nikita's OK as a bulk write)
- [ ] G-5 Book places: Wikidata P840 (narrative location) for books, Wikipedia plot sections for place names with a quote, literary plaques; drawn as story settings, never "filmed here" — step 1 (18.12): `scripts/ingest-book-works.mjs` finds 51 books set at a walkable place (Ulysses, The Master and Margarita, Monte Cristo…), dry run only; written 18.12 with Nikita's yes (306 links). Work page now shows "Based on" / "Adapted as" (P144) with the book's settings on our map. Step 2 (19.12): each setting gets the sentence of the book's Wikipedia plot summary that names it, on the book page ("Where the story goes") and under "Based on" on its films; 13 quotes on 84 places in the first 19 books. Bare Q-id titles (24.12): cause was the label service answering the Q-id when an item has no en/mul label; the city and country ingests now read many label languages plus every P1476 official title and never take a bare Q-id (`app/lib/work-title.mjs`). 299 old rows: `scripts/fix-bare-qid-titles.mjs <outdir>` dry run renames 233 (plan in /mnt/project-files/glorymap-backfill/2026-12-24-bare-qid-titles/), renamed 24.12 with Nikita's yes (snapshot in that folder); 66 have no Latin-script title on Wikidata (Cyrillic/CJK only) and stay. Literary plaques (25.12): the Open Plaques match now runs the whole dump in ~20 s (title index), `--kind book` picks books, a book plaque is queued as `author_place` (wrote/lived here) or `narrative_location`, never filmed; 4 new book plaques queued pending. `promote-verified.mjs` now promotes only `filming_location` rows, because `promote_place` writes every link as filmed: `promote_place` that keeps the relation is written (`supabase/migrations/20261225100000_promote_place_keeps_the_relation.sql`, tested on a local Postgres), applied to prod 25.12 with Nikita's yes; the nightly run now uses `promote-verified.mjs --all-relations`. Still to check: the "Heaven" setting of Memnoch the Devil is Wikidata's own P840 = Q5694616 (the London club), a Wikidata error
- [ ] G-6 Extra sources for single-source places: national film-commission location libraries and open location datasets, one source per PR, licence checked first — San Francisco (28.12): "Film Locations in San Francisco" (SF Film Commission on DataSF, PDDL, 2,214 rows) → `scripts/ingest-sf-film-locations.mjs [--dry-run]` (`app/lib/sf-film-locations.mjs`); matched by title + year, a season row only to a series; dry run: 1,324 places for 184 of our works, queued 28.12 with Nikita's yes: 1,245 new `permit_record` rows pending (79 places were already in the queue from another source). Montréal (29.12): "Permis et autorisations de tournage" (Ville de Montréal, CC BY 4.0, 117k permits 1997→, 16k productions) → `scripts/ingest-montreal-film-permits.mjs [--dry-run]` (`app/lib/montreal-film-permits.mjs`); only permits for the shot (tournage/plateau, street closed, pavement occupied, a park), never parking or a blocked lane; production matched by title variant + kind + year; queued 29.12 with Nikita's yes: 805 `permit_record` rows pending for 117 works. Toronto no longer publishes permits; NYC's permits carry no titles; Chicago and LA publish none; Brussels (31.12) has no filming dataset. Next: Lyon, Vancouver, national film commissions

**Monetisation plan (Nikita 2026-12-18):**
- [x] Item 2, SEO (18.12): "Where was X filmed?" titles, canonical, schema.org JSON-LD on work, season, place, city and directory pages; home page readable without JS; season pages `/work/<slug>/season/<n>` from the sources' sentences; sitemap regenerated every 6 h (ISR). Left: a `season` column so season pages see every row (prod migration, Nikita's yes); season URLs in the sitemap

**Monetization plan (Nikita 2026-12-18), item 4:**
- [x] Our own view analytics + weekly report (18.12): `/api/track` beacons for page views (path without query, referrer host, utm_source, device, country, daily visitor hash) and search picks/submits with result count; `scripts/analytics-report.mjs` → weekly post in the thread. table `analytics_events` live on prod (migration 20261218150000, Nikita's yes 18.12); weekly post on Mondays

**Monetisation · licences (Nikita 2026-12-18, plan item 1; audit in [docs/tmdb-licence-audit.md](docs/tmdb-licence-audit.md)).** No ads or affiliate links in production until these are done:
- [x] L-1 Audit every TMDB use and what Wikidata / Commons can replace (18.12). Posters (27k) and stills (123k) have no open replacement (Wikidata P3383 on 1%); genres, years, season counts and ids do
- [x] L-2 Voice guide genres from Wikidata P136 behind `GENRES_SOURCE=wikidata` (18.12). Next: set it on Vercel, then delete the TMDB branch
- [x] L-3 (21.12) `backfill-work-years.mjs` reads Wikidata P577 first (by Q-id, then by IMDb id when exactly one item carries it), TMDB only with `--tmdb-fallback`; run 21.12 wrote 28 years, 1,658 works still have none (Wikidata and TMDB both lack them). `research-locations.mjs --seasons` counts seasons from P2437 only (99 of the top 100 series have it). `match-tmdb-by-title.mjs` and `tmdb-title-match.mjs` deleted
- [x] L-4 Flag that hides IMDb / OMDb ratings (20.12): `NEXT_PUBLIC_RATINGS=open` (`app/lib/rating-licence.mjs`) drops `imdb`, `rotten_tomatoes`, `metacritic` from `/api/work`, `/api/map/works`, the map points, the work page, "Known for" ranking (TMDB only) and the IMDb filter (hidden; old `?imdb=8` links ignored). `NEXT_PUBLIC_PARTNER_SLOTS=on` switches it on by itself, so ads never go live beside IMDb numbers. Off by default; set it in Vercel before any ad or affiliate link. The nightly IMDb/OMDb ingests still write the rows (internal), the flag only stops showing them
- [ ] L-5 **Nikita:** send the TMDB email (draft at the end of the audit doc) and share the quote
- [ ] L-6 Only if TMDB says no or the price is too high: one "TMDB images off" switch (kind-icon tiles instead of posters, the place's Commons / Mapillary / visitor photo instead of a frame, stills classifier and scene matcher stopped, TMDB score hidden)
- [x] M-3 Tours and hotels slots (18.12): GetYourGuide, Viator and Booking.com links on the place page, the city page and a built film trip, behind `NEXT_PUBLIC_PARTNER_SLOTS` (off by default; `preview` only on preview/dev deploys; `on` shows only partners with an ID). Waits on Nikita: join the programs, then set the IDs and `on` in Vercel

## QA findings (routine check, 2026-11-03)

- [x] (05.12, fixed: with a work picked, "Known for" names that work, its IMDb rating and "17 places on the map, 6 confirmed"; the queue layer draws nothing for a work-scoped view, which is why it said "Nothing here passes your filters") Map, a picked work: "Known for" says "Nothing here passes your filters" while the work's pins are drawn (seen with Notting Hill over London). The Places list half is fixed (09.11: it now lists the picked work's own places).
- [x] (21.11, fixed: `/api/work?id=` answers 502 on a failed read, the page reads it through `readRoute` and answers 500) `/work/<slug>` answers 404 when the database fails: `/api/work` swallows the load error and returns `work.title: null`. Same fix as the city/place/letter pages (#readRoute), but the route has to say 502 first.
- [x] (06.12, fixed for the city reads: migration 20261206190000 applied on prod; city totals for 20 cities 4.9 s → 0.26 s, Vancouver page 0.52 s → 0.08 s; map pins fixed 15.12 by migration 20261215000000, London 0.19 s → 0.07 s) (03.12) Cold DB reads still time out after the 01.12 migration: in one QA run, `city_catalogue` (/city/vancouver, /city/toronto answered 500 after their retry), `city_catalogue_totals` and `map_candidate_points_in_view` each hit the anon 3 s timeout 2 times; warm, the same calls take 0.5 s. The disc queries scan `location_submissions` per call. Fix in the DB: keep city counts and city lists in a materialized view refreshed by the existing pg_cron job (needs a `cities` table or anchors passed once). Prod migration, needs Nikita's yes.
- [x] (01.12, fixed: migration 20261201150000 applied on prod; catalogue 4.7 s → 0.1 s, city totals 1.8 s → 0.15 s, map pins 0.84 s → 0.09 s) (04.11) The directory letter pages still hit a statement timeout now and then at runtime (`/directory/films/n?page=2` answered 500, then 0.23 s on the next 8 asks). `catalogue_letter` reads the `catalogue_index` view, which groups every `location_submissions` row on each call. Fix in the DB: a materialized view refreshed after ingest, or an index on `directory_sort_key(title_norm)`. Needs the schema owner. (27.11: `city_catalogue_totals` timed out the same way on `/directory`; the index page now retries once like the letter pages, but it is still happening most days.)
- [x] (07.11) Hebrew Wikipedia read for the Israeli catalogue: 636 works, 253 places queued, 136 with a point; candidates in Israel 43 → 116 (PR #360, #362). The prompt now keeps names in the article's script, so drops for an English name on a Hebrew quote went from 75 to 2.
- [x] (20.11, fixed: nearby reads our own queue in parallel; Wikidata gets 6 s to add to it, and its failure no longer empties the list) (18.11) "What's nearby" depends on a live Wikidata geo query alone. Today a new spot took 13–18 s and one answered 504 at the 18 s timeout, so the phone onboarding said "Could not load the places nearby" (repeat asks are cached and fast). Same day: `map_candidate_points_in_view` and `catalogue_letter` hit statement timeouts. Fix: answer nearby from our own `locations`/`location_submissions` first and use Wikidata only to add to it, so a slow WDQS can't empty the map.
- [ ] Production (`glory-map.vercel.app`) is not reachable from cloud sessions; QA runs a local prod build against the live DB. Add the domain to the cloud allowlist to test the real deploy.

## Data coverage (audit 2026-11-13, numbers in wiki/log.md)

- [x] Country and city "pins" off the map; Wikidata filming locations resolved for all 5,009 works (PR #377)
- [ ] GoT 129 and Stranger Things 74 places are moviemaps-only "Unconfirmed": find a second source (Wikidata P915 on the place, fandom, reelstreets) so they can be confirmed
  - 08.12: Wikidata gives almost nothing (GoT's P915 on the series, seasons and episodes is 19 entities, mostly countries; no place points back at the work). Instead, `cross-source.mjs` now matches two rows by a second name (bracket part, "Appears as" name) when both points are within 300 m: 553 rows across the queue gain a corroboration, 467 pending rows would pass review (192 moviemaps, rest mostly web_research). GoT gains none (its web research rows have no points), Stranger Things 6. Next: `corroborate-sources.mjs` run, then the nightly moderation verifies them. GoT still needs points on its web_research rows (geocode them) or a fandom page source
  - 09.12: Nominatim fallbacks (name + city/country, landform word dropped, name + country) placed 5 of GoT's 10 pointless research rows and 1 of Stranger Things' 4; `geocode-addresses.mjs --work <id>` re-asks one work. `corroborate-sources.mjs` paged without an order and silently skipped rows: fixed, the rerun corroborated 2,065 rows (1,571 the run before). GoT's 118 pending moviemaps rows are still single-source: what is left needs a new source (fandom pages are blocked in the cloud)
- [x] Add missing big series: Peaky Blinders, The Wire, Succession, Dark, Squid Game (`ingest-country-works.mjs --works`)
- [ ] Web research of filming locations, most IMDb votes first (`scripts/research-locations.mjs`, Haiku + web search, ~$0.06 per work, ~80 works per $5 night, scheduled task "Исследование локаций" nightly). Source kind `web_research` live 2026-11-13. Progress: ledger in /mnt/project-files/glorymap-research/
- [x] Street addresses → points via Nominatim (`scripts/geocode-addresses.mjs`, run with NODE_USE_ENV_PROXY=1 until a new session resolves the host). 48 of 87 research rows placed
- [ ] Geocode the ~19k older rows with an address and no point (reelstreets 7.6k, wikipedia 7.4k, movielocations 4k), ~2,000 a night
- [ ] **City pass** (Nikita 2026-11-19): every country's top-100 cities → the films and series shot there (`scripts/ingest-city-works.mjs --country Q.. --cities 100 --write`: Wikidata P915 + "Films shot in <city>"), then web research in queue order (`research-locations.mjs --queue cities/<Q>.json`). One country a night in the order of `/mnt/project-files/glorymap-research/cities/countries.json` (197 states, big film countries first). Test 19.11: Italy's 10 biggest cities named 1,017 works, 932 not in the catalogue; 10 researched for $0.52 → 90 places
- [ ] **Pass beyond cities** (Nikita 2026-12-16: small towns, coasts, islands): `ingest-city-works.mjs --country Q.. --beyond-cities --write` → queue `cities/beyond/<Q>.json` (every work filmed anywhere in the country, minus the city queue). Order in `cities/beyond/countries.json` (NZ, UK, Iceland, Croatia, Ireland, Spain, Malta, Morocco first). Nightly via `chain.sh` args 7–10, half of the research cap. Test 16.12, NZ: 347 works (city pass had 24), 276 new to the catalogue; 10 researched for $0.54 → 68 places, 22 with a point
- [ ] World capitals without works: 124 of 204 in Nov, 105 of 197 on 10.12, **92 after the 10.12 pass** (`ingest-city-works.mjs --capital` for all 105 empty countries: +191 works, Wikidata knows works for only 33 of them; `capital-queue.mjs` round-robin queue of 257 works, web research on the first 79 for $4.10 → 194 locations, 51 with a point). Next: research the remaining 178 queue works (`/mnt/project-files/glorymap-research/cities/capitals/_all.json`, skip the first 79) over the next nights
- [x] Paris candidates have lower-case address names ("2 rue françois ier, 75008 paris"): give them a real name. Done 06.12: `place-display-name.mjs` restores capitals on all-lower-case names on every candidate surface and at promotion, drops photo credits (flickr/istockphoto/…); the 11 published places renamed in the DB.
- [x] Places whose Wikidata entity has no English label stay in their own script ("замок де Сонне"): read the label by Q-id, not by search. Done 07.12: `englishLabel()` falls back to the Latin label most languages share ("Château de Sonnay"); `translate-display-text.mjs` reads places with a Q-id by id (SPARQL); the work card and work page now show English names too. 45 queue names are still waiting: wbsearchentities answers 429 from the cloud, so the next run picks them up
- [x] Place links unfurl with a preview card (poster of the first work, name, where, first four works), like work and shot links already do. Done 11.12: `place-share-card.mjs`, `app/place/[slug]/opengraph-image.jsx`, Open Graph + Twitter metadata on `/place/<slug>`
- [x] Place page and its preview card say where the place is: no row in `places` has a city or country (5,344 of 5,344 empty, 12.12), so "Near London, UK" comes from the city disc that holds the point (`cityAt`), linked to the city page. 3,004 of 5,344 places (56%) get the line. Done 12.12
- [x] City links unfurl with a preview card ("Walk London", the count, five posters of the best-covered works). Done 13.12; the work, place and city cards now draw only JPEG/PNG posters (`card-images.mjs`): TMDB serves some posters as WebP, which the card renderer leaves blank
- [x] Place page: "Also on foot from here", up to six other map places within 600 m (a 10-minute walk), closest first, one row per name, each linked to its page. Done 14.12 (`place-nearby.mjs`)
- [ ] Data: "Parliament Square, Whitehall, London SW1" sits 100 m from the National Gallery (it is ~700 m south). Pin audit rerun 15.12 (`audit-place-pins.mjs`, now over SPARQL; output in /mnt/project-files/glorymap-backfill/2026-12-15-pin-audit/): 3,010 of 3,056 Q-id places OK; of 2,289 without one, 664 OK, 401 ambiguous, 1,211 unresolved, 13 "fix". **The 22 fixes are NOT safe to apply**: the sampled ones (Hoover Dam, Andaz West Hollywood, Marine Building, Zürich, Fort Sheridan) would move a right pin to a wrong one; streets are moved along their length. A fix needs a second source agreeing before any write. Parliament Square itself is "ambiguous" (Nominatim answers a street)

## In progress

- [ ] …

## Done

- [x] 2026-11-07: Israel on the map. 879 Israeli and shot-in-Israel works (`source='wikidata'`), 23 verified points + 43 candidates in Israel, city pages for Tel Aviv, Jerusalem and Haifa. Fixed `/api/resolve`, which had written no links since 05.08 (RPC `write_resolved_links`) (PR #355, #358)

- [x] #54: "Then | now" share card from the recreate dialog (share sheet on a phone, download elsewhere; OG preview not yet) — @Claude — `claude/project-thread-li0oep`
- [x] 2026-11-03: merged #326, #337, #332, #338, #339, #341, #342, then #327 and #340 with their prod migrations, after green tests (Nikita: merge on green)
- [x] UX audit of web and phone, 2026-11-03: [docs/ux-audit-2026-11-03.md](docs/ux-audit-2026-11-03.md)
- [x] Visitors' shots on a place + "Recreate" any shot, AI-checked — @Claude — `claude/project-thread-li0oep`
- [x] #57: then/now wipe on the place card (drag, touch, keyboard; falls back to the pair when there is one image) — @Claude — `claude/project-thread-li0oep`
- [x] Refresh locations for the visible map area after user drag — @Codex — `feature/map-viewport-refresh` / PR #35
- [x] Letterboxd ZIP import with automatic personal-library map filtering — @walklikeaman — `codex/interactive`
- [x] Restore cited web research for sparse location results — @Codex — `feature/location-discovery-hotfix` / PR #33
- [x] Gated Vercel staging/production workflows — @walklikeaman — `codex/interactive`
- [x] Multi-place film/series/book search with city bounds, relation descriptions and cited sparse-result research — @Codex — `feature/multi-location-search`
- [x] Automatic high-confidence TMDB scene matching per film location — @Codex — `feature/automatic-scene-matching`
- [x] #18: 30/60/120-minute nearby tours from a city/geolocation with real walking-time validation and deterministic fallback — `feature/timed-voice-tour`
- [x] #20: OpenAI TTS voice guide with narrator profiles, spoiler-free mode and Play/Pause/Resume/Stop — `feature/timed-voice-tour`
- [x] Personal movie library: Letterboxd/IMDb CSV imports, merge, search and local persistence — @walklikeaman — `feature/personal-account-connectors`
- [x] Environment set up (clone the repo + `./setup.sh`)
- [x] GloryMap MVP: English UI, mapped-film search, 10 locations and street-level walking routes — @walklikeaman — `feature/scenemap-skeleton`
- [x] AI film guide: stories, stop ordering and walking-route integration — `feature/ai-film-tour`
