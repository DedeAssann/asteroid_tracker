import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMoonIndex, moonCoveredEpochs } from "../src/overviewMoon.ts";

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

test("lunar timeline uses only exact shared epochs, no sampled gap filling", () => {
  const index = resolveMoonIndex([
    fixture("123", [], [
      moonSample("2461387.5000000"),
      moonSample("2461387.7500000"),
    ]),
  ]);
  const shared = [
    { jd: "2461387.5" },
    { jd: "2461387.51" },
    { jd: "2461387.75" },
    { jd: "2461387.76" },
  ];
  assert.deepEqual(moonCoveredEpochs(shared, index).map(e => e.jd),
    ["2461387.5", "2461387.75"]);
  assert.equal(moonCoveredEpochs([{ jd: "2461387.6" }], index).length, 0);
});


test("a short synchronized encounter retains the longer independent context arc", () => {
  const sync = [moonSample("2461387.5"), moonSample("2461387.75")];
  const arc = [moonSample("2461380.5"), moonSample("2461387.5"),
    moonSample("2461400.5"), moonSample("2461410.5")];
  const verified = resolveMoonIndex([fixture("123", sync, arc)]).epochs.get("2461387.5");
  assert.equal(verified.source, "synchronized");
  assert.equal(verified.sample, sync[0]);
  assert.equal(verified.track, sync);
  assert.equal(verified.contextTrack, arc);
});

test("synchronized Moon point retains exact source, while longest independent arc shows revolution", () => {
  const jd = "2461387.5";
  const sharedPoint = moonSample(jd, "390000");
  const longArc = [
    moonSample(jd, "390000"),
    moonSample("2461394.5", "400000"),
    moonSample("2461401.5", "380000"),
  ];
  const index = resolveMoonIndex([fixture("123", [sharedPoint], longArc)]);
  const moon = index.epochs.get(jd);
  assert.equal(moon.source, "synchronized");
  assert.equal(moon.sample, sharedPoint);
  assert.equal(moon.contextTrack.length, 3);
  assert.deepEqual(moon.contextTrack.map(x => x.jd_tdb), longArc.map(x => x.jd_tdb));
});

