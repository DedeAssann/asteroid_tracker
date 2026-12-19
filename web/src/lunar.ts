import type { Dataset, Source, ViewOrigin } from "./data.ts";

export const AU_KM = 149597870.7;
export const LD_KM = 384400;

type LunarSample = {
  jd_tdb: string;
  position_km: string[];
  geocentric_km: string[];
  earth_moon_km: string;
  asteroid_moon_km?: string;
};

export type LunarData = {
  schema: 1;
  source: Source;
  samples: LunarSample[];
  independent_arc?: {
    earth_source: Source;
    moon_source: Source;
    samples: LunarSample[];
  };
};

const numberString = (value: unknown) =>
  typeof value === "string" &&
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) &&
  Number.isFinite(Number(value));
const jd = /^\d{7}(\.\d+)?$/;
const canonicalJD = (s: string) =>
  s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

function sourceMatches(source: Source, name: "Earth" | "Moon") {
  const id = name === "Moon" ? "301" : "399";
  const config = source?.effective_configuration;
  return (
    source?.source === "NASA/JPL Horizons API" &&
    /^[a-f0-9]{64}$/.test(source.raw?.sha256) &&
    Number.isFinite(Date.parse(source.acquired_at_utc)) &&
    source.requested_identity?.designation === name &&
    source.requested_identity.spkid === null &&
    source.resolved_identity?.horizons_command === id &&
    source.resolved_identity.horizons_resolved_target ===
      name + " (" + id + ")" &&
    config?.target?.command === id &&
    config.center === "500@10" &&
    config.reference_plane === "ECLIPTIC" &&
    config.reference_system === "ICRF" &&
    config.time_type === "TDB" &&
    config.output_units === "KM-S" &&
    config.vector_corrections === "NONE"
  );
}

function samplesMatch(samples: LunarSample[], count: number, paired: boolean) {
  if (
    !Array.isArray(samples) ||
    !samples.length ||
    samples.length > 1000 ||
    samples.length !== count
  )
    return false;
  let previous = "";
  for (const sample of samples) {
    if (!sample || typeof sample.jd_tdb !== "string" || !jd.test(sample.jd_tdb))
      return false;
    const epoch = canonicalJD(sample.jd_tdb);
    if (epoch <= previous) return false;
    previous = epoch;
    if (
      ![sample.position_km, sample.geocentric_km].every(
        (v) => Array.isArray(v) && v.length === 3 && v.every(numberString),
      )
    )
      return false;
    const distances = paired
      ? [sample.earth_moon_km, sample.asteroid_moon_km]
      : [sample.earth_moon_km];
    if (!distances.every((d) => numberString(d) && Number(d) >= 0))
      return false;
  }
  return true;
}

export function validateLunar(data: Dataset) {
  const lunar = data.lunar;
  if (lunar === undefined) return;
  if (
    data.kind !== "horizons" ||
    lunar?.schema !== 1 ||
    !sourceMatches(lunar.source, "Moon") ||
    !samplesMatch(
      lunar.samples,
      lunar.source.effective_configuration.time_selection
        ?.estimated_maximum_points,
      true,
    ) ||
    JSON.stringify(lunar.source.effective_configuration.time_selection) !==
      JSON.stringify(
        data.sources.earth.effective_configuration.time_selection,
      ) ||
    lunar.samples.some(
      (s, i) => canonicalJD(s.jd_tdb) !== canonicalJD(data.samples[i].jd_tdb),
    )
  )
    throw Error("Invalid or unsynchronized Moon ephemeris");
  const arc = lunar.independent_arc;
  if (
    arc !== undefined &&
    (!arc ||
      !sourceMatches(arc.earth_source, "Earth") ||
      !sourceMatches(arc.moon_source, "Moon") ||
      JSON.stringify(
        arc.earth_source.effective_configuration.time_selection,
      ) !==
        JSON.stringify(
          arc.moon_source.effective_configuration.time_selection,
        ) ||
      !samplesMatch(
        arc.samples,
        arc.moon_source.effective_configuration.time_selection
          ?.estimated_maximum_points,
        false,
      ))
  )
    throw Error("Invalid independent lunar arc");
}

export function moonPosition(
  sample: LunarSample,
  origin: ViewOrigin,
): [number, number, number] {
  const [x, y, z] = (
    origin === "earth" ? sample.geocentric_km : sample.position_km
  ).map(Number);
  return [x / AU_KM, z / AU_KM, y === 0 ? 0 : -y / AU_KM];
}

// X/Z is the displayed ecliptic plane. Only the schematic ring is closed.
export function ldRing(): [number, number, number][] {
  const radius = LD_KM / AU_KM;
  return Array.from({ length: 97 }, (_, i) => {
    const theta = i === 96 ? 0 : (i * 2 * Math.PI) / 96;
    return [radius * Math.cos(theta), 0, radius * Math.sin(theta)];
  });
}
