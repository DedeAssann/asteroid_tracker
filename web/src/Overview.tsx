import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { Entry } from "./catalogue.ts";
import { resolveEpochs } from "./epochResolver.ts";
import { loadOverview, type OverviewLoad, MAX_OVERVIEW_ENTRIES } from "./multiObject.ts";
import type { CameraAction } from "./OverviewScene.tsx";
import type { FrameMode } from "./overviewFraming.ts";

const OverviewScene = lazy(() => import("./OverviewScene.tsx"));
const display = (x: string, digits = 2) =>
  Number(x).toLocaleString("en-US", { maximumFractionDigits: digits });

export function Overview({ entries, base, openSingle }: {
  entries: Entry[];
  base: string;
  openSingle: (entry: Entry) => void;
}) {
  const [inventory, setInventory] = useState<OverviewLoad | undefined>();
  const [loadingError, setLoadingError] = useState<string>();
  const [at, setAt] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [isolated, setIsolated] = useState(false);
  const [frameMode, setFrameMode] = useState<FrameMode>("near-earth");
  const [focus, setFocus] = useState<CameraAction>({ serial: 0 });
  const [restore, setRestore] = useState(0);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setInventory(undefined);
    loadOverview(base, entries, controller.signal)
      .then(setInventory)
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setLoadingError(error instanceof Error ? error.message : "Overview loading failed");
      });
    return () => controller.abort();
  }, [base, entries]);

  const result = useMemo(() => resolveEpochs(inventory?.orbits ?? []), [inventory]);
  const testFixture = inventory?.orbits.some((orbit) =>
    orbit.data.limitations.includes("SYNTHETIC TEST FIXTURE ONLY"));
  const epochs = result.epochs;
  const epoch = epochs[Math.min(at, Math.max(0, epochs.length - 1))];
  useEffect(() => {
    if (!epoch) return;
    // Initialize once. Keep an existing selection even if it is unavailable
    // at a later epoch; never silently replace the user's chosen object.
    if (!selected) setSelected(epoch.objects[0].orbit.entry.spkid);
  }, [epoch, selected]);
  const current = epoch?.objects.find((item) => item.orbit.entry.spkid === selected);
  const visible = epoch?.objects.filter((o) =>
    o.orbit.entry.designation.toLowerCase().includes(search.toLowerCase()) ||
    o.orbit.entry.spkid.includes(search)) ?? [];
  const focusSelected = () => {
    if (current) setFocus((s) => ({ target: current.orbit.entry.spkid, serial: s.serial + 1 }));
  };
  const returnOverview = () => {
    setIsolated(false);
    setRestore((n) => n + 1);
  };
  return <main className="multi-explorer">
    <div className="universe">
      {epoch ? <Suspense fallback={<div className="notice">Preparing overview…</div>}>
        <OverviewScene epoch={epoch} selected={selected} isolated={isolated}
          onSelect={setSelected} focus={focus} restore={restore} mode={frameMode}/>
      </Suspense> : <div className="notice" role="status">
        {!inventory && !loadingError ? "Verifying catalogue datasets…" :
          loadingError ?? "No common verified epoch for two asteroids. Use the single-object inspector or acquire matching Horizons grids."}
      </div>}
    </div>
    <header>
      <span className="multi-brand">◎ ORBIT <b>EXPLORER</b></span>
      <small>v0.5 · VERIFIED MULTI-OBJECT OVERVIEW</small>
      <span className="badge">{testFixture ? "SYNTHETIC TEST FIXTURE" : "JPL HORIZONS"}</span>
      <button className="utility glass" onClick={() => openSingle(
        current?.orbit.entry ?? entries[0])}>Single-object inspector</button>
    </header>
    <section className="multi-nav glass" aria-label="Asteroid selection">
      <h3>Overview <small>· {epoch?.objects.length ?? 0} objects</small></h3>
      <label className="multi-frame-control">Viewing scale
        <select aria-label="Overview viewing scale" value={frameMode}
          onChange={event => setFrameMode(event.target.value as FrameMode)}>
          <option value="near-earth">Near-Earth detail</option>
          <option value="heliocentric">Heliocentric context</option>
        </select>
      </label>
      <input type="search" aria-label="Filter visible asteroids" placeholder="Search designation or SPK"
        value={search} onChange={(e) => setSearch(e.target.value)}/>
      <div className="multi-list">
        {visible.map(({ orbit }) => <button key={orbit.entry.spkid}
          aria-pressed={selected === orbit.entry.spkid}
          onClick={() => setSelected(orbit.entry.spkid)}>
          <span className="multi-dot" /> {orbit.entry.designation}
          <small>SPK {orbit.entry.spkid}</small>
        </button>)}
      </div>
      {epoch && visible.length === 0 && <small>No objects match the filter.</small>}
      <div className="multi-actions">
        <button disabled={!current} onClick={() => setIsolated((v) => !v)}
          aria-pressed={isolated}>{isolated ? "Show all" : "Isolate"}</button>
        <button disabled={!current} onClick={focusSelected}>Focus</button>
        <button onClick={returnOverview} disabled={!epoch}>Return to overview</button>
      </div>
      <small>Markers are screen-size symbols, not physical diameters. No object positions are displaced. At solar-system scale, close approaches may overlap visually; use Near-Earth detail to resolve them.</small>
    </section>
    <aside className="multi-inspector glass" aria-label="Selected asteroid details">
      <h3>{current?.orbit.entry.designation ?? "No selection"}</h3>
      {current ? <>
        <small>SPK {current.orbit.entry.spkid} · NASA/JPL Horizons</small>
        <h4>Heliocentric position · km</h4>
        {current.sample.asteroid.map((value, i) =>
          <p key={i}><span>{"XYZ"[i]}</span><strong>{display(value)}</strong></p>)}
        <h4>Earth-relative values</h4>
        <p><span>Distance</span><strong>{display(current.sample.distance_km)} km</strong></p>
        <p><span>Relative speed</span><strong>{display(current.sample.relative_speed_km_s, 4)} km/s</strong></p>
        <p><span>Dataset</span><code title={current.orbit.entry.sha256}>{current.orbit.entry.sha256.slice(0, 14)}…</code></p>
        <button onClick={() => openSingle(current.orbit.entry)}>Full scientific inspector</button>
      </> : <p>No position available at this verified epoch.</p>}
    </aside>
    <footer className="multi-timeline glass">
      <div className="multi-time-heading">
        <strong>{epoch ? "JD " + epoch.jd + " TDB" : "No shared epoch"}</strong>
        <span>{epochs.length ? `${Math.min(at, epochs.length - 1) + 1} / ${epochs.length} · exact shared samples` : "0 shared samples"}</span>
      </div>
      <div className="multi-scrub">
        <button aria-label="Previous shared epoch" disabled={!epoch || at === 0}
          onClick={() => setAt((v) => Math.max(0, v - 1))}>◀</button>
        <input aria-label="Shared TDB epoch" type="range" min={0} max={Math.max(0, epochs.length - 1)}
          value={Math.min(at, Math.max(0, epochs.length - 1))} disabled={!epochs.length}
          onChange={(e) => setAt(Number(e.target.value))}/>
        <button aria-label="Next shared epoch" disabled={!epoch || at >= epochs.length - 1}
          onClick={() => setAt((v) => Math.min(epochs.length - 1, v + 1))}>▶</button>
      </div>
      <small>Exact Horizons samples only · {frameMode === "near-earth" ? "Earth-centered display" : "Sun-centered display"} · J2000 ecliptic · no interpolation or extrapolation.</small>
      {inventory && (inventory.failed.length > 0 || inventory.omitted > 0 ||
        result.skipped.length > 0 || result.rejectedEarthEpochs.length > 0) &&
        <details className="multi-warnings">
          <summary>Data availability / exclusions</summary>
          {inventory.omitted > 0 && <p>{inventory.omitted} catalogue entries beyond the first {MAX_OVERVIEW_ENTRIES} were not loaded.</p>}
          {inventory.failed.map((error, i) =>
            <p key={i}>{error.designation}: {error.reason}</p>)}
          {result.skipped.map((reason, i) => <p key={i}>{reason}</p>)}
          {!!result.rejectedEarthEpochs.length && <p>{result.rejectedEarthEpochs.length} epochs rejected because Earth reference states differ.</p>}
        </details>}
    </footer>
  </main>;
}
