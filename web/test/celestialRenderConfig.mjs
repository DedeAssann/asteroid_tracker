import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("both celestial viewers share the non-emissive planet materials", () => {
  const globe = source("../src/CelestialBody.tsx");
  const overview = source("../src/OverviewScene.tsx");
  const single = source("../src/Scene.tsx");
  assert.match(globe, /emissive="#000000"/);
  assert.match(globe, /SURFACE_EMISSIVE_INTENSITY/);
  assert.doesNotMatch(globe, /AdditiveBlending|<sprite|<Stars/);
  assert.match(overview, /<CelestialBody body="earth"/);
  assert.match(overview, /<CelestialBody body="moon"/);
  assert.match(single, /\{sun && <sprite/);
  assert.match(single, /earthMaps\.color/);
  assert.match(single, /moonMaps\.color/);
  assert.match(single, /toneMappingExposure = 0\.9/);
});

test("starfield is deterministic and separate from scientific positions", () => {
  const stars = source("../src/Starfield.tsx");
  assert.match(stars, /STARFIELD_SEED/);
  assert.match(stars, /starPositions\(5800/);
  assert.match(stars, /starPositions\(1650/);
  assert.doesNotMatch(stars, /Horizons|ephemeris|fetch\(/);
});
