import { test } from "node:test";
import assert from "node:assert/strict";
import { BODY_RADIUS_KM, bodySizing, pickBody } from "../src/bodySizing.ts";
import { AU_KM } from "../src/lunar.ts";

test("physical mode uses the documented radii at every zoom", () => {
  assert.deepEqual(BODY_RADIUS_KM, { sun: 695700, earth: 6371, moon: 1737.4 });
  for (const [body, km] of Object.entries(BODY_RADIUS_KM)) {
    for (const pixel of [1e-8, 0.003]) {
      assert.equal(bodySizing(body, "physical", pixel).visual, km / AU_KM);
    }
  }
});

test("enhanced mode keeps the Earth/Moon ratio at the same depth", () => {
  const pixel = 0.001;
  const earth = bodySizing("earth", "enhanced", pixel);
  const moon = bodySizing("moon", "enhanced", pixel);
  assert.ok(moon.visual > BODY_RADIUS_KM.moon / AU_KM);
  assert.ok(Math.abs(earth.visual / moon.visual - 6371 / 1737.4) < 1e-12);
  assert.ok(moon.glow > moon.visual);
  assert.equal(
    bodySizing("asteroid", "enhanced", pixel).visual,
    bodySizing("asteroid", "physical", pixel).visual,
  );
});

test("Moon's projected target remains accessible when its outline is subpixel", () => {
  const moon = bodySizing("moon", "physical", 0.005);
  assert.ok(moon.visual / 0.005 < 1);
  assert.equal(moon.pointer, 22);
  const targets = [
    { body: "earth", x: 90, y: 30, depth: 0.2, radius: 22 },
    { body: "moon", x: 100, y: 30, depth: 0.21, radius: moon.pointer },
  ];
  assert.equal(pickBody(targets, 110, 30), "moon");
  assert.equal(pickBody(targets, 95, 30), "earth");
  assert.equal(pickBody(targets, 123, 30), undefined);
});
