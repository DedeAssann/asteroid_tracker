import { load, type Dataset } from "./data.ts";

const bodies = ["earth", "asteroid"] as const;
type Acquisition = { source: string; acquired_at_utc: string };
export type Entry = {
  designation: string;
  spkid: string;
  first_jd_tdb: string;
  last_jd_tdb: string;
  sample_count: number;
  sha256: string;
  path: string;
  sources: Record<(typeof bodies)[number], Acquisition>;
  features: {
    cad_encounters: boolean;
    orbital_profile: boolean;
    lunar?: boolean;
  };
};
const jd = /^\d{7}(\.\d+)?$/;

export function catalogue(value: unknown): Entry[] {
  const doc = value as { schema: number; entries: Entry[] } | null;
  if (
    doc?.schema !== 1 ||
    !Array.isArray(doc.entries) ||
    !doc.entries.length ||
    doc.entries.length > 100
  )
    throw Error("Unsupported or empty catalogue");
  const windows = new Set<string>();
  for (const entry of doc.entries) {
    if (
      !entry ||
      typeof entry.designation !== "string" ||
      !entry.designation.trim() ||
      typeof entry.spkid !== "string" ||
      !/^\d+$/.test(entry.spkid) ||
      typeof entry.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      entry.path !== "datasets/" + entry.sha256 + ".json" ||
      typeof entry.first_jd_tdb !== "string" ||
      !jd.test(entry.first_jd_tdb) ||
      typeof entry.last_jd_tdb !== "string" ||
      !jd.test(entry.last_jd_tdb) ||
      !Number.isInteger(entry.sample_count) ||
      entry.sample_count < 1 ||
      entry.sample_count > 1000 ||
      typeof entry.features?.cad_encounters !== "boolean" ||
      typeof entry.features.orbital_profile !== "boolean" ||
      (entry.features.lunar !== undefined &&
        typeof entry.features.lunar !== "boolean") ||
      bodies.some(
        (body) =>
          entry.sources?.[body]?.source !== "NASA/JPL Horizons API" ||
          !Number.isFinite(Date.parse(entry.sources[body].acquired_at_utc)),
      )
    )
      throw Error("Invalid catalogue entry");
    const id = [entry.spkid, entry.first_jd_tdb, entry.last_jd_tdb].join("/");
    if (windows.has(id)) throw Error("Duplicate catalogue window");
    windows.add(id);
  }
  return doc.entries;
}

export function search(entries: Entry[], query: string) {
  const term = query.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      entry.designation.toLowerCase().includes(term) ||
      entry.spkid.includes(term),
  );
}

export function verifyEntry(entry: Entry, data: Dataset) {
  const first = data.samples[0],
    last = data.samples.at(-1)!;
  if (
    data.kind !== "horizons" ||
    data.designation !== entry.designation ||
    data.spkid !== entry.spkid ||
    first.jd_tdb !== entry.first_jd_tdb ||
    last.jd_tdb !== entry.last_jd_tdb ||
    data.samples.length !== entry.sample_count ||
    Boolean(data.cad_comparison?.events.length) !==
      entry.features.cad_encounters ||
    Boolean(data.orbital_profile) !== entry.features.orbital_profile ||
    Boolean(data.lunar) !== (entry.features.lunar ?? false) ||
    bodies.some(
      (body) =>
        data.sources[body].source !== entry.sources[body].source ||
        data.sources[body].acquired_at_utc !==
          entry.sources[body].acquired_at_utc,
    )
  )
    throw Error("Catalogue does not match the dataset");
  return data;
}

export async function loadEntry(
  base: string,
  entry: Entry,
  signal: AbortSignal,
) {
  return verifyEntry(
    entry,
    await load(base + entry.path, entry.sha256, false, signal),
  );
}
