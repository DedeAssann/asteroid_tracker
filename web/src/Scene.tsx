import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import { useSurfaceMaps, solarSurfaceTexture } from "./CelestialBody.tsx";
import { Starfield } from "./Starfield.tsx";
import { InspectionFill, type LightingMode } from "./InspectionLighting.tsx";
import { bindCanvasNavigation, MOUSE_GESTURES, TOUCH_GESTURES, activateBody } from "./cameraNavigation.ts";
import * as T from "three";
import {
  position,
  type Body,
  type Dataset,
  type ViewOrigin,
  type SceneDisplay,
} from "./data";

import { AU_KM, LD_KM, ldRing, moonPosition } from "./lunar";

import {
  BODY_RADIUS_KM,
  bodySizing,
  pickBody,
  type ScreenTarget,
  type SizeMode,
} from "./bodySizing";

export type Focus = { body: Body | "reset" | "near-earth" };
type Props = {
  data: Dataset;
  index: number;
  selected: Body;
  select: (b: Body) => void;
  focus: Focus;
  lost: () => void;
  origin: ViewOrigin;
  display: SceneDisplay;
  sizeMode: SizeMode;
  lightingMode: LightingMode;
  focusBody: (body: Body) => void;
};
const colors = {
  earth: "#49dfff",
  asteroid: "#c690ff",
  sun: "#ffcf82",
  moon: "#c6d9ee",
};
const ringPoints = ldRing();
const initialCamera = {
  fov: 44,
  near: 1e-6,
  far: 1000,
  position: [0, 2.6, 5] as [number, number, number],
};
const sceneBodies = (data: Dataset): Body[] =>
  data.lunar
    ? ["sun", "earth", "asteroid", "moon"]
    : ["sun", "earth", "asteroid"];

function LunarTrail({
  data,
  origin,
  showLonger,
}: {
  data: Dataset;
  origin: ViewOrigin;
  showLonger: boolean;
}) {
  const tracks = useMemo(
    () => ({
      encounter:
        data.lunar?.samples.map((sample) => moonPosition(sample, origin)) ?? [],
      independent:
        origin === "earth" && showLonger
          ? (data.lunar?.independent_arc?.samples.map((sample) =>
              moonPosition(sample, "earth"),
            ) ?? [])
          : [],
    }),
    [data, origin, showLonger],
  );
  return (
    <>
      {tracks.independent.length > 1 && (
        <Line
          points={tracks.independent}
          color="#c690ff"
          lineWidth={1.5}
          dashed
          dashSize={(0.12 * LD_KM) / AU_KM}
          gapSize={(0.075 * LD_KM) / AU_KM}
          transparent
          opacity={0.57}
          depthWrite={false}
        />
      )}
      {tracks.encounter.length > 1 && (
        <Line
          points={tracks.encounter}
          color={colors.moon}
          lineWidth={1.5}
          transparent
          opacity={0.78}
          depthWrite={false}
        />
      )}
    </>
  );
}
function glow() {
  const c = document.createElement("canvas");
  c.height = c.width = 256;
  const ctx = c.getContext("2d")!,
    g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [x, a] of [
    [0, 1],
    [0.12, 0.8],
    [0.2, 0.35],
    [0.38, 0.12],
    [0.7, 0.03],
    [1, 0],
  ])
    g.addColorStop(x, "rgba(255,255,255," + a + ")");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new T.CanvasTexture(c);
}

function Trail({
  data,
  index,
  body,
  viewOrigin,
  elapsed,
}: {
  data: Dataset;
  index: number;
  body: "earth" | "asteroid";
  viewOrigin: ViewOrigin;
  elapsed: boolean;
}) {
  // Offset vertices around the first sample before GPU Float32 upload.
  const origin = useMemo(
    () => new T.Vector3(...position(data.samples[0], body, viewOrigin)),
    [data, body, viewOrigin],
  );
  const pts = useMemo(
    () =>
      data.samples.map((s) =>
        new T.Vector3(...position(s, body, viewOrigin)).sub(origin),
      ),
    [data, body, origin, viewOrigin],
  );
  if (pts.length < 2) return null;
  return (
    <group position={origin}>
      {[14, 6, 1.25].map((w, i) => (
        <Line
          key={w}
          points={pts}
          color={colors[body]}
          lineWidth={w}
          transparent
          opacity={[0.035, 0.09, 0.63][i]}
          depthWrite={false}
          blending={T.AdditiveBlending}
        />
      ))}
      {elapsed && index > 0 && (
        <Line
          points={pts.slice(0, index + 1)}
          color={colors[body]}
          lineWidth={2}
          transparent
          opacity={0.88}
        />
      )}
    </group>
  );
}

function World({
  data,
  index,
  select,
  focus,
  lost,
  labels,
  origin,
  display,
  sizeMode,
  lightingMode,
  focusBody,
}: Props & {
  labels: React.RefObject<Partial<Record<Body, HTMLDivElement | null>>>;
}) {
  const { camera, gl, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const texture = useMemo(glow, []);
  const earthMaps = useSurfaceMaps("earth");
  const moonMaps = useSurfaceMaps("moon");
  const sunMaps = useSurfaceMaps("sun");
  const sunTexture = useMemo(solarSurfaceTexture, []);
  const sunlightTarget = useMemo(() => new T.Object3D(), []);
  useEffect(() => () => { texture.dispose(); sunTexture?.dispose(); }, [texture, sunTexture]);
  const meshes = useRef<Partial<Record<Body, T.Mesh | null>>>({});
  const halos = useRef<Partial<Record<Body, T.Sprite | null>>>({});
  const targets = useRef<ScreenTarget[]>([]);
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const press = useRef<
    { x: number; y: number; body: Body | undefined } | undefined
  >(undefined);
  const selection = useRef(select);
  selection.current = select;
  const focused = useRef(focusBody);
  focused.current = focusBody;
  useEffect(() => bindCanvasNavigation(gl.domElement), [gl]);
  const radius = useMemo(
    () =>
      Math.max(
        0.01,
        ...data.samples.flatMap((s) => [
          Math.hypot(...position(s, "earth")),
          Math.hypot(...position(s, "asteroid")),
        ]),
      ),
    [data],
  );
  const sample = data.samples[index];
  const point = (b: Body) =>
    new T.Vector3(
      ...(b === "moon"
        ? moonPosition(data.lunar!.samples[index], origin)
        : position(sample, b, origin)),
    );
  const separation = point("earth").distanceTo(point("asteroid"));
  useLayoutEffect(() => {
    const el = gl.domElement;
    el.addEventListener("webglcontextlost", lost);
    return () => el.removeEventListener("webglcontextlost", lost);
  }, [gl, lost]);
  useEffect(() => {
    const canvas = gl.domElement;
    const local = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const clear = () => {
      pointer.current = undefined;
      press.current = undefined;
      invalidate();
    };
    const move = (event: PointerEvent) => {
      pointer.current =
        event.pointerType === "touch" || event.buttons
          ? undefined
          : local(event);
      invalidate();
    };
    const down = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) {
        clear();
        return;
      }
      const p = local(event);
      press.current = { ...p, body: pickBody(targets.current, p.x, p.y) };
      move(event);
    };
    const up = (event: PointerEvent) => {
      const p = local(event);
      const start = press.current;
      const body = pickBody(targets.current, p.x, p.y);
      if (
        event.isPrimary &&
        start &&
        body &&
        body === start.body &&
        Math.hypot(p.x - start.x, p.y - start.y) < 6
      ) {
        const action = activateBody(canvas, body, event);
        if (action === "focus") focused.current(body);
        else if (action === "select") selection.current(body);
      }
      press.current = undefined;
      move(event);
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointerleave", clear);
    canvas.addEventListener("pointercancel", clear);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointerleave", clear);
      canvas.removeEventListener("pointercancel", clear);
      canvas.style.cursor = "";
    };
  }, [gl, invalidate]);
  // Explicit focus requests only. Scrubbing or selecting never writes camera state.
  useLayoutEffect(() => {
    const controls = control.current!;
    const reset = focus.body === "reset";
    const nearEarth =
      focus.body === "near-earth" || (reset && origin === "earth");
    const center = point(
      nearEarth || focus.body === "near-earth"
        ? "earth"
        : focus.body === "reset"
          ? origin
          : focus.body,
    );
    const direction = reset
      ? new T.Vector3(0, nearEarth ? 0.72 : 0.52, 1)
      : camera.position.clone().sub(controls.target);
    const aspect = gl.domElement.clientWidth / gl.domElement.clientHeight;
    const lunarScale = data.lunar
      ? Number(data.lunar.samples[index].earth_moon_km) / AU_KM
      : 0;
    const comparisonScale = Math.max(LD_KM / AU_KM, lunarScale, separation);
    const focusedRadius =
      focus.body === "earth" || focus.body === "moon"
        ? BODY_RADIUS_KM[focus.body] / AU_KM
        : 0;
    const range = nearEarth
      ? comparisonScale * Math.max(3.2, 3.2 / aspect)
      : focusedRadius
        ? T.MathUtils.clamp(
            direction.length(),
            20 * focusedRadius,
            120 * focusedRadius,
          )
        : reset
          ? radius * Math.max(2.81, 3.55 / aspect)
          : focus.body === "sun"
            ? radius * 1.6
            : Math.max(0.00002, Math.min(radius * 1.9, separation * 4));
    controls.target.copy(center);
    camera.position.copy(center).add(direction.setLength(range));
    camera.lookAt(center);
    controls.update();
    invalidate();
  }, [focus]);
  useFrame(({ size }) => {
    camera.updateMatrixWorld();
    const visible: ScreenTarget[] = [];
    for (const body of sceneBodies(data)) {
      const center = point(body);
      const depth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const projected = center.project(camera);
      const anchor = labels.current[body];
      const onScreen =
        depth > 0 &&
        Math.abs(projected.z) <= 1 &&
        Math.abs(projected.x) <= 1 &&
        Math.abs(projected.y) <= 1;
      const x = ((1 + projected.x) * size.width) / 2;
      const y = ((1 - projected.y) * size.height) / 2;
      const auPerPixel =
        (Math.max(depth, 1e-6) * 2) /
        (size.height * camera.projectionMatrix.elements[5]);
      const sizing = bodySizing(body, sizeMode, auPerPixel);
      meshes.current[body]?.scale.setScalar(sizing.visual);
      halos.current[body]?.scale.setScalar(sizing.glow * 2);
      if (anchor) {
        anchor.style.left = (projected.x + 1) * 50 + "%";
        anchor.style.top = (1 - projected.y) * 50 + "%";
        anchor.dataset.onScreen = String(onScreen);
      }
      if (onScreen && display.markers)
        visible.push({ body, x, y, depth, radius: sizing.pointer });
    }
    targets.current = visible;
    const hover =
      pointer.current &&
      pickBody(visible, pointer.current.x, pointer.current.y);
    gl.domElement.style.cursor = hover ? "pointer" : "";
    for (const body of sceneBodies(data)) {
      const anchor = labels.current[body];
      if (anchor)
        anchor.hidden =
          !display.labels ||
          !display.markers ||
          anchor.dataset.onScreen !== "true" ||
          (body !== "asteroid" && hover !== body);
    }
  });
  return (
    <>
      <OrbitControls
        ref={control}
        makeDefault
        enableDamping
        mouseButtons={MOUSE_GESTURES}
        touches={TOUCH_GESTURES}
        enablePan enableRotate enableZoom
        dampingFactor={0.12}
        onChange={() => {
          const target = control.current?.target;
          if (target) {
            gl.domElement.dataset.cameraPosition = camera.position.toArray().join(",");
            gl.domElement.dataset.cameraTarget = target.toArray().join(",");
          }
        }}
        minDistance={focus.body === "sun" ? BODY_RADIUS_KM.sun / AU_KM * 1.2
          : focus.body === "earth" ? BODY_RADIUS_KM.earth / AU_KM * 1.2
          : focus.body === "moon" ? BODY_RADIUS_KM.moon / AU_KM * 1.2 : 0.00001}
        maxDistance={radius * 15}
      />
      <Starfield />
      {display.guides && <axesHelper args={[0.4 * radius]} />}
      <primitive object={sunlightTarget} position={point("earth")} />
      <directionalLight position={point("sun")} target={sunlightTarget} intensity={2.3} />
      <ambientLight intensity={0.055} />
      <InspectionFill mode={lightingMode} sizeMode={sizeMode} target={
        focus.body === "earth" || (focus.body === "moon" && data.lunar)
          ? { body: focus.body as "earth" | "moon", point: point(focus.body) .toArray() as [number, number, number] }
          : undefined
      } />
      {display.trajectories && (
        <>
          {origin === "sun" && (
            <Trail
              data={data}
              body="earth"
              index={index}
              viewOrigin={origin}
              elapsed={display.elapsed}
            />
          )}
          <Trail
            data={data}
            body="asteroid"
            index={index}
            viewOrigin={origin}
            elapsed={display.elapsed}
          />
        </>
      )}
      {display.moonPath && data.lunar && (
        <LunarTrail data={data} origin={origin} showLonger={display.longArc} />
      )}
      {display.ldRing && (
        <group position={point("earth")}>
          <Line
            points={ringPoints}
            color="#86d4e4"
            lineWidth={1}
            dashed
            dashSize={(0.035 * LD_KM) / AU_KM}
            gapSize={(0.045 * LD_KM) / AU_KM}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </group>
      )}
      {display.markers &&
        sceneBodies(data).map((body) => {
          const sun = body === "sun";
          const rock = body === "asteroid";

          return (
            <group key={body} position={point(body)}>
              {sun && <sprite
                ref={(node) => {
                  halos.current[body] = node;
                }}
                raycast={() => null}
              >
                <spriteMaterial
                  map={texture}
                  color="#ffbe67"
                  transparent opacity={0.14}
                  blending={T.AdditiveBlending}
                  depthWrite={false}
                />
              </sprite>}
              {rock ? (
                <mesh
                  ref={(node) => {
                    meshes.current[body] = node;
                  }}
                  rotation={[0.4, 0.4, 0.6]}
                >
                  <icosahedronGeometry args={[1, 1]} />
                  <meshStandardMaterial
                    flatShading
                    color="#b6a4cc"
                    emissive="#362549"
                  />
                </mesh>
              ) : (
                <mesh
                  ref={(node) => {
                    meshes.current[body] = node;
                  }}
                >
                  <sphereGeometry args={[1, 56, 40]} />
                  {sun ? (
                    <meshBasicMaterial
                      key={sunMaps.color ? "sun-atlas" : "sun-procedural"}
                      map={sunMaps.color ?? sunTexture ?? null}
                      color={sunMaps.color ? "#ffffff" : "#ffe4a8"}
                      toneMapped={false}
                    />
                  ) : (
                    <meshStandardMaterial
                      key={body === "earth"
                        ? `earth-${earthMaps.color ? "map" : "fallback"}-${earthMaps.normal ? "normal" : "flat"}`
                        : `moon-${moonMaps.color ? "map" : "fallback"}`}
                      map={body === "earth" ? earthMaps.color ?? null : moonMaps.color ?? null}
                      normalMap={body === "earth" ? earthMaps.normal ?? null : null}
                      normalScale={body === "earth" ? new T.Vector2(0.13, 0.13) : undefined}
                      color={body === "earth"
                        ? earthMaps.color ? "#ffffff" : "#24659a"
                        : moonMaps.color ? "#ffffff" : "#949494"}
                      emissive="#000000" emissiveIntensity={0}
                      metalness={0} roughness={body === "earth" ? 0.93 : 1}
                    />
                  )}
                </mesh>
              )}
            </group>
          );
        })}
    </>
  );
}

export default function Scene(props: Props) {
  const labels = useRef<Partial<Record<Body, HTMLDivElement | null>>>({});
  return (
    <>
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: true, logarithmicDepthBuffer: true }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = T.SRGBColorSpace;
          gl.toneMapping = T.ACESFilmicToneMapping;
          gl.toneMappingExposure = 0.9;
        }}
        camera={initialCamera}
        fallback={<p>3D rendering unavailable</p>}
      >
        <World {...props} labels={labels} />
      </Canvas>
      {sceneBodies(props.data).map((body) => (
        <div
          key={body}
          ref={(el) => {
            labels.current[body] = el;
          }}
          className="anchor"
          data-body={body}
          aria-hidden="true"
          hidden
        >
          <div
            className={
              "tag " + body + (props.selected === body ? " active" : "")
            }
            style={{ color: colors[body] }}
          >
            {body === "sun"
              ? "Sun"
              : body === "earth"
                ? "Earth"
                : body === "moon"
                  ? "Moon"
                  : props.data.designation + " · symbolic"}
          </div>
        </div>
      ))}
    </>
  );
}
