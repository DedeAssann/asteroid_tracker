/** Verified scientific orbital display with explicitly schematic visual aids.
 * Every asteroid marker is located only at its source Horizons sample position.
 * Reference rings are distance guides, not implied physical orbital solutions.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { position, type ViewOrigin } from "./data.ts";
import { AU_KM, LD_KM, moonPosition } from "./lunar.ts";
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
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
  showGuides: boolean;
  showTrails: boolean;
  moon?: VerifiedMoon;
  showMoon: boolean;
  showMoonPath: boolean;
  stage: "home" | "detail";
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

function CameraControl({ epoch, focus, restore, mode, stage, moon }: {
  epoch: EpochGroup;
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
  stage: "home" | "detail";
  moon?: VerifiedMoon;
}) {
  const { camera, gl, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const original = useRef<View | null>(null);
  const flight = useRef<Flight | null>(null);
  const firstMode = useRef(true);
  const firstRestore = useRef(true);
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
    if (!match && !(focus.target === "301" && moon)) return;
    if (!original.current) original.current = currentView();
    const target = match ? new THREE.Vector3(...bodyPosition(match, mode))
      : new THREE.Vector3(...moonPosition(moon!.sample, mode === "near-earth" ? "earth" : "sun"));
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.1) direction.set(0, 0.55, 1).normalize();
    const frame = encounterFrame(epoch.objects.map(o => bodyPosition(o, mode)),
      mode === "near-earth" ? [0, 0, 0] : position(epoch.objects[0].sample, "earth"));
    const distance = Math.min(camera.position.distanceTo(controls.target) * 0.55,
      Math.max(frame.radius * 0.42, 0.000045));
    fly({ position: target.clone().addScaledVector(direction, distance), target });
  }, [focus.serial]);

  useLayoutEffect(() => {
    if (firstRestore.current) { firstRestore.current = false; return; }
    if (!original.current) return;
    fly(original.current);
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
    onStart={() => { flight.current = null; }}
    minDistance={0.0000005} maxDistance={80} />;
}

function screenRadius(world: THREE.Vector3, camera: THREE.Camera, height: number, pixels: number) {
  const depth = Math.max(1e-8, -world.clone().applyMatrix4(camera.matrixWorldInverse).z);
  const perspective = camera as THREE.PerspectiveCamera;
  const perPixel = 2 * depth * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) /
    Math.max(height, 1);
  return perPixel * pixels;
}

// Bundled geographic Earth texture from the Three.js example assets (MIT-licensed distribution).
// Geographical appearance is illustrative; no real-time Earth rotation model.
const EARTH_TEXTURE = import.meta.env.BASE_URL + "textures/earth-globe.jpg";
const MOON_TEXTURE = import.meta.env.BASE_URL + "textures/moon-surface.jpg";

function DotBody({ at, body, onHover, stage, onSelectMoon }: {
  at: [number, number, number]; body: "earth" | "sun" | "moon";
  onHover: (hover?: HoverInfo) => void;
  onSelectMoon?: () => void;
  stage: "home" | "detail";
}) {
  const mesh = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const { gl } = useThree();
  const { camera, size } = useThree();
  const [surfaceTexture, setSurfaceTexture] = useState<THREE.Texture | undefined>();
  useEffect(() => {
    if (body !== "earth" && body !== "moon") return;
    let mounted = true;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    let textureRef: THREE.Texture | undefined;
    loader.load(body === "earth" ? EARTH_TEXTURE : MOON_TEXTURE, texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      textureRef = texture;
      if (mounted) setSurfaceTexture(texture);
      else texture.dispose();
    }, undefined, () => { if (mounted) setSurfaceTexture(undefined); });
    return () => {
      mounted = false;
      setSurfaceTexture(undefined);
      textureRef?.dispose();
    };
  }, [body]);
  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    const radius = screenRadius(node.getWorldPosition(new THREE.Vector3()), camera, size.height,
      body === "earth" ? (stage === "home" ? 46 : 26) : body === "moon" ? (stage === "home" ? 9 : 8) : 14);
    node.scale.setScalar(radius);
    halo.current?.scale.setScalar(radius * 1.65);
  });
  const isEarth = body === "earth";
  const isMoon = body === "moon";
  return <group position={at}>
    <mesh ref={halo} raycast={() => null}>
      <sphereGeometry args={[1, 24, 16]} />
      <meshBasicMaterial color={isEarth ? "#5ecfff" : isMoon ? "#c4d2e7" : "#ffd58e"} transparent
        opacity={0.10} depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
    <mesh ref={mesh}
      onPointerOver={event => {
        event.stopPropagation();
        gl.domElement.style.cursor = "pointer";
        onHover({ kind: "body", id: body, x: event.nativeEvent.clientX, y: event.nativeEvent.clientY });
      }}
      onPointerOut={event => { event.stopPropagation(); onHover(undefined); gl.domElement.style.cursor = ""; }}
      onClick={event => { if (isMoon && onSelectMoon) { event.stopPropagation(); onSelectMoon(); } }}>
      <sphereGeometry args={[1, 32, 24]} />
      {isEarth
        ? <meshStandardMaterial map={surfaceTexture ?? null} color={surfaceTexture ? "#ffffff" : "#2789c5"}
            emissive="#10273c" emissiveIntensity={0.25} roughness={0.84}/>
        : isMoon ? <meshStandardMaterial map={surfaceTexture ?? null}
            color={surfaceTexture ? "#ffffff" : "#abb8c7"} roughness={1}/>
        : <meshBasicMaterial color="#ffe0a6" />}
    </mesh>
  </group>;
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

function Asteroid({ item, selected, onSelect, onHover, mode }: {
  item: EpochObject; selected?: string; onSelect: (spkid: string) => void;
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
        onClick={event => { event.stopPropagation(); onSelect(id); }}>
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
    onHover, moon, showMoon, showMoonPath, stage } = props;
  const [hovered, setHovered] = useState<string>();
  const objects = epoch.objects;
  const origin: ViewOrigin = mode === "near-earth" ? "earth" : "sun";
  const earth = position(objects[0].sample, "earth", origin);
  return <>
    <CameraControl epoch={epoch} focus={props.focus}
      restore={props.restore} mode={mode} stage={stage} moon={moon} />
    <color attach="background" args={["#050813"]} />
    <Stars radius={160} depth={70} count={2600} factor={2.2} saturation={0.4} fade speed={0.15}/>
    <ambientLight intensity={0.75}/>
    <directionalLight position={[4, 3, 5]} intensity={1.8}/>
    <pointLight position={position(objects[0].sample, "sun", origin)} intensity={3.5} />
    {mode === "heliocentric" && <DotBody at={[0, 0, 0]} body="sun" onHover={onHover} stage={stage}/>}
    <DotBody at={earth} body="earth" onHover={onHover} stage={stage}/>
    {showMoon && moon && <DotBody
      at={moonPosition(moon.sample, origin)} body="moon" onHover={onHover}
      onSelectMoon={props.onSelectMoon} stage={stage}/>} 
    {showMoon && showMoonPath && moon && moon.track.length > 1 && <Line
      points={moon.track.map(sample => moonPosition(sample, origin))}
      color="#c6d9ee" lineWidth={1.5} transparent opacity={0.76}
      depthWrite={false} raycast={() => null}/>}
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
          onHover={hover => { setHovered(hover?.id); onHover(hover); }} onSelect={onSelect} />
      </group>;
    })}
  </>;
}

export default function OverviewScene(props: OverviewSceneProps) {
  return <Canvas onPointerMissed={() => props.onHover(undefined)} camera={{ position: [0, 1.5, 3.8], fov: 47, near: 0.00000001, far: 300 }}
    dpr={[1, 2]} gl={{ antialias: true, logarithmicDepthBuffer: true }}
    fallback={<p role="status">3D rendering unavailable; the verified object list remains accessible.</p>}>
    <World {...props}/>
  </Canvas>;
}
