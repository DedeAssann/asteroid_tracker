/** Camera bounds from measured scene positions, without rescaling or shifting bodies. */
export type FrameMode = "near-earth" | "heliocentric";
export type Vector3 = [number, number, number];

export function encounterFrame(
  asteroids: readonly Vector3[],
  earth: Vector3,
  sun?: Vector3,
): { center: Vector3; radius: number } {
  const points = [earth, ...asteroids, ...(sun ? [sun] : [])];
  if (points.some(p => p.length !== 3 || p.some(x => !Number.isFinite(x))))
    throw Error("Invalid celestial positions");
  const minima = [0, 1, 2].map(i => Math.min(...points.map(p => p[i])));
  const maxima = [0, 1, 2].map(i => Math.max(...points.map(p => p[i])));
  const center: Vector3 = [
    (minima[0] + maxima[0]) / 2,
    (minima[1] + maxima[1]) / 2,
    (minima[2] + maxima[2]) / 2,
  ];
  const radius = Math.max(0.000025, ...points.map(p =>
    Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
  return { center, radius };
}
