import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { createRoot } from "react-dom/client";
import {
  load,
  loadJSON,
  step,
  type Body,
  type Dataset,
  type SceneDisplay,
  type ViewOrigin,
} from "./data";
import { catalogue, loadEntry, search, type Entry } from "./catalogue";
import { Analysis } from "./Analysis";
import { Overview } from "./Overview";
import type { SizeMode } from "./bodySizing";
import type { Focus } from "./Scene";
import type { LightingMode } from "./InspectionLighting.tsx";
import "./style.css";

declare const __FILE__: string, __SHA__: string;
const Scene = lazy(() => import("./Scene"));
const paths = {
  reset: "M4 10a8 8 0 1 1 1 7 M4 4v6h6",
  focus: "M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0",
  info: "M3 4h18v16H3zM14 4v16",
  prev: "M5 5v14M19 5 8 12l11 7z",
  next: "M19 5v14M5 5l11 7-11 7z",
  play: "M7 4v16l13-8z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  immersive: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  timeline: "M3 12h18M6 9v6m6-8v10m6-8v6",
  layers: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
};
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={name === "play" || name === "pause" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}
function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="notice" role="status">
      {children}
    </div>
  );
}
class Boundary extends Component<{ children: ReactNode; fail: () => void }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch() {
    this.props.fail();
  }
  render() {
    return this.state.broken ? null : this.props.children;
  }
}
const format = (s: string, d = 2) =>
  Number(s).toLocaleString("en-US", {
    maximumFractionDigits: d,
    minimumFractionDigits: d,
  });

type CatalogueProps = {
  entries: Entry[];
  active: Entry | undefined;
  choose: (entry: Entry) => void;
};

function CataloguePicker({ entries, active, choose }: CatalogueProps) {
  const [query, setQuery] = useState("");
  const matches = search(entries, query);
  return (
    <div className="catalogue-picker">
      <label htmlFor="catalogue-search">Search designation or SPK ID</label>
      <input
        id="catalogue-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {matches.length ? (
        <ul>
          {matches.map((entry) => (
            <li key={entry.sha256}>
              <button
                onClick={() => choose(entry)}
                aria-current={entry === active ? "true" : undefined}
              >
                {entry.designation} · {entry.spkid}
                <small>
                  JD {entry.first_jd_tdb} – {entry.last_jd_tdb} TDB
                </small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">No matching objects</p>
      )}
    </div>
  );
}

const displayOptions: [keyof SceneDisplay, string][] = [
  ["trajectories", "Trajectories"],
  ["labels", "Hover labels"],
  ["markers", "Position markers"],
  ["elapsed", "Elapsed segments"],
  ["guides", "Axis guides"],
];

function Explorer({
  d,
  entries,
  active,
  choose,
  onOverview,
}: CatalogueProps & { d: Dataset; onOverview?: () => void }) {
  const last = d.samples.length - 1,
    demo = d.kind === "synthetic";
  const [i, setI] = useState(Math.floor(last / 2)),
    [playing, play] = useState(false),
    [rate, speed] = useState(4);
  const [selected, select] = useState<Body>("asteroid"),
    [panel, show] = useState(innerWidth > 820),
    [objectsOpen, showObjects] = useState(innerWidth > 600),
    [timelineOpen, showTimeline] = useState(true),
    [immersive, setImmersive] = useState(false);
  const [sizeMode, setSizeMode] = useState<SizeMode>("enhanced");
  const [lightingMode, setLightingMode] = useState<LightingMode>("physical");
  const [navHelp, setNavHelp] = useState(false);
  const [origin, setOrigin] = useState<ViewOrigin>("sun");
  const [analysis, setAnalysis] = useState(false);
  const [display, setDisplay] = useState<SceneDisplay>({
    trajectories: true,
    labels: true,
    markers: true,
    elapsed: true,
    guides: false,
    moonPath: Boolean(d.lunar),
    ldRing: false,
    longArc: false,
  });
  const immersiveButton = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState<Focus>({ body: "reset" }),
    [failed, fail] = useState(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      return !gl;
    });
  const bodies: Body[] = d.lunar
    ? ["sun", "earth", "asteroid", "moon"]
    : ["sun", "earth", "asteroid"];
  const names = {
    sun: "Sun",
    earth: "Earth",
    asteroid: d.designation,
    moon: "Moon",
  };
  const moon = d.lunar?.samples[i];
  const independent = d.lunar?.independent_arc;
  const s = d.samples[i];
  const requestFocus = (body: Body | "reset" | "near-earth") => {
    setFocus({ body });
    setLightingMode(body === "earth" || body === "moon" ? "inspection" : "physical");
  };
  const seek = (x: number) => {
    play(false);
    setI(step(x, 0, last));
  };
  useEffect(() => {
    if (!playing) return;
    if (i === last) {
      play(false);
      return;
    }
    const id = setTimeout(() => setI(step(i, 1, last)), 1000 / rate);
    return () => clearTimeout(id);
  }, [playing, rate, i, last]);
  useEffect(() => {
    if (!immersive) return;
    function exit(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setImmersive(false);
        immersiveButton.current?.focus();
      }
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [immersive]);
  const pct = last ? (100 * i) / last : 0;
  const target =
    selected === "sun"
      ? ["0", "0", "0"]
      : selected === "moon"
        ? (moon?.position_km ?? [])
        : s[selected];
  return (
    <main>
      <div className="universe">
        {failed ? (
          <Notice>
            3D rendering unavailable · Inspect the sampled values below or open
            the data panel.
            <br />
            Earth distance {format(s.distance_km)} km ·{" "}
            {format(s.relative_speed_km_s, 4)} km/s
          </Notice>
        ) : (
          <Boundary fail={() => fail(true)}>
            <Suspense fallback={<Notice>Preparing scene…</Notice>}>
              <Scene
                data={d}
                origin={origin}
                display={display}
                sizeMode={sizeMode}
                lightingMode={lightingMode}
                focusBody={requestFocus}
                index={i}
                selected={selected}
                select={select}
                focus={focus}
                lost={() => fail(true)}
              />
            </Suspense>
          </Boundary>
        )}
      </div>
      <header>
        <svg
          className="logo"
          viewBox="0 0 44 44"
          width="29"
          height="29"
          aria-hidden
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <circle cx="22" cy="22" r="13" />
          <ellipse
            cx="22"
            cy="22"
            rx="22"
            ry="6"
            transform="rotate(-36 22 22)"
          />
          <circle cx="38" cy="10" r="3" fill="currentColor" />
        </svg>
        <div className="brand">
          ORBIT <b>EXPLORER</b>
          <small>ASTEROID TRACKER / 0.4.5</small>
        </div>
        <span className="badge">
          {demo ? "Synthetic demo" : "JPL Horizons"}
        </span>
        {onOverview && <button className="utility glass" onClick={onOverview}>Multi-object overview</button>}
        <button
          className="utility glass"
          hidden={immersive}
          aria-expanded={panel}
          aria-controls="inspector"
          aria-label="Inspector"
          title="Toggle data panel"
          onClick={() => show(!panel)}
        >
          <Icon name="info" />
        </button>
        <button
          ref={immersiveButton}
          className="utility glass"
          aria-pressed={immersive}
          aria-label="Immersive mode"
          title={
            immersive ? "Exit immersive mode (Esc)" : "Enter immersive mode"
          }
          onClick={() => setImmersive(!immersive)}
        >
          <Icon name="immersive" />
          {immersive && <span>Exit immersive</span>}
        </button>
      </header>
      <nav aria-label="Scene objects" hidden={immersive}>
        <button
          className="utility glass"
          aria-controls="object-list"
          aria-expanded={objectsOpen}
          aria-label="Scene objects"
          title="Toggle scene objects"
          onClick={() => showObjects(!objectsOpen)}
        >
          <Icon name="layers" />
        </button>
        <div id="object-list" className="glass" hidden={!objectsOpen}>
          {bodies.map((b) => (
            <button
              key={b}
              className={b}
              onClick={() => select(b)}
              aria-pressed={selected === b}
            >
              <i aria-hidden />
              {names[b]}
            </button>
          ))}
          <button
            disabled={failed}
            className="focus"
            onClick={() => requestFocus(selected)}
          >
            <Icon name="focus" />
            Focus selected
          </button>
          <button
            disabled={failed}
            className="focus"
            onClick={() => {
              setOrigin("earth");
              requestFocus("near-earth");
            }}
          >
            Near-Earth view
          </button>
          {entries.length > 0 && (
            <details>
              <summary>Catalogue</summary>
              <CataloguePicker
                entries={entries}
                active={active}
                choose={choose}
              />
            </details>
          )}
          <details>
            <summary>Lunar reference</summary>
            <label className="scene-option">
              <input
                type="checkbox"
                checked={display.moonPath}
                disabled={!d.lunar}
                onChange={(event) =>
                  setDisplay({ ...display, moonPath: event.target.checked })
                }
              />
              <span
                className="lunar-key lunar-key-encounter"
                aria-hidden="true"
              />
              Horizons Moon path
            </label>
            {!d.lunar && <p>Moon ephemeris unavailable.</p>}
            <label className="scene-option">
              <input
                type="checkbox"
                checked={display.ldRing}
                onChange={(event) =>
                  setDisplay({ ...display, ldRing: event.target.checked })
                }
              />
              <span className="lunar-key lunar-key-ring" aria-hidden="true" />1
              LD ring
            </label>
            {independent && (
              <label className="scene-option">
                <input
                  type="checkbox"
                  checked={display.longArc}
                  disabled={origin !== "earth" || !display.moonPath}
                  onChange={(event) =>
                    setDisplay({ ...display, longArc: event.target.checked })
                  }
                />
                <span
                  className="lunar-key lunar-key-independent"
                  aria-hidden="true"
                />
                Independent arc (Earth view)
              </label>
            )}
          </details>
          <details>
            <summary>Camera & lighting</summary>
            <label className="scene-origin">Illumination
              <select aria-label="Single-object lighting mode" value={lightingMode}
                onChange={event => setLightingMode(event.target.value as LightingMode)}>
                <option value="physical">Physical sunlight</option>
                <option value="inspection">Inspection lighting · illustrative</option>
              </select>
            </label>
            <button type="button" className="focus" onClick={() => setNavHelp(v => !v)}
              aria-expanded={navHelp}>Camera navigation help</button>
            {navHelp && <p className="scene-camera-help">
              Left drag / one finger: rotate. Right drag / two fingers: pan.
              Wheel / pinch: zoom. Double-click / double-tap: focus.
            </p>}
          </details>
          <details>
            <summary>Scene display</summary>
            <label className="scene-origin">
              Viewing origin
              <select
                value={origin}
                onChange={(event) =>
                  setOrigin(event.target.value as ViewOrigin)
                }
              >
                <option value="sun">Sun</option>
                <option value="earth">Earth</option>
              </select>
            </label>
            <label className="scene-origin">
              Body sizes
              <select
                value={sizeMode}
                onChange={(event) =>
                  setSizeMode(event.target.value as SizeMode)
                }
              >
                <option value="enhanced">Enhanced visibility</option>
                <option value="physical">Physical scale</option>
              </select>
            </label>
            {displayOptions.map(([key, label]) => (
              <label className="scene-option" key={key}>
                <input
                  type="checkbox"
                  checked={display[key]}
                  onChange={(event) =>
                    setDisplay({ ...display, [key]: event.target.checked })
                  }
                />
                {label}
              </label>
            ))}
          </details>
        </div>
      </nav>
      <aside
        id="inspector"
        className={analysis ? "glass expanded-inspector" : "glass"}
        hidden={immersive || !panel}
        aria-label="Scientific inspector"
      >
        <button
          className="glass analysis-toggle"
          aria-expanded={analysis}
          aria-controls="scientific-analysis"
          onClick={() => setAnalysis(!analysis)}
        >
          Scientific analysis
        </button>
        <div id="scientific-analysis" hidden={!analysis}>
          {analysis && <Analysis data={d} index={i} seek={seek} />}
        </div>
        <h2 className={selected}>
          <i />
          {names[selected]}
        </h2>
        <small>
          {selected === "asteroid"
            ? "Asteroid · SPK " + (d.spkid ?? "unassigned")
            : selected === "earth"
              ? "Earth geocenter · 399"
              : selected === "moon"
                ? "Lunar center · 301"
                : "Solar center · 10"}
        </small>
        <section>
          <h4>Heliocentric position · km</h4>
          {target.map((v, k) => (
            <div className="axis" key={k} title={v}>
              <span>{"XYZ"[k]}</span>
              {format(v)}
            </div>
          ))}
        </section>
        <section>
          <h4>Earth ↔ {d.designation} · derived</h4>
          <div className="metric-label">Distance</div>
          <strong title={s.distance_km}>
            {format(s.distance_km)} <em>km</em>
          </strong>
          <small>{format(s.distance_ld, 5)} LD</small>
          <div className="metric-label">Relative speed</div>
          <strong title={s.relative_speed_km_s}>
            {format(s.relative_speed_km_s, 4)} <em>km/s</em>
          </strong>
        </section>
        <section>
          <h4>Lunar comparison</h4>
          <small>
            {origin === "earth" ? "Earth-centered" : "Sun-centered"} · JD{" "}
            {s.jd_tdb} TDB
          </small>
          {moon ? (
            <>
              <div className="metric-label">Instantaneous Earth–Moon</div>
              <strong title={moon.earth_moon_km}>
                {format(moon.earth_moon_km)} <em>km</em>
              </strong>
              <div className="metric-label">Asteroid–Moon separation</div>
              <strong title={moon.asteroid_moon_km}>
                {format(moon.asteroid_moon_km!)} <em>km</em>
              </strong>
              <details>
                <summary>Moon ephemeris</summary>
                <p>
                  NASA/JPL Horizons · {d.lunar!.source.acquired_at_utc} UTC
                  <br />
                  SHA-256 {d.lunar!.source.raw.sha256}
                  <br />
                  JD {d.lunar!.samples[0].jd_tdb} –{" "}
                  {d.lunar!.samples.at(-1)!.jd_tdb} TDB
                </p>
                {independent && (
                  <p>
                    Independent Earth-centered arc JD{" "}
                    {independent.samples[0].jd_tdb} –
                    {independent.samples.at(-1)!.jd_tdb} TDB
                    <br />
                    Earth SHA-256 {independent.earth_source.raw.sha256} ·{" "}
                    {independent.earth_source.acquired_at_utc} UTC
                    <br />
                    Moon SHA-256 {independent.moon_source.raw.sha256} ·{" "}
                    {independent.moon_source.acquired_at_utc} UTC
                  </p>
                )}
              </details>
            </>
          ) : (
            <p>Verified Moon ephemeris unavailable.</p>
          )}
          <small>1 LD = 384,400 km (fixed)</small>
        </section>
        <details>
          <summary>Source &amp; reference frame</summary>
          <p>
            {demo ? "Synthetic demo · No JPL data" : "NASA/JPL Horizons"}
            <br />
            Sun (10) · Ecliptic J2000.0
            <br />
            ICRF · Geometric · TDB
          </p>
          <p>
            {d.designation} · SPK {d.spkid ?? "unassigned"}
            <br />
            JD {s.jd_tdb} TDB
          </p>
          <p>
            Coverage · JD TDB
            <br />
            {d.samples[0].jd_tdb} – {d.samples[last].jd_tdb}
          </p>
          {!demo &&
            Object.entries(d.sources).map(([b, v]) => (
              <p key={b}>
                {b} · UTC
                <br />
                {v.acquired_at_utc}
                <br />
                SHA-256 · {v.raw.sha256}
              </p>
            ))}
          <p>
            {d.limitations} Lines connect samples only. 1 scene unit = 1 au. 1
            LD = 384,400 km. Readouts round for display. Published decimal
            strings preserve source precision.
          </p>
        </details>
      </aside>
      <div className="view-tools" hidden={immersive}>
        <button
          className="utility glass"
          aria-label="Reset view"
          title="Reset view"
          disabled={failed}
          onClick={() => requestFocus("reset")}
        >
          <Icon name="reset" />
        </button>
      </div>
      <small className="scale-note">
        {display.moonPath && moon && (
          <span className="ring-caption">
            <span
              className="lunar-key lunar-key-encounter"
              aria-hidden="true"
            />{" "}
            Horizons Moon path
          </span>
        )}
        {display.ldRing && (
          <span className="ring-caption">
            <span className="lunar-key lunar-key-ring" aria-hidden="true" /> 1
            LD · schematic ecliptic ring · 384,400 km
          </span>
        )}
        {origin === "earth" &&
          display.moonPath &&
          display.longArc &&
          independent && (
            <span className="ring-caption">
              <span
                className="lunar-key lunar-key-independent"
                aria-hidden="true"
              />{" "}
              Independent lunar arc · JD {independent.samples[0].jd_tdb}–
              {independent.samples.at(-1)!.jd_tdb} TDB
            </span>
          )}
        {origin === "sun" ? "Sun-centered" : "Earth-centered"} ·{" "}
        {sizeMode === "enhanced"
          ? "Body sizes exaggerated"
          : "Physical body sizes"}{" "}
        · Symbolic asteroid
      </small>
      <footer className="glass" hidden={immersive}>
        <div className="timeline-heading">
          <button
            className="utility"
            aria-label="Timeline"
            aria-expanded={timelineOpen}
            aria-controls="timeline-controls"
            title="Toggle timeline"
            onClick={() => showTimeline(!timelineOpen)}
          >
            <Icon name="timeline" />
          </button>
          <div className="epoch">
            <b>{s.calendar_tdb.replace("A.D. ", "")} TDB</b>
            <small>JD {s.jd_tdb} TDB</small>
          </div>
          <small className="sample-count">
            {i + 1} / {last + 1}
          </small>
        </div>
        <div id="timeline-controls" className="timeline" hidden={!timelineOpen}>
          <div className="transport">
            <button
              aria-label="Previous sample"
              disabled={!i}
              onClick={() => seek(i - 1)}
            >
              <Icon name="prev" />
            </button>
            <button
              className="play"
              disabled={!last}
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => {
                if (i === last) setI(0);
                play(!playing);
              }}
            >
              <Icon name={playing ? "pause" : "play"} />
            </button>
            <button
              aria-label="Next sample"
              disabled={i === last}
              onClick={() => seek(i + 1)}
            >
              <Icon name="next" />
            </button>
            <select
              aria-label="Samples per second"
              value={rate}
              onChange={(e) => speed(Number(e.target.value))}
            >
              {[1, 2, 4, 8, 16].map((x) => (
                <option key={x} value={x}>
                  {x} / s
                </option>
              ))}
            </select>
          </div>
          <div className="rail">
            <input
              aria-label="Sample"
              aria-valuetext={s.calendar_tdb + " TDB"}
              type="range"
              min="0"
              max={last}
              value={i}
              onChange={(e) => seek(Number(e.target.value))}
              style={{ "--progress": pct + "%" } as CSSProperties}
            />
          </div>
        </div>
      </footer>
    </main>
  );
}
function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [mode, setMode] = useState<"overview" | "single">("overview");
  const [active, choose] = useState<Entry>();
  const [loaded, setLoaded] = useState<{ data: Dataset; entry?: Entry }>();
  const [failure, setFailure] = useState<{ message: string; entry?: Entry }>();
  const base = import.meta.env.BASE_URL;
  const hasCatalogue = __FILE__ === "catalogue.json";

  useEffect(() => {
    const controller = new AbortController();
    const update = async () => {
      if (hasCatalogue) {
        const list = catalogue(
          await loadJSON(base + __FILE__, __SHA__, controller.signal),
        );
        if (!controller.signal.aborted) {
          setEntries(list);
          choose(list[0]);
        }
      } else {
        const data = await load(
          base + __FILE__,
          __SHA__,
          __FILE__ === "demo.json",
          controller.signal,
        );
        if (!controller.signal.aborted) setLoaded({ data });
      }
    };
    update().catch((error) => {
      if (!controller.signal.aborted) setFailure({ message: error.message });
    });
    return () => controller.abort();
  }, [base, hasCatalogue]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    loadEntry(base, active, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ data, entry: active });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setFailure({ message: error.message, entry: active });
      });
    return () => controller.abort();
  }, [active, base]);

  const selectEntry = (entry: Entry) => {
    if (entry === active) return;
    setLoaded(undefined);
    setFailure(undefined);
    choose(entry);
  };
  if (hasCatalogue && mode === "overview" && entries.length > 1) {
    return <Overview entries={entries} base={base} openSingle={(entry) => {
      selectEntry(entry);
      setMode("single");
    }} />;
  }
  if (loaded && loaded.entry === active) {
    return (
      <Explorer
        key={active?.sha256 ?? __FILE__}
        d={loaded.data}
        entries={entries}
        active={active}
        choose={selectEntry}
        onOverview={hasCatalogue && entries.length > 1 ? () => setMode("overview") : undefined}
      />
    );
  }
  return (
    <Notice>
      {failure?.entry === active && failure
        ? failure.message
        : "Loading orbital samples…"}
      {failure && entries.length > 0 && (
        <div className="glass catalogue-recovery">
          <CataloguePicker
            entries={entries}
            active={active}
            choose={selectEntry}
          />
        </div>
      )}
    </Notice>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
