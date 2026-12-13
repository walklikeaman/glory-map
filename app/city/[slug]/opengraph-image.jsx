// The preview card for /city/<slug>: the city, how many films we hold there and a row of
// posters of the best-covered ones. Same ink and paper as the work and place cards.

import { ImageResponse } from "next/og";

import { drawableImages } from "../../lib/card-images.mjs";
import { findCity } from "../../lib/city-gazetteer.mjs";
import { POSTERS_ON_CARD, cityShareModel } from "../../lib/city-share-card.mjs";
import { loadCityForPreview } from "../load-city.js";

export const runtime = "nodejs";
export const alt = "Film places in a city on GloryMap";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#080909";
const PAPER = "#f4efe4";
const POSTER = { width: 200, height: 300 };

export default async function Image({ params }) {
  const { slug } = await params;
  // An invented slug is never a query; a failed read still draws a card.
  const model = findCity(slug) ? cityShareModel(await loadCityForPreview(slug)) : null;
  const posters = model ? await drawableImages(model.posters, { max: POSTERS_ON_CARD }) : [];

  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: "56px 64px 48px", background: INK, color: PAPER }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <span style={{ display: "flex", fontSize: 72, lineHeight: 1.05, fontWeight: 700 }}>
            {model ? `Walk ${model.name}` : "Film places to walk to"}
          </span>
          {model && (
            <span style={{ display: "flex", marginTop: 16, fontSize: 34, opacity: 0.8 }}>
              {[model.country, model.worksLine].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
        {posters.length > 0 && (
          <div style={{ display: "flex", gap: 16 }}>
            {posters.map((src, index) => (
              <img key={index} src={src} width={POSTER.width} height={POSTER.height} style={{ ...POSTER, objectFit: "cover", borderRadius: 6 }} />
            ))}
          </div>
        )}
        <span style={{ display: "flex", fontSize: 30, opacity: 0.75 }}>GloryMap</span>
      </div>
    ),
    size,
  );
}
