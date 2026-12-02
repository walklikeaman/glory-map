"use client";

// The film trip card (#62): drawn here from the reader's check-ins and own shared photos,
// shown as a preview, then sent through the share sheet or saved. See trip-reel.mjs.

import { useState } from "react";
import { Film, Share2, X } from "lucide-react";

import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";
import { projectTrip, tripCardFileName, tripCardLayout, tripCardModel } from "../lib/trip-reel.mjs";
import { drawCover, loadImage, shareOrDownload } from "./shareDiptych";

const FONT = "system-ui, -apple-system, Segoe UI, sans-serif";
const GOLD = "#f7b733";

async function ownApprovedShots() {
  try {
    const supabase = getSupabaseBrowserClient();
    const { data } = (await supabase?.auth.getSession()) ?? {};
    const token = data?.session?.access_token;
    if (!token) return [];
    const response = await fetch("/api/shots?mine=1", { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return [];
    return (await response.json())?.shots ?? [];
  } catch {
    return [];
  }
}

function fit(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && context.measureText(`${chars.join("")}…`).width > maxWidth) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

function roundRect(context, box, radius) {
  context.beginPath();
  if (context.roundRect) context.roundRect(box.x, box.y, box.width, box.height, radius);
  else context.rect(box.x, box.y, box.width, box.height);
}

async function composeTripCard(model) {
  // A photo that will not load (or will not allow copying) is left off, never the card.
  const images = (await Promise.all(model.photos.map((photo) => loadImage(photo.url).catch(() => null)))).filter(Boolean);
  const layout = tripCardLayout(images.length);
  const canvas = document.createElement("canvas");
  canvas.width = layout.width;
  canvas.height = layout.height;
  const context = canvas.getContext("2d");

  context.fillStyle = "#101212";
  context.fillRect(0, 0, layout.width, layout.height);

  const { header } = layout;
  context.fillStyle = "#ffffff";
  context.font = `800 72px ${FONT}`;
  context.fillText(model.title, header.x, header.y + 72);
  context.fillStyle = GOLD;
  context.font = `600 34px ${FONT}`;
  context.fillText(fit(context, model.summary, header.width), header.x, header.y + 130);

  const { shape } = layout;
  context.fillStyle = "#181c1c";
  roundRect(context, shape, 28);
  context.fill();
  const dots = projectTrip(model.points, shape, 70);
  if (dots.length > 1) {
    context.strokeStyle = "rgba(247, 183, 51, 0.85)";
    context.lineWidth = 6;
    context.lineJoin = "round";
    context.setLineDash([2, 14]);
    context.lineCap = "round";
    context.beginPath();
    dots.forEach((dot, index) => (index ? context.lineTo(dot.x, dot.y) : context.moveTo(dot.x, dot.y)));
    context.stroke();
    context.setLineDash([]);
  }
  dots.forEach((dot, index) => {
    context.beginPath();
    context.arc(dot.x, dot.y, index === dots.length - 1 ? 16 : 11, 0, Math.PI * 2);
    context.fillStyle = index === dots.length - 1 ? GOLD : "#ffffff";
    context.fill();
    context.lineWidth = 4;
    context.strokeStyle = "#101212";
    context.stroke();
  });
  if (!dots.length) {
    context.fillStyle = "rgba(255, 255, 255, 0.6)";
    context.font = `500 30px ${FONT}`;
    context.textAlign = "center";
    context.fillText("Your check-ins, in the order you made them", shape.x + shape.width / 2, shape.y + shape.height / 2);
    context.textAlign = "left";
  }

  layout.photos.forEach((box, index) => {
    context.save();
    roundRect(context, box, 20);
    context.clip();
    drawCover(context, images[index], box);
    context.restore();
  });

  const { list } = layout;
  model.places.forEach((entry, index) => {
    const y = list.y + 34 + index * 46;
    context.font = `700 32px ${FONT}`;
    context.fillStyle = "#ffffff";
    const place = fit(context, entry.place, list.width * 0.62);
    context.fillText(place, list.x, y);
    if (entry.film) {
      const placeWidth = context.measureText(place).width;
      context.font = `400 28px ${FONT}`;
      context.fillStyle = "rgba(255, 255, 255, 0.6)";
      context.fillText(fit(context, `· ${entry.film}`, list.width - placeWidth - 16), list.x + placeWidth + 14, y);
    }
  });
  if (model.more) {
    context.font = `500 26px ${FONT}`;
    context.fillStyle = "rgba(255, 255, 255, 0.5)";
    context.fillText(`and ${model.more} more`, list.x, list.y + 34 + model.places.length * 46);
  }

  const { footer } = layout;
  context.font = `800 34px ${FONT}`;
  context.fillStyle = "#ffffff";
  context.textAlign = "right";
  context.fillText("GloryMap", footer.x + footer.width, footer.y + 32);
  context.textAlign = "left";

  const blob = await new Promise((resolve, reject) => {
    try {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("The card could not be made."))), "image/jpeg", 0.88);
    } catch {
      reject(new Error("The card could not be made."));
    }
  });
  return { blob, text: { title: model.title, shareText: model.shareText }, fileName: tripCardFileName() };
}

export function TripCard({ marks, signedIn }) {
  const [card, setCard] = useState({ status: "idle", made: null, preview: null, message: "" });
  if (!tripCardModel(marks)) return null;

  async function make() {
    setCard({ status: "making", made: null, preview: null, message: "" });
    try {
      const shots = signedIn ? await ownApprovedShots() : [];
      const made = await composeTripCard(tripCardModel(marks, shots));
      setCard({ status: "ready", made, preview: URL.createObjectURL(made.blob), message: "" });
    } catch (error) {
      setCard({ status: "idle", made: null, preview: null, message: error?.message || "The card could not be made." });
    }
  }

  function close() {
    if (card.preview) URL.revokeObjectURL(card.preview);
    setCard({ status: "idle", made: null, preview: null, message: "" });
  }

  async function share() {
    if (!card.made) return;
    const outcome = await shareOrDownload({ ...card.made, url: window.location.origin });
    if (outcome === "cancelled") return;
    setCard((current) => ({ ...current, message: outcome === "shared" ? "Shared." : "Saved the card to your downloads." }));
  }

  return (
    <section className="section-block trip-card" aria-labelledby="trip-card-title">
      <h3 id="trip-card-title">Your film trip</h3>
      <p className="section-note">One picture of the places you checked in at{signedIn ? ", with your shared photos" : ""}. Made on this device; nothing is sent until you share it.</p>
      {card.status !== "ready" && (
        <button type="button" className="ghost-button" onClick={make} disabled={card.status === "making"}>
          <Film size={16} aria-hidden="true" />
          {card.status === "making" ? "Making the card…" : "Make a trip card"}
        </button>
      )}
      {card.status === "ready" && (
        <>
          <img className="trip-card-preview" src={card.preview} alt="Your film trip card" />
          <div className="trip-card-actions">
            <button type="button" className="ghost-button" onClick={share}>
              <Share2 size={16} aria-hidden="true" />
              Share or save
            </button>
            <button type="button" className="ghost-button" onClick={close}>
              <X size={16} aria-hidden="true" />
              Close
            </button>
          </div>
        </>
      )}
      {card.message && <p className="section-note" role="status">{card.message}</p>}
    </section>
  );
}
