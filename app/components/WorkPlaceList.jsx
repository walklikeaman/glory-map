// The place rows of a work card, shared by the work page and its season pages.

import Link from "next/link";

import { firstAndRest } from "../lib/work-card.mjs";

// `href` is passed in rather than derived from the row, because this component renders two
// different kinds of thing. A FACT has a canonical place behind it and a page of its own.
// A CANDIDATE has neither — its id is a queue row's, and linking it would send the reader
// to a 404 while implying we hold a place we have not agreed to hold.
function PlaceRow({ place, href = null }) {
  return (
    <li className="work-place">
      <div className="work-place-head">
        <h3>{href ? <Link href={href}>{place.name}</Link> : place.name}</h3>
        {/* The lot badge leads, because it is the one that changes what the reader should
            do with the row: a precision of "Exact point" over a backlot is exact about a
            place they cannot go, for a scene set 3,000 km away. */}
        {place.depicts_elsewhere && <span className="work-badge is-studio">Studio lot</span>}
        {place.precision && <span className="work-badge">{place.precision}</span>}
      </div>
      {/* The source's own words when we have them; the template only when we do not. */}
      {place.sentence && <p className="work-place-sentence">{place.sentence}</p>}
      {/* Built as a list and joined, not concatenated with separators: most of our places
          carry no city, and a hand-written " · " prefix leaves a dangling dot in front of
          every one of them. Evidence count is printed even when it is zero — a place with
          nothing recorded behind it is a thing a reader is entitled to notice. */}
      <p className="work-place-meta">
        {[
          [place.city, place.country].filter(Boolean).join(", "),
          place.role_label,
          // Said plainly rather than left to be noticed: 10,981 queue rows have no
          // coordinate, and a row listed without one would otherwise send the reader
          // looking for a pin that was never there.
          place.mappable === false ? "No coordinate yet — not on the map" : null,
          typeof place.evidence_count === "number"
            ? `${place.evidence_count} source${place.evidence_count === 1 ? "" : "s"}`
            : null,
        ].filter(Boolean).join(" · ")}
      </p>
      {place.source_url && (
        <a className="work-place-source" href={place.source_url} target="_blank" rel="noopener noreferrer">
          Where this came from
        </a>
      )}
    </li>
  );
}

// UX-7: a block prints its first ten rows; the rest stay on the page, behind one
// "Show all" toggle, so a work with 900 rows is not 18,000 px of cards on a phone.
export function PlaceList({ rows, hrefFor = () => null, keyFor }) {
  const { first, rest } = firstAndRest(rows);
  return (
    <>
      <ul className="work-places">
        {first.map((place) => <PlaceRow key={keyFor(place)} place={place} href={hrefFor(place)} />)}
      </ul>
      {rest.length > 0 && (
        <details className="work-show-all">
          <summary>Show all {rows.length}</summary>
          <ul className="work-places">
            {rest.map((place) => <PlaceRow key={keyFor(place)} place={place} href={hrefFor(place)} />)}
          </ul>
        </details>
      )}
    </>
  );
}
