import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMoonIndex } from "../src/overviewMoon.ts";

const moonSample = (jd, x = "384400.000") => ({
  jd_tdb: jd,
  position_km: [x, "0", "0"],
  geocentric_km: [x, "0", "0"],
  earth_moon_km: x,
  asteroid_moon_km: "500000",
});

function fixture(spkid, synchronous, independent = []) {
  return {
    entry: { spkid, designation: "VERIFIED FIXTURE " + spkid, sha256: spkid },
    data: {
      kind: "horizons",
      designation: "VERIFIED FIXTURE " + spkid,
      lunar: {
        schema: 1,
        samples: synchronous,
        independent_arc: independent.length ? { samples: independent } : undefined,
      },
    },
  };
}

test("Moon is absent when no verified source is provided", () => {
  assert.equal(resolveMoonIndex([{
    entry: { spkid: "123" }, data: { kind: "horizons" },
  }]).epochs.size, 0);
});

test("lunar independent arc contributes only its exact Horizons epochs", () => {
  const sources = [
    fixture("123", [moonSample("2461409.500000000")],
      [moonSample("2461387.500000000", "398073.3")]),
  ];
  const index = resolveMoonIndex(sources);
  assert.equal(index.sourceCount, 1);
  assert.equal(index.epochs.get("2461387.5").source, "independent");
  assert.equal(index.epochs.get("2461409.5").source, "synchronized");
  assert.equal(index.epochs.get("2461387.5").sample.geocentric_km[0], "398073.3");
  assert.equal(index.epochs.has("2461387.6"), false);
});

test("contradicting independent sources reject epoch instead of fabricating Moon", () => {
  const index = resolveMoonIndex([
    fixture("123", [], [moonSample("2461387.5", "380000")]),
    fixture("456", [], [moonSample("2461387.500000", "381000")]),
  ]);
  assert.equal(index.epochs.size, 0);
  assert.deepEqual(index.conflicts, ["2461387.5"]);
});
