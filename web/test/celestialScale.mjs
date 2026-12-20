import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BODY_GEOMETRIC_RADIUS_AU, ENHANCED_RADIUS_PX, renderedRadius,
  SURFACE_EMISSIVE_INTENSITY,
} from "../src/celestialScale.ts";

test("physical AU radii retain documented Sun Earth Moon hierarchy", () => {
  const { sun, earth, moon } = BODY_GEOMETRIC_RADIUS_AU;
  assert.ok(sun > earth && earth > moon);
  assert.ok(Math.abs(sun / earth - 695700 / 6371) < 1e-10);
  assert.ok(Math.abs(earth / moon - 6371 / 1737.4) < 1e-10);
  for (const body of ["sun", "earth", "moon"]) {
    assert.equal(renderedRadius(body, "physical", 0.0001), BODY_GEOMETRIC_RADIUS_AU[body]);
    assert.equal(renderedRadius(body, "physical", 1), BODY_GEOMETRIC_RADIUS_AU[body]);
  }
});

test("enhanced mode is never smaller than physical or scale dependent positions", () => {
  assert.ok(ENHANCED_RADIUS_PX.sun > ENHANCED_RADIUS_PX.earth);
  assert.ok(ENHANCED_RADIUS_PX.earth > ENHANCED_RADIUS_PX.moon);
  for (const body of ["sun", "earth", "moon"]) {
    assert.ok(renderedRadius(body, "enhanced", 0.01) >= BODY_GEOMETRIC_RADIUS_AU[body]);
    assert.equal(renderedRadius(body, "enhanced", 0),
      BODY_GEOMETRIC_RADIUS_AU[body]);
  }
  assert.throws(() => renderedRadius("earth", "enhanced", -1));
});

test("Earth and Moon surfaces are non-emissive", () => {
  assert.equal(SURFACE_EMISSIVE_INTENSITY, 0);
});
