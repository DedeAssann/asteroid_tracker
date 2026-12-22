import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Entry } from "./catalogue.ts";
import { resolveEpochs } from "./epochResolver.ts";
import { loadOverview, type OverviewLoad, MAX_OVERVIEW_ENTRIES } from "./multiObject.ts";
import { resolveMoonIndex, moonCoveredEpochs } from "./overviewMoon.ts";
import type { SizeMode } from "./bodySizing.ts";
import type { CameraAction, HoverInfo } from "./OverviewScene.tsx";
import type { FrameMode } from "./overviewFraming.ts";
import type { LightingMode } from "./InspectionLighting.tsx";
import { position } from "./data.ts";
import { lunarTransportGuide } from "./lunarContextGuide.ts";
import "./overview.css";

const OverviewScene = lazy(() => import("./OverviewScene.tsx"));
const display = (x: string, digits = 2) =>
  Number(x).toLocaleString("en-US", { maximumFractionDigits: digits });
const abbreviate = (sha: string) => sha.slice(0, 12) + "…";

export function Overview({ entries, base, openSingle }: {
  entries: Entry[];
  base: string;
  openSingle: (entry: Entry) => void;
}) {
  const [inventory, setInventory] = useState<OverviewLoad | undefined>();
  const [stage, setStage] = useState<"home" | "detail">("home");
  const [loadingError, setLoadingError] = useState<string>();
  const [at, setAt] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [isolated, setIsolated] = useState(false);
  const [frameMode, setFrameMode] = useState<FrameMode>("near-earth");
  const [sizeMode, setSizeMode] = useState<SizeMode>("enhanced");
  const [focus, setFocus] = useState<CameraAction>({ serial: 0 });
  const [focusedBody, setFocusedBody] = useState<string>();
  const [lightingMode, setLightingMode] = useState<LightingMode>("inspection");
  const [navHelp, setNavHelp] = useState(false);
  const [restore, setRestore] = useState(0);
  const [search, setSearch] = useState("");
  const [hover, setHover] = useState<HoverInfo>();
  const [panelOpen, setPanelOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [showGuides, setShowGuides] = useState(true);
  const [showTrails, setShowTrails] = useState(true);
  const [showMoon, setShowMoon] = useState(true);
  const [showMoonPath, setShowMoonPath] = useState(true);
  const [showLunarContext, setShowLunarContext] = useState(true);
  const [moonEpochsOnly, setMoonEpochsOnly] = useState(true);
  const [immersive, setImmersive] = useState(false);
  const selectedRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    setInventory(undefined);
    setLoadingError(undefined);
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
  const allEpochs = result.epochs;
  const moonIndex = useMemo(() => resolveMoonIndex(inventory?.orbits ?? []), [inventory]);
  const moonAvailableEpochs = useMemo(() => moonCoveredEpochs(allEpochs, moonIndex),
    [allEpochs, moonIndex]);
  const lunarFiltered = moonEpochsOnly && showMoon && moonAvailableEpochs.length > 0;
  const epochs = lunarFiltered ? moonAvailableEpochs : allEpochs;

  const max = Math.max(0, epochs.length - 1);
  const epoch = epochs[Math.min(at, max)];
  const moon = epoch ? moonIndex.epochs.get(epoch.jd) : undefined;
  useEffect(() => { setAt(0); setPlaying(false); }, [lunarFiltered]);
  useEffect(() => {
    if (!epoch) return;
    if (!selectedRef.current) {
      selectedRef.current = epoch.objects[0].orbit.entry.spkid;
      setSelected(selectedRef.current);
    }
  }, [epoch]);
  const current = epoch?.objects.find(item => item.orbit.entry.spkid === selected);
  const moonSelected = selected === "301" && !!moon && showMoon;
  const earthSelected = selected === "399";
  const sunSelected = selected === "10" && frameMode === "heliocentric";
  const planetarySelected = earthSelected || sunSelected || moonSelected;
  const hoverItem = hover?.kind === "asteroid"
    ? epoch?.objects.find(item => item.orbit.entry.spkid === hover.id) : undefined;
  useEffect(() => { setHover(undefined); }, [frameMode, epoch?.jd]);
  const visible = epoch?.objects.filter(o =>
    o.orbit.entry.designation.toLowerCase().includes(search.toLowerCase()) ||
    o.orbit.entry.spkid.includes(search)) ?? [];
  const fallback = inventory?.orbits.find(o => o.entry.spkid === selected)?.entry
    ?? entries.find(e => e.spkid === selected) ?? entries[0];
  const choose = (spkid: string) => { selectedRef.current = spkid; setSelected(spkid); };
  const seek = (next: number) => setAt(Math.max(0, Math.min(max, next)));
  const focusBody = (id: string, nextFrame = frameMode) => {
    if (id === "301" && !moon) return;
    if (id !== "301" && id !== "399" && id !== "10" &&
      !epoch?.objects.some(o => o.orbit.entry.spkid === id)) return;
    choose(id);
    setFocusedBody(id);
    setLightingMode(id === "301" || id === "399" || nextFrame === "near-earth" ? "inspection" : "physical");
    setFocus(s => ({ target: id, serial: s.serial + 1 }));
  };
  const focusSelected = () => {
    if (moonSelected) focusBody("301");
    else if (earthSelected) focusBody("399");
    else if (sunSelected) focusBody("10");
    else if (current) focusBody(current.orbit.entry.spkid);
  };
  const enterDetail = (nextMode: FrameMode = "near-earth") => {
    setFocusedBody(undefined); setLightingMode(nextMode === "near-earth" ? "inspection" : "physical");
    setFocus(s => ({ serial: s.serial }));
    setTimelineOpen(false);
    setStage("detail"); setFrameMode(nextMode);
  };
  const enterHome = () => {
    setFocusedBody(undefined); setLightingMode("physical");
    setFocus(s => ({ serial: s.serial }));
    setStage("home");
  };
  const returnOverview = () => {
    setFocusedBody(undefined);
    setLightingMode(frameMode === "near-earth" ? "inspection" : "physical");
    setFocus(s => ({ serial: s.serial }));
    setIsolated(false);
    setRestore(n => n + 1);
  };

  useEffect(() => {
    if (!playing || !epoch || at >= max) { if (at >= max) setPlaying(false); return; }
    const timer = window.setInterval(() => {
      setAt(value => Math.min(value + 1, max));
    }, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [playing, speed, at, max, epoch]);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (immersive) setImmersive(false);
      else if (isolated || focusedBody) returnOverview();
    };
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  }, [immersive, isolated, focusedBody]);

  const transport = frameMode === "near-earth" && focusedBody === "399" &&
    showMoon && showLunarContext && epoch && moon && moon.contextTrack.length > 1
    ? lunarTransportGuide(moon.contextTrack, position(epoch.objects[0].sample, "earth", "sun")) : undefined;
  const selectedItem = current?.orbit.entry;
  const date = epoch?.objects[0].sample.calendar_tdb ?? "";
  const coverage = epoch ? epoch.objects.length : 0;
  const rejected = result.rejectedEarthEpochs.length;
  const errors = (inventory?.failed.length ?? 0) + result.skipped.length + rejected;

  return <main className={"atlas multi-explorer" + (immersive ? " atlas-immersive" : "") + (!timelineOpen ? " atlas-timeline-minimized" : "")}>
    <div className="universe">
      {epoch ? <Suspense fallback={<div className="notice">Preparing verified scene…</div>}>
        <OverviewScene epoch={epoch} selected={selected} isolated={isolated}
          onSelect={spkid => { choose(spkid); if (stage === "home") enterDetail(); }}
          onSelectMoon={() => { choose("301"); setInspectorOpen(true); if (stage === "home") enterDetail(); }}
          onFocusBody={id => {
            const nextFrame = stage === "home"
              ? (id === "10" ? "heliocentric" : "near-earth") : frameMode;
            if (stage === "home") {
              setStage("detail");
              setFrameMode(nextFrame);
              setTimelineOpen(false);
            }
            focusBody(id, nextFrame);
          }}
          focus={focus} restore={restore} mode={frameMode}
          showGuides={showGuides && stage === "detail"} showTrails={showTrails}
          moon={moon} showMoon={showMoon} showMoonPath={showMoonPath}
          showLunarContext={showLunarContext}
          stage={stage} sizeMode={sizeMode}
          focusedBody={focusedBody} lightingMode={lightingMode} onHover={setHover} />
      </Suspense> : <div className="notice" role="status">
        {!inventory && !loadingError ? "Verifying catalogue datasets…" :
          loadingError ?? "No common verified epoch for two asteroids. Use the single-object inspector or acquire matching Horizons grids."}
      </div>}
    </div>

    {hover && <div className="atlas-pointer-card" role="status"
      style={{ left: Math.max(12, Math.min(hover.x + 19, window.innerWidth - 235)),
        top: Math.max(90, Math.min(hover.y - 28, window.innerHeight - 130)) }}>
      <span className="atlas-tooltip-eyebrow">{hover.kind === "asteroid" ? "JPL VERIFIED / SPK " + hover.id : "REFERENCE BODY"}</span>
      <strong>{hoverItem?.orbit.entry.designation ?? hover.id.toUpperCase()}</strong>
      {hoverItem && <small>{display(String(Number(hoverItem.sample.distance_km) / 384400), 2)} LD from Earth</small>}
    </div>}

    <header className="atlas-header">
      <div className="atlas-brand" aria-label="Orbit Explorer">
        <span className="atlas-mark" aria-hidden="true">◇</span>
        <span>ORBIT<span className="atlas-word-accent">EXPLORER</span></span>
        <span className="atlas-version" title="Compact encounter revision">/ 0.5 R2</span>
      </div>
      <nav className="atlas-navigation" aria-label="Viewing mode">
        <button className={stage === "home" ? "atlas-tab active" : "atlas-tab"}
          aria-pressed={stage === "home"} onClick={enterHome}>Home</button>
        <button className={stage === "detail" && frameMode === "heliocentric" ? "atlas-tab active" : "atlas-tab"}
          aria-pressed={stage === "detail" && frameMode === "heliocentric"}
          onClick={() => enterDetail("heliocentric")}>Orbital context</button>
        <button className={stage === "detail" && frameMode === "near-earth" ? "atlas-tab active" : "atlas-tab"}
          aria-pressed={stage === "detail" && frameMode === "near-earth"}
          onClick={() => enterDetail("near-earth")}>Encounter detail</button>
      </nav>
      <div className="atlas-header-right">
        <span className="atlas-source"><i aria-hidden="true" />
          {testFixture ? "SYNTHETIC TEST FIXTURE" : "JPL HORIZONS VERIFIED"}</span>
        <button className="atlas-icon-button" aria-label="Camera navigation help"
          aria-expanded={navHelp} onClick={() => setNavHelp(v => !v)} title="Camera navigation help">?</button>
        <button className="atlas-icon-button" aria-label="Reset camera view"
          onClick={returnOverview} title="Reset camera view">↶</button>
        <button className="atlas-icon-button" aria-label="Toggle immersive mode"
          aria-pressed={immersive} onClick={() => setImmersive(v => !v)}
          title="Toggle immersive mode">⛶</button>
        <button className="atlas-open-inspector" onClick={() => stage === "home" ? enterDetail() : openSingle(fallback)}>
          {stage === "home" ? "Explore" : "Single-object inspector"} <span aria-hidden="true">↗</span>
        </button>
      </div>
    </header>

    {stage === "home" && <section className="atlas-hero atlas-home-hero" aria-label="Explorer introduction">
      <p className="atlas-eyebrow"><span className="atlas-emblem">✦</span> SCIENTIFIC ORBITAL ATLAS <span className="atlas-slim-rule" /></p>
      <h1>{frameMode === "near-earth" ? <>Closer than <em>you think.</em></> : <>An atlas of <em>motion.</em></>}</h1>
      <p>{frameMode === "near-earth"
        ? "Explore verified close approaches, at their actual positions and epochs."
        : "See where verified objects move around the Sun. Sampled encounters are not full orbital solutions."}</p>
      <div className="atlas-hero-metrics">
        <span><b>{coverage.toString().padStart(2, "0")}</b> OBJECTS</span>
        <span><b>{epochs.length}</b> SHARED EPOCHS</span>
        <span><b>TDB</b> TIME STANDARD</span>
      </div>
      <button className="atlas-home-cta" onClick={() => enterDetail("near-earth")}>Explore Earth encounters <span aria-hidden="true">↗</span></button>
      <button className="atlas-home-secondary" onClick={() => enterDetail("heliocentric")}>Explore orbital context</button>
      <p className="atlas-moon-indicator">{moon ? "MOON 301 · VERIFIED HORIZONS EPHEMERIS" : "MOON EPHEMERIS UNAVAILABLE AT THIS EPOCH"}</p>
    </section>}

    {navHelp && <aside className="atlas-navigation-help" aria-label="3D camera navigation">
      <strong>Navigate the scene</strong>
      <p>Left-drag / one finger · Orbit</p><p>Right-drag / two fingers · Pan</p>
      <p>Wheel / pinch · Zoom</p><p>Double-click or double-tap · Focus</p>
      <button onClick={() => setNavHelp(false)}>Close</button>
    </aside>}
    {stage === "detail" && <section className={"atlas-rail" + (panelOpen ? "" : " folded")} aria-label="Asteroid selection">
      <div className="atlas-rail-head">
        <div><span className="atlas-eyebrow">01 / OBJECT INDEX</span>
          {panelOpen && <h2>Objects <small>· {coverage} objects</small></h2>}</div>
        <button className="atlas-icon-button" aria-label={panelOpen ? "Collapse object list" : "Expand object list"}
          aria-expanded={panelOpen} onClick={() => setPanelOpen(v => !v)}>
          {panelOpen ? "‹" : "›"}</button>
      </div>
      {panelOpen && <>
        <label className="atlas-search-wrap">
          <span className="sr-only">Filter visible asteroids</span>
          <span aria-hidden="true">⌕</span>
          <input type="search" aria-label="Filter visible asteroids" placeholder="Object / SPK"
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <div className="atlas-object-list" role="group" aria-label="Available celestial objects">
          {"earth 399".includes(search.toLowerCase()) && <button
            className={"atlas-object-item atlas-major-body" + (earthSelected ? " selected" : "")}
            aria-pressed={earthSelected} onClick={() => choose("399")}>
            <span className="atlas-object-dot atlas-earth-dot" aria-hidden="true"/>
            <span className="atlas-object-name">Earth <small>JPL Horizons · 399</small></span>
            <span className="atlas-object-distance">399</span>
          </button>}
          {frameMode === "heliocentric" && "sun 10".includes(search.toLowerCase()) && <button
            className={"atlas-object-item atlas-major-body" + (sunSelected ? " selected" : "")}
            aria-pressed={sunSelected} onClick={() => choose("10")}>
            <span className="atlas-object-dot atlas-sun-dot" aria-hidden="true"/>
            <span className="atlas-object-name">Sun <small>Reference origin · 10</small></span>
            <span className="atlas-object-distance">ORIGIN</span>
          </button>}
          {visible.map(({ orbit, sample }) => <button key={orbit.entry.spkid}
            className={"atlas-object-item" + (selected === orbit.entry.spkid ? " selected" : "")}
            aria-pressed={selected === orbit.entry.spkid} onClick={() => choose(orbit.entry.spkid)}>
            <span className="atlas-object-dot" aria-hidden="true"/>
            <span className="atlas-object-name">{orbit.entry.designation}
              <small>SPK {orbit.entry.spkid}</small></span>
            <span className="atlas-object-distance">{display(String(Number(sample.distance_km) / 384400), 2)}<small>LD</small></span>
          </button>)}
          {moon && showMoon && "moon 301".includes(search.toLowerCase()) && <button
            className={"atlas-object-item" + (moonSelected ? " selected" : "")}
            aria-pressed={moonSelected} onClick={() => choose("301")}>
            <span className="atlas-object-dot atlas-moon-dot" aria-hidden="true"/>
            <span className="atlas-object-name">Moon <small>JPL Horizons · 301</small></span>
            <span className="atlas-object-distance">{display(moon.sample.earth_moon_km, 0)}<small>KM</small></span>
          </button>}
          {epoch && !visible.length && !"earth 399".includes(search.toLowerCase()) &&
            !(frameMode === "heliocentric" && "sun 10".includes(search.toLowerCase())) &&
            !(moon && showMoon && "moon 301".includes(search.toLowerCase())) &&
            <p className="atlas-empty">No objects match the filter.</p>}
        </div>
        <div className="atlas-object-controls">
          <button disabled={!current} aria-pressed={isolated} onClick={() => setIsolated(v => !v)}>
            {isolated ? "Show all" : "Isolate"}</button>
          <button disabled={!current && !planetarySelected} onClick={focusSelected}>Focus ↗</button>
          <button disabled={!epoch} className="atlas-return" onClick={returnOverview}>↶ &nbsp; Return to overview</button>
        </div>
        <details className="atlas-rail-advanced"><summary>Display & scientific options</summary>
        {(frameMode === "near-earth" || focusedBody === "301" || focusedBody === "399") &&
          <label className="atlas-size-control">Illumination
            <select aria-label="Celestial lighting mode" value={lightingMode}
              onChange={event => setLightingMode(event.target.value as LightingMode)}>
              <option value="inspection">Inspection lighting · illustrative</option>
              <option value="physical">Physical sunlight</option>
            </select>
          </label>}
        <div className="atlas-rail-footer">
          <label className="atlas-size-control">Body scale
            <select aria-label="Celestial body size mode" value={sizeMode}
              onChange={event => setSizeMode(event.target.value as SizeMode)}>
              <option value="enhanced">Enhanced visibility</option>
              <option value="physical">Physical scale</option>
            </select>
          </label>
          <button aria-pressed={showGuides} onClick={() => setShowGuides(v => !v)}>LD reference guides <span>{showGuides ? "ON" : "OFF"}</span></button>
          <button aria-pressed={showTrails} onClick={() => setShowTrails(v => !v)}>Horizons trails <span>{showTrails ? "ON" : "OFF"}</span></button>
          <button aria-pressed={showMoon} onClick={() => setShowMoon(v => !v)}>Moon {moon ? "(301)" : "(unavailable)"} <span>{showMoon ? "ON" : "OFF"}</span></button>
          <button aria-pressed={showMoonPath} onClick={() => setShowMoonPath(v => !v)}>Moon Horizons arc <span>{showMoonPath ? "ON" : "OFF"}</span></button>
          <button aria-pressed={showLunarContext} onClick={() => setShowLunarContext(v => !v)}>
            {frameMode === "near-earth" ? "Combined lunar guide" : "Earth-centered lunar guide"} <span>{showLunarContext ? "ON" : "OFF"}</span>
          </button>
          <button aria-pressed={lunarFiltered} disabled={!moonAvailableEpochs.length}
            onClick={() => setMoonEpochsOnly(v => !v)}>
            Moon-verified epochs <span>{lunarFiltered ? "ON" : "OFF"}</span>
          </button>
          {lunarFiltered && <p className="atlas-empty">{moonAvailableEpochs.length} verified Moon epochs
            shared with asteroids. Other epochs are hidden, not interpolated.</p>}
          {!moon && <p className="atlas-empty">No verified Moon position at this JD. No synthetic orbit displayed.</p>}
        </div>
        </details>
      </>}
    </section>}

    {stage === "detail" && <aside className={"atlas-inspector" + (inspectorOpen ? "" : " folded")} aria-label="Selected asteroid details">
      <div className="atlas-inspector-title">
        <span className="atlas-eyebrow">02 / OBJECT TELEMETRY</span>
        <button className="atlas-icon-button" aria-label={inspectorOpen ? "Collapse inspector" : "Expand inspector"}
          aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(v => !v)}>{inspectorOpen ? "›" : "‹"}</button>
      </div>
      {inspectorOpen && <>
        <div className="atlas-inspector-heading">
          <span className="atlas-inspector-ident">SELECTED BODY</span>
          <h2>{moonSelected ? "Moon" : earthSelected ? "Earth" : sunSelected ? "Sun" : selectedItem?.designation ?? "No selection"}</h2>
          <p>{moonSelected ? "COMMAND 301" : earthSelected ? "COMMAND 399" : sunSelected ? "COMMAND 10" : "SPK " + (selectedItem?.spkid ?? "—")}
            <span className="atlas-separator">/</span> NASA/JPL Horizons</p>
        </div>
        {moonSelected && moon ? <>
          <div className="atlas-readout-feature">
            <span>EARTH–MOON SEPARATION</span>
            <strong>{display(moon.sample.earth_moon_km, 0)}<small> km</small></strong>
            <p>{display(String(Number(moon.sample.earth_moon_km) / 384400), 3)} LD · verified sample</p>
          </div>
          <div className="atlas-data-grid"><div><span>EPHEMERIS</span>
            <strong>{moon.source === "independent" ? "Independent" : "Synchronized"}</strong>
            <small>JPL Horizons · Moon (301)</small></div>
            <div><span>JD TDB</span><strong>{epoch.jd}</strong><small>exact sample epoch</small></div></div>
          <details className="atlas-coordinates"><summary>Heliocentric coordinates <span>KM</span></summary>
            {moon.sample.position_km.map((value, i) => <div key={i}>
              <span>{"XYZ"[i]}</span><strong>{display(value)}</strong></div>)}
          </details>
          <p className="atlas-moon-source-note">Source: verified {moon.source} lunar ephemerides
            from {moon.designation}. Positions are not interpolated.</p>
        </> : earthSelected && epoch ? <>
          <div className="atlas-readout-feature">
            <span>EARTH GEOCENTER</span><strong>399</strong>
            <p>Source: synchronized JPL Horizons reference</p>
          </div>
          <div className="atlas-data-grid"><div><span>BODY</span>
            <strong>Earth</strong><small>Geographic appearance illustrative</small></div>
            <div><span>JD TDB</span><strong>{epoch.jd}</strong><small>exact sample epoch</small></div></div>
          <details className="atlas-coordinates">
            <summary>Heliocentric coordinates <span>KM</span></summary>
            {epoch.objects[0].sample.earth.map((value, i) =>
              <div key={i}><span>{"XYZ"[i]}</span><strong>{display(value)}</strong></div>)}
          </details>
        </> : sunSelected && epoch ? <>
          <div className="atlas-readout-feature"><span>HELIOCENTRIC ORIGIN</span>
            <strong>Sun · 10</strong><p>JPL Horizons coordinate reference</p></div>
          <div className="atlas-data-grid"><div><span>COORDINATES</span>
            <strong>0, 0, 0</strong><small>Sun-centered frame · km</small></div>
            <div><span>JD TDB</span><strong>{epoch.jd}</strong><small>exact sample epoch</small></div></div>
        </> : current ? <>
          <div className="atlas-readout-feature">
            <span>EARTH SEPARATION</span>
            <strong>{display(current.sample.distance_km, 0)}<small> km</small></strong>
            <p>{display(String(Number(current.sample.distance_km) / 384400), 3)} LD · sampled state</p>
          </div>
          <div className="atlas-data-grid">
            <div><span>RELATIVE SPEED</span><strong>{display(current.sample.relative_speed_km_s, 3)}</strong><small>km/s</small></div>
            <div><span>JD TDB</span><strong>{epoch.jd}</strong><small>exact sample epoch</small></div>
          </div>
          <details className="atlas-coordinates" open={detailsOpen}
            onToggle={event => setDetailsOpen(event.currentTarget.open)}>
            <summary>Heliocentric coordinates <span>KM</span></summary>
            {current.sample.asteroid.map((value, i) =>
              <div key={i}><span>{"XYZ"[i]}</span><strong>{display(value)}</strong></div>)}
          </details>
          <div className="atlas-provenance">
            <span className="atlas-eyebrow">VERIFIED DATASET</span>
            <code title={current.orbit.entry.sha256}>{abbreviate(current.orbit.entry.sha256)}</code>
          </div>
          <button className="atlas-primary-action" onClick={() => openSingle(current.orbit.entry)}>
            Open full analysis <span aria-hidden="true">↗</span>
          </button>
        </> : <p className="atlas-empty">No verified position for this selection at the current epoch.</p>}
      </>}
    </aside>}

    {stage === "detail" && <div className="atlas-legend" aria-label="Visualization reference">
      <span className="atlas-legend-dash" /> ACTUAL HORIZONS SAMPLES
      {frameMode === "near-earth" && showGuides && <><span className="atlas-legend-ring"/> 1 / 3 / 5 LD REFERENCE RINGS</>}
      {frameMode === "heliocentric" && showMoon && showLunarContext && moon && moon.contextTrack.length > 1 &&
        <><span className="atlas-legend-ring"/> <span title="Measured geocentric samples; no extrapolated or closed orbit">MOON RELATIVE ARC {focusedBody && focusedBody !== "10" ? "×1" : "×35"} · EARTH-CENTERED GUIDE ({(Number(moon.contextTrack.at(-1)!.jd_tdb) - Number(moon.contextTrack[0].jd_tdb)).toFixed(1)} d)</span></>}
      {transport && <>
        <span className="atlas-transport-earth"/> EARTH DRIFT
        <span className="atlas-transport-moon"/> COMBINED MOON
        <span title="Illustrative Earth translation compressed; lunar relative displacement unchanged">ILLUSTRATIVE GUIDE · EARTH DRIFT ÷{transport.divisor} · LUNAR MOTION ×1</span>
      </>}
      <span className="atlas-legend-dot"/> SYMBOLIC MARKERS
      {lightingMode === "inspection" && (frameMode === "near-earth" || focusedBody === "399" || focusedBody === "301") &&
        <span>· ILLUSTRATIVE LIGHTING</span>}
    </div>}

    {stage === "detail" && <footer className={"atlas-timeline" + (timelineOpen ? "" : " folded")} aria-label="Shared timeline">
      <div className="atlas-time-top">
        <button className="atlas-timeline-toggle" aria-label={timelineOpen ? "Collapse timeline" : "Expand timeline"}
          title={timelineOpen ? "Collapse timeline" : "Expand timeline"}
          aria-expanded={timelineOpen} onClick={() => setTimelineOpen(v => !v)}>
          {timelineOpen ? "⌄" : "⌃"}
        </button>
        {!timelineOpen && <button className="atlas-folded-play" aria-label={playing ? "Pause" : "Play"}
          disabled={!epoch} onClick={() => { if (at >= max) setAt(0); setPlaying(v => !v); }}>
          {playing ? "Ⅱ" : "▸"}</button>}
        <div><span className="atlas-eyebrow">03 / TIME NAVIGATION</span>
          <strong>{date || (epoch ? "JD " + epoch.jd : "No shared epoch")}</strong>
          <small>{epoch ? "JD " + epoch.jd + " TDB" : "No shared epochs"}</small></div>
        <span className="atlas-time-count">{epochs.length ? `${Math.min(at, max) + 1} / ${epochs.length}` : "0 / 0"}{timelineOpen ? " SAMPLES" : ""}</span>
      </div>
      {timelineOpen && <div className="atlas-scrub">
        <button aria-label="Previous shared epoch" disabled={!epoch || at === 0} onClick={() => seek(at - 1)}>⏮</button>
        <button className="atlas-play" aria-label={playing ? "Pause" : "Play"}
          disabled={!epoch} onClick={() => { if (at >= max) setAt(0); setPlaying(v => !v); }}>
          {playing ? "Ⅱ" : "▸"}</button>
        <button aria-label="Next shared epoch" disabled={!epoch || at >= max} onClick={() => seek(at + 1)}>⏭</button>
        <input aria-label="Shared TDB epoch" type="range" min={0} max={max}
          value={Math.min(at, max)} disabled={!epoch}
          onChange={event => { setAt(Number(event.target.value)); setPlaying(false); }}
          style={{ "--progress": epochs.length > 1 ? (100 * Math.min(at, max) / max) + "%" : "0%" } as CSSProperties}/>
        <select aria-label="Samples per second" value={speed}
          onChange={event => setSpeed(Number(event.target.value))}>
          {[1, 4, 8, 12].map(rate => <option key={rate} value={rate}>{rate} / s</option>)}
        </select>
      </div>}
      {timelineOpen && <div className="atlas-time-foot">
        <span>{lunarFiltered ? "MOON + ASTEROID EXACT EPOCHS" : "EXACT VERIFIED EPOCHS"} · NO EXTRAPOLATION</span>
        <span>{frameMode === "near-earth" ? "EARTH-CENTERED" : "SUN-CENTERED"} · J2000 ECLIPTIC</span>
      </div>}
      {timelineOpen && inventory && (errors > 0 || inventory.omitted > 0) && <details className="atlas-warnings">
        <summary>Data availability / exclusions</summary>
        {inventory.omitted > 0 && <p>{inventory.omitted} entries beyond the first {MAX_OVERVIEW_ENTRIES} were not loaded.</p>}
        {inventory.failed.map((error, i) => <p key={i}>{error.designation}: {error.reason}</p>)}
        {result.skipped.map((reason, i) => <p key={i}>{reason}</p>)}
        {rejected > 0 && <p>{rejected} epochs rejected because Earth reference states differ.</p>}
      </details>}
    </footer>}
    <div className="atlas-disclosure">{sizeMode === "enhanced"
      ? "BODY SIZES ENHANCED FOR VISIBILITY · VERIFIED DISTANCES PRESERVED"
      : "PHYSICAL RADII · VERIFIED DISTANCES PRESERVED"} · SURFACE ORIENTATION ILLUSTRATIVE · TDB</div>
  </main>;
}

