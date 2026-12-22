/** Moon ephemerides for exact shared TDB epochs.
 * Independent arc is real JPL Horizons Earth/Moon data sampled separately
 * from the short NEO trajectory. It is never treated as a synthetic orbit.
 */
import { canonicalJD, canonicalNumber, type VerifiedOrbit } from "./epochResolver.ts";
import type { LunarData } from "./lunar.ts";
export type MoonSample = LunarData["samples"][number];
export type VerifiedMoon = {
  source: "synchronized" | "independent";
  sample: MoonSample;
  designation: string;
  track: MoonSample[];
};
export type MoonIndex = {
  epochs: Map<string, VerifiedMoon>;
  conflicts: string[];
  sourceCount: number;
};

type Candidate = VerifiedMoon;

function consistent(a: MoonSample, b: MoonSample): boolean {
  return a.geocentric_km.every((x, i) =>
    canonicalNumber(x) === canonicalNumber(b.geocentric_km[i]));
}

export function resolveMoonIndex(orbits: VerifiedOrbit[]): MoonIndex {
  const candidates = new Map<string, Candidate[]>();
  let sourceCount = 0;
  for (const orbit of orbits) {
    const lunar = orbit.data.lunar;
    if (!lunar) continue; // no Moon data, no drawn Moon
    sourceCount++;
    function add(samples: MoonSample[], source: VerifiedMoon["source"]) {
      for (const sample of samples) {
        const epoch = canonicalJD(sample.jd_tdb);
        const row = candidates.get(epoch) ?? [];
        row.push({
          sample, source,
          designation: orbit.data.designation,
          track: samples,
        });
        candidates.set(epoch, row);
      }
    }
    // Prefer verified synchronized data when both are available.
    add(lunar.samples, "synchronized");
    if (lunar.independent_arc) add(lunar.independent_arc.samples, "independent");
  }
  const epochs = new Map<string, VerifiedMoon>();
  const conflicts: string[] = [];
  for (const [jd, entries] of candidates) {
    if (entries.some(candidate => !consistent(candidate.sample, entries[0].sample))) {
      conflicts.push(jd);
      continue; // no arbitrary selection from inconsistent ephemerides
    }
    entries.sort((a, b) => Number(a.source === "independent") -
      Number(b.source === "independent") || a.designation.localeCompare(b.designation));
    // Use the synchronized sample for the point if available, but retain the
    // longest VERIFIED independent arc for a meaningful lunar revolution.
    // Its data never replaces the synchronized point or modifies positions.
    const longest = [...entries].sort((a, b) =>
      b.track.length - a.track.length ||
      Number(b.source === "independent") - Number(a.source === "independent"))[0];
    epochs.set(jd, { ...entries[0], track: longest.track });
  }
  return { epochs, conflicts, sourceCount };
}

/** Constrain a shared-asteroid timeline to epochs with verified lunar samples.
 * No interpolation. If there is no overlap the caller should surface a
 * clear unavailable state or explicitly fall back to the full timeline.
 */
export function moonCoveredEpochs<T extends { jd: string }>(
  epochs: readonly T[], moon: MoonIndex,
): T[] {
  return epochs.filter(epoch => moon.epochs.has(epoch.jd));
}
