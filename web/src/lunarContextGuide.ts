/** Pure view-only guide derived from independently acquired Moon geocentric samples.
 * No generated orbital solution, no estimated positions, no extra epochs.
 * Helio positions are untouched; this is a visibly magnified inset near Earth.
 */
import type { MoonSample } from "./overviewMoon.ts";
import { moonPosition } from "./lunar.ts";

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
