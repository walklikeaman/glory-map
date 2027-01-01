"use client";

import { useEffect, useState } from "react";
import { Camera, Clapperboard, ExternalLink, Flag, Share2, Trash2 } from "lucide-react";

import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";
import { shotPath } from "../lib/shot-page.mjs";
import { REPORT_REASONS } from "../lib/shot-report.mjs";
import {
  SHOT_MAX_BYTES, SHOT_MIME, SHOTS_BUCKET, fitWithin, ownShotLabel, shotPathFor, shotStatusLabel,
} from "../lib/place-shots.mjs";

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
export async function shareShot({ file, userId, placeKey, placeName, workKey, kind, referenceUrl, heading = null, tilt = null }) {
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
      body: JSON.stringify({ placeKey, placeName, workKey, kind, referenceUrl, heading, tilt, storagePath: path }),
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

// "Your shots" (#55): everything the reader shared, on every place, in their profile. Each
// one says where it stands, opens its public page once shared, and can be taken down. The
// delete asks twice in the row itself, never through a browser dialog.
export function MyShots({ signedIn }) {
  const [state, setState] = useState({ status: "idle", shots: [], message: "" });
  const [confirming, setConfirming] = useState(null);

  useEffect(() => {
    if (!signedIn) return undefined;
    const controller = new AbortController();
    (async () => {
      setState((current) => ({ ...current, status: "loading" }));
      try {
        const token = await accessToken();
        if (!token) return setState({ status: "idle", shots: [], message: "" });
        const response = await fetch("/api/shots?mine=1", {
          headers: { authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (response.status === 503) return setState({ status: "off", shots: [], message: "" });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error);
        setState({ status: "ready", shots: payload.shots ?? [], message: "" });
      } catch (error) {
        if (error?.name === "AbortError") return;
        setState({ status: "error", shots: [], message: "Could not load your shots." });
      }
    })();
    return () => controller.abort();
  }, [signedIn]);

  async function remove(shot) {
    setConfirming(null);
    try {
      const token = await accessToken();
      const response = await fetch(`/api/shots?id=${encodeURIComponent(shot.id)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      if (!response.ok && response.status !== 404) throw new Error();
      setState((current) => ({
        ...current,
        shots: current.shots.filter((item) => item.id !== shot.id),
        message: "Removed. It is gone from the place and from its link.",
      }));
    } catch {
      setState((current) => ({ ...current, message: "Could not remove that shot. Try again." }));
    }
  }

  if (!signedIn || state.status === "off") return null;
  const { shots } = state;
  return (
    <section className="section-block my-shots" aria-labelledby="my-shots-title">
      <h3 id="my-shots-title">Your shots{state.status === "ready" ? ` · ${shots.length}` : ""}</h3>
      {state.message && <p className="section-note" role="status">{state.message}</p>}
      {state.status === "loading" && <p className="section-note">Loading your shots…</p>}
      {state.status === "ready" && shots.length === 0 && (
        <p className="section-note">No shots yet. Open a place and tap &ldquo;Add your shot&rdquo;, or recreate a scene.</p>
      )}
      {shots.length > 0 && (
        <ul className="my-shots-list">
          {shots.map((shot) => (
            <li key={shot.id}>
              <img src={shot.url} alt={shot.caption ?? `Your photo of ${shot.placeName ?? "a place"}`} loading="lazy" />
              <div className="my-shots-text">
                <strong>{shot.placeName ?? "A place"}</strong>
                <span className={shot.status === "approved" ? "my-shots-status is-shared" : "my-shots-status"}>{ownShotLabel(shot)}</span>
                <div className="my-shots-actions">
                  {shot.status === "approved" && shotPath(shot.id) && (
                    <a className="visitor-shot-recreate" href={shotPath(shot.id)}>
                      <ExternalLink size={14} aria-hidden="true" />
                      Open
                    </a>
                  )}
                  {confirming === shot.id ? (
                    <>
                      <button type="button" className="visitor-shot-recreate my-shots-delete" onClick={() => remove(shot)}>Delete for good</button>
                      <button type="button" className="visitor-shot-recreate" onClick={() => setConfirming(null)}>Keep</button>
                    </>
                  ) : (
                    <button type="button" className="visitor-shot-recreate" onClick={() => setConfirming(shot.id)}>
                      <Trash2 size={14} aria-hidden="true" />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
