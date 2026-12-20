/** Exact-epoch grouping for independently verified Horizons exports.
 * Never interpolate, propagate or silently combine incompatible Earth states.
 */
import type { Entry } from "./catalogue.ts";
import type { Dataset, Sample } from "./data.ts";

export type VerifiedOrbit = { entry: Entry; data: Dataset };
export type EpochObject = { orbit: VerifiedOrbit; sample: Sample; index: number };
export type EpochGroup = { jd: string; objects: EpochObject[]; earth: [string, string, string] };
export type EpochResult = { epochs: EpochGroup[]; rejectedEarthEpochs: string[]; skipped: string[] };

export function canonicalJD(value: string): string {
  if (!/^\d{7}(?:\.\d+)?$/.test(value)) throw Error("Invalid JD TDB epoch");
  const [whole, fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? whole + "." + trimmed : whole;
}

export function compatibleFrame(a: Dataset, b: Dataset): boolean {
  if (a.kind !== "horizons" || b.kind !== "horizons") return false;
  const frame = (d: Dataset) => {
    const source = d.sources.earth?.effective_configuration;
    return [
      source?.center, source?.reference_plane, source?.reference_system,
      source?.time_type, source?.output_units, source?.vector_corrections,
    ].join("|");
  };
  return frame(a) === frame(b);
}

export function resolveEpochs(orbits: VerifiedOrbit[]): EpochResult {
  const skipped: string[] = [];
  if (!orbits.length) return { epochs: [], rejectedEarthEpochs: [], skipped };
  const reference = orbits.find((o) => o.data.kind === "horizons");
  if (!reference) return { epochs: [], rejectedEarthEpochs: [], skipped: ["No verified Horizons dataset"] };
  const rows = new Map<string, EpochObject[]>();
  // Group by exact normalized decimal epoch; no Number/JD tolerance.
  for (const orbit of orbits) {
    if (!compatibleFrame(orbit.data, reference.data)) {
      skipped.push(orbit.entry.designation + ": incompatible reference frame");
      continue;
    }
    for (let index = 0; index < orbit.data.samples.length; index++) {
      const sample = orbit.data.samples[index];
      const jd = canonicalJD(sample.jd_tdb);
      const objects = rows.get(jd) ?? [];
      objects.push({ orbit, sample, index });
      rows.set(jd, objects);
    }
  }
  const rejectedEarthEpochs: string[] = [];
  const epochs: EpochGroup[] = [];
  for (const [jd, candidates] of rows) {
    // A designation can occur in multiple windows. Keep only one dataset at
    // an epoch, deterministically ordered by SHA; never double-count it.
    const distinct = new Map<string, EpochObject>();
    const conflicting = new Set<string>();
    for (const object of [...candidates].sort((a, b) =>
      a.orbit.entry.sha256.localeCompare(b.orbit.entry.sha256))) {
      const id = object.orbit.entry.spkid;
      if (conflicting.has(id)) continue;
      const previous = distinct.get(id);
      if (!previous) {
        distinct.set(id, object);
      } else if ([...object.sample.asteroid, ...object.sample.earth].some(
        (component, i) => canonicalNumber(component) !== canonicalNumber(
          [...previous.sample.asteroid, ...previous.sample.earth][i]))) {
        // Independent orbit solutions can differ. Do not silently choose one.
        conflicting.add(id);
        distinct.delete(id);
        if (!skipped.some((s) => s.startsWith(id + ": conflicting")))
          skipped.push(id + ": conflicting overlapping Horizons states");
      }
    }
    const objects = [...distinct.values()].sort((a, b) =>
      a.orbit.entry.designation.localeCompare(b.orbit.entry.designation));
    if (objects.length < 2) continue;
    // Exact decimal component agreement is required across independently
    // exported copies of the Earth reference at this TDB epoch.
    const earth = objects[0].sample.earth.map(canonicalNumber);
    if (objects.some(({ sample }) =>
      sample.earth.some((component, i) => canonicalNumber(component) !== earth[i]))) {
      rejectedEarthEpochs.push(jd);
      continue;
    }
    epochs.push({ jd, objects, earth: [earth[0], earth[1], earth[2]] });
  }
  epochs.sort((a, b) => a.jd.localeCompare(b.jd));
  return { epochs, rejectedEarthEpochs, skipped };
}

// Normalize decimal strings exactly, without converting to IEEE 754 numbers.
export function canonicalNumber(value: string): string {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value))
    throw Error("Invalid decimal component");
  const [mantissa, exponent = "0"] = value.toLowerCase().split("e");
  const sign = mantissa.startsWith("-") ? "-" : "";
  const digits = mantissa.replace(/^[+-]/, "");
  const [integer, fractional = ""] = digits.split(".");
  const all = integer + fractional;
  const significant = all.replace(/^0+/, "") || "0";
  if (significant === "0") return "0";
  const exponent10 = Number(exponent) - fractional.length;
  // Normalize fractional trailing zeros without losing precision.
  const compact = significant.replace(/0+$/, "");
  return sign + compact + "e" + (exponent10 + significant.length - compact.length);
}
