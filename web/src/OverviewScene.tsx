/** Verified multi-asteroid overview. A marker is a symbol, never a body diameter. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { position } from "./data.ts";
import type { EpochGroup, EpochObject } from "./epochResolver.ts";

type View = { position: THREE.Vector3; target: THREE.Vector3 };
export type CameraAction = { target?: string; serial: number };
export type OverviewSceneProps = {
  epoch: EpochGroup;
  selected?: string;
  isolated: boolean;
  onSelect: (spkid: string) => void;
  focus: CameraAction;
  restore: number;
};

function colorFor(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL(0.48 + (hash % 220) / 1000, 0.75, 0.72);
}

function CameraControl({ epoch, focus, restore }: {
  epoch: EpochGroup;
  focus: CameraAction;
  restore: number;
}) {
  const { camera, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const original = useRef<View | null>(null);
  const first = useRef(true);
  useEffect(() => {
    const controls = control.current;
    if (!controls || !focus.serial || !focus.target) return;
    const match = epoch.objects.find((o) => o.orbit.entry.spkid === focus.target);
    if (!match) return;
    if (!original.current) {
      original.current = {
        position: camera.position.clone(),
        target: controls.target.clone(),
      };
    }
    const location = new THREE.Vector3(...position(match.sample, "asteroid"));
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.01) direction.set(0, 0.4, 1).normalize();
    const distance = Math.min(0.32, Math.max(0.025, camera.position.distanceTo(controls.target) * 0.2));
    controls.target.copy(location);
    camera.position.copy(location).addScaledVector(direction, distance);
    controls.update();
    invalidate();
  }, [focus.serial]);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const controls = control.current;
    if (!controls || !original.current) return;
    camera.position.copy(original.current.position);
    controls.target.copy(original.current.target);
    original.current = null;
    controls.update();
    invalidate();
  }, [restore]);
  return <OrbitControls ref={control} makeDefault enableDamping dampingFactor={0.12}
    minDistance={0.00001} maxDistance={80} />;
}

function Asteroid({ item, selected, isolated, onSelect }: {
  item: EpochObject;
  selected?: string;
  isolated: boolean;
  onSelect: (spkid: string) => void;
}) {
  const [hover, setHover] = useState(false);
  const id = item.orbit.entry.spkid;
  const active = selected === id;
  const colour = useMemo(() => colorFor(id), [id]);
  const point = position(item.sample, "asteroid");
  const visible = !isolated || active;
  const marker = active || hover ? 0.014 : 0.0075;
  if (!visible) return null;
  return (
    <group position={point}>
      <mesh scale={marker}
        onPointerOver={(event) => { event.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; }}
        onPointerOut={(event) => { event.stopPropagation(); setHover(false); document.body.style.cursor = ""; }}
        onClick={(event) => { event.stopPropagation(); onSelect(id); }}>
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial color={colour} emissive={colour} emissiveIntensity={hover ? 1.1 : 0.35} flatShading />
      </mesh>
      {active && <mesh scale={0.021} raycast={() => null}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial color={colour} transparent opacity={0.12} depthWrite={false} />
      </mesh>}
      {hover && <Html center distanceFactor={10} style={{ pointerEvents: "none", whiteSpace: "nowrap",
        background: "#0b1730eb", border: "1px solid #87bfff88", color: "#e5f4ff",
        padding: "5px 8px", borderRadius: 6, fontSize: 12 }}>
        {item.orbit.entry.designation} · SPK {id}
      </Html>}
    </group>
  );
}

function World(props: OverviewSceneProps) {
  const { epoch, selected, isolated, onSelect } = props;
  const unique = epoch.objects;
  const earth = position(unique[0].sample, "earth");
  return (
    <>
      <CameraControl epoch={epoch} focus={props.focus} restore={props.restore} />
      <color attach="background" args={["#050a18"]} />
      <Stars radius={150} depth={50} count={1500} factor={3} saturation={0} fade />
      <ambientLight intensity={0.7}/>
      <pointLight position={[0, 0, 0]} intensity={3} />
      <mesh position={[0, 0, 0]} scale={0.035} raycast={() => null}>
        <sphereGeometry args={[1, 32, 24]}/>
        <meshBasicMaterial color="#ffcc77"/>
      </mesh>
      <mesh position={earth} scale={0.012} raycast={() => null}>
        <sphereGeometry args={[1, 24, 16]}/>
        <meshStandardMaterial color="#36bdeb" emissive="#113955" />
      </mesh>
      {unique.map((item) => {
        const id = item.orbit.entry.spkid;
        if (isolated && id !== selected) return null;
        const points = item.orbit.data.samples.map((s) => position(s, "asteroid"));
        return <group key={id}>
          {points.length > 1 && <Line points={points} color={colorFor(id)}
            lineWidth={selected === id ? 2 : 1}
            transparent opacity={selected === id ? 0.85 : 0.26}
            depthWrite={false} />}
          <Asteroid item={item} selected={selected} isolated={isolated} onSelect={onSelect} />
        </group>;
      })}
    </>
  );
}

export default function OverviewScene(props: OverviewSceneProps) {
  return (
    <Canvas camera={{ position: [0, 1.5, 3.8], fov: 47, near: 0.000001, far: 300 }}
      dpr={[1, 2]} gl={{ antialias: true, logarithmicDepthBuffer: true }}
      fallback={<p role="status">3D rendering unavailable; the verified object list remains accessible.</p>}>
      <World {...props}/>
    </Canvas>
  );
}
