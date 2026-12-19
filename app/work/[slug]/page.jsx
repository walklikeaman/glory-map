// One film, at an address (#146).
//
// Everything on this page already existed and nothing rendered it. `/api/work` has
// answered with the sentence each source stated, the precision badge, the evidence count
// and — since #129 — how many degrees each place stands from the film, and the only
// surface in the product was a map you had to drag to. 6,392 works hold at least one
// located place; none of them had a URL.
//
// **Rendered on the server, deliberately.** The point of the page is that a link to it can
// be sent, opened cold and indexed. A client-side fetch would give a shareable URL whose
// content is invisible to anything that does not run JavaScript, which is most of what
// receives a shared link.
//
// The route handler is called directly rather than over HTTP: it is a function in this
// same process, and a server component fetching its own API needs an absolute origin it
// has no reliable way to know.

import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import WorkMiniMap from "../../components/WorkMiniMap.jsx";
import { PlaceList } from "../../components/WorkPlaceList.jsx";
import {
  candidatesNote, coverageLine, mapLinkFor, miniMapPoints, placeBlocks, stillsCaption, workLinks,
} from "../../lib/work-card.mjs";
import { placePath } from "../../lib/place-url.mjs";
import { workIdFromSlug, workPath } from "../../lib/work-url.mjs";
import { jsonLdScript, seasonPages, seasonPath, workJsonLd, workSeoTitle, workSummary } from "../../lib/seo.mjs";
import { SITE_URL } from "../../lib/site-url.mjs";
import { workShareModel } from "../../lib/work-share-card.mjs";
import { loadAdaptations } from "../load-adaptations.js";
import { loadBookPlaces, loadStoryQuotes } from "../load-story-quotes.js";
import { WIKIPEDIA_LICENSE } from "../../lib/wikipedia-source.mjs";
import { loadWorkById } from "../load-work.js";

export const dynamic = "force-dynamic";

// The read itself lives in ../load-work.js, shared with the preview card and with a
// shared map link's metadata.
function loadWork(slug) {
  return loadWorkById(workIdFromSlug(slug));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const data = await loadWork(slug);
  const model = workShareModel(data);
  if (!model) return { title: "Not found · GloryMap" };
  // The description states the count rather than selling the page. A film we hold one
  // place for should not be advertised as a tour, and one whose places are all still
  // candidates must not be described as though somebody had checked them.
  const title = `${model.name} · GloryMap`;
  // The <title> is the question people search for ("Where was X filmed?"); the share card
  // keeps the plain name, which reads better in a chat. The picture is opengraph-image.jsx
  // beside this file; Next adds it to both cards.
  return {
    metadataBase: new URL(SITE_URL),
    title: workSeoTitle(data.work),
    description: model.description,
    // One address per work whatever slug it was reached by: an old title in the slug, or
    // none, still names the same page.
    alternates: { canonical: model.path },
    openGraph: { title, description: model.description, url: model.path, type: "website", siteName: "GloryMap" },
    twitter: { card: "summary_large_image", title, description: model.description },
  };
}

const WORK_NOUN = { book: "book", series: "series" };

// A link to our page when we hold it, else to Wikidata in a new tab.
function WorkLink({ item }) {
  return item.internal
    ? <Link href={item.url}>{item.title}</Link>
    : <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>;
}

// The sentence of the book's Wikipedia plot summary that names each place (G-5 step 2). The
// words are Wikipedia's summary, not the book's, and the credit says so.
function StoryQuotes({ result, places, linkPlaces = true }) {
  if (!result) return null;
  const quoted = places.filter((place) => result.quotes[place.key]);
  if (quoted.length === 0) return null;
  return (
    <div className="work-story-quotes">
      <ul>
        {quoted.map((place) => (
          <li key={place.key}>
            {linkPlaces ? <Link href={place.url}>{place.name}</Link> : <strong>{place.name}</strong>}
            <q>{result.quotes[place.key]}</q>
          </li>
        ))}
      </ul>
      <p className="work-story-credit">
        {"From the plot summary of "}
        <a href={result.source.url} target="_blank" rel="noopener noreferrer">{result.source.title}</a>
        {" on Wikipedia, "}
        <a href={WIKIPEDIA_LICENSE.url} target="_blank" rel="noopener noreferrer">{WIKIPEDIA_LICENSE.name}</a>.
      </p>
    </div>
  );
}

// A book's own page: how its story reaches the places we list for it.
async function BookStory({ work }) {
  if (work.kind !== "book" || !work.wikidata_id) return null;
  const places = (await loadBookPlaces(work.id)).map((place) => ({ ...place, url: placePath(place) }));
  const result = await loadStoryQuotes(work.wikidata_id, places);
  if (!result) return null;
  return (
    <section className="work-block work-story" aria-label="Where the story goes">
      <h2>Where the story goes</h2>
      <StoryQuotes result={result} places={places} />
    </section>
  );
}

// A film based on a book: the book's settings on our map, each with its plot sentence.
async function SourceSettings({ source }) {
  const places = source.settings.map((setting) => ({ key: setting.qid, qid: setting.qid, name: setting.name, url: setting.url }));
  const result = await loadStoryQuotes(source.qid, places);
  return <StoryQuotes result={result} places={places} />;
}

// "Based on" and "Adapted as" (Nikita, 18.12): the book a film comes from, with the places
// on our map where the book sets its story, and the other way round. Nothing when Wikidata
// has nothing or is slow.
async function WorkAdaptations({ work }) {
  const linked = await loadAdaptations(work);
  if (!linked) return null;
  const noun = WORK_NOUN[work.kind] ?? "film";
  return (
    <section className="work-block work-adaptations" aria-label="Based on and adapted as">
      <h2>{linked.basedOn.length > 0 ? "Based on" : "Adapted as"}</h2>
      <p className="work-block-note">From Wikidata. Titles we hold open their page here.</p>
      {linked.basedOn.map((source) => (
        <div key={source.qid} className="work-adaptation">
          <p>This {noun} is based on <WorkLink item={source} />.</p>
          {source.settings.length > 0 && (
            <p className="work-adaptation-settings">
              {"Where that story is set, on this map: "}
              {source.settings.map((setting, index) => (
                <span key={setting.qid}>
                  {index > 0 && ", "}
                  <Link href={setting.url}>{setting.name}</Link>
                </span>
              ))}
            </p>
          )}
          {source.settings.length > 0 && (
            <Suspense fallback={null}>
              <SourceSettings source={source} />
            </Suspense>
          )}
        </div>
      ))}
      {linked.adaptations.length > 0 && (
        <>
          {linked.basedOn.length > 0 && <h3>Adapted as</h3>}
          <ul>
            {linked.adaptations.map((item) => (
              <li key={item.qid}>
                <WorkLink item={item} />
                {item.year && <span>{item.year}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export default async function WorkPage({ params }) {
  const { slug } = await params;
  const data = await loadWork(slug);
  if (!data) notFound();

  const {
    work, places = [], tally, stills = [], stills_verified: verified, stills_note: note,
    ratings = [], links = [], candidates = [], candidates_total: candidatesTotal = candidates.length,
  } = data;
  const blocks = placeBlocks(places);
  const caption = stillsCaption({ stills, verified, note });
  const canonical = workPath(work);
  const points = miniMapPoints({ places, candidates });
  const summary = workSummary({ work, places, candidates, candidatesTotal });
  const seasons = seasonPages(data);
  const jsonLd = jsonLdScript(workJsonLd(data));

  return (
    <main className="work-page">
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      <header className="work-header">
        <Link className="work-back" href="/">← Map</Link>
        <div className="work-title-row">
          {work.poster && <img className="work-poster" src={work.poster} alt="" width="76" height="114" />}
          <div>
            <h1>
              {work.title}
              {work.year && <span className="work-year"> ({work.year})</span>}
            </h1>
            {/* Coverage before anything else. Thin coverage and a broken page look identical
                otherwise, and thin is the normal state here. */}
            <p className="work-coverage">{coverageLine({ places, tally, candidates: candidatesTotal, kind: work.kind })}</p>
          </div>
        </div>
        {/* Plain text a reader (and a crawler) gets before the map: what we hold, named. */}
        {summary && <p className="work-summary">{summary}</p>}
        <WorkMiniMap points={points} href={mapLinkFor(points)} title={work.title} />
        {seasons.length > 0 && (
          <nav className="work-seasons" aria-label="By season">
            <span>By season:</span>
            {seasons.map(({ season }) => (
              <Link key={season} href={seasonPath(work, season)}>Season {season}</Link>
            ))}
          </nav>
        )}
        {!work.in_graph && (
          <p className="work-note">
            This work is not in our graph — what follows comes from what we could look up live.
          </p>
        )}
        <div className="work-links">
          {workLinks(links).map((link) => (
            <a key={link.label} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>
          ))}
        </div>
        {ratings.length > 0 && (
          <ul className="work-ratings">
            {ratings.map((rating) => (
              <li key={rating.source}>
                {rating.url
                  ? <a href={rating.url} target="_blank" rel="noopener noreferrer">{rating.display}</a>
                  : rating.display}
                <small>{rating.source.replace(/_/g, " ")}</small>
              </li>
            ))}
          </ul>
        )}
      </header>

      {blocks.map((block) => (
        <section
          key={block.distance}
          className={`work-block${block.routable ? "" : " is-aside"}`}
          aria-label={block.heading}
        >
          <h2>{block.heading}</h2>
          <p className="work-block-note">{block.note}</p>
          {/* The other end of the same table (#129, step 4). A place where two films
              meet has a page showing both, and this link is the only way into it from a
              card that can only ever show one of them. */}
          <PlaceList rows={block.places} hrefFor={placePath} keyFor={(place) => place.fact_id ?? place.id} />
        </section>
      ))}

      {/* Streamed: Wikidata is asked live, and the page must not wait for it. */}
      <Suspense fallback={null}>
        <WorkAdaptations work={work} />
      </Suspense>
      <Suspense fallback={null}>
        <BookStory work={work} />
      </Suspense>

      {candidates.length > 0 && (
        // Set apart with the same treatment distance 2 gets, and for the same reason: a
        // reader must never mistake a row nobody has checked for one we stand behind.
        // Nothing here is in the graph, and the block says so before the first row.
        <section className="work-block is-aside" aria-label="Unconfirmed places">
          <h2>Unconfirmed places</h2>
          <p className="work-block-note">{candidatesNote(candidates.length, candidatesTotal)}</p>
          <PlaceList rows={candidates} keyFor={(candidate) => candidate.id} />
        </section>
      )}

      {stills.length > 0 && (
        <section className="work-block" aria-label="Frames">
          <h2>Frames</h2>
          {/* Two tiers, and conflating them is a failure this project already shipped
              once. Unmatched frames belong to the film and say so; nothing here is pinned
              to a street without a place_frames row behind it. */}
          <p className="work-block-note">{caption}</p>
          <div className="work-stills">
            {stills.map((still) => (
              <img key={still.url} src={still.url} alt="" loading="lazy" />
            ))}
          </div>
        </section>
      )}

      <footer className="work-footer">
        <a href={canonical}>Permanent link to this {WORK_NOUN[work.kind] ?? "film"}</a>
        {" · "}
        {/* The way out of a single card and into the rest of the catalogue. Without it a
            shared link is a dead end: the reader has one film and no way to learn there
            are 6,392 more. */}
        <Link href="/directory">Browse the directory</Link>
      </footer>
    </main>
  );
}
