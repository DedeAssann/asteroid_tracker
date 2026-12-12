import type { Dataset, Sample } from "./data.ts";

// Align decimal fractions as integers so coverage and nearest-sample comparisons
// never round a CAD epoch onto a Horizons boundary.
function aligned(values: string[]) {
  const places = Math.max(
    ...values.map((value) => value.split(".")[1]?.length ?? 0),
  );
  return values.map((value) => {
    const [day, fraction = ""] = value.split(".");
    return BigInt(day + fraction.padEnd(places, "0"));
  });
}

export function nearestSample(samples: Sample[], jd?: string | null) {
  if (!jd || !/^\d{7}(\.\d+)?$/.test(jd)) return null;
  const [event, ...grid] = aligned([
    jd,
    ...samples.map((sample) => sample.jd_tdb),
  ]);
  if (event < grid[0] || event > grid[grid.length - 1]) return null;
  const distance = (epoch: bigint) =>
    epoch > event ? epoch - event : event - epoch;
  return grid.reduce(
    (best, epoch, index) =>
      distance(epoch) < distance(grid[best]) ? index : best,
    0,
  );
}

export function elapsedHours(samples: Sample[]) {
  const places = Math.max(
    ...samples.map((s) => s.jd_tdb.split(".")[1]?.length ?? 0),
  );
  const grid = aligned(samples.map((s) => s.jd_tdb));
  return grid.map((epoch) => (Number(epoch - grid[0]) * 24) / 10 ** places);
}

export function sampleCSV(data: Dataset) {
  const escape = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  const lines = data.samples.map((s) =>
    [
      s.jd_tdb,
      s.calendar_tdb,
      ...s.earth,
      ...s.asteroid,
      s.distance_km,
      s.distance_ld,
      s.relative_speed_km_s,
    ]
      .map(escape)
      .join(","),
  );
  return (
    [
      "jd_tdb,calendar_tdb,earth_x_km,earth_y_km,earth_z_km,asteroid_x_km,asteroid_y_km,asteroid_z_km,distance_km,distance_ld,relative_speed_km_s",
      ...lines,
    ].join("\r\n") + "\r\n"
  );
}
