// One season of a series: "Where was The Crown season 4 filmed?".
//
// Built from the same `/api/work` payload as the work page. A row belongs to a season when
// its source's sentence names that season (`seasonsIn` in app/lib/seo.mjs), so the pages
// grow as the nightly research names more seasons and need no column of their own. Only
// a series whose rows split across two seasons or more has these pages; anything else is
// a 404, not an empty list.

import Link from "next/link";
import { notFound } from "next/navigation";

import { PlaceList } from "../../../../components/WorkPlaceList.jsx";
import { placePath } from "../../../../lib/place-url.mjs";
import {
  jsonLdScript, seasonFromParam, seasonPages, seasonPath, workJsonLd, workSeoTitle,
} from "../../../../lib/seo.mjs";
import { SITE_URL } from "../../../../lib/site-url.mjs";
import { workIdFromSlug, workPath } from "../../../../lib/work-url.mjs";
import { loadWorkById } from "../../../load-work.js";

export const dynamic = "force-dynamic";

async function loadSeason(params) {
  const { slug, season: raw } = await params;
  const season = seasonFromParam(raw);
  if (!season) return null;
  const data = await loadWorkById(workIdFromSlug(slug));
  if (!data) return null;
  const pages = seasonPages(data);
  const group = pages.find((entry) => entry.season === season);
  return group ? { data, group, pages, season } : null;
}

function countLine(group) {
  const parts = [];
  if (group.places.length) parts.push(`${group.places.length} confirmed place${group.places.length === 1 ? "" : "s"}`);
  if (group.candidates.length) {
    parts.push(`${group.candidates.length} reported by guides and not yet confirmed`);
  }
  return parts.join(", ");
}

export async function generateMetadata({ params }) {
  const found = await loadSeason(params);
  if (!found) return { title: "Not found · GloryMap" };
  const { data: { work }, group, season } = found;
  const path = seasonPath(work, season);
  const description = `Filming locations named for season ${season} of ${work.title}: ${countLine(group)}. Each with the source that stated it.`;
  return {
    metadataBase: new URL(SITE_URL),
    title: workSeoTitle(work, { season }),
    description,
    alternates: { canonical: path },
    openGraph: { title: `${work.title} season ${season} · GloryMap`, description, url: path, type: "website", siteName: "GloryMap" },
  };
}

export default async function SeasonPage({ params }) {
  const found = await loadSeason(params);
  if (!found) notFound();
  const { data, group, pages, season } = found;
  const { work } = data;
  const jsonLd = jsonLdScript(workJsonLd({ ...data, places: group.places }, { season }));

  return (
    <main className="work-page">
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      <header className="work-header">
        <Link className="work-back" href={workPath(work)}>← {work.title}</Link>
        <h1>
          {work.title}: season {season}
          {work.year && <span className="work-year"> ({work.year})</span>}
        </h1>
        <p className="work-coverage">{countLine(group)}</p>
        <p className="work-summary">
          Where was season {season} of {work.title} filmed? These are the places whose source names season {season}.
          The full list, with places no source tied to a season, is on the <Link href={workPath(work)}>{work.title} page</Link>.
        </p>
        <nav className="work-seasons" aria-label="By season">
          <span>By season:</span>
          {pages.map((entry) => (entry.season === season
            ? <strong key={entry.season}>Season {entry.season}</strong>
            : <Link key={entry.season} href={seasonPath(work, entry.season)}>Season {entry.season}</Link>))}
        </nav>
      </header>

      {group.places.length > 0 && (
        <section className="work-block" aria-label="Confirmed places">
          <h2>Confirmed places</h2>
          <PlaceList rows={group.places} hrefFor={placePath} keyFor={(place) => place.fact_id ?? place.id} />
        </section>
      )}

      {group.candidates.length > 0 && (
        <section className="work-block is-aside" aria-label="Unconfirmed places">
          <h2>Unconfirmed places</h2>
          <p className="work-block-note">Reported by guides and not yet checked by us. Each row says who reported it.</p>
          <PlaceList rows={group.candidates} keyFor={(candidate) => candidate.id} />
        </section>
      )}

      <footer className="work-footer">
        <Link href={workPath(work)}>All places for {work.title}</Link>
        {" · "}
        <Link href="/directory">Browse the directory</Link>
      </footer>
    </main>
  );
}
