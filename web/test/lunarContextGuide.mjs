import { test } from "node:test";
import assert from "node:assert/strict";
import { AU_KM } from "../src/lunar.ts";
import { earthTrackFromMoon, lunarRelativeGuide, LUNAR_CONTEXT_MAGNIFICATION } from "../src/lunarContextGuide.ts";

const sample = (jd, x, y, z) => ({
  jd_tdb: jd,
  position_km: ["0", "0", "0"],
  geocentric_km: [String(x), String(y), String(z)],
  earth_moon_km: "384400",
});

test("lunar heliocentric context shows verified geocentric revolutions without changing input", () => {
  const sources = [
    sample("2461387.5", 384400, 0, 0),
    sample("2461394.5", 0, 384400, 0),
    sample("2461401.5", -384400, 0, 0),
    sample("2461408.5", 0, -384400, 0),
  ];
  const earth = [0.2, 0, 0.9];
  const before = JSON.stringify(sources);
  const pts = lunarRelativeGuide(sources, earth);
  const radius = 384400 / AU_KM * LUNAR_CONTEXT_MAGNIFICATION;
  assert.equal(pts.length, sources.length);
  assert.ok(Math.abs(pts[0][0] - (earth[0] + radius)) < 1e-12);
  assert.ok(Math.abs(pts[1][2] - (earth[2] - radius)) < 1e-12);
  assert.ok(Math.abs(pts[2][0] - (earth[0] - radius)) < 1e-12);
  assert.ok(Math.abs(pts[3][2] - (earth[2] + radius)) < 1e-12);
  assert.equal(JSON.stringify(sources), before);
  assert.throws(() => lunarRelativeGuide(sources, earth, 0));
});


test("local lunar guide uses physical relative coordinates and never manufactures a closed orbit", () => {
  const sources = [sample("2461387.5", 384400, 0, 0),
    sample("2461394.5", 0, 384400, 900)];
  const points = lunarRelativeGuide(sources, [0, 0, 0], 1);
  assert.equal(points.length, 2);
  assert.ok(Math.abs(points[0][0] - 384400 / AU_KM) < 1e-12);
  assert.ok(Math.abs(points[1][1] - 900 / AU_KM) < 1e-12);
  assert.notDeepEqual(points[0], points[1]);
});
test("extended Earth path is reconstructed from matching independently acquired states", () => {
  const row = {...sample("2461387.5", 384400, 100, -500),
    position_km: ["149982270.7", "1100", "1500"]};
  const [earth] = earthTrackFromMoon([row]);
  assert.ok(Math.abs(earth[0] - 1) < 1e-12);
  assert.ok(Math.abs(earth[1] - 2000 / AU_KM) < 1e-12);
  assert.ok(Math.abs(earth[2] + 1000 / AU_KM) < 1e-12);
});
