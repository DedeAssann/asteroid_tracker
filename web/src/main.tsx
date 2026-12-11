import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { load, step, type Body, type Dataset } from "./data";
import type { Focus } from "./Scene";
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
const bodies = ["sun", "earth", "asteroid"] as const;

function Explorer({ d }: { d: Dataset }) {
  const last = d.samples.length - 1,
    demo = d.kind === "synthetic";
  const [i, setI] = useState(Math.floor(last / 2)),
    [playing, play] = useState(false),
    [rate, speed] = useState(4);
  const [selected, select] = useState<Body>("asteroid"),
    [panel, show] = useState(innerWidth > 820);
  const [focus, setFocus] = useState<Focus>({ body: "reset" }),
    [failed, fail] = useState(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      return !gl;
    });
  const names = { sun: "Sun", earth: "Earth", asteroid: d.designation };
  const s = d.samples[i];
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
  const pct = last ? (100 * i) / last : 0;
  const target = selected === "sun" ? ["0", "0", "0"] : s[selected];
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
          width="40"
          height="40"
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
          <small>ASTEROID TRACKER / 0.4.3</small>
        </div>
        <span className="badge">
          {demo ? "Synthetic demo" : "JPL Horizons"}
        </span>
        <button
          aria-pressed={panel}
          onClick={() => show(!panel)}
          title="Toggle data panel"
        >
          <Icon name="info" />
          <span>Inspector</span>
        </button>
      </header>
      <nav className="glass">
        <h3>
          <Icon name="layers" /> Scene objects
        </h3>
        {bodies.map((b) => (
          <button
            key={b}
            className={b}
            onClick={() => select(b)}
            aria-pressed={selected === b}
          >
            <i />
            {names[b]}
          </button>
        ))}
        <button
          disabled={failed}
          className="focus"
          onClick={() => setFocus({ body: selected })}
        >
          <Icon name="focus" />
          Focus<span> selected</span>
        </button>
      </nav>
      {panel && (
        <aside className="glass">
          <h3>
            Object data{" "}
            <button aria-label="Close inspector" onClick={() => show(false)}>
              ×
            </button>
          </h3>
          <h2 className={selected}>
            <i />
            {names[selected]}
          </h2>
          <small>
            {selected === "asteroid"
              ? "Asteroid · SPK " + (d.spkid ?? "unassigned")
              : selected === "earth"
                ? "Earth geocenter · 399"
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
            <label>Distance</label>
            <strong title={s.distance_km}>
              {format(s.distance_km)} <em>km</em>
            </strong>
            <small>{format(s.distance_ld, 5)} LD</small>
            <label>Relative speed</label>
            <strong title={s.relative_speed_km_s}>
              {format(s.relative_speed_km_s, 4)} <em>km/s</em>
            </strong>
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
              LD = 384,400 km.
            </p>
          </details>
        </aside>
      )}
      <footer>
        <div className="guide">
          <button disabled={failed} onClick={() => setFocus({ body: "reset" })}>
            <Icon name="reset" />
            Reset view
          </button>
          <span>Drag to rotate　·　Scroll to zoom　·　Right-drag to pan</span>
          <small>Markers not to scale</small>
        </div>
        <div className="timeline glass">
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
            <div>
              <b>{s.calendar_tdb.replace("A.D. ", "")} TDB</b>
              <small>
                Sample {i + 1} / {last + 1}
              </small>
            </div>
            <input
              aria-label="Sample"
              type="range"
              min="0"
              max={last}
              value={i}
              onChange={(e) => seek(Number(e.target.value))}
              style={{
                background:
                  "linear-gradient(90deg, var(--cyan) " +
                  pct +
                  "%, #304056 " +
                  pct +
                  "%)",
              }}
            />
            <div>
              <small>JD {s.jd_tdb} TDB</small>
              <small>Stops at end</small>
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
}
function App() {
  const [d, set] = useState<Dataset>(),
    [error, err] = useState("");
  useEffect(() => {
    load(import.meta.env.BASE_URL + __FILE__, __SHA__, __FILE__ === "demo.json")
      .then(set)
      .catch((e) =>
        err(e instanceof SyntaxError ? "Malformed dataset" : String(e.message)),
      );
  }, []);
  return d ? (
    <Explorer d={d} />
  ) : (
    <Notice>{error || "Loading orbital samples…"}</Notice>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
