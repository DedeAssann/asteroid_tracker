import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AU_KM,
  LD_KM,
  ldRing,
  moonPosition,
  validateLunar,
} from "../src/lunar.ts";

const time_selection = {
  estimated_maximum_points: 2,
  start: "start",
  stop: "stop",
  step: "1 d",
};
const fixture = () => {
  const source = {
    source: "NASA/JPL Horizons API",
    raw: { sha256: "a".repeat(64) },
    acquired_at_utc: "2026-01-01T00:00:00Z",
    requested_identity: { designation: "Moon", spkid: null },
    resolved_identity: {
      horizons_command: "301",
      horizons_resolved_target: "Moon (301)",
    },
    effective_configuration: {
      target: { command: "301" },
      time_selection: { ...time_selection },
      center: "500@10",
      reference_plane: "ECLIPTIC",
      reference_system: "ICRF",
      time_type: "TDB",
      output_units: "KM-S",
      vector_corrections: "NONE",
    },
  };
  const samples = ["2461041.500000000", "2461042.500000000"];
  return {
    kind: "horizons",
    samples: samples.map((jd_tdb) => ({ jd_tdb })),
    sources: {
      earth: {
        effective_configuration: { time_selection: { ...time_selection } },
      },
    },
    lunar: {
      schema: 1,
      source,
      samples: samples.map((jd_tdb) => ({
        jd_tdb,
        position_km: ["150000000", "384400", "0"],
        geocentric_km: ["0", "384400", "0"],
        earth_moon_km: "384400",
        asteroid_moon_km: "300000",
      })),
    },
  };
};

test("fixed LD ring is closed in the ecliptic, at a constant 384400 km", () => {
  const ring = ldRing();
  assert.equal(LD_KM, 384400);
  assert.deepEqual(ring[0], ring.at(-1));
  assert.ok(
    ring.every(
      ([x, y, z]) =>
        y === 0 && Math.abs(Math.hypot(x, z) * AU_KM - LD_KM) < 1e-8,
    ),
  );
  const rows = fixture().lunar.samples;
  assert.equal(rows.length, 2);
  assert.deepEqual(moonPosition(rows[0], "earth"), [0, 0, -LD_KM / AU_KM]);
  assert.equal(moonPosition(rows[0], "sun")[0], 150000000 / AU_KM);
});

test("lunar extension is optional and rejects corrupted provenance or alignment", () => {
  const valid = fixture();
  validateLunar(valid);
  validateLunar({ ...valid, lunar: undefined });
  for (const change of [
    (d) => d.lunar.samples.pop(),
    (d) => (d.lunar.samples[0].jd_tdb += "01"),
    (d) =>
      (d.lunar.source.resolved_identity.horizons_resolved_target =
        "Earth (399)"),
    (d) => (d.lunar.source.raw.sha256 = "wrong"),
    (d) => (d.lunar.source.effective_configuration.output_units = "AU-D"),
    (d) => (d.lunar.samples[0].earth_moon_km = "NaN"),
    (d) => (d.kind = "synthetic"),
  ]) {
    const invalid = fixture();
    change(invalid);
    assert.throws(() => validateLunar(invalid), /Moon ephemeris/);
  }
});
