/** Camera-facing inspection illumination is illustrative, and targets one body.
 * The actual sunlight stays untouched. This local fill never changes any
 * celestial coordinate, sampled epoch, radius, or measured distance.
 */
import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BODY_GEOMETRIC_RADIUS_AU, type CelestialName } from "./celestialScale.ts";

export type LightingMode = "physical" | "inspection";

export function InspectionFill({
  target, mode,
}: {
  target?: { body: Extract<CelestialName, "earth" | "moon">; point: [number, number, number] };
  mode: LightingMode;
}) {
  const { camera, invalidate } = useThree();
  const lamp = useRef<THREE.SpotLight>(null);
  const marker = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, delta) => {
    const light = lamp.current;
    if (!light) return;
    const goal = target && mode === "inspection" ? 1.65 : 0;
    light.intensity = THREE.MathUtils.damp(light.intensity, goal, 5, delta);
    if (Math.abs(light.intensity - goal) > 0.008) invalidate();
    if (!target || light.intensity < 0.001) return;
    const center = new THREE.Vector3(...target.point);
    const ray = camera.position.clone().sub(center).normalize();
    if (ray.lengthSq() < 0.01) ray.set(0, 0, 1);
    const r = BODY_GEOMETRIC_RADIUS_AU[target.body];
    light.position.copy(center).addScaledVector(ray, r * 9);
    light.distance = r * 25;
    marker.position.copy(center);
    marker.updateMatrixWorld();
  });
  return <>
    <primitive object={marker} />
    <spotLight ref={lamp} target={marker} intensity={0} angle={0.85}
      penumbra={0.45} decay={0} castShadow={false} color="#f4f4ff" />
  </>;
}
