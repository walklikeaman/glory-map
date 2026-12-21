# TMDB licence audit: what we take from TMDB and what can replace it

Written 2026-12-18 for the monetisation plan (item 1). Rule from Nikita's plan: **no ads
and no affiliate links in production until the TMDB commercial licence question is
settled.** Nikita writes to TMDB himself; a draft is at the end of this file.

## The licence in one paragraph

TMDB's API is free for **non-commercial** use with attribution. TMDB's FAQ: "Your
project is considered commercial if the primary purpose is to create revenue for the
benefit of the owner", and commercial use needs a licence from their sales team
(themoviedb.org/api-for-business; no public price, it is quoted per project). Their
terms also name machine-learning / AI use: "including for training, a machine learning
(ML) or artificial intelligence (AI) based Application" and "Training or validating a
machine learning or artificial intelligence system" count as commercial use. We don't
train anything. We do send TMDB stills to a vision model to classify and match them
(see row 3), so the email asks about that directly. The attribution line ("This product
uses the TMDB API but is not endorsed or certified by TMDB.") is already in the app
(Profile → credits, `app/lib/attribution.mjs`).

Sources: [TMDB API FAQ](https://developer.themoviedb.org/docs/faq),
[TMDB API terms](https://www.themoviedb.org/api-terms-of-use) (the cloud can't open
that page, so the ML clause is quoted from
[a public issue that cites it](https://github.com/tijlk/qmdb/issues/23); Nikita should
read the live page before writing).

**Two more licence risks that are not TMDB's,** found during this audit:

- **IMDb ratings (5,495 rows in `work_ratings`, source `imdb`)** come from IMDb's
  published datasets, which are licensed for **non-commercial use only**. Unlike TMDB,
  IMDb doesn't sell that licence to small projects. These rows have to be hidden before
  any ads go live, whatever TMDB says.
- **OMDb (Rotten Tomatoes / Metacritic, 10 rows)**: OMDb's data comes from IMDb and
  others. It's only 10 rows, so hide them along with the IMDb ones.

## What we use, measured 2026-12-18

Live DB: 29,480 works; 28,132 have a TMDB id, 27,898 a Wikidata id, 28,414 an IMDb id.
Wikidata coverage below comes from a sample of 400 of our works (360 films, 39 series),
queried on P3383 (film poster), P18 (image), P136 (genre) and P577 (publication date).

| # | What | Where in the code | Volume | Wikidata / Commons can replace it? | Cost of the swap |
|---|---|---|---|---|---|
| 1 | **Posters** (`works.poster_path`, image.tmdb.org) | `work-posters.mjs`, `work-artwork.mjs`, `/api/map/works`, `/api/artwork`, `/api/enrich/artwork`, `/api/deck`, catalogue, `/work` and `/city` pages, share cards (`work-share-card.mjs`, `city-share-card.mjs`), ingest scripts' `tmdbArt()` | 27,345 works | **No.** P3383 (poster) on **1%** (4 of 400), P18 on 10%. Those P18 images are mostly premiere photos or production stills, not posters. Modern posters are copyrighted and Commons doesn't host them; en.wikipedia's are "fair use" and can't be reused commercially | Code is cheap: UX-11 already draws a kind icon on a neutral tile when there's no poster. The **product cost is high**: posters are what people recognise in search, the deck, the chips and share cards |
| 2 | **Stills / backdrops** ("frame back then", recreate, then\|now) (`work_images`, `works.backdrop_path`) | `/api/enrich/stills`, `/api/work`, `/api/film-image`, `card-frames.mjs`, `shot-page.mjs`, `diptych.mjs`, `shareDiptych.js` | 123,456 images, 62,953 classified as frames, for 5,107 works; 23,930 backdrops | **No.** Commons has frames only for public-domain films (mostly pre-1930 or without a copyright notice). These are studio stills, so even a TMDB licence may not cover the studios' copyright; ask TMDB | No swap. Fallbacks are the place's Commons photo (`place-photo.mjs`), Mapillary and visitors' own shots. "Then" without a frame becomes a "now"-only card |
| 3 | **AI on TMDB images** (vision model classifies stills, matches a scene to a place, checks a recreation) | `/api/enrich/stills`, `scripts/classify-stills.mjs`, `/api/enrich/scene-match`, `scene-image-match.mjs`, `shot-frame-match.mjs`, `still-classify.mjs` | the 62,953 verdicts above, plus each recreation | Not a data question: it's how we use the images. Inference, not training, but the terms name ML/AI, so **ask TMDB** | If TMDB says no: stop the classifier and matcher for new work (verdicts already stored stay or go with the images) |
| 4 | **TMDB rating** (`work_ratings` source `tmdb`) | `work-ratings.mjs`, `/api/enrich/ratings`, `scripts/ingest-tmdb-ratings.mjs`, map rating filters | 25,988 rows | **Mostly no.** Wikidata P444 (review score) is sparse and is mostly Rotten Tomatoes / Metacritic copied by hand | Without a licence: hide the score (the "worth the walk" filter loses its basis), or rank by our own signal, e.g. how many places and visitors' shots a work has |
| 5 | **Genres** (voice guide's tone) | `/api/genres`, `voice-guide.mjs` | one call per work opened, cached a week | **Yes.** P136 on **89%** (356 of 400), CC0 | **Done in this PR**: `GENRES_SOURCE=wikidata`. Measured live: 50–270 ms a call |
| 6 | **Release year** | `scripts/backfill-work-years.mjs` (Wikidata P577 first since 21.12, TMDB `find` only with `--tmdb-fallback`) | 1 run, done | **Yes.** P577 on **85%** (342 of 400) | Small: read P577 first, TMDB only for the rest. The ingest scripts already take the year from Wikidata |
| 7 | **Season count** | `scripts/research-locations.mjs --seasons` | per long series | **Yes, already first.** P2437, with TMDB only as a fallback | Drop the fallback: one line |
| 8 | **Finding TMDB ids** (title search) | `scripts/match-tmdb-by-title.mjs`, `tmdb-title-match.mjs` (deleted 21.12, L-3) | ran once, read-only | Ids are facts. Wikidata holds P4947 / P4983 for most works and `wikidata-crosswalk.mjs` reads them | None. Stop using the search script; keep the ids as keys (Letterboxd RSS joins on them) |
| 9 | Titles, overviews, cast | — | — | Already Wikidata (titles). We don't use TMDB overviews or cast | — |

## Recommended plan

1. **Now (free, no product loss):** move the metadata off TMDB: genres (this PR,
   behind a flag), years and season counts (rows 6–7), title search (row 8). Then TMDB
   is only used for **images and one rating**, which is exactly what the email asks
   about.
2. **Before any ad or affiliate link goes live, whatever TMDB answers:** hide IMDb and
   OMDb ratings in production (one flag over `work_ratings` sources `imdb`,
   `rotten_tomatoes`, `metacritic`). They're non-commercial datasets.
3. **Nikita writes to TMDB** (draft below) and asks for a quote that covers posters,
   stills, ratings and vision-model inference on stills, for a site with ads and
   affiliate links.
4. **If TMDB's price is acceptable:** license it, keep everything, and turn monetisation
   on.
5. **If not:** one switch, `TMDB images off`, that (a) draws the kind-icon tile instead of
   posters (UX-11 path), (b) shows the place's Commons / Mapillary / visitor photo
   instead of a film frame, (c) stops the stills classifier and scene matcher, and (d)
   hides the TMDB score. Monetise the parts that don't depend on studio art, like SEO
   pages, tours and hotels near places. Recognition drops a lot without posters, so
   it's worth paying a reasonable licence fee before taking this route.

Expected outcome of the swap in step 1: TMDB API calls at runtime drop to image URLs
only (image.tmdb.org, which needs no key), and the nightly scripts stop calling
api.themoviedb.org except to fetch new posters.

## Draft email to TMDB (Nikita sends it himself)

To: the sales address linked from themoviedb.org/api-for-business
Subject: Commercial API licence for GloryMap (film locations map)

> Hello,
>
> I run GloryMap (https://glory-map.vercel.app), a map of real places where films and
> series were shot: you pick films, see their locations on a map, open a place and
> walk a route between them. We use the TMDB API with the required attribution and
> today the site is free and has no ads.
>
> We plan to add revenue: display ads on location and city pages, and affiliate links
> to tours and hotels near filming locations. Before we do, I'd like a commercial
> licence and a quote. Our usage:
>
> - posters (about 27,000 titles) shown in search, lists and share previews;
> - backdrops / stills (about 120,000 image paths, ~5,000 titles) shown next to the
>   real place, as "the scene then / the place now";
> - TMDB vote average for about 26,000 titles;
> - an image model looks at stills to tell film frames from promotional art and to
>   match a frame to a place. We don't train or fine-tune any model on TMDB data. Is
>   that inference use allowed under a commercial licence?
>
> We store only TMDB ids and image paths; images load from image.tmdb.org. Traffic is
> small today (I can share current numbers), and the target is a few thousand dollars
> a month in revenue within 18 months.
>
> Could you tell me which licence fits this, its price, and whether stills are covered
> or need separate clearance from the studios?
>
> I'm based in [country].
>
> Thank you,
> [Name]
> GloryMap
