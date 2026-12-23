"use client";

// One discussion per place (G-3), under the place page. Renders nothing until
// /api/comments answers, so it stays invisible while the table is not live.

import { useEffect, useState } from "react";
import { Flag, MessageSquare, Trash2 } from "lucide-react";

import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";
import {
  COMMENT_MAX_CHARS, COMMENT_REPORT_REASONS, commentCount, commentResultMessage, commentStatusLabel,
  commentTextError,
} from "../lib/place-comments.mjs";

async function accessToken() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

function when(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function Composer({ id, placeholder, sending, onSend, onCancel }) {
  const [draft, setDraft] = useState("");
  const error = draft.trim() ? commentTextError(draft) : null;
  return (
    <form
      className="place-discussion-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (error || !draft.trim()) return;
        if (await onSend(draft)) setDraft("");
      }}
    >
      <label className="visually-hidden" htmlFor={id}>{placeholder}</label>
      <textarea
        id={id}
        maxLength={COMMENT_MAX_CHARS}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={placeholder}
        rows={3}
        value={draft}
      />
      <div className="place-discussion-form-row">
        <span className={error ? "place-discussion-count is-error" : "place-discussion-count"}>
          {error ?? `${draft.trim().length}/${COMMENT_MAX_CHARS}`}
        </span>
        {onCancel && <button className="ghost-button" onClick={onCancel} type="button">Cancel</button>}
        <button className="primary-button place-discussion-send" disabled={sending || Boolean(error) || !draft.trim()} type="submit">
          {sending ? "Checking…" : "Post"}
        </button>
      </div>
    </form>
  );
}

function ReportForm({ onSend, onCancel }) {
  const [reason, setReason] = useState("");
  return (
    <form
      className="place-discussion-report"
      onSubmit={(event) => { event.preventDefault(); if (reason) onSend(reason); }}
    >
      {Object.entries(COMMENT_REPORT_REASONS).map(([key, entry]) => (
        <label key={key}>
          <input type="radio" name="reason" value={key} checked={reason === key} onChange={() => setReason(key)} />
          {entry.label}
        </label>
      ))}
      <div className="place-discussion-form-row">
        <button className="ghost-button" onClick={onCancel} type="button">Cancel</button>
        <button className="primary-button place-discussion-send" disabled={!reason} type="submit">Send report</button>
      </div>
    </form>
  );
}

function Comment({ comment, signedIn, active, setActive, onRemove, onReport, children }) {
  const label = commentStatusLabel(comment);
  const date = when(comment.createdAt);
  return (
    <article className="place-discussion-comment">
      <header>
        <strong>{comment.author}</strong>
        {date && <time dateTime={comment.createdAt}>{date}</time>}
      </header>
      <p>{comment.text}</p>
      <div className="place-discussion-meta">
        {label && <span>{label}</span>}
        {comment.mine && (
          <button onClick={() => onRemove(comment)} type="button">
            <Trash2 size={13} aria-hidden="true" /> Remove
          </button>
        )}
        {signedIn && !comment.mine && comment.status === "approved" && (
          <button onClick={() => setActive({ kind: "report", id: comment.id })} type="button">
            <Flag size={13} aria-hidden="true" /> Report
          </button>
        )}
        {children}
      </div>
      {active?.kind === "report" && active.id === comment.id && (
        <ReportForm onSend={(reason) => onReport(comment, reason)} onCancel={() => setActive(null)} />
      )}
    </article>
  );
}

export default function PlaceDiscussion({ placeKey, placeName, signInHref = "/", className = null }) {
  const [state, setState] = useState({ placeKey: null, threads: [], available: false, signedIn: false });
  const [active, setActive] = useState(null);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState(null);

  useEffect(() => {
    if (!placeKey) return undefined;
    const controller = new AbortController();
    (async () => {
      try {
        const token = await accessToken();
        const response = await fetch(`/api/comments?${new URLSearchParams({ place: placeKey })}`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!response.ok) {
          setState({ placeKey, threads: [], available: false, signedIn: false });
          return;
        }
        const payload = await response.json();
        setState({
          placeKey,
          threads: Array.isArray(payload.threads) ? payload.threads : [],
          available: true,
          signedIn: Boolean(token && payload.viewer),
        });
      } catch (error) {
        if (error?.name !== "AbortError") setState({ placeKey, threads: [], available: false, signedIn: false });
      }
    })();
    return () => controller.abort();
  }, [placeKey]);

  if (!placeKey || state.placeKey !== placeKey || !state.available) return null;

  const updateThreads = (change) => setState((current) => ({ ...current, threads: change(current.threads) }));

  async function send(text, parentId = null) {
    setSending(true);
    setNote(null);
    try {
      const token = await accessToken();
      if (!token) throw new Error("Sign in to join the discussion.");
      const response = await fetch("/api/comments", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ placeKey, placeName, parentId, text }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "The comment could not be saved.");
      const comment = payload.comment;
      setNote({ id: parentId, text: commentResultMessage(comment) });
      if (comment?.status === "rejected") return false;
      updateThreads((threads) => (parentId
        ? threads.map((thread) => (thread.id === parentId ? { ...thread, replies: [...thread.replies, comment] } : thread))
        : [comment, ...threads]));
      setActive(null);
      return true;
    } catch (error) {
      setNote({ id: parentId, text: error.message });
      return false;
    } finally {
      setSending(false);
    }
  }

  const drop = (id) => updateThreads((threads) => threads
    .filter((thread) => thread.id !== id)
    .map((thread) => ({ ...thread, replies: thread.replies.filter((reply) => reply.id !== id) })));

  async function remove(comment) {
    try {
      const token = await accessToken();
      const response = await fetch(`/api/comments?id=${encodeURIComponent(comment.id)}`, {
        method: "DELETE",
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error();
      drop(comment.id);
      setNote({ id: null, text: "Your comment is gone." });
    } catch {
      setNote({ id: null, text: "Could not remove the comment. Try again in a moment." });
    }
  }

  async function report(comment, reason) {
    try {
      const token = await accessToken();
      const response = await fetch("/api/comments/report", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: comment.id, reason }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 429) throw new Error(payload.error);
      if (payload.outcome && payload.outcome !== "restored" && payload.outcome !== "limited") drop(comment.id);
      setNote({ id: null, text: payload.message || "Thanks for the report." });
    } catch (error) {
      setNote({ id: null, text: error?.message || "Could not send the report." });
    } finally {
      setActive(null);
    }
  }

  const count = commentCount(state.threads);
  const shared = { signedIn: state.signedIn, active, setActive, onRemove: remove, onReport: report };

  return (
    <section className={className ? `place-discussion ${className}` : "place-discussion"} aria-label="Discussion">
      <div className="place-discussion-heading">
        <h2>Discussion</h2>
        {count > 0 && <span>{count}</span>}
      </div>
      <p className="work-block-note">Talk about this place with people who have been, or want to go. Every comment is checked before it shows.</p>

      {state.signedIn ? (
        active?.kind === "new" ? (
          <Composer
            id={`comment-${placeKey}`}
            placeholder="Share what you know about this place, or ask a question"
            sending={sending}
            onSend={(text) => send(text)}
            onCancel={() => setActive(null)}
          />
        ) : (
          <button className="ghost-button place-discussion-start" onClick={() => setActive({ kind: "new" })} type="button">
            <MessageSquare size={15} aria-hidden="true" /> Write a comment
          </button>
        )
      ) : (
        <p className="place-discussion-empty"><a href={signInHref}>Sign in on the map</a> to join the discussion.</p>
      )}

      {note && note.id === null && <p className="place-discussion-note" role="status">{note.text}</p>}

      {state.threads.length === 0 && (
        <p className="place-discussion-empty">No comments yet. Start the conversation.</p>
      )}

      <ol className="place-discussion-threads">
        {state.threads.map((thread) => (
          <li key={thread.id}>
            <Comment comment={thread} {...shared}>
              {state.signedIn && thread.status === "approved" && (
                <button onClick={() => setActive({ kind: "reply", id: thread.id })} type="button">Reply</button>
              )}
            </Comment>
            {(thread.replies.length > 0 || (active?.kind === "reply" && active.id === thread.id)) && (
              <ol className="place-discussion-replies">
                {thread.replies.map((reply) => (
                  <li key={reply.id}><Comment comment={reply} {...shared} /></li>
                ))}
                {active?.kind === "reply" && active.id === thread.id && (
                  <li>
                    <Composer
                      id={`reply-${thread.id}`}
                      placeholder={`Reply to ${thread.author}`}
                      sending={sending}
                      onSend={(text) => send(text, thread.id)}
                      onCancel={() => setActive(null)}
                    />
                  </li>
                )}
              </ol>
            )}
            {note && note.id === thread.id && <p className="place-discussion-note" role="status">{note.text}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
