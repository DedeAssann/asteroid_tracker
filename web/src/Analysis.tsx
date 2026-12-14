import { useMemo } from "react";
import type { Dataset } from "./data";
import { elapsedHours, nearestSample, sampleCSV } from "./science";

type Quantity = "distance_km" | "relative_speed_km_s";
function Plot({
  hours,
  values,
  index,
  minimum,
  label,
  name,
}: {
  hours: number[];
  values: number[];
  index: number;
  minimum?: number;
  label: string;
  name: string;
}) {
  const lower = Math.min(...values),
    upper = Math.max(...values);
  const x = (n: number) =>
    62 + (hours.at(-1) ? (245 * hours[n]) / hours.at(-1)! : 122.5);
  const y = (v: number) =>
    upper === lower ? 65 : 106 - (82 * (v - lower)) / (upper - lower);
  const points = values.map((value, i) => x(i) + "," + y(value)).join(" ");
  const tick = (value: number) =>
    value.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  return (
    <figure className="sample-plot">
      <figcaption>{label}</figcaption>
      <svg
        viewBox="0 0 320 144"
        role="img"
        aria-label={label + " versus elapsed TDB hours"}
      >
        <path d="M62 20V106H310" className="plot-axis" />
        <text x="58" y="27" textAnchor="end">
          {tick(upper)}
        </text>
        {upper !== lower && (
          <text x="58" y="106" textAnchor="end">
            {tick(lower)}
          </text>
        )}
        <text x="62" y="120">
          0
        </text>
        <text x="307" y="120" textAnchor="end">
          {tick(hours.at(-1) ?? 0)}
        </text>
        <text x="184" y="138" textAnchor="middle">
          Hours since first JD TDB
        </text>
        {minimum !== undefined && (
          <circle
            cx={x(minimum)}
            cy={y(values[minimum])}
            r="5"
            className="plot-minimum"
          >
            <title>Horizons sampled minimum</title>
          </circle>
        )}
        <polyline points={points} className={name + " plot-line"} />
        <line
          x1={x(index)}
          x2={x(index)}
          y1="20"
          y2="106"
          className="plot-cursor"
        />
        <circle
          cx={x(index)}
          cy={y(values[index])}
          r="3.5"
          className="plot-sample"
        />
      </svg>
    </figure>
  );
}

export function Analysis({
  data,
  index,
  seek,
}: {
  data: Dataset;
  index: number;
  seek: (index: number) => void;
}) {
  const hours = useMemo(() => elapsedHours(data.samples), [data]);
  const intervals = hours.slice(1).map((value, i) => (value - hours[i]) * 60);
  const resolution = intervals.length
    ? [Math.min(...intervals), Math.max(...intervals)].map((x) =>
        x.toPrecision(4),
      )
    : [];
  const labels: Record<Quantity, string> = {
    distance_km: "Earth–asteroid distance (km)",
    relative_speed_km_s: "Relative speed (km/s)",
  };
  const sampledMinimum = data.sampled_minimum;
  const events =
    data.kind === "horizons"
      ? (data.cad_comparison?.events.filter(
          (event) =>
            event.body_evidence === "cad_row" ||
            event.body_evidence === "verified_earth_query",
        ) ?? [])
      : [];
  const profile = data.kind === "horizons" ? data.orbital_profile : null;

  function download() {
    const url = URL.createObjectURL(
      new Blob([sampleCSV(data)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download =
      (data.kind === "synthetic"
        ? "synthetic-demo"
        : "horizons-" + data.spkid) + ".csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="analysis-content">
      <p>JD {data.samples[index].jd_tdb} TDB</p>
      <p>
        {resolution.length
          ? "Sample spacing ≈ " + [...new Set(resolution)].join("–") + " min"
          : "Single sample"}{" "}
        · Lines connect samples for display.
      </p>
      {(Object.keys(labels) as Quantity[]).map((name) => (
        <Plot
          key={name}
          name={name}
          minimum={
            name === "distance_km" ? sampledMinimum?.sample_index : undefined
          }
          label={labels[name]}
          hours={hours}
          values={data.samples.map((sample) => Number(sample[name]))}
          index={index}
        />
      ))}
      {sampledMinimum && (
        <button
          className="glass"
          onClick={() => seek(sampledMinimum.sample_index)}
        >
          Jump to sampled minimum
          {sampledMinimum.at_boundary ? " (window limited)" : ""}
        </button>
      )}
      {sampledMinimum && <p>Sampled minimum JD {sampledMinimum.jd_tdb} TDB</p>}
      <button className="glass" onClick={download}>
        Download {data.kind === "synthetic" ? "demo" : "sample"} CSV
      </button>
      <details>
        <summary>CAD encounters ({events.length})</summary>
        {!events.length && <p>No associated Earth encounters available.</p>}
        {events.map(({ source_record, values }) => {
          const sample = nearestSample(data.samples, values.jd);
          return (
            <section key={source_record}>
              <strong>
                {values.cd || "Calendar unavailable"}
                {values.cd && " TDB"}
              </strong>
              <p>
                JD {values.jd ?? "unavailable"} TDB
                <br />
                Nominal distance {values.dist ?? "unavailable"} au
                <br />
                Relative speed {values.v_rel ?? "unavailable"} km/s
                <br />
                CAD solution {values.orbit_id ?? "unavailable"} · row{" "}
                {source_record}
                <br />
                CAD 3σ bounds {values.dist_min ?? "unavailable"} –{" "}
                {values.dist_max ?? "unavailable"} au
              </p>
              {sample === null ? (
                <p>
                  {values.jd
                    ? "Outside the available window. Additional verified Horizons data required."
                    : "CAD epoch unavailable."}
                </p>
              ) : (
                <button className="glass" onClick={() => seek(sample)}>
                  Jump to nearest sample
                </button>
              )}
            </section>
          );
        })}
        {!!events.length && (
          <p>
            CAD solution equivalence with Horizons has not been established. CAD
            CSV SHA-256 {data.cad_sha256}.
            {data.cad_source && (
              <>
                {" "}
                Raw CAD SHA-256 {data.cad_source.sha256} · acquired{" "}
                {data.cad_source.acquired_at_utc} UTC.
              </>
            )}
          </p>
        )}
      </details>
      <details>
        <summary>SBDB orbital profile</summary>
        {!profile ? (
          <p>Verified orbital parameters unavailable.</p>
        ) : (
          <>
            <p>
              SBDB solution {profile.solution.orbit_id ?? "unavailable"} · epoch
              JD {profile.solution.epoch ?? "unavailable"} TDB
              <br />
              {profile.solution.frame?.system ?? "Frame unavailable"} ·{" "}
              {profile.solution.frame?.plane ?? "Plane unavailable"}
            </p>
            <dl>
              {Object.entries(profile.solution.elements).map(
                ([name, element]) => (
                  <div key={name}>
                    <dt>
                      {name} · {element.meaning}
                    </dt>
                    <dd>
                      {element.source_entries.length
                        ? element.source_entries
                            .map((row) =>
                              [row.value ?? "unavailable", row.units]
                                .filter(Boolean)
                                .join(" "),
                            )
                            .join(" / ")
                        : "Unavailable"}
                    </dd>
                  </div>
                ),
              )}
            </dl>
            <p>
              SBDB SHA-256 {profile.source.sha256} · acquired{" "}
              {profile.source.acquired_at_utc} UTC.
            </p>
          </>
        )}
      </details>
      <p>
        {data.limitations} Display precision does not establish physical
        accuracy.
      </p>
    </div>
  );
}
