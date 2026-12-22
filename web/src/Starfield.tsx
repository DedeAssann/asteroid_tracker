/** Deterministic decorative stars, never catalogued positions or scientific data. */
import { useMemo } from "react";
import * as THREE from "three";

export const STARFIELD_SEED = 0x1297c0e5;

function makeRandom() {
  let state = STARFIELD_SEED;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function starPositions(count: number, random: () => number) {
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // All stars are far outside the solar-system scene. Their directions
    // are uniform on the sphere and unrelated to any actual star catalogue.
    const u = random() * 2 - 1;
    const theta = random() * Math.PI * 2;
    const radius = 145 + random() * 25;
    const scale = Math.sqrt(1 - u * u);
    values[i * 3] = radius * scale * Math.cos(theta);
    values[i * 3 + 1] = radius * scale * Math.sin(theta);
    values[i * 3 + 2] = radius * u;
  }
  return values;
}

function Cloud({ positions, size, opacity, color }: {
  positions: Float32Array;
  size: number;
  opacity: number;
  color: string;
}) {
  const geom = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return geometry;
  }, [positions]);
  return <points geometry={geom} raycast={() => null}>
    <pointsMaterial color={color} size={size} sizeAttenuation={false}
      transparent opacity={opacity} depthWrite={false}
      blending={THREE.NormalBlending} />
  </points>;
}

export function Starfield() {
  const layers = useMemo(() => {
    const random = makeRandom();
    return [
      starPositions(5800, random),
      starPositions(1650, random),
      starPositions(310, random),
    ];
  }, []);
  return <group>
    <Cloud positions={layers[0]} size={0.75} opacity={0.37} color="#b4c6ec" />
    <Cloud positions={layers[1]} size={1.1} opacity={0.68} color="#bfcde8" />
    <Cloud positions={layers[2]} size={1.65} opacity={0.86} color="#e5edff" />
  </group>;
}
