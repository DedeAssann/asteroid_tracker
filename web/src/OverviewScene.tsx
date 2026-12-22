/** Verified scientific orbital display with explicitly schematic visual aids.
 * Every asteroid marker is located only at its source Horizons sample position.
 * Reference rings are distance guides, not implied physical orbital solutions.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import { CelestialBody } from "./CelestialBody.tsx";
import { BODY_GEOMETRIC_RADIUS_AU } from "./celestialScale.ts";
import type { SizeMode } from "./bodySizing.ts";
import { Starfield } from "./Starfield.tsx";
import type { LightingMode } from "./InspectionLighting.tsx";
import { bindCanvasNavigation, MOUSE_GESTURES, TOUCH_GESTURES, activateBody } from "./cameraNavigation.ts";
import * as THREE from "three";
import { position, type ViewOrigin } from "./data.ts";
import { AU_KM, LD_KM, moonPosition } from "./lunar.ts";
import { earthTrackFromMoon, lunarRelativeGuide, lunarTransportGuide } from "./lunarContextGuide.ts";
import type { VerifiedMoon } from "./overviewMoon.ts";
import type { EpochGroup, EpochObject } from "./epochResolver.ts";
import { encounterFrame, type FrameMode } from "./overviewFraming.ts";

type View = { position: THREE.Vector3; target: THREE.Vector3 };
type Flight = { from: View; to: View; elapsed: number; duration: number };
export type CameraAction = { target?: string; serial: number };
export type HoverInfo = { kind: "asteroid" | "body"; id: string; x: number; y: number };
export type OverviewSceneProps = {
  epoch: EpochGroup;
  selected?: string;
  isolated: boolean;
  onSelect: (spkid: string) => void;
  onSelectMoon: () => void;
  onFocusBody: (id: string) => void;
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
  showGuides: boolean;
  showTrails: boolean;
  moon?: VerifiedMoon;
  showMoon: boolean;
  showMoonPath: boolean;
  showLunarContext: boolean;
  stage: "home" | "detail";
  sizeMode: SizeMode;
  lightingMode: LightingMode;
  focusedBody?: string;
  onHover: (hover?: HoverInfo) => void;
};

function colorFor(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL(0.47 + (hash % 260) / 1000, 0.75, 0.72);
}

function bodyPosition(item: EpochObject, mode: FrameMode) {
  const origin: ViewOrigin = mode === "near-earth" ? "earth" : "sun";
  return position(item.sample, "asteroid", origin);
}

function CameraControl({ epoch, focus, restore, mode, stage, moon, lunarGuideRadius }: {
  epoch: EpochGroup;
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
  stage: "home" | "detail";
  moon?: VerifiedMoon;
  lunarGuideRadius?: number;
}) {
  const { camera, gl, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const original = useRef<View | null>(null);
  const baseline = useRef<View | null>(null);
  const flight = useRef<Flight | null>(null);
  const firstMode = useRef(true);
  const firstRestore = useRef(true);
  useEffect(() => bindCanvasNavigation(gl.domElement), [gl]);
  const currentView = (): View => ({
    position: camera.position.clone(),
    target: control.current!.target.clone(),
  });
  const fly = (to: View, duration = 0.85) => {
    const controls = control.current;
    if (!controls) return;
    if (firstMode.current) {
      camera.position.copy(to.position);
      controls.target.copy(to.target);
      controls.update();
      invalidate();
      return;
    }
    flight.current = { from: currentView(), to, elapsed: 0, duration };
    invalidate();
  };

  useLayoutEffect(() => {
    const controls = control.current;
    if (!controls) return;
    original.current = null;
    const earth = mode === "near-earth"
      ? [0, 0, 0] as [number, number, number]
      : position(epoch.objects[0].sample, "earth");
    const frame = encounterFrame(epoch.objects.map(o => bodyPosition(o, mode)),
      earth, mode === "heliocentric" ? [0, 0, 0] : undefined);
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.1) direction.set(0, 0.55, 1).normalize();
    const aspect = Math.max(gl.domElement.clientWidth / Math.max(gl.domElement.clientHeight, 1), 0.2);
    const vfov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180;
    const halfAngle = Math.min(vfov / 2, Math.atan(Math.tan(vfov / 2) * aspect));
    const distance = Math.max(frame.radius / Math.sin(halfAngle) * 1.48, 0.000035);
    const target = new THREE.Vector3(...frame.center);
    const destination = target.clone().addScaledVector(direction, distance);
    baseline.current = { position: destination.clone(), target: target.clone() };
    const initial = firstMode.current;
    firstMode.current = false;
    if (initial) {
      camera.position.copy(destination);
      controls.target.copy(target);
      controls.update();
    } else {
      fly({ position: destination, target });
    }
    invalidate();
  }, [mode, stage]);

  useLayoutEffect(() => {
    const controls = control.current;
    if (!controls || !focus.serial || !focus.target) return;
    const match = epoch.objects.find(o => o.orbit.entry.spkid === focus.target);
    const body = focus.target === "399" || focus.target === "10";
    if (!match && !(focus.target === "301" && moon) && !body) return;
    if (!original.current) original.current = currentView();
    const origin = mode === "near-earth" ? "earth" : "sun";
    const target = match ? new THREE.Vector3(...bodyPosition(match, mode))
      : focus.target === "301" && moon ? new THREE.Vector3(...moonPosition(moon.sample, origin))
      : focus.target === "399" ? new THREE.Vector3(...position(epoch.objects[0].sample, "earth", origin))
      : new THREE.Vector3(...position(epoch.objects[0].sample, "sun", origin));
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.1) direction.set(0, 0.55, 1).normalize();
    const frame = encounterFrame(epoch.objects.map(o => bodyPosition(o, mode)),
      mode === "near-earth" ? [0, 0, 0] : position(epoch.objects[0].sample, "earth"));
    const aspect = Math.max(gl.domElement.clientWidth / Math.max(gl.domElement.clientHeight, 1), 0.2);
    const vfov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180;
    const halfAngle = Math.min(vfov / 2, Math.atan(Math.tan(vfov / 2) * aspect));
    const earthFocusDistance = lunarGuideRadius
      ? Math.max(BODY_GEOMETRIC_RADIUS_AU.earth * 14, lunarGuideRadius / Math.sin(halfAngle) * 1.18)
      : (mode === "heliocentric" && moon ? 0.009 : BODY_GEOMETRIC_RADIUS_AU.earth * 14);
    const distance = focus.target === "301" ? BODY_GEOMETRIC_RADIUS_AU.moon * 14
      : focus.target === "399" ? earthFocusDistance
      : focus.target === "10" ? BODY_GEOMETRIC_RADIUS_AU.sun * 4
      : Math.min(camera.position.distanceTo(controls.target) * 0.55,
        Math.max(frame.radius * 0.42, 0.000045));
    fly({ position: target.clone().addScaledVector(direction, distance), target });
  }, [focus.serial]);

  useLayoutEffect(() => {
    if (firstRestore.current) { firstRestore.current = false; return; }
    const destination = original.current ?? baseline.current;
    if (!destination) return;
    fly({ position: destination.position.clone(), target: destination.target.clone() });
    original.current = null;
  }, [restore]);

  useFrame((_state, dt) => {
    const controls = control.current;
    const animation = flight.current;
    if (!controls || !animation) return;
    animation.elapsed = Math.min(animation.elapsed + dt, animation.duration);
    const t = animation.elapsed / animation.duration;
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    camera.position.copy(animation.from.position).lerp(animation.to.position, eased);
    controls.target.copy(animation.from.target).lerp(animation.to.target, eased);
    controls.update();
    invalidate();
    if (t >= 1) flight.current = null;
  });
  return <OrbitControls ref={control} makeDefault enableDamping dampingFactor={0.10}
    mouseButtons={MOUSE_GESTURES} touches={TOUCH_GESTURES}
    enablePan enableRotate enableZoom
    onStart={() => { flight.current = null; }}
    onChange={() => {
      const target = control.current?.target;
      if (target) {
        gl.domElement.dataset.cameraPosition = camera.position.toArray().join(",");
        gl.domElement.dataset.cameraTarget = target.toArray().join(",");
      }
    }}
    minDistance={focus.target === "10" ? BODY_GEOMETRIC_RADIUS_AU.sun * 1.2
      : focus.target === "399" ? BODY_GEOMETRIC_RADIUS_AU.earth * 1.2
      : focus.target === "301" ? BODY_GEOMETRIC_RADIUS_AU.moon * 1.2
      : 0.0000005} maxDistance={80} />;
}

function screenRadius(world: THREE.Vector3, camera: THREE.Camera, height: number, pixels: number) {
  const depth = Math.max(1e-8, -world.clone().applyMatrix4(camera.matrixWorldInverse).z);
  const perspective = camera as THREE.PerspectiveCamera;
  const perPixel = 2 * depth * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) /
    Math.max(height, 1);
  return perPixel * pixels;
}

function ReferenceRing({ radius, opacity = 0.19 }: {
  radius: number; opacity?: number;
}) {
  const points = useMemo(() => Array.from({ length: 193 }, (_, i) => {
    const angle = 2 * Math.PI * i / 192;
    return [radius * Math.cos(angle), 0, radius * Math.sin(angle)] as [number, number, number];
  }), [radius]);
  return <group>
    <Line points={points} color="#83aacd" transparent opacity={opacity}
      depthWrite={false} lineWidth={1} dashed dashSize={radius / 13} gapSize={radius / 19}
      raycast={() => null}/>
  </group>;
}

function Asteroid({ item, selected, onSelect, onFocusBody, onHover, mode }: {
  item: EpochObject; selected?: string; onSelect: (spkid: string) => void;
  onFocusBody: (spkid: string) => void;
  onHover: (hover?: HoverInfo) => void; mode: FrameMode;
}) {
  const [hover, setHover] = useState(false);
  const mesh = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const { camera, size, gl } = useThree();
  const id = item.orbit.entry.spkid;
  const active = selected === id;
  const color = useMemo(() => colorFor(id), [id]);
  const point = bodyPosition(item, mode);
  useEffect(() => () => { gl.domElement.style.cursor = ""; onHover(undefined); }, [gl]);
  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    const radius = screenRadius(node.getWorldPosition(new THREE.Vector3()), camera, size.height,
      hover ? 12 : active ? 8 : 6);
    node.scale.setScalar(radius);
    ring.current?.scale.setScalar(radius * 1.65);
  });
  return (
    <group position={point}>
      <mesh ref={mesh}
        onPointerOver={event => {
          event.stopPropagation(); setHover(true);
          onHover({ kind: "asteroid", id, x: event.nativeEvent.clientX, y: event.nativeEvent.clientY });
          gl.domElement.style.cursor = "pointer";
        }}
        onPointerOut={event => {
          event.stopPropagation(); setHover(false); onHover(undefined);
          gl.domElement.style.cursor = "";
        }}
        onClick={event => {
          event.stopPropagation();
          const action = activateBody(gl.domElement, id, event.nativeEvent);
          if (action === "focus") onFocusBody(id);
          else if (action === "select") onSelect(id);
        }}>
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial color={color} emissive={color}
          emissiveIntensity={hover ? 1.15 : 0.48} flatShading />
      </mesh>
      {active && <mesh ref={ring} raycast={() => null}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial color={color} transparent opacity={0.19} depthWrite={false} />
      </mesh>}
    </group>
  );
}

function World(props: OverviewSceneProps) {
  const { epoch, selected, isolated, onSelect, mode, showGuides, showTrails,
    onHover, moon, showMoon, showMoonPath, showLunarContext, sizeMode, stage, focusedBody, lightingMode } = props;
  const [hovered, setHovered] = useState<string>();
  const objects = epoch.objects;
  const origin: ViewOrigin = mode === "near-earth" ? "earth" : "sun";
  const earth = position(objects[0].sample, "earth", origin);
  // A directional light needs a distinct Earth target in heliocentric mode;
  // pointing Sun at the origin would give a zero-length lighting direction.
  const solarTarget = useMemo(() => new THREE.Object3D(), []);
  const lunarTrack = moon?.contextTrack ?? [];
  const localLunarContext = !!focusedBody && focusedBody !== "10";
  const lunarMagnification = localLunarContext ? 1 : undefined;
  const earthTrack = objects[0].orbit.data.samples.map(sample => position(sample, "earth", "sun"));
  const longEarthTrack = earthTrackFromMoon(lunarTrack);
  const localPoints = (points: [number, number, number][]) =>
    points.map(([x, y, z]) => [x - earth[0], y - earth[1], z - earth[2]] as [number, number, number]);
  const transport = mode === "near-earth" && focusedBody === "399" &&
    showMoon && showLunarContext && lunarTrack.length > 1
    ? lunarTransportGuide(lunarTrack, position(objects[0].sample, "earth", "sun")) : undefined;
  const inspectEarth = lightingMode === "inspection" && (focusedBody === "399" ||
    mode === "near-earth");
  return <>
    <CameraControl epoch={epoch} focus={props.focus}
      restore={props.restore} mode={mode} stage={stage} moon={moon} lunarGuideRadius={transport?.radius} />
    <color attach="background" args={["#010207"]} />
    <Starfield />
    <ambientLight intensity={0.055} />
    {/* Inspection mode changes only the focused surface shader, not other bodies. */}
    <primitive object={solarTarget} position={earth} />
    <directionalLight position={position(objects[0].sample, "sun", origin)}
      target={solarTarget} intensity={2.3} />
    {mode === "heliocentric" && <CelestialBody body="sun" position={[0, 0, 0]}
      mode={sizeMode} onHover={onHover} onFocus={() => props.onFocusBody("10")} />}
    <CelestialBody body="earth" position={earth} mode={sizeMode} onHover={onHover}
      inspection={inspectEarth}
      onFocus={() => props.onFocusBody("399")} />
    {showMoon && moon && <CelestialBody body="moon"
      position={moonPosition(moon.sample, origin)} mode={sizeMode} onHover={onHover}
      inspection={lightingMode === "inspection" && (mode === "near-earth" || focusedBody === "301")}
      onSelect={props.onSelectMoon} onFocus={() => props.onFocusBody("301")} />}
    {showMoon && showMoonPath && lunarTrack.length > 1 && <group position={earth}>
      <Line points={mode === "near-earth"
        ? lunarTrack.map(sample => moonPosition(sample, "earth"))
        : localPoints(lunarTrack.map(sample => moonPosition(sample, "sun")))}
        color="#c6d9ee" lineWidth={1.5} transparent
        opacity={mode === "near-earth" ? 0.8 : 0.28}
        depthWrite={false} raycast={() => null}/>
    </group>}
    {showMoon && showMoonPath && moon && moon.track !== lunarTrack && moon.track.length > 1 &&
      <group position={earth}><Line points={mode === "near-earth"
        ? moon.track.map(sample => moonPosition(sample, "earth"))
        : localPoints(moon.track.map(sample => moonPosition(sample, "sun")))}
        color="#c6d9ee" lineWidth={1.5} transparent opacity={0.65}
        depthWrite={false} raycast={() => null}/></group>}
    {showTrails && mode === "heliocentric" && <group position={earth}>
      {longEarthTrack.length > 1 && <Line points={localPoints(longEarthTrack)}
        color="#6ebee4" lineWidth={1.8} transparent opacity={0.65}
        depthWrite={false} raycast={() => null}/>}
      {earthTrack.length > 1 && <Line points={localPoints(earthTrack)}
        color="#6ebee4" lineWidth={2.2} transparent opacity={0.92}
        depthWrite={false} raycast={() => null}/>}
    </group>}
    {showMoon && showLunarContext && mode === "heliocentric" && moon &&
      lunarTrack.length > 1 && <group position={earth}>
        <Line points={lunarRelativeGuide(lunarTrack, [0, 0, 0], lunarMagnification)}
          color="#a6e2fc" lineWidth={2} transparent opacity={0.88}
          depthWrite={false} raycast={() => null}/>
        {/* Magnified guide marker is a visual aid only; the true Moon is unchanged. */}
        {!localLunarContext && <mesh position={lunarRelativeGuide([moon.sample], [0, 0, 0])[0]} raycast={() => null}>
          <sphereGeometry args={[0.0045, 12, 12]}/>
          <meshBasicMaterial color="#b4e9ff"/>
        </mesh>}
      </group>}
    {transport && <>
      {/* View-only paired tracks: Earth drift compressed, Moon relative motion ×1. */}
      <Line points={transport.earth} color="#6ebee4" lineWidth={1.6} transparent opacity={0.65}
        depthWrite={false} raycast={() => null}/>
      <Line points={transport.moon} color="#e2bbff" lineWidth={2.2} transparent opacity={0.95}
        depthWrite={false} raycast={() => null}/>
    </>}
    {showGuides && (mode === "near-earth"
      ? <group position={earth}>
          <ReferenceRing radius={LD_KM / AU_KM} opacity={0.29}/>
          <ReferenceRing radius={3 * LD_KM / AU_KM} opacity={0.22}/>
          <ReferenceRing radius={5 * LD_KM / AU_KM} opacity={0.16}/>
        </group>
      : <ReferenceRing radius={1} opacity={0.20}/>)}
    {objects.map(item => {
      const id = item.orbit.entry.spkid;
      if (isolated && id !== selected) return null;
      const isBright = selected === id || hovered === id;
      const points = item.orbit.data.samples.map(s => position(s, "asteroid", origin));
      return <group key={id}>
        {showTrails && points.length > 1 && <Line points={points} color={colorFor(id)}
          lineWidth={isBright ? 2.2 : 1.15} transparent opacity={isBright ? 0.9 : 0.37}
          depthWrite={false} raycast={() => null}/>}
        <Asteroid item={item} selected={selected} mode={mode}
          onHover={hover => { setHovered(hover?.id); onHover(hover); }} onSelect={onSelect}
          onFocusBody={props.onFocusBody} />
      </group>;
    })}
  </>;
}

export default function OverviewScene(props: OverviewSceneProps) {
  return <Canvas onPointerMissed={() => props.onHover(undefined)} camera={{ position: [0, 1.5, 3.8], fov: 47, near: 0.00000001, far: 300 }}
    dpr={[1, 2]} gl={{ antialias: true, logarithmicDepthBuffer: true }}
    onCreated={({ gl }) => {
      gl.outputColorSpace = THREE.SRGBColorSpace;
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = 0.9;
    }}
    fallback={<p role="status">3D rendering unavailable; the verified object list remains accessible.</p>}>
    <World {...props}/>
  </Canvas>;
}

