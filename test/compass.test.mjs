import test from "node:test";
import assert from "node:assert/strict";

import {
  aimGuide,
  cameraHeadingFromOrientation,
  cleanAngle,
  tiltFromOrientation,
  bearingDegrees,
  canGuide,
  cardinal,
  compassGuide,
  distanceText,
  headingFromOrientation,
  turnDegrees,
} from "../app/lib/compass.mjs";

test("bearing points north, east, south and west", () => {
  assert.equal(Math.round(bearingDegrees([51.5, -0.1], [51.6, -0.1])), 0);
  assert.equal(Math.round(bearingDegrees([0, 0], [0, 1])), 90);
  assert.equal(Math.round(bearingDegrees([51.6, -0.1], [51.5, -0.1])), 180);
  assert.equal(Math.round(bearingDegrees([0, 1], [0, 0])), 270);
  assert.equal(bearingDegrees([0, 0], null), null);
});

test("cardinal names the nearest of eight directions", () => {
  assert.equal(cardinal(0), "north");
  assert.equal(cardinal(44), "north-east");
  assert.equal(cardinal(359), "north");
  assert.equal(cardinal(-90), "west");
  assert.equal(cardinal(NaN), null);
});

test("turn is the short way round, positive to the right", () => {
  assert.equal(turnDegrees(90, 0), 90);
  assert.equal(turnDegrees(10, 350), 20);
  assert.equal(turnDegrees(350, 10), -20);
  assert.equal(turnDegrees(180, 0), 180);
  assert.equal(turnDegrees(90, null), null);
});

test("heading comes from iOS webkitCompassHeading or an absolute alpha only", () => {
  assert.equal(headingFromOrientation({ webkitCompassHeading: 120, alpha: 5 }), 120);
  assert.equal(headingFromOrientation({ absolute: true, alpha: 90 }), 270);
  // A landscape screen adds its rotation back.
  assert.equal(headingFromOrientation({ absolute: true, alpha: 90 }, 90), 0);
  // Relative alpha is tied to wherever the phone pointed at load, not to north.
  assert.equal(headingFromOrientation({ absolute: false, alpha: 90 }), null);
  assert.equal(headingFromOrientation(null), null);
});

test("distance text rounds to tens of metres, then km", () => {
  assert.equal(distanceText(3), "10 m");
  assert.equal(distanceText(124), "120 m");
  assert.equal(distanceText(1530), "1.5 km");
  assert.equal(distanceText(23400), "23 km");
});

test("only a pin can be walked to", () => {
  assert.equal(canGuide({ position: [51.5, -0.1], display: "pin" }), true);
  assert.equal(canGuide({ position: [51.5, -0.1], display: "area" }), false);
  assert.equal(canGuide({ position: null }), false);
});

const target = [51.5, -0.1];
const south = [51.499, -0.1]; // ~111 m south of the target

test("without a compass the guide gives distance and a map direction", () => {
  const guide = compassGuide({ position: south, target });
  assert.equal(guide.phase, "walk");
  assert.equal(guide.turn, null);
  assert.equal(guide.title, "110 m to the north");
});

test("with a compass the guide says which way to turn", () => {
  assert.equal(compassGuide({ position: south, target, heading: 5 }).title, "110 m straight ahead");
  assert.equal(compassGuide({ position: south, target, heading: 270 }).title, "110 m, turn 90° right");
  assert.equal(compassGuide({ position: south, target, heading: 60 }).title, "110 m, turn 60° left");
  assert.equal(compassGuide({ position: south, target, heading: 180 }).title, "110 m behind you");
});

test("arrival grows with a poor GPS fix, but not without limit", () => {
  const near = [51.49975, -0.1]; // ~28 m
  assert.equal(compassGuide({ position: near, target }).phase, "walk");
  assert.equal(compassGuide({ position: near, target, accuracy: 35 }).phase, "arrived");
  assert.equal(compassGuide({ position: south, target, accuracy: 500 }).phase, "walk");
  assert.equal(compassGuide({ position: null, target }), null);
});

test("tilt comes from an upright phone's beta only", () => {
  assert.equal(tiltFromOrientation({ beta: 90 }), 0);
  assert.equal(tiltFromOrientation({ beta: 60 }), -30);
  assert.equal(tiltFromOrientation({ beta: 100 }), 10);
  assert.equal(tiltFromOrientation({ beta: 60 }, 90), null);
  assert.equal(tiltFromOrientation({ beta: null }), null);
  assert.equal(tiltFromOrientation(null), null);
});

test("the aim guide steers to the shot's heading and tilt", () => {
  const target = { heading: 30, tilt: 10 };
  assert.equal(aimGuide({ target, heading: 50, tilt: 0 }).title, "Turn 20° left, then tilt 10° up");
  assert.equal(aimGuide({ target, heading: 350, tilt: 12 }).title, "Turn 40° right");
  const aligned = aimGuide({ target, heading: 34, tilt: 8 });
  assert.equal(aligned.aligned, true);
  assert.equal(aligned.title, "Facing the way this shot was taken");
});

test("without a compass the aim is described, and no aim means no guide", () => {
  assert.equal(aimGuide({ target: { heading: 45, tilt: -12 } }).title, "Shot facing north-east, camera 12° down");
  assert.equal(aimGuide({ target: { heading: 180, tilt: 1 } }).title, "Shot facing south, camera level");
  assert.equal(aimGuide({ target: { heading: null, tilt: null }, heading: 10 }), null);
  assert.equal(aimGuide({ target: { tilt: 20 }, tilt: 0 }).title, "Tilt 20° up");
});

test("a stored angle is finite, in range, one decimal", () => {
  assert.equal(cleanAngle(123.456, { min: 0, max: 360 }), 123.5);
  assert.equal(cleanAngle("12", { min: -90, max: 90 }), 12);
  assert.equal(cleanAngle(400, { min: 0, max: 360 }), null);
  assert.equal(cleanAngle("", { min: 0, max: 360 }), null);
  assert.equal(cleanAngle(Number.NaN, { min: 0, max: 360 }), null);
});

test("the aim is not matched when part of it was never read", () => {
  const target = { heading: 30, tilt: 10 };
  const noCompass = aimGuide({ target, heading: null, tilt: 8 });
  assert.equal(noCompass.aligned, false);
  assert.equal(noCompass.title, "Shot faced north-east");
  assert.equal(aimGuide({ target, heading: null, tilt: 0 }).title, "Tilt 10° up · shot faced north-east");
  assert.equal(aimGuide({ target, heading: 30, tilt: null }).title, "Shot was 10° up");
});

test("the camera's heading counts roll, not alpha alone", () => {
  const upright = (alpha, gamma = 0, beta = 90) => cameraHeadingFromOrientation({ absolute: true, alpha, beta, gamma });
  assert.equal(upright(310), 50);
  assert.equal(upright(0), 0);
  assert.equal(upright(90), 270);
  // Rolled 15° while upright: alpha alone would be 15° off.
  assert.equal(upright(0, 15, 90), 345);
  // Flat on a table the camera faces the floor.
  assert.equal(upright(0, 0, 0), null);
  assert.equal(cameraHeadingFromOrientation({ absolute: false, alpha: 10, beta: 90, gamma: 0 }), null);
  // iOS: its compass follows the phone's top, so only an upright portrait phone counts.
  assert.equal(cameraHeadingFromOrientation({ webkitCompassHeading: 123 }, 0), 123);
  assert.equal(cameraHeadingFromOrientation({ webkitCompassHeading: 123 }, 90), null);
});
