import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJD, canonicalNumber, resolveEpochs } from "../src/epochResolver.ts";

function orbit(spkid, times, { earth = ["1.00", "2", "3"], center = "500@10", sha = spkid } = {}) {
  const sources = {
    earth: { effective_configuration: {
      center, reference_plane: "ECLIPTIC", reference_system: "ICRF",
      time_type: "TDB", output_units: "KM-S", vector_corrections: "NONE",
    }},
  };
  return {
    entry: { spkid, sha256: sha, designation: "Object " + spkid },
    data: {
      kind: "horizons", sources,
      samples: times.map((jd_tdb) => ({
        jd_tdb, earth, asteroid: ["4", "5", "6"],
        distance_km: "9", relative_speed_km_s: "2",
      })),
    },
  };
}

test("canonical JD compares exact decimals, preserving precision", () => {
  assert.equal(canonicalJD("2461409.500000000"), "2461409.5");
  assert.equal(canonicalJD("2461409.0"), "2461409");
  assert.notEqual(canonicalJD("2461409.50000001"), canonicalJD("2461409.5"));
  assert.throws(() => canonicalJD("NaN"));
});

test("decimal normalization never uses Number roundoff", () => {
  assert.equal(canonicalNumber("1.0000000000"), "1e0");
  assert.equal(canonicalNumber("1e0"), "1e0");
  assert.equal(canonicalNumber("001.00"), "1e0");
  assert.equal(canonicalNumber("0.00100"), "1e-3");
  assert.equal(canonicalNumber("-0.00000"), "0");
  assert.notEqual(canonicalNumber("1.0000000000000001"), canonicalNumber("1"));
});

test("only verified shared sample epochs appear", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.000", "2461409.5", "2461410.0"]),
    orbit("22", ["2461409.5000000", "2461410.0", "2461411.0"]),
  ]);
  assert.deepEqual(r.epochs.map((e) => e.jd), ["2461409.5", "2461410"]);
  assert.equal(r.epochs[0].objects.length, 2);
});

test("no common epoch means empty overview, never interpolation", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.0"]),
    orbit("22", ["2461409.000000001"]),
  ]);
  assert.equal(r.epochs.length, 0);
});

test("mismatched Earth states reject the whole epoch", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.0"]),
    orbit("22", ["2461409.0"], { earth: ["1.00000000001", "2", "3"] }),
  ]);
  assert.deepEqual(r.rejectedEarthEpochs, ["2461409"]);
  assert.equal(r.epochs.length, 0);
});

test("incompatible reference frames cannot enter the overview", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.0"]),
    orbit("22", ["2461409.0"], { center: "500@399" }),
  ]);
  assert.equal(r.epochs.length, 0);
  assert.match(r.skipped[0], /incompatible/);
});

test("same SPK in multiple windows is never counted twice", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.0"], { sha: "aaa" }),
    orbit("11", ["2461409.000"], { sha: "bbb" }),
    orbit("22", ["2461409.0"]),
  ]);
  assert.equal(r.epochs.length, 1);
  assert.equal(r.epochs[0].objects.length, 2);
  assert.equal(r.epochs[0].objects[0].orbit.entry.sha256, "aaa");
});

test("empty or synthetic-only inputs do not produce scientific positions", () => {
  assert.deepEqual(resolveEpochs([]).epochs, []);
  const synthetic = orbit("11", ["2461409.0"]);
  synthetic.data.kind = "synthetic";
  assert.equal(resolveEpochs([synthetic]).epochs.length, 0);
});

test("conflicting windows for one SPK never publish an arbitrary position", () => {
  const r = resolveEpochs([
    orbit("11", ["2461409.0"], { sha: "aaa" }),
    orbit("11", ["2461409.0"], { sha: "bbb", earth: ["999", "2", "3"] }),
    orbit("22", ["2461409.0"]),
  ]);
  assert.equal(r.epochs.length, 0);
  assert.match(r.skipped.join(" "), /conflicting overlapping/);
});
