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
