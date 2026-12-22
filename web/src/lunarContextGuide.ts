/** Pure view-only guide derived from independently acquired Moon geocentric samples.
 * No generated orbital solution, no estimated positions, no extra epochs.
 * Helio positions are untouched; this is a visibly magnified inset near Earth.
 */
import type { MoonSample } from "./overviewMoon.ts";
import { AU_KM, LD_KM, moonPosition } from "./lunar.ts";

export const LUNAR_CONTEXT_MAGNIFICATION = 35;

export function lunarRelativeGuide(
  moonSamples: readonly MoonSample[],
  earthHeliocentric: readonly [number, number, number],
  magnification = LUNAR_CONTEXT_MAGNIFICATION,
): [number, number, number][] {
  if (!Number.isFinite(magnification) || magnification <= 0 ||
    earthHeliocentric.length !== 3 ||
    earthHeliocentric.some(x => !Number.isFinite(x))) {
    throw Error("Invalid lunar context view configuration");
  }
  return moonSamples.map(sample => {
    const [x, y, z] = moonPosition(sample, "earth");
    return [
      earthHeliocentric[0] + magnification * x,
      earthHeliocentric[1] + magnification * y,
      earthHeliocentric[2] + magnification * z,
    ];
  });
}


/** Earth heliocentric states from the same verified Moon/Earth acquisition:
 * r_E = r_M - r_M/E. No fitted or extrapolated orbit.
 */
export function earthTrackFromMoon(samples: readonly MoonSample[]): [number, number, number][] {
  return samples.map(sample => {
    const helio = moonPosition(sample, "sun");
    const relative = moonPosition(sample, "earth");
    return [helio[0] - relative[0], helio[1] - relative[1], helio[2] - relative[2]];
  });
}

/** Earth-focused view guide: hold the current Earth at the origin and
 * compress ONLY the historical heliocentric translation enough to show
 * both that motion and the lunar revolutions at encounter scale.
 * The current Moon stays at its real relative position; this is not a
 * physical ephemeris in the moving Earth-centered frame.
 */
export function lunarTransportGuide(
  samples: readonly MoonSample[],
  earthNow: readonly [number, number, number],
) {
  const relativeEarth = earthTrackFromMoon(samples).map(([x, y, z]) =>
    [x - earthNow[0], y - earthNow[1], z - earthNow[2]] as [number, number, number]);
  const maxDrift = Math.max(0, ...relativeEarth.map(point => Math.hypot(...point)));
  const divisor = Math.max(1, Math.ceil(maxDrift / (3 * LD_KM / AU_KM)));
  const earth = relativeEarth.map(point =>
    point.map(value => value / divisor) as [number, number, number]);
  const moon = samples.map((sample, i) => {
    const relative = moonPosition(sample, "earth");
    return relative.map((value, j) => value + earth[i][j]) as [number, number, number];
  });
  return { earth, moon, divisor,
    radius: Math.max(LD_KM / AU_KM, ...earth.map(point => Math.hypot(...point)),
      ...moon.map(point => Math.hypot(...point))) };
}
