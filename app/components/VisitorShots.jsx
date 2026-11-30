"use client";

import { useEffect, useState } from "react";
import { Camera, Clapperboard, Flag, Share2 } from "lucide-react";

import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";
import { shotPath } from "../lib/shot-page.mjs";
import { REPORT_REASONS } from "../lib/shot-report.mjs";
import { SHOT_MAX_BYTES, SHOT_MIME, SHOTS_BUCKET, fitWithin, shotPathFor, shotStatusLabel } from "../lib/place-shots.mjs";

async function accessToken() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

// Re-draw the photo through a canvas: it brings the size down and, as a side effect
// that matters, drops EXIF, GPS included.
async function reencode(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const size = fitWithin(bitmap.width, bitmap.height);
  if (!size) throw new Error("That image could not be read.");
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close?.();
  for (const quality of [0.86, 0.75, 0.6]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, SHOT_MIME, quality));
    if (blob && blob.size <= SHOT_MAX_BYTES) return blob;
  }
  throw new Error("That photo is too large to share.");
}

// Upload to the private bucket under the reader's own folder, then record it. Returns
// the shot's state as the server decided it: approved, pending or rejected.
export async function shareShot({ file, userId, placeKey, placeName, workKey, kind, referenceUrl }) {
  const supabase = getSupabaseBrowserClient();
  const token = await accessToken();
  if (!supabase || !token) throw new Error("Sign in to share a shot.");
  const path = shotPathFor(userId, crypto.randomUUID());
  if (!path) throw new Error("Sign in to share a shot.");

  const blob = await reencode(file);
  const { error: uploadError } = await supabase.storage.from(SHOTS_BUCKET).upload(path, blob, {
    contentType: SHOT_MIME,
    upsert: false,
  });
  if (uploadError) throw new Error("The upload failed. Try again in a moment.");

  let response;
  try {
    response = await fetch("/api/shots", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ placeKey, placeName, workKey, kind, referenceUrl, storagePath: path }),
    });
  } catch {
    response = null;
  }
  const payload = response ? await response.json().catch(() => ({})) : {};
  if (!response?.ok) {
    // No row points at the file, so it is removed rather than left in storage.
    await supabase.storage.from(SHOTS_BUCKET).remove([path]).catch(() => {});
    throw new Error(payload.error || "The shot could not be saved.");
  }
  return payload.shot;
}

export function shareResultMessage(shot, { askedRecreation = false } = {}) {
  if (shot?.status === "approved" && askedRecreation && shot.kind === "photo") {
    return "Shared as a photo of this place. The check could not confirm it was taken from the film's spot, so it is not paired with the frame.";
  }
  if (shot?.status === "approved" && shot.kind === "recreation") return "Shared. The check matched it to the film's frame: then and now.";
  if (shot?.status === "approved") return "Shared. Your shot is on this place now.";
  if (shot?.status === "rejected") return `Not shared: ${shot.reason ?? "the check turned it down."}`;
  return "Saved. Only you can see it until the check is done.";
}

// A shared shot's own page, through the share sheet on a phone and the clipboard
// elsewhere. Says what happened, for the line under the shot.
async function shareShotLink(shot) {
  const path = shotPath(shot.id);
  if (!path) return null;
  const url = new URL(path, window.location.origin).toString();
  if (navigator.share) {
    try {
      await navigator.share({ title: "A shot on GloryMap", url });
      return null;
    } catch (error) {
      if (error?.name === "AbortError") return null;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "Link copied";
  } catch {
    return url;
  }
}

// "Report" (#61): the server hides the shot at once and decides the rest
// (shot-report.mjs). Returns { outcome, message }.
export async function reportShot(id, reason) {
  const token = await accessToken();
  if (!token) return { outcome: "error", message: "Sign in to report a shot." };
  try {
    const response = await fetch("/api/shots/report", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ id, reason }),
    });
    const payload = await response.json().catch(() => ({}));
    if (payload?.outcome) return { outcome: payload.outcome, message: payload.message };
    return { outcome: "error", message: payload?.error ?? "Could not send the report." };
  } catch {
    return { outcome: "error", message: "Could not send the report." };
  }
}

function ReportForm({ shot, signedIn, onDone, onCancel }) {
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  if (!signedIn) {
    return <span className="visitor-shot-status" role="status">Sign in to report a shot.</span>;
  }
  return (
    <form
      className="visitor-shot-report"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!reason) return;
        setSending(true);
        onDone(await reportShot(shot.id, reason));
      }}
    >
      <fieldset>
        <legend>What&rsquo;s wrong with this shot?</legend>
        {Object.entries(REPORT_REASONS).map(([key, entry]) => (
          <label key={key}>
            <input type="radio" name={`report-${shot.id}`} value={key} checked={reason === key} onChange={() => setReason(key)} />
            {entry.label}
          </label>
        ))}
      </fieldset>
      <div className="visitor-shot-report-actions">
        <button type="submit" className="visitor-shot-recreate" disabled={!reason || sending}>Send report</button>
        <button type="button" className="visitor-shot-recreate" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// The strip of visitors' shots on a place card. Each one can be recreated in turn.
// It renders nothing at all when shots are not configured, so a deployment without the
// table looks exactly as it did.
export function VisitorShots({ placeKey, signedIn, refreshKey = 0, onRecreate, onAdd }) {
  const [state, setState] = useState({ placeKey: null, shots: [], available: false });
  const [shareNote, setShareNote] = useState({ id: null, text: null });
  const [reporting, setReporting] = useState(null);
  // A reported shot leaves the strip unless the second look put it back.
  const [hidden, setHidden] = useState(() => new Set());

  useEffect(() => {
    if (!placeKey) return undefined;
    const controller = new AbortController();
    (async () => {
      try {
        const token = signedIn ? await accessToken() : null;
        const response = await fetch(`/api/shots?${new URLSearchParams({ place: placeKey })}`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!response.ok) {
          setState({ placeKey, shots: [], available: false });
          return;
        }
        const payload = await response.json();
        setState({ placeKey, shots: Array.isArray(payload.shots) ? payload.shots : [], available: true });
      } catch (error) {
        if (error?.name !== "AbortError") setState({ placeKey, shots: [], available: false });
      }
    })();
    return () => controller.abort();
  }, [placeKey, signedIn, refreshKey]);

  if (state.placeKey !== placeKey || !state.available) return null;
  const shown = state.shots.filter((shot) => !hidden.has(shot.id));

  return (
    <section className="visitor-shots" aria-label="Visitors' shots of this place">
      <div className="visitor-shots-heading">
        <strong>Visitors&rsquo; shots</strong>
        {shown.length > 0 && <span>{shown.length}</span>}
        <button className="ghost-button visitor-shots-add" onClick={onAdd} type="button">
          <Camera size={15} aria-hidden="true" />
          Add your shot
        </button>
      </div>
      {shareNote.id === "report" && shareNote.text && (
        <p className="visitor-shots-empty" role="status">{shareNote.text}</p>
      )}
      {shown.length === 0 ? (
        <p className="visitor-shots-empty">No shots yet. Be the first to share how it looks today.</p>
      ) : (
        <div className="visitor-shots-list">
          {shown.map((shot) => (
            <figure key={shot.id}>
              <img src={shot.url} alt={shot.caption ?? "A visitor's photo of this place"} loading="lazy" />
              <figcaption>
                {shotStatusLabel(shot) && <span className="visitor-shot-status">{shotStatusLabel(shot)}</span>}
                {shot.status === "approved" && shot.kind === "recreation" && shot.referenceUrl && (
                  <span className="visitor-shot-match">Same view as the film</span>
                )}
                {shot.caption && <span>{shot.caption}</span>}
                <button className="visitor-shot-recreate" onClick={() => onRecreate(shot)} type="button">
                  <Clapperboard size={14} aria-hidden="true" />
                  Recreate
                </button>
                {shot.status === "approved" && (
                  <button
                    className="visitor-shot-recreate visitor-shot-share"
                    onClick={async () => setShareNote({ id: shot.id, text: await shareShotLink(shot) })}
                    type="button"
                  >
                    <Share2 size={14} aria-hidden="true" />
                    Share
                  </button>
                )}
                {shot.status === "approved" && !shot.mine && reporting !== shot.id && (
                  <button
                    className="visitor-shot-recreate visitor-shot-report-button"
                    onClick={() => { setReporting(shot.id); setShareNote({ id: null, text: null }); }}
                    type="button"
                  >
                    <Flag size={14} aria-hidden="true" />
                    Report
                  </button>
                )}
                {reporting === shot.id && (
                  <ReportForm
                    shot={shot}
                    signedIn={signedIn}
                    onCancel={() => setReporting(null)}
                    onDone={(result) => {
                      setReporting(null);
                      if (result.outcome === "held" || result.outcome === "removed") {
                        setHidden((current) => new Set(current).add(shot.id));
                      }
                      setShareNote({ id: result.outcome === "held" || result.outcome === "removed" ? "report" : shot.id, text: result.message });
                    }}
                  />
                )}
                {shareNote.id === shot.id && shareNote.text && (
                  <span className="visitor-shot-status" role="status">{shareNote.text}</span>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}
