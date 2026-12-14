import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogue, search, verifyEntry } from "../src/catalogue.ts";
import { validate, position } from "../src/data.ts";
import { nearestSample, elapsedHours, sampleCSV } from "../src/science.ts";

const demo = JSON.parse(readFileSync("public/demo.json", "utf8"));
const samples = [
  { ...demo.samples[0], jd_tdb: "2460000.00000000001" },
  { ...demo.samples[1], jd_tdb: "2460000.00000000003" },
  { ...demo.samples[2], jd_tdb: "2460000.25000000000" },
];
const acquisition = {
  source: "NASA/JPL Horizons API",
  acquired_at_utc: "2026-01-01T00:00:00Z",
};
const sources = { earth: acquisition, asteroid: acquisition };
const digest = "a".repeat(64);
const first = {
  designation: "Mock 001",
  spkid: "2000001",
  path: "datasets/" + digest + ".json",
  sha256: digest,
  first_jd_tdb: samples[0].jd_tdb,
  last_jd_tdb: samples[2].jd_tdb,
  sample_count: 3,
  sources,
  features: { cad_encounters: false, orbital_profile: false },
};

test("search catalogue windows and reject invalid dataset references", () => {
  const second = {
    ...first,
    designation: "Mock 002",
    spkid: "2000002",
    first_jd_tdb: samples[1].jd_tdb,
    sample_count: 2,
  };
  const entries = catalogue({ schema: 1, entries: [first, second] });
  assert.deepEqual(search(entries, "  MOCK 002 "), [second]);
  assert.deepEqual(search(entries, "2000001"), [first]);
  assert.deepEqual(search(entries, "missing"), []);
  assert.throws(() =>
    catalogue({ schema: 1, entries: [{ ...first, path: "../orbit.json" }] }),
  );
  assert.throws(() => catalogue({ schema: 1, entries: [first, first] }));
  const data = {
    ...demo,
    kind: "horizons",
    designation: first.designation,
    spkid: first.spkid,
    samples,
    sources,
  };
  assert.equal(verifyEntry(first, data), data);
  assert.throws(() => verifyEntry(second, data));
  assert.throws(() =>
    verifyEntry({ ...first, first_jd_tdb: second.first_jd_tdb }, data),
  );
});

test("closest sample respects exact TDB bounds and tie order", () => {
  assert.equal(nearestSample(samples, "2460000"), null);
  assert.equal(nearestSample(samples, "2460000.00000000002"), 0);
  assert.equal(nearestSample(samples, "2460000.00000000003"), 1);
  assert.equal(nearestSample(samples, "2460000.25"), 2);
  assert.equal(nearestSample(samples, "2460000.25000000001"), null);
  assert.deepEqual(elapsedHours(samples).slice(0, 2), [0, 4.8e-10]);
});

test("CSV preserves decimal strings and Earth view subtracts same-epoch Earth", () => {
  const d = validate(demo, true);
  const s = {
    ...d.samples[0],
    earth: ["149597870.7", "30", "40"],
    asteroid: ["299195741.4", "30", "40"],
  };
  assert.deepEqual(position(s, "earth", "earth"), [0, 0, 0]);
  assert.deepEqual(position(s, "asteroid", "earth"), [1, 0, 0]);
  assert.equal(position(s, "sun", "earth")[0], -1);
  assert.ok(
    sampleCSV({ ...d, samples: [s] }).includes(
      '"149597870.7","30","40","299195741.4"',
    ),
  );
  assert.ok(sampleCSV({ ...d, samples: [s] }).includes('"' + s.jd_tdb + '"'));
});
