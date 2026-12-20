/** Verified multi-object visualization. No scene coordinate is fabricated or displaced.
 * Markers use screen-size symbols; camera framing adapts to the NEO encounter scale.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { position, type ViewOrigin } from "./data.ts";
import type { EpochGroup, EpochObject } from "./epochResolver.ts";
import { encounterFrame, type FrameMode } from "./overviewFraming.ts";

type View = { position: THREE.Vector3; target: THREE.Vector3 };
export type CameraAction = { target?: string; serial: number };
export type OverviewSceneProps = {
  epoch: EpochGroup;
  selected?: string;
  isolated: boolean;
  onSelect: (spkid: string) => void;
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
};

function colorFor(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL(0.48 + (hash % 220) / 1000, 0.75, 0.72);
}

function bodyPosition(item: EpochObject, mode: FrameMode) {
  const origin: ViewOrigin = mode === "near-earth" ? "earth" : "sun";
  return position(item.sample, "asteroid", origin);
}

function CameraControl({ epoch, focus, restore, mode }: {
  epoch: EpochGroup;
  focus: CameraAction;
  restore: number;
  mode: FrameMode;
}) {
  const { camera, gl, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const original = useRef<View | null>(null);
  const firstRestore = useRef(true);
  const initialMode = useRef(true);

  // The initial Overview fits the actual nearby asteroids and Earth rather
  // than the entire Earth-Sun separation. No object position is changed.
  useLayoutEffect(() => {
    const controls = control.current;
    if (!controls) return;
    if (!initialMode.current) original.current = null;
    initialMode.current = false;
    const frame = encounterFrame(epoch.objects.map(o => bodyPosition(o, mode)),
      mode === "near-earth" ? [0, 0, 0] : position(epoch.objects[0].sample, "earth"),
      mode === "heliocentric" ? [0, 0, 0] : undefined);
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.1) direction.set(0, 0.4, 1).normalize();
    const aspect = Math.max(gl.domElement.clientWidth / Math.max(gl.domElement.clientHeight, 1), 0.2);
    const vfov = (camera as THREE.PerspectiveCamera).fov * Math.PI / 180;
    const halfAngle = Math.min(vfov / 2, Math.atan(Math.tan(vfov / 2) * aspect));
    const distance = Math.max(frame.radius / Math.sin(halfAngle) * 1.55, 0.000025);
    controls.target.set(...frame.center);
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.update();
    invalidate();
  }, [mode]);

  useLayoutEffect(() => {
    const controls = control.current;
    if (!controls || !focus.serial || !focus.target) return;
    const match = epoch.objects.find(o => o.orbit.entry.spkid === focus.target);
    if (!match) return;
    if (!original.current) original.current = {
      position: camera.position.clone(), target: controls.target.clone(),
    };
    const location = new THREE.Vector3(...bodyPosition(match, mode));
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.1) direction.set(0, 0.4, 1).normalize();
    const frame = encounterFrame(epoch.objects.map(o => bodyPosition(o, mode)),
      mode === "near-earth" ? [0, 0, 0] : position(epoch.objects[0].sample, "earth"));
    const distance = Math.min(camera.position.distanceTo(controls.target) * 0.6,
      Math.max(frame.radius * 0.35, 0.000035));
    controls.target.copy(location);
    camera.position.copy(location).addScaledVector(direction, distance);
    controls.update();
    invalidate();
  }, [focus.serial]);

  useLayoutEffect(() => {
    if (firstRestore.current) { firstRestore.current = false; return; }
    const controls = control.current;
    if (!controls || !original.current) return;
    camera.position.copy(original.current.position);
    controls.target.copy(original.current.target);
    original.current = null;
    controls.update();
    invalidate();
  }, [restore]);

  return <OrbitControls ref={control} makeDefault enableDamping dampingFactor={0.12}
    minDistance={0.0000005} maxDistance={80} />;
}

function Asteroid({ item, selected, onSelect, mode }: {
  item: EpochObject; selected?: string; onSelect: (spkid: string) => void;
  mode: FrameMode;
}) {
  const [hover, setHover] = useState(false);
  const mesh = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const { camera, size } = useThree();
  const id = item.orbit.entry.spkid;
  const active = selected === id;
  const color = useMemo(() => colorFor(id), [id]);
  const point = bodyPosition(item, mode);
  useEffect(() => () => { document.body.style.cursor = ""; }, []);
  // Symbols stay ~7 px across even when zooming between AU and LD scales.
  // Hover enlarges only their visual size, not their measured coordinates.
  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    const depth = Math.max(1e-8, -node.getWorldPosition(new THREE.Vector3())
      .applyMatrix4(camera.matrixWorldInverse).z);
    const perspective = camera as THREE.PerspectiveCamera;
    const worldPerPixel = 2 * depth * Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) /
      Math.max(size.height, 1);
    const radius = worldPerPixel * (hover ? 10 : active ? 7 : 5);
    node.scale.setScalar(radius);
    ring.current?.scale.setScalar(radius * 1.6);
  });
  return (
    <group position={point}>
      <mesh ref={mesh}
        onPointerOver={(event) => {
          event.stopPropagation(); setHover(true); document.body.style.cursor = "pointer";
        }}
        onPointerOut={(event) => {
          event.stopPropagation(); setHover(false); document.body.style.cursor = "";
        }}
        onClick={(event) => { event.stopPropagation(); onSelect(id); }}>
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial color={color} emissive={color}
          emissiveIntensity={hover ? 1.1 : 0.45} flatShading />
      </mesh>
      {active && <mesh ref={ring} raycast={() => null}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial color={color} transparent opacity={0.17} depthWrite={false} />
      </mesh>}
      {hover && <Html center
        // Without distanceFactor this is a fixed-size CSS label; never
        // magnified by Earth/Sun distances or scene camera zoom.
        style={{ pointerEvents: "none", whiteSpace: "nowrap",
          background: "#0b1730ed", border: "1px solid #87bfff88",
          color: "#e5f4ff", padding: "5px 8px",
          borderRadius: 6, fontSize: 12, fontFamily: "Consolas, monospace" }}>
        {item.orbit.entry.designation} · SPK {id}
      </Html>}
    </group>
  );
}

function World(props: OverviewSceneProps) {
  const { epoch, selected, isolated, onSelect, mode } = props;
  const objects = epoch.objects;
  const origin: ViewOrigin = mode === "near-earth" ? "earth" : "sun";
  const earth = position(objects[0].sample, "earth", origin);
  return (
    <>
      <CameraControl epoch={epoch} focus={props.focus}
        restore={props.restore} mode={mode} />
      <color attach="background" args={["#050a18"]} />
      <Stars radius={150} depth={50} count={1500} factor={3} saturation={0} fade />
      <ambientLight intensity={0.7}/>
      <pointLight position={position(objects[0].sample, "sun", origin)} intensity={3} />
      {mode === "heliocentric" && <mesh position={[0, 0, 0]} scale={0.008} raycast={() => null}>
        <sphereGeometry args={[1, 32, 24]}/>
        <meshBasicMaterial color="#ffcc77"/>
      </mesh>}
      <mesh position={earth} scale={0.00006} raycast={() => null}>
        <sphereGeometry args={[1, 24, 16]}/>
        <meshStandardMaterial color="#36bdeb" emissive="#113955" />
      </mesh>
      {objects.map(item => {
        const id = item.orbit.entry.spkid;
        if (isolated && id !== selected) return null;
        const points = item.orbit.data.samples.map(s => position(s, "asteroid", origin));
        return <group key={id}>
          {points.length > 1 && <Line points={points} color={colorFor(id)}
            lineWidth={selected === id ? 2 : 1}
            transparent opacity={selected === id ? 0.88 : 0.33}
            depthWrite={false} />}
          <Asteroid item={item} selected={selected}
            mode={mode} onSelect={onSelect} />
        </group>;
      })}
    </>
  );
}

export default function OverviewScene(props: OverviewSceneProps) {
  return (
    <Canvas camera={{ position: [0, 1.5, 3.8], fov: 47, near: 0.00000001, far: 300 }}
      dpr={[1, 2]} gl={{ antialias: true, logarithmicDepthBuffer: true }}
      fallback={<p role="status">3D rendering unavailable; the verified object list remains accessible.</p>}>
      <World {...props}/>
    </Canvas>
  );
}
