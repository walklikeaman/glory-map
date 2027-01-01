"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Download, Grid3x3, RotateCcw, Share2, Sparkles, Volume2, VolumeX } from "lucide-react";

import { aimGuide, cameraHeadingFromOrientation, tiltFromOrientation } from "../lib/compass.mjs";
import { edgeSize, sobelEdges } from "../lib/edge-ghost.mjs";
import { getSupabaseBrowserClient } from "../lib/supabase-browser.mjs";

import { askOrientation, screenAngle } from "./CompassGuide.jsx";
import {
  CAMERA_CONSTRAINTS,
  IDENTITY,
  coverCrop,
  OPACITY_DEFAULT,
  cameraErrorReason,
  cameraMessage,
  cameraSupport,
  gestureTransform,
  snapshotFileName,
  snapshotLayout,
  transformCss,
  wheelTransform,
} from "../lib/shot-sync.mjs";

// ShotSync (#50): the film frame as a ghost over the live rear camera. Drag the ghost with
// one finger, pinch and twist with two, then take the photo. The photo is composed on the
// device and stays there until the person saves or shares it. Loaded lazily from the
// Recreate dialog, so nobody pays for the camera code until they open it.

function toBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("empty"))), "image/jpeg", 0.9);
    } catch (error) {
      // A frame from a host without CORS taints the canvas, and toBlob throws SecurityError.
      reject(error);
    }
  });
}

function loadCorsImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("frame unavailable"));
    image.src = src;
  });
}

// Recreate 2.0 (#51): the frame as bright outlines instead of a faded photo, so the
// live scene stays readable while you line up edges. Computed once, on the device.
async function edgeGhost(src) {
  const image = await loadCorsImage(src);
  const size = edgeSize(image.naturalWidth, image.naturalHeight);
  if (!size) throw new Error("no size");
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, size.width, size.height);
  // Throws SecurityError when the host sends no CORS header: the toggle then stays off.
  const pixels = ctx.getImageData(0, 0, size.width, size.height);
  const edges = sobelEdges(pixels.data, size.width, size.height);
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.putImageData(new ImageData(edges, size.width, size.height), 0, 0);
  return { canvas, url: canvas.toDataURL("image/png") };
}

// The coach (#53) gets two small JPEGs: the frame, and the part of the camera view with
// the frame's shape, from the middle (where the ghost sits before it is moved).
const COACH_SIDE = 512;

function smallJpeg(source, sx, sy, sw, sh) {
  const scale = Math.min(1, COACH_SIDE / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

async function accessToken() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

function speak(text) {
  try {
    if (!text || typeof window.speechSynthesis === "undefined") return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch {
    // No voice on this device: the sentence is on screen anyway.
  }
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export default function ShotSync({ location, onUsePhoto, onUpload, signedIn = false, onRequestSignIn }) {
  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const streamRef = useRef(null);
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const resultUrlsRef = useRef([]);

  const [support, setSupport] = useState({ ok: true, reason: null });
  const [phase, setPhase] = useState("intro"); // intro | starting | live | result | error
  const [errorReason, setErrorReason] = useState(null);
  const [opacity, setOpacity] = useState(OPACITY_DEFAULT);
  const [transform, setTransformState] = useState(IDENTITY);
  // Handlers read the latest transform from here: a pointer can lift before React has
  // re-rendered with the last move, and a gesture must start from where the ghost really is.
  const transformRef = useRef(IDENTITY);

  const setTransform = useCallback((next) => {
    const value = typeof next === "function" ? next(transformRef.current) : next;
    transformRef.current = value;
    setTransformState(value);
  }, []);
  const [result, setResult] = useState(null);
  const [ghostMode, setGhostMode] = useState("photo"); // photo | edges
  const [edges, setEdges] = useState({ status: "idle" }); // idle | working | ready | failed
  const [showGrid, setShowGrid] = useState(false);
  const [coach, setCoach] = useState({ status: "idle", text: "" }); // idle | asking | done | error
  const [voice, setVoice] = useState(true);
  // Where the phone points while the camera is live (Recreate 2.0). Kept in a ref for the
  // photo and in state for the aim line; nothing leaves the device until a share.
  const aimRef = useRef({ heading: null, tilt: null });
  const [aim, setAim] = useState({ heading: null, tilt: null });
  const stopAimRef = useRef(() => {});

  async function askCoach() {
    if (!signedIn) {
      onRequestSignIn?.();
      return;
    }
    const video = videoRef.current;
    if (!video?.videoWidth || coach.status === "asking") return;
    setCoach({ status: "asking", text: "Looking…" });
    try {
      const frame = await loadCorsImage(location.backdrop);
      const reference = smallJpeg(frame, 0, 0, frame.naturalWidth, frame.naturalHeight);
      const crop = coverCrop(video.videoWidth, video.videoHeight, frame.naturalWidth, frame.naturalHeight);
      const camera = smallJpeg(video, crop.sx, crop.sy, crop.sw, crop.sh);
      const token = await accessToken();
      const response = await fetch("/api/coach", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ reference, camera }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "The coach couldn't answer. Try again in a moment.");
      setCoach({ status: "done", text: payload.sentence });
      if (voice) speak(payload.sentence);
    } catch (error) {
      // A frame host without CORS taints the canvas, and toDataURL throws SecurityError.
      const text = error?.name === "SecurityError" || error?.message === "frame unavailable"
        ? "This frame's host doesn't let the coach see it."
        : error?.message || "The coach couldn't answer. Try again in a moment.";
      setCoach({ status: "error", text });
    }
  }

  // Outlines belong to one frame: a trace of another place's frame is never shown.
  const src = location.backdrop;
  const edgesFresh = edges.src === src;

  async function chooseGhost(mode) {
    setGhostMode(mode);
    if (mode !== "edges" || (edgesFresh && edges.status !== "idle")) return;
    setEdges({ status: "working", src });
    let next;
    try {
      next = { status: "ready", src, ...(await edgeGhost(src)) };
    } catch {
      next = { status: "failed", src };
    }
    // A trace that lands after the place changed is dropped.
    setEdges((current) => (current.src === src ? next : current));
    if (next.status === "failed") setGhostMode("photo");
  }
  const edgesOn = ghostMode === "edges" && edgesFresh && edges.status === "ready";
  const edgesBusy = edgesFresh && edges.status === "working";
  const edgesFailed = edgesFresh && edges.status === "failed";

  useEffect(() => {
    setSupport(cameraSupport({ navigator, isSecureContext: window.isSecureContext }));
  }, []);

  const releaseResult = useCallback(() => {
    resultUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    resultUrlsRef.current = [];
  }, []);

  // The camera light must go off the moment this view does.
  useEffect(() => () => {
    stopStream(streamRef.current);
    streamRef.current = null;
    stopAimRef.current();
    releaseResult();
  }, [releaseResult]);

  // iOS asks for the compass only from a tap, so this runs from "Start camera".
  async function watchAim() {
    stopAimRef.current();
    if (!(await askOrientation())) return;
    let last = 0;
    const onOrientation = (event) => {
      const heading = cameraHeadingFromOrientation(event, screenAngle());
      const tilt = tiltFromOrientation(event, screenAngle());
      const next = {
        heading: heading ?? aimRef.current.heading,
        tilt: tilt ?? aimRef.current.tilt,
      };
      aimRef.current = next;
      // Sensors fire at 60 Hz; the line only needs a few updates a second.
      const now = performance.now();
      if (now - last > 200) { last = now; setAim(next); }
    };
    const events = ["deviceorientationabsolute", "deviceorientation"];
    events.forEach((name) => window.addEventListener(name, onOrientation));
    stopAimRef.current = () => events.forEach((name) => window.removeEventListener(name, onOrientation));
  }

  async function startCamera() {
    setPhase("starting");
    setErrorReason(null);
    watchAim();
    try {
      const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
      stopStream(streamRef.current);
      streamRef.current = stream;
      setPhase("live");
    } catch (error) {
      setErrorReason(cameraErrorReason(error));
      setPhase("error");
    }
  }

  // Attach the stream once the <video> exists (it renders only in the live phase).
  useEffect(() => {
    const video = videoRef.current;
    if (phase !== "live" || !video || !streamRef.current) return;
    if (video.srcObject !== streamRef.current) video.srcObject = streamRef.current;
    video.play().catch(() => {});
  }, [phase]);

  function pointerList() {
    return [...pointersRef.current.values()].slice(0, 2);
  }

  function beginGesture() {
    gestureRef.current = { start: transformRef.current, from: pointerList() };
  }

  function onPointerDown(event) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    beginGesture();
  }

  function onPointerMove(event) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = gestureRef.current;
    if (!gesture) return;
    setTransform(gestureTransform(gesture.start, gesture.from, pointerList()));
  }

  function onPointerUp(event) {
    pointersRef.current.delete(event.pointerId);
    // A finger lifting mid-pinch starts a fresh one-finger drag from where things are now.
    gestureRef.current = pointersRef.current.size
      ? { start: transformRef.current, from: pointerList() }
      : null;
  }

  function onWheel(event) {
    setTransform((current) => wheelTransform(current, event.deltaY));
  }

  async function takePhoto() {
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!video || !stage) return;

    const rect = stage.getBoundingClientRect();
    let frame = null;
    try {
      frame = await loadCorsImage(location.backdrop);
    } catch {
      frame = null;
    }

    const layout = snapshotLayout({
      video: { width: video.videoWidth, height: video.videoHeight },
      stage: { width: rect.width, height: rect.height },
      frame: frame
        ? { width: frame.naturalWidth, height: frame.naturalHeight }
        : { width: rect.width, height: rect.height },
      transform: transformRef.current,
    });
    if (!layout) return;

    const canvas = document.createElement("canvas");
    canvas.width = layout.width;
    canvas.height = layout.height;
    const ctx = canvas.getContext("2d");
    const { crop } = layout;
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, layout.width, layout.height);
    const clean = await toBlob(canvas);

    let composite = null;
    if (frame) {
      const { ghost } = layout;
      ctx.save();
      ctx.globalAlpha = opacity / 100;
      ctx.translate(ghost.centerX, ghost.centerY);
      ctx.rotate(ghost.rotation);
      ctx.scale(ghost.scale, ghost.scale);
      // The edge map keeps the frame's shape, so it fills the same box.
      const art = edgesOn ? edges.canvas : frame;
      ctx.drawImage(art, -ghost.width / 2, -ghost.height / 2, ghost.width, ghost.height);
      ctx.restore();
      composite = await toBlob(canvas).catch(() => null);
    }

    releaseResult();
    const cleanUrl = URL.createObjectURL(clean);
    const compositeUrl = composite ? URL.createObjectURL(composite) : null;
    resultUrlsRef.current = [cleanUrl, compositeUrl].filter(Boolean);
    setResult({ clean, cleanUrl, composite, compositeUrl, aim: { ...aimRef.current } });
    setPhase("result");
  }

  function retake() {
    releaseResult();
    setResult(null);
    setPhase(streamRef.current ? "live" : "intro");
  }

  // The shot being recreated may say which way its camera faced (a visitor's shot does).
  const aimLine = aimGuide({ target: location.aim, heading: aim.heading, tilt: aim.tilt });

  const shareFile = result?.composite ?? result?.clean;
  const shareName = snapshotFileName(location, result?.composite ? "recreation" : "photo");
  const canShare = typeof navigator !== "undefined"
    && shareFile
    && typeof navigator.canShare === "function"
    && navigator.canShare({ files: [new File([shareFile], shareName, { type: "image/jpeg" })] });

  async function share() {
    try {
      await navigator.share({
        files: [new File([shareFile], shareName, { type: "image/jpeg" })],
        title: `${location.film} · ${location.place}`,
      });
    } catch {
      // Cancelled or refused: the photo is still on screen to save.
    }
  }

  if (!support.ok || phase === "error") {
    const reason = support.ok ? errorReason : support.reason;
    return (
      <div className="shotsync shotsync-fallback" role="status">
        <strong>Live camera isn't available</strong>
        <span>{cameraMessage(reason)}</span>
        <div className="shotsync-actions">
          {support.ok && (
            <button className="ghost-button" onClick={startCamera} type="button">
              Try again
            </button>
          )}
          <button className="wide-button" onClick={onUpload} type="button">
            Upload a photo instead
          </button>
        </div>
      </div>
    );
  }

  if (phase === "intro" || phase === "starting") {
    return (
      <div className="shotsync shotsync-intro">
        <strong>Line it up live</strong>
        <span>
          Stand where the camera stood. The film frame floats over your camera so you can
          match it: drag to move, pinch to resize, twist to rotate.
        </span>
        <span className="shotsync-note">
          Your browser will ask for the camera. The picture stays on this device.
        </span>
        <button
          className="wide-button"
          disabled={phase === "starting"}
          onClick={startCamera}
          type="button"
        >
          <Camera size={18} />
          {phase === "starting" ? "Opening camera…" : "Start camera"}
        </button>
      </div>
    );
  }

  if (phase === "result" && result) {
    const shown = result.compositeUrl ?? result.cleanUrl;
    return (
      <div className="shotsync shotsync-result">
        <img alt={`Your recreation of ${location.film} at ${location.place}`} src={shown} />
        {!result.composite && (
          <span className="shotsync-note">
            This frame's host doesn't let it be saved into a photo, so this is your camera shot alone.
          </span>
        )}
        <div className="shotsync-actions">
          <a className="wide-button" download={shareName} href={shown}>
            <Download size={18} />
            Save photo
          </a>
          {canShare && (
            <button className="ghost-button" onClick={share} type="button">
              <Share2 size={18} />
              Share
            </button>
          )}
          <button className="ghost-button" onClick={() => onUsePhoto(result.clean, result.aim)} type="button">
            Compare then / now
          </button>
          <button className="ghost-button" onClick={retake} type="button">
            <RotateCcw size={18} />
            Retake
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="shotsync shotsync-live">
      <div
        className="shotsync-stage"
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        ref={stageRef}
      >
        <video autoPlay muted playsInline ref={videoRef} />
        <img
          alt=""
          aria-hidden="true"
          className="shotsync-ghost"
          draggable={false}
          src={edgesOn ? edges.url : location.backdrop}
          style={{ opacity: opacity / 100, transform: transformCss(transform) }}
        />
        {showGrid && (
          <div aria-hidden="true" className="shotsync-grid">
            <span className="shotsync-horizon" />
          </div>
        )}
        {aimLine && (
          <p className={`shotsync-aim${aimLine.aligned ? " is-aligned" : ""}`} role="status" aria-live="polite">
            {aimLine.title}
          </p>
        )}
      </div>
      <div className="shotsync-controls">
        <div className="shotsync-modes">
          <div aria-label="Film frame style" className="shotsync-toggle" role="group">
            <button
              aria-pressed={ghostMode === "photo"}
              className="ghost-button"
              onClick={() => chooseGhost("photo")}
              type="button"
            >
              Photo
            </button>
            <button
              aria-pressed={ghostMode === "edges"}
              className="ghost-button"
              disabled={edgesFailed || edgesBusy}
              onClick={() => chooseGhost("edges")}
              type="button"
            >
              {edgesBusy ? "Tracing…" : "Outlines"}
            </button>
          </div>
          <button
            aria-pressed={showGrid}
            className="ghost-button shotsync-grid-toggle"
            onClick={() => setShowGrid((on) => !on)}
            type="button"
          >
            <Grid3x3 size={16} />
            Grid
          </button>
        </div>
        <div className="shotsync-coach">
          <button
            className="ghost-button"
            disabled={coach.status === "asking"}
            onClick={askCoach}
            type="button"
          >
            <Sparkles size={16} />
            {coach.status === "asking" ? "Looking…" : signedIn ? "Coach me" : "Sign in for the coach"}
          </button>
          <button
            aria-label={voice ? "Don't read the coach aloud" : "Read the coach aloud"}
            aria-pressed={voice}
            className="ghost-button shotsync-voice"
            onClick={() => setVoice((on) => !on)}
            type="button"
          >
            {voice ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
        </div>
        {coach.status !== "idle" && coach.status !== "asking" && (
          <p aria-live="polite" className={`shotsync-coach-line${coach.status === "error" ? " is-error" : ""}`} role="status">
            {coach.text}
          </p>
        )}
        {edgesFailed && (
          <span className="shotsync-note">
            This frame's host doesn't allow tracing outlines, so the photo ghost stays on.
          </span>
        )}
        <label className="recreate-opacity">
          <span>Film frame opacity</span>
          <input
            aria-label="Film frame opacity"
            max="100"
            min="0"
            onChange={(event) => setOpacity(Number(event.target.value))}
            type="range"
            value={opacity}
          />
          <output>{opacity}%</output>
        </label>
        <div className="shotsync-actions">
          <button className="ghost-button" onClick={() => setTransform(IDENTITY)} type="button">
            Reset alignment
          </button>
          <button className="wide-button shotsync-shutter" onClick={takePhoto} type="button">
            <Camera size={18} />
            Take photo
          </button>
        </div>
      </div>
    </div>
  );
}
