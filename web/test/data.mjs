import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load, validate, position, step } from "../src/data.ts";
const fixture = () => JSON.parse(readFileSync("public/demo.json", "utf8"));
test("source decimal strings survive conversion at display boundary", () => {
  const sample = validate(fixture(), true).samples[0];
  sample.earth = ["149597870.700000000000001", "299195741.4", "-448793612.1"];
  assert.ok(
    position(sample, "earth").every(
      (x, i) => Math.abs(x - [1, -3, -2][i]) < 1e-14,
    ),
  );
  assert.equal(sample.earth[0], "149597870.700000000000001");
  assert.deepEqual(position(sample, "sun"), [0, 0, 0]);
});
test("scrub bounds", () => {
  assert.equal(step(0, -1, 10), 0);
  assert.equal(step(10, 1, 10), 10);
  assert.equal(step(6, -1, 10), 5);
});
for (const [field, value] of Object.entries({
  time: "UTC",
  units: "AU-D",
  frame: "Equatorial",
  center: "3",
  system: "FK4",
  corrections: "LT",
  schema: 2,
  kind: "horizons",
  samples: [],
})) {
  test("reject " + field, () =>
    assert.throws(() => validate({ ...fixture(), [field]: value }, true)),
  );
}
test("reject missing body, duplicate epoch and malformed numbers", () => {
  for (const patch of [
    { earth: null },
    { jd_tdb: fixture().samples[0].jd_tdb },
    { distance_km: "NaN" },
    { asteroid: ["1", "2"] },
  ]) {
    const d = fixture();
    Object.assign(d.samples[1], patch);
    assert.throws(() => validate(d, true));
  }
});
test("a corrupt file never falls back to demo", async () => {
  await assert.rejects(
    load("data:text/plain,broken", "wrong", false),
    /SHA-256/,
  );
  await assert.rejects(load("data:text/plain,", "wrong", true), /Empty/);
  assert.throws(() => validate(fixture(), false));
});
