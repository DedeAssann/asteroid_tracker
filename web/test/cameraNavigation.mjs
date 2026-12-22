import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MOUSE_GESTURES, TOUCH_GESTURES, DRAG_THRESHOLD_PX } from "../src/cameraNavigation.ts";

const file = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("mouse and touch gestures explicitly map to orbit, pan and dolly-pan", () => {
  assert.equal(MOUSE_GESTURES.LEFT, THREE.MOUSE.ROTATE);
  assert.equal(MOUSE_GESTURES.RIGHT, THREE.MOUSE.PAN);
  assert.equal(MOUSE_GESTURES.MIDDLE, THREE.MOUSE.DOLLY);
  assert.equal(TOUCH_GESTURES.ONE, THREE.TOUCH.ROTATE);
  assert.equal(TOUCH_GESTURES.TWO, THREE.TOUCH.DOLLY_PAN);
  assert.ok(DRAG_THRESHOLD_PX > 2 && DRAG_THRESHOLD_PX < 15);
});

test("global sunlight and focused surface inspection are independently configured", () => {
  const overview = file("../src/OverviewScene.tsx");
  const single = file("../src/Scene.tsx");
  const lighting = file("../src/InspectionLighting.tsx");
  for (const scene of [overview, single]) {
    assert.match(scene, /MOUSE_GESTURES/);
    assert.match(scene, /TOUCH_GESTURES/);
    assert.match(scene, /directionalLight/);
  }
  assert.match(overview, /inspection=\{lightingMode === "inspection"/);
  const celestial = file("../src/CelestialBody.tsx");
  assert.match(celestial, /inspection \? <meshBasicMaterial/);
  assert.match(single, /InspectionFill/);
  assert.match(lighting, /mode === "inspection"/);
  assert.match(lighting, /camera.position/);
  assert.doesNotMatch(lighting, /data\.samples\s*=|moonPosition\s*=/);
});

test("overview focus and reset are explicit, not driven by epoch scrubbing", () => {
  const app = file("../src/Overview.tsx");
  const scene = file("../src/OverviewScene.tsx");
  assert.match(app, /focusBody\(/);
  assert.match(app, /setLightingMode\("physical"\)/);
  assert.match(app, /Reset camera view/);
  assert.match(scene, /baseline\.current/);
  assert.match(scene, /onStart=\{\(\) => \{ flight\.current = null; \}\}/);
});
