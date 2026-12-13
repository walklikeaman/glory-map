// The preview card for /place/<slug>: the poster of the first work recorded here, the
// place's name, where it is and the works. Same frame as the work card beside it.

import { ImageResponse } from "next/og";

import { drawableImage } from "../../lib/card-images.mjs";
import { placeShareModel, posterWorkId } from "../../lib/place-share-card.mjs";
import { cardPosterUrl } from "../../lib/work-share-card.mjs";
import { loadWorkForPreview } from "../../work/load-work.js";
import { loadPlaceForPreview } from "../load-place.js";

export const runtime = "nodejs";
export const alt = "A film place on GloryMap";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#080909";
const PAPER = "#f4efe4";
const POSTER_WIDTH = 420;

export default async function Image({ params }) {
  const { slug } = await params;
  // A card is still drawn when the place is gone or a read fails: a broken preview image
  // is worse than a plain one.
  const payload = await loadPlaceForPreview(slug);
  const model = placeShareModel(payload);
  const workId = posterWorkId(payload?.facts);
  const posterUrl = workId ? await drawableImage(cardPosterUrl((await loadWorkForPreview(workId))?.work?.poster)) : null;

  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: INK, color: PAPER }}>
        {posterUrl && (
          <img src={posterUrl} width={POSTER_WIDTH} height={630} style={{ width: POSTER_WIDTH, height: 630, objectFit: "cover" }} />
        )}
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1, padding: "56px 56px 48px" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ display: "flex", fontSize: 60, lineHeight: 1.1, fontWeight: 700 }}>
              {model ? model.name : "Film places to walk to"}
            </span>
            {model?.where && (
              <span style={{ display: "flex", marginTop: 18, fontSize: 34, opacity: 0.85 }}>{model.where}</span>
            )}
            {model?.names.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", marginTop: 32, fontSize: 30, opacity: 0.75 }}>
                {model.names.map((name, index) => (
                  <span key={index} style={{ display: "flex", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: posterUrl ? 680 : 1080 }}>
                    · {name}
                  </span>
                ))}
                {model.more > 0 && <span style={{ display: "flex" }}>and {model.more} more</span>}
              </div>
            )}
          </div>
          <span style={{ display: "flex", fontSize: 32, opacity: 0.75 }}>GloryMap</span>
        </div>
      </div>
    ),
    size,
  );
}
