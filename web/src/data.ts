import { AU_KM, validateLunar, type LunarData } from "./lunar.ts";

export type PrimaryBody = "sun" | "earth" | "asteroid";
export type Body = PrimaryBody | "moon";
export type Sample = {
  jd_tdb: string;
  calendar_tdb: string;
  earth: string[];
  asteroid: string[];
  distance_km: string;
  distance_ld: string;
  relative_speed_km_s: string;
};
export type Source = {
  requested_identity: { designation: string; spkid: string | null };
  raw: { sha256: string };
  acquired_at_utc: string;
  source: string;
  resolved_identity: {
    horizons_command: string;
    horizons_resolved_target: string;
  };
  effective_configuration: {
    target: { command: string };
    time_selection: { estimated_maximum_points: number };
    center: string;
    reference_plane: string;
    reference_system: string;
    time_type: string;
    output_units: string;
    vector_corrections: string;
  };
};
export type Encounter = {
  source_record: number;
  body_evidence?: string;
  values: Partial<
    Record<
      "cd" | "jd" | "dist" | "dist_min" | "dist_max" | "v_rel" | "orbit_id",
      string | null
    >
  >;
};
export type OrbitalProfile = {
  source: { sha256: string; acquired_at_utc: string };
  solution: {
    orbit_id: string | null;
    epoch: string | null;
    frame: { system?: string; plane?: string } | null;
    elements: Record<
      string,
      {
        meaning: string;
        source_entries: { value?: string | null; units?: string | null }[];
      }
    >;
  };
};
export type Dataset = {
  kind: "synthetic" | "horizons";
  designation: string;
  spkid: string | null;
  samples: Sample[];
  sources: Record<"asteroid" | "earth", Source>;
  limitations: string;
  lunar?: LunarData;
  trajectory_sha256?: string;
  cad_sha256?: string;
  cad_source?: { sha256: string; acquired_at_utc: string };
  cad_comparison?: { events: Encounter[] };
  sampled_minimum?: {
    sample_index: number;
    jd_tdb: string;
    at_boundary: boolean;
  };
  orbital_profile?: OrbitalProfile | null;
};
const expected = {
  center: "Sun (10)",
  frame: "Ecliptic of J2000.0",
  system: "ICRF",
  corrections: "NONE",
  units: "KM-S",
  time: "TDB",
};
const hash = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const numeric = (s: unknown) =>
  typeof s === "string" &&
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s) &&
  Number.isFinite(Number(s));
function check(
  condition: unknown,
  message = "Inconsistent metadata",
): asserts condition {
  if (!condition) throw Error(message);
}

export function validate(value: unknown, demo: boolean): Dataset {
  check(value && typeof value === "object", "Empty dataset");
  const d = value as Dataset & typeof expected & { schema: number };
  check(d.schema === 1, "Unsupported dataset format");
  check(
    Object.entries(expected).every(
      ([k, v]) => d[k as keyof typeof expected] === v,
    ),
  );
  check(
    typeof d.designation === "string" &&
      d.designation.trim() &&
      typeof d.limitations === "string",
  );
  check(Array.isArray(d.samples) && d.samples.length, "No available samples");
  check(d.samples.length <= 1000);
  if (demo)
    check(
      d.kind === "synthetic" &&
        d.spkid === null &&
        Object.keys(d.sources).length === 0,
    );
  else {
    check(
      d.kind === "horizons" &&
        typeof d.spkid === "string" &&
        /^\d+$/.test(d.spkid) &&
        hash(d.trajectory_sha256) &&
        hash(d.cad_sha256),
    );
    for (const body of ["earth", "asteroid"] as const) {
      const src = d.sources?.[body],
        cfg = src?.effective_configuration;
      check(
        src?.source === "NASA/JPL Horizons API" &&
          hash(src.raw?.sha256) &&
          Number.isFinite(Date.parse(src.acquired_at_utc)),
      );
      check(
        cfg?.center === "500@10" &&
          cfg.reference_plane === "ECLIPTIC" &&
          cfg.reference_system === "ICRF" &&
          cfg.time_type === "TDB" &&
          cfg.output_units === "KM-S" &&
          cfg.vector_corrections === "NONE",
      );
      check(cfg.time_selection.estimated_maximum_points === d.samples.length);
      check(
        src.requested_identity.designation ===
          (body === "earth" ? "Earth" : d.designation),
      );
      check(
        src.requested_identity.spkid === (body === "earth" ? null : d.spkid),
      );
      check(cfg.target.command === src.resolved_identity.horizons_command);
      check(
        src.resolved_identity.horizons_command ===
          (body === "earth" ? "399" : "DES=" + d.spkid + ";"),
      );
      if (body === "earth")
        check(src.resolved_identity.horizons_resolved_target === "Earth (399)");
    }
    check(
      JSON.stringify(d.sources.earth.effective_configuration.time_selection) ===
        JSON.stringify(
          d.sources.asteroid.effective_configuration.time_selection,
        ),
    );
  }
  let previous = "";
  for (const s of d.samples) {
    check(
      typeof s.jd_tdb === "string" &&
        /^\d{7}(\.\d+)?$/.test(s.jd_tdb) &&
        typeof s.calendar_tdb === "string" &&
        s.calendar_tdb.trim(),
      "Invalid TDB sample",
    );
    // Equal-width positive JD integer parts allow exact fractional comparison.
    const epoch = s.jd_tdb.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    check(epoch > previous, "Epochs out of order");
    previous = epoch;
    check(
      [s.earth, s.asteroid].every(
        (p) => Array.isArray(p) && p.length === 3 && p.every(numeric),
      ),
      "Invalid position",
    );
    check(
      [s.distance_km, s.distance_ld, s.relative_speed_km_s].every(
        (v) => numeric(v) && Number(v) >= 0,
      ),
      "Invalid relative state",
    );
  }
  if (d.sampled_minimum) {
    const minimum = d.sampled_minimum;
    check(
      Number.isInteger(minimum.sample_index) &&
        d.samples[minimum.sample_index]?.jd_tdb === minimum.jd_tdb,
      "Invalid sampled minimum",
    );
  }
  if (d.cad_comparison) {
    check(
      Array.isArray(d.cad_comparison.events) &&
        d.cad_comparison.events.every(
          (event) =>
            Number.isInteger(event.source_record) &&
            event.values &&
            Object.values(event.values).every(
              (value) => value === null || typeof value === "string",
            ),
        ),
      "Invalid CAD comparison",
    );
  }
  if (d.orbital_profile) {
    check(
      hash(d.orbital_profile.source?.sha256) &&
        Number.isFinite(Date.parse(d.orbital_profile.source.acquired_at_utc)) &&
        d.orbital_profile.solution?.elements &&
        Object.values(d.orbital_profile.solution.elements).every(
          (element) =>
            typeof element.meaning === "string" &&
            Array.isArray(element.source_entries) &&
            element.source_entries.every(
              (entry) =>
                entry &&
                (entry.value == null || typeof entry.value === "string") &&
                (entry.units == null || typeof entry.units === "string"),
            ),
        ),
      "Invalid SBDB orbital profile",
    );
  }
  validateLunar(d);
  return d;
}

export async function loadJSON(
  url: string,
  digest: string,
  signal?: AbortSignal,
) {
  const response = await fetch(url, { signal });
  check(response.ok, "Dataset unavailable");
  const bytes = await response.arrayBuffer();
  check(bytes.byteLength, "Empty dataset");
  check(bytes.byteLength <= 8388608, "Dataset too large");
  check(crypto.subtle, "Use HTTPS or localhost for integrity verification");
  const actual = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
  check(actual === digest, "Corrupted dataset · SHA-256 mismatch");
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}
export async function load(
  url: string,
  digest: string,
  demo: boolean,
  signal?: AbortSignal,
) {
  return validate(await loadJSON(url, digest, signal), demo);
}

export function step(index: number, delta: number, last: number) {
  return Math.max(0, Math.min(last, index + delta));
}
export type ViewOrigin = "sun" | "earth";
export type SceneDisplay = {
  trajectories: boolean;
  labels: boolean;
  markers: boolean;
  elapsed: boolean;
  guides: boolean;
  moonPath: boolean;
  ldRing: boolean;
  longArc: boolean;
};
export function position(
  s: Sample,
  body: PrimaryBody,
  origin: ViewOrigin = "sun",
): [number, number, number] {
  const values = body === "sun" ? [0, 0, 0] : s[body].map(Number);
  const [x, y, z] = values.map(
    (value, i) =>
      (value - (origin === "earth" ? Number(s.earth[i]) : 0)) / AU_KM,
  );
  return [x, z, y === 0 ? 0 : -y];
}
