import { test } from "node:test";
import assert from "node:assert/strict";
import { AU_KM } from "../src/lunar.ts";
import { lunarRelativeGuide, LUNAR_CONTEXT_MAGNIFICATION } from "../src/lunarContextGuide.ts";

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
