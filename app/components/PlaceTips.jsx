"use client";

// Readers' tips on a place (G-2), on the map card and on the place page. The block shows
// nothing until /api/tips answers, so it stays invisible while the table is not live.

import { useEffect, useState } from "react";
import { Lightbulb, Trash2 } from "lucide-react";

import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";
import { TIP_MAX_CHARS, tipResultMessage, tipStatusLabel, tipTextError } from "../lib/place-tips.mjs";

async function accessToken() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

export function PlaceTips({ placeKey, placeName, signedIn: signedInProp, signInHref = null, className = null }) {
  const [state, setState] = useState({ placeKey: null, tips: [], available: false, signedIn: false });
  const [draft, setDraft] = useState("");
  const [writing, setWriting] = useState(false);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState(null);

  useEffect(() => {
    setDraft("");
    setWriting(false);
    setNote(null);
  }, [placeKey]);

  useEffect(() => {
    if (!placeKey) return undefined;
    const controller = new AbortController();
    (async () => {
      try {
        const token = signedInProp === false ? null : await accessToken();
        const response = await fetch(`/api/tips?${new URLSearchParams({ place: placeKey })}`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!response.ok) {
          setState({ placeKey, tips: [], available: false, signedIn: false });
          return;
        }
        const payload = await response.json();
        setState({
          placeKey,
          tips: Array.isArray(payload.tips) ? payload.tips : [],
          available: true,
          signedIn: Boolean(token),
        });
      } catch (error) {
        if (error?.name !== "AbortError") setState({ placeKey, tips: [], available: false, signedIn: false });
      }
    })();
    return () => controller.abort();
  }, [placeKey, signedInProp]);

  if (!placeKey || state.placeKey !== placeKey || !state.available) return null;

  const draftError = draft.trim() ? tipTextError(draft) : null;

  async function submit(event) {
    event.preventDefault();
    const error = tipTextError(draft);
    if (error) {
      setNote(error);
      return;
    }
    setSending(true);
    setNote(null);
    try {
      const token = await accessToken();
      if (!token) throw new Error("Sign in to leave a tip.");
      const response = await fetch("/api/tips", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ placeKey, placeName, text: draft }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "The tip could not be saved.");
      const tip = payload.tip;
      setNote(tipResultMessage(tip));
      if (tip?.status !== "rejected") {
        setState((current) => ({ ...current, tips: [tip, ...current.tips.filter((row) => row.id !== tip.id)] }));
        setDraft("");
        setWriting(false);
      }
    } catch (error) {
      setNote(error.message);
    } finally {
      setSending(false);
    }
  }

  async function remove(tip) {
    try {
      const token = await accessToken();
      const response = await fetch(`/api/tips?id=${encodeURIComponent(tip.id)}`, {
        method: "DELETE",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error();
      setState((current) => ({ ...current, tips: current.tips.filter((row) => row.id !== tip.id) }));
      setNote("Your tip is gone.");
    } catch {
      setNote("Could not remove the tip. Try again in a moment.");
    }
  }

  return (
    <section className={className ? `place-tips ${className}` : "place-tips"} aria-label="Tips from visitors">
      <div className="place-tips-heading">
        <strong>Tips from visitors</strong>
        {state.tips.length > 0 && <span>{state.tips.length}</span>}
        {state.signedIn && !writing && (
          <button className="ghost-button place-tips-add" onClick={() => setWriting(true)} type="button">
            <Lightbulb size={15} aria-hidden="true" />
            Leave a tip
          </button>
        )}
      </div>

      {writing && (
        <form className="place-tips-form" onSubmit={submit}>
          <label className="visually-hidden" htmlFor={`tip-${placeKey}`}>Your tip</label>
          <textarea
            id={`tip-${placeKey}`}
            maxLength={TIP_MAX_CHARS}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Stand on the left kerb for the shot. Closed on Mondays."
            rows={3}
            value={draft}
          />
          <div className="place-tips-form-row">
            <span className={draftError ? "place-tips-count is-error" : "place-tips-count"}>
              {draftError ?? `${draft.trim().length}/${TIP_MAX_CHARS}`}
            </span>
            <button className="ghost-button" onClick={() => { setWriting(false); setDraft(""); }} type="button">Cancel</button>
            <button className="primary-button place-tips-send" disabled={sending || Boolean(draftError) || !draft.trim()} type="submit">
              {sending ? "Checking…" : "Post tip"}
            </button>
          </div>
        </form>
      )}

      {note && <p className="place-tips-note" role="status">{note}</p>}

      {state.tips.length > 0 ? (
        <ul className="place-tips-list">
          {state.tips.map((tip) => (
            <li key={tip.id}>
              <p>{tip.text}</p>
              {(tipStatusLabel(tip) || tip.mine) && (
                <div className="place-tips-meta">
                  {tipStatusLabel(tip) && <span>{tipStatusLabel(tip)}</span>}
                  {tip.mine && (
                    <button className="place-tips-remove" onClick={() => remove(tip)} type="button">
                      <Trash2 size={13} aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !writing && <p className="place-tips-empty">No tips yet. Been here? Tell the next visitor what helps.</p>
      )}

      {!state.signedIn && signInHref && (
        <p className="place-tips-empty"><a href={signInHref}>Sign in on the map</a> to leave a tip.</p>
      )}
    </section>
  );
}

export default PlaceTips;
