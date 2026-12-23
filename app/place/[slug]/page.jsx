// One place, at an address — and the answer to the question a film card cannot answer
// (step 4 of #129).
//
// A film card shows every place in one film. This shows every film at one place, and the
// difference is not cosmetic: 6 of the 70 places in the graph carry facts from more than
// one subject, and those six are exactly the pages no work card can ever show. Trafalgar
// Square is three films; a reader standing in it deserves all three.
//
// Rendered on the server for the same reason `/work/[slug]` is: the point of a page is
// that its link can be sent, opened cold and indexed, and a client-side fetch gives a URL
// whose content is invisible to most of what receives a shared link. The route handler is
// called directly rather than over HTTP — it is a function in this same process, and a
// server component fetching its own API needs an absolute origin it cannot reliably know.

import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { depictsElsewhereNote, placeCoverage, sceneLabel, subjectNoun } from "../../lib/place-card.mjs";
import { googleMapsUrl, streetViewUrl } from "../../lib/place-links.mjs";
import { NEARBY_ZOOM, nearbyBox, nearbyLine, nearbyPlaces } from "../../lib/place-nearby.mjs";
import { placePath } from "../../lib/place-url.mjs";
import { placeShareModel, placeWhere } from "../../lib/place-share-card.mjs";
import { jsonLdScript, placeJsonLd } from "../../lib/seo.mjs";
import { SITE_URL } from "../../lib/site-url.mjs";
import { placeBlocks } from "../../lib/work-card.mjs";
import { workPath } from "../../lib/work-url.mjs";
import PartnerSlot from "../../components/PartnerSlot.jsx";
import PlaceDiscussion from "../../components/PlaceDiscussion.jsx";
import PlaceTips from "../../components/PlaceTips.jsx";
import { tipPlaceKey } from "../../lib/place-tips.mjs";
import { GET as mapPointsRoute } from "../../api/map/points/route.js";
import { loadAbout } from "../load-about.js";
import { loadPlace } from "../load-place.js";

export const dynamic = "force-dynamic";

// The map's places a short walk away, asked of the handler the big map uses. A list that
// fails to load is not a reason to fail the page, so any error is no list.
async function loadNearby(place) {
  try {
    const lat = Number(place?.lat);
    const lng = Number(place?.lng);
    if (place?.lat == null || place?.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const url = new URL("https://glorymap.local/api/map/points");
    for (const [key, value] of Object.entries(nearbyBox(lat, lng))) url.searchParams.set(key, value.toFixed(5));
    url.searchParams.set("z", String(NEARBY_ZOOM));
    const response = await mapPointsRoute(new Request(url));
    return response.ok ? nearbyPlaces(await response.json(), place) : [];
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const data = await loadPlace(slug);
  const model = placeShareModel(data);
  if (!model) return { title: "Not found · GloryMap" };
  const title = `${model.name} · GloryMap`;
  // States what is recorded rather than selling the place. A doorway with one fact must
  // not be advertised as a landmark. The picture is opengraph-image.jsx beside this file.
  const description = placeCoverage(data.facts) ?? model.description;
  return {
    metadataBase: new URL(SITE_URL),
    title: `${model.name}: filming location · GloryMap`,
    description,
    alternates: { canonical: model.path },
    openGraph: { title, description: model.description, url: model.path, type: "website", siteName: "GloryMap" },
    twitter: { card: "summary_large_image", title, description: model.description },
  };
}

// One fact. The subject is the heading here — the place is the page, so repeating its name
// on every row would say nothing — and the source under it is the fact's OWN source, which
// on this card is a different page for every row.
function FactRow({ fact }) {
  const href = fact.subject_type === "work" && fact.subject_id
    ? workPath({ id: fact.subject_id, title: fact.subject_name })
    : null;
  const scene = sceneLabel(fact);

  return (
    <li className="work-place">
      <div className="work-place-head">
        <h3>
          {/* A creator has no page of its own yet ([[handoff]] — `creators` holds zero
              rows). Print the name; do not invent a link to something unbuilt. */}
          {href ? <Link href={href}>{fact.subject_name}</Link> : fact.subject_name}
        </h3>
        {fact.depicts_elsewhere && <span className="work-badge is-studio">Studio lot</span>}
        <span className="work-badge">{subjectNoun(fact)}</span>
      </div>
      {fact.sentence && <p className="work-place-sentence">{fact.sentence}</p>}
      {/* Joined from a list, never concatenated with separators: most rows carry no scene
          and no year, and a hand-written " · " prefix leaves a dangling dot on each of
          them. The evidence count is printed even at zero — a fact with nothing recorded
          behind it is a thing a reader is entitled to notice, and 8 of the graph's 92
          links are exactly that. */}
      <p className="work-place-meta">
        {[
          fact.role_label,
          scene,
          fact.stated_year,
          typeof fact.evidence_count === "number"
            ? `${fact.evidence_count} source${fact.evidence_count === 1 ? "" : "s"}`
            : null,
        ].filter(Boolean).join(" · ")}
      </p>
      {fact.sources?.length > 0
        ? (
          <p className="place-fact-sources">
            {fact.sources.map((source, index) => (
              <a
                key={source.url}
                className="work-place-source"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {index === 0 ? "Where this came from" : "Another source"}
              </a>
            ))}
          </p>
        )
        // Said out loud rather than left blank. A row with no line under it looks like a
        // row whose link failed to render, which is the opposite of what it means.
        : <p className="work-place-meta">No source recorded for this one.</p>}
    </li>
  );
}

// "About this place" and "Also filmed here": what Wikidata says about the place itself, each
// line linked to its statement (G-4). Nothing at all when Wikidata has nothing or is slow.
async function PlaceAbout({ place, facts }) {
  const about = await loadAbout(place, facts);
  if (!about) return null;
  return (
    <>
      {about.facts.length > 0 && (
        <section className="work-block place-about" aria-label="About this place">
          <h2>About this place</h2>
          <p className="work-block-note">From Wikidata. Each line opens the statement it came from.</p>
          <dl>
            {about.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>
                  <a href={fact.source} target="_blank" rel="noopener noreferrer">{fact.value}</a>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {about.alsoFilmed.length > 0 && (
        <section className="work-block place-nearby place-also" aria-label="Also filmed here, per Wikidata">
          <h2>Also filmed here, per Wikidata</h2>
          <p className="work-block-note">Wikidata lists these as filmed at this place. Our map has no spot for them at this place yet.</p>
          <ul>
            {about.alsoFilmed.map((work) => (
              <li key={work.url}>
                {work.internal
                  ? <Link href={work.url}>{work.title}</Link>
                  : <a href={work.url} target="_blank" rel="noopener noreferrer">{work.title}</a>}
                {work.year && <span>{work.year}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export default async function PlacePage({ params }) {
  const { slug } = await params;
  const data = await loadPlace(slug);
  if (!data) notFound();

  const { place, facts = [] } = data;
  const nearby = await loadNearby(place);
  // The same blocks the film card uses, in the same order, with the same rule that
  // distance 2 is never a stop on a walk. Every fact in the graph today is distance 0, so
  // the lower blocks render nothing until `creators` holds rows — `placeBlocks` prints no
  // heading over an empty block, which is why building them now costs nothing.
  const blocks = placeBlocks(facts);
  const studio = depictsElsewhereNote(facts);
  const canonical = placePath(place);
  const maps = googleMapsUrl(place);
  const street = streetViewUrl(place);
  const where = placeWhere(place);
  const jsonLd = jsonLdScript(placeJsonLd({ place, facts }));

  return (
    <main className="work-page">
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      <header className="work-header">
        <Link className="work-back" href="/">← Map</Link>
        <h1>{place.name}</h1>
        <p className="work-coverage">{placeCoverage(facts)}</p>
        {/* Said before the rows, not left to a label inside them. A reader who arrived at
            this address rather than at a film must not read "3 facts recorded here" as
            three films that happen here. */}
        {studio && <p className="work-note">{studio}</p>}
        <p className="place-where">
          {/* "Near London, UK" links to the city page whose disc holds the point: the way
              from one place to the rest of the city. */}
          {where.near
            ? <>Near <Link href={where.near.path}>{where.near.name}</Link>, {where.near.country}</>
            : where.label}
          {where.label && place.precision ? " · " : null}
          {place.precision}
        </p>
        {/* The coordinate as text, in the form every maps app accepts when pasted. A copy
            button would need this page to become a client component, and selectable text
            is what a person on a phone actually uses. */}
        {place.coordinate && <p className="place-coordinate">{place.coordinate}</p>}
        <div className="work-links">
          {maps && <a href={maps} target="_blank" rel="noopener noreferrer">Open in Maps</a>}
          {/* The only free way to check whether this is the facade from the film without
              standing in front of it. A link to their product, on their terms — nothing is
              embedded. */}
          {street && <a href={street} target="_blank" rel="noopener noreferrer">Street View</a>}
          {place.source_url && (
            <a href={place.source_url} target="_blank" rel="noopener noreferrer">
              Wikidata
            </a>
          )}
        </div>
      </header>

      {blocks.map((block) => (
        <section
          key={block.distance}
          className={`work-block${block.routable ? "" : " is-aside"}`}
          aria-label={block.heading}
        >
          <h2>{block.heading}</h2>
          <p className="work-block-note">{block.note}</p>
          <ul className="work-places">
            {block.places.map((fact) => <FactRow key={fact.fact_id ?? fact.subject_id} fact={fact} />)}
          </ul>
        </section>
      ))}

      {/* Streamed: Wikidata is asked live, and the page must not wait for it. */}
      <Suspense fallback={null}>
        <PlaceAbout place={place} facts={facts} />
      </Suspense>

      {/* Client-side: renders nothing until the tips table is live. */}
      <PlaceTips
        className="work-block"
        placeKey={tipPlaceKey({ wikidataId: place.wikidata_id, placeId: place.id })}
        placeName={place.name}
        signInHref="/"
      />

      {nearby.length > 0 && (
        <section className="work-block place-nearby" aria-label="Also on foot from here">
          <h2>Also on foot from here</h2>
          <p className="work-block-note">Other film places on the map within a 10-minute walk, closest first.</p>
          <ul>
            {nearby.map((row) => (
              <li key={row.id}>
                <Link href={row.path}>{row.name}</Link>
                <span>{nearbyLine(row)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Client-side: renders nothing until the place_comments table is live (G-3). */}
      <PlaceDiscussion
        className="work-block"
        placeKey={tipPlaceKey({ wikidataId: place.wikidata_id, placeId: place.id })}
        placeName={place.name}
        signInHref="/"
      />

      {/* Off unless the partner flag is on (monetisation plan item 3). */}
      <PartnerSlot
        className="work-block"
        context="place"
        name={place.name}
        city={place.city || where.near?.name}
        country={place.country || where.near?.country}
      />

      <footer className="work-footer">
        <a href={canonical}>Permanent link to this place</a>
        {" · "}
        <Link href="/directory">Browse the directory</Link>
      </footer>
    </main>
  );
}
