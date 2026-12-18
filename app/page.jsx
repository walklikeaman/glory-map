// The map. The app itself is client-only (HomeClient); this server shell exists so a shared
// map link, `/?work=<uuid>` from "Share trail", unfurls with the work's poster and place
// count instead of a bare "GloryMap" (#77 rest).

import Link from "next/link";

import HomeClient from "./HomeClient.jsx";
import { ALL_CITIES, cityPath } from "./lib/city-gazetteer.mjs";
import { jsonLdScript, siteJsonLd } from "./lib/seo.mjs";
import { SITE_URL } from "./lib/site-url.mjs";
import { mapLinkTitle, sharedWorkId, trailOrderFromSearchParams, workShareModel } from "./lib/work-share-card.mjs";
import { loadWorkForPreview } from "./work/load-work.js";

export async function generateMetadata({ searchParams }) {
  const params = await searchParams;
  const id = sharedWorkId(params);
  if (!id) return HOME_METADATA;
  // Never slower than 2.5 s and never an error: the map must open whatever the DB does.
  const model = workShareModel(await loadWorkForPreview(id), { trailOrder: trailOrderFromSearchParams(params) });
  if (!model?.path) return HOME_METADATA;
  const title = mapLinkTitle(model);
  // The work page's own card, so the two links to one work unfurl alike.
  const images = [{ url: `${model.path}/opengraph-image`, width: 1200, height: 630, alt: model.name }];
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description: model.description,
    openGraph: { title, description: model.description, type: "website", siteName: "GloryMap", images },
    twitter: { card: "summary_large_image", title, description: model.description, images },
  };
}

const HOME_METADATA = {
  title: "GloryMap: where films and series were shot, on a map you can walk",
  description:
    "Find where your favourite films, series and books were shot and set. Every place with the source that stated it, city by city, with walking routes.",
  alternates: { canonical: "/" },
};

// The map is client-only, so without JavaScript the page used to read "Loading the London
// map..." and nothing else. This is the server-rendered text under it: what the site is
// and a way into every city and the directory, all plain links. Once the map mounts it
// covers this (`body:has(.scene-shell) .home-intro` in globals.css).
function HomeIntro() {
  return (
    <section className="home-intro">
      <div className="home-loading" aria-hidden="true">
        <div className="boot-mark" />
        <p>Loading the map...</p>
      </div>
      {/* No JavaScript: drop the spinner rather than promise a map that will not come. */}
      <noscript dangerouslySetInnerHTML={{ __html: "<style>.home-loading{display:none}</style>" }} />
      <h1>Where were your favourite films shot?</h1>
      <p>
        GloryMap puts the places from films, series and books on a map you can walk. Every place
        comes with the source that stated it, and places nobody has confirmed yet are marked as such.
      </p>
      <noscript>
        <p>The map needs JavaScript. The city and film pages below work without it.</p>
      </noscript>
      <h2>Filming locations by city</h2>
      <ul className="home-cities">
        {ALL_CITIES.map((city) => (
          <li key={city.slug}><Link href={cityPath(city)}>{city.name}</Link></li>
        ))}
      </ul>
      <p>
        <Link href="/directory">Every film and series, A to Z</Link>
      </p>
    </section>
  );
}

export default function Home() {
  const jsonLd = jsonLdScript(siteJsonLd());
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <HomeIntro />
      <HomeClient />
    </>
  );
}
