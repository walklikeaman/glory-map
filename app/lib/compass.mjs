// Compass guide for "Recreate the shot" (#52): walk the person to the spot with the
// phone's GPS and compass. Pure module; the component feeds it positions and headings.

import { haversineMeters, isLatLng } from "./geo.mjs";

// Close enough to stop walking and start framing. GPS on a phone in a street is good
// to 5–20 m, so the circle grows with the fix's own accuracy.
export const ARRIVED_M = 20;
// Under this the arrow says "straight ahead" instead of a turn of a few degrees.
export const AHEAD_DEG = 15;

const toRadians = (value) => (value * Math.PI) / 180;
const toDegrees = (value) => (value * 180) / Math.PI;

export function normalizeDegrees(value) {
  return ((value % 360) + 360) % 360;
}

// Initial great-circle bearing from one [lat, lng] to another, 0 = north, clockwise.
export function bearingDegrees(from, to) {
  if (!isLatLng(from) || !isLatLng(to)) return null;
  const lat1 = toRadians(from[0]);
  const lat2 = toRadians(to[0]);
  const dLon = toRadians(to[1] - from[1]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeDegrees(toDegrees(Math.atan2(y, x)));
}

const CARDINALS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

export function cardinal(bearing) {
  if (!Number.isFinite(bearing)) return null;
  return CARDINALS[Math.round(normalizeDegrees(bearing) / 45) % 8];
}

// How far to turn from where the phone points to the target: -180..180, positive = right.
export function turnDegrees(target, heading) {
  if (!Number.isFinite(target) || !Number.isFinite(heading)) return null;
  const turn = normalizeDegrees(target - heading);
  return turn > 180 ? turn - 360 : turn;
}

// Compass heading from a DeviceOrientationEvent, or null when it has none.
// iOS Safari gives webkitCompassHeading (already clockwise from north). Elsewhere only an
// absolute event's alpha is tied to north; alpha counts counter-clockwise, and it is
// measured for the device's natural orientation, so the screen's rotation is added back.
export function headingFromOrientation(event, screenAngle = 0) {
  if (!event) return null;
  if (Number.isFinite(event.webkitCompassHeading)) return normalizeDegrees(event.webkitCompassHeading);
  if (event.absolute === true && Number.isFinite(event.alpha)) {
    return normalizeDegrees(360 - event.alpha + (Number.isFinite(screenAngle) ? screenAngle : 0));
  }
  return null;
}

export function distanceText(meters) {
  if (!Number.isFinite(meters)) return null;
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}

// A pin is a spot to walk to; an area (a whole town, a park) has no camera position.
export function canGuide(location) {
  return Boolean(location) && isLatLng(location.position) && location.display !== "area";
}

// Everything the guide shows for one GPS fix and (maybe) one compass reading.
export function compassGuide({ position, target, heading = null, accuracy = null }) {
  if (!isLatLng(position) || !isLatLng(target)) return null;
  const distance = haversineMeters(position, target);
  const bearing = bearingDegrees(position, target);
  const radius = Math.max(ARRIVED_M, Number.isFinite(accuracy) ? Math.min(accuracy, 40) : 0);

  if (distance <= radius) {
    return {
      phase: "arrived",
      distance,
      bearing,
      turn: null,
      title: "You're at the spot",
      detail: "Start the camera and match the frame: step back or forward until the edges line up.",
    };
  }

  const turn = turnDegrees(bearing, heading);
  const away = distanceText(distance);
  if (turn === null) {
    return {
      phase: "walk",
      distance,
      bearing,
      turn: null,
      title: `${away} to the ${cardinal(bearing)}`,
      detail: "No compass reading here, so follow the map direction.",
    };
  }

  const size = Math.abs(Math.round(turn));
  const title = size <= AHEAD_DEG
    ? `${away} straight ahead`
    : size >= 150
      ? `${away} behind you`
      : `${away}, turn ${size}° ${turn > 0 ? "right" : "left"}`;
  return { phase: "walk", distance, bearing, turn, title, detail: null };
}

// The camera's aim at the spot (Recreate 2.0): which way a shot faced and how far the
// camera tipped up or down, so the next person can stand the same way.

// How far the back camera points above (+) or below (-) the horizon, from a
// DeviceOrientationEvent. Only for a phone held upright: beta is 90 when it stands
// straight, less when its top leans back and the lens looks down. Held sideways the
// pitch lives in gamma with a sign that depends on which way it was turned, and a wrong
// sign would tell the next person to look at the ground, so that case answers null.
export function tiltFromOrientation(event, screenAngle = 0) {
  if (!event || !Number.isFinite(event.beta)) return null;
  if (normalizeDegrees(Number.isFinite(screenAngle) ? screenAngle : 0) !== 0) return null;
  const tilt = event.beta - 90;
  return Math.abs(tilt) <= 90 ? tilt : null;
}

// Where the back camera points, clockwise from north. An upright phone's heading hangs
// on roll as well as alpha (alpha alone drifts by the roll and jumps near beta 90), so
// this turns the whole rotation into the camera's own axis. Android gives it absolute;
// iOS gives webkitCompassHeading, read only upright, since it follows the phone's top.
export function cameraHeadingFromOrientation(event, screenAngle = 0) {
  if (!event) return null;
  if (Number.isFinite(event.webkitCompassHeading)) {
    return normalizeDegrees(Number.isFinite(screenAngle) ? screenAngle : 0) === 0
      ? normalizeDegrees(event.webkitCompassHeading)
      : null;
  }
  if (event.absolute !== true || ![event.alpha, event.beta, event.gamma].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const [a, b, g] = [event.alpha * rad, event.beta * rad, event.gamma * rad];
  // The camera looks along the device's -z axis; W3C rotation is Z(alpha)·X(beta)·Y(gamma).
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  // Lying flat the camera faces the ground and has no heading worth storing.
  if (Math.hypot(east, north) < 0.3) return null;
  return Math.round(normalizeDegrees(Math.atan2(east, north) / rad) * 10) / 10;
}

// Under these the aim counts as matched: a compass on a phone wanders by a few degrees.
export const AIM_TURN_DEG = 8;
export const AIM_TILT_DEG = 5;

function tiltWords(degrees) {
  const size = Math.abs(Math.round(degrees));
  if (size < 2) return "level";
  return `${size}° ${degrees > 0 ? "up" : "down"}`;
}

// What to tell the person holding the camera, given the shot's aim and the phone's own.
// Without a compass here, the shot's aim is described instead of steered to.
export function aimGuide({ target, heading = null, tilt = null }) {
  const targetHeading = Number.isFinite(target?.heading) ? normalizeDegrees(target.heading) : null;
  const targetTilt = Number.isFinite(target?.tilt) ? target.tilt : null;
  if (targetHeading === null && targetTilt === null) return null;

  const turn = targetHeading === null ? null : turnDegrees(targetHeading, heading);
  const tiltBy = targetTilt === null || !Number.isFinite(tilt) ? null : targetTilt - tilt;

  if (turn === null && tiltBy === null) {
    const parts = [];
    if (targetHeading !== null) parts.push(`facing ${cardinal(targetHeading)}`);
    if (targetTilt !== null) parts.push(`camera ${tiltWords(targetTilt)}`);
    return { aligned: false, turn: null, tiltBy: null, title: `Shot ${parts.join(", ")}` };
  }

  const steps = [];
  if (turn !== null && Math.abs(turn) > AIM_TURN_DEG) {
    steps.push(`turn ${Math.abs(Math.round(turn))}° ${turn > 0 ? "right" : "left"}`);
  }
  if (tiltBy !== null && Math.abs(tiltBy) > AIM_TILT_DEG) {
    steps.push(`tilt ${Math.abs(Math.round(tiltBy))}° ${tiltBy > 0 ? "up" : "down"}`);
  }
  // A part of the shot's aim the phone can't read was never checked, so it can't count
  // as matched: say what it was instead.
  const unread = [];
  if (targetHeading !== null && turn === null) unread.push(`shot faced ${cardinal(targetHeading)}`);
  if (targetTilt !== null && tiltBy === null) unread.push(`shot was ${tiltWords(targetTilt)}`);
  if (!steps.length && !unread.length) return { aligned: true, turn, tiltBy, title: "Facing the way this shot was taken" };
  const text = [steps.join(", then "), unread.join(", ")].filter(Boolean).join(" · ");
  return { aligned: false, turn, tiltBy, title: text.charAt(0).toUpperCase() + text.slice(1) };
}

// A reading fit to store: a finite number inside the range, to one decimal.
export function cleanAngle(value, { min, max }) {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return Math.round(number * 10) / 10;
}
