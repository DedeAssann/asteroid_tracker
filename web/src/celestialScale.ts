/** Physical and illustrative render radii; never changes Horizons positions. */
import { AU_KM } from "./lunar.ts";
import { BODY_RADIUS_KM, type SizeMode } from "./bodySizing.ts";

export type CelestialName = "sun" | "earth" | "moon";
export const BODY_GEOMETRIC_RADIUS_AU = Object.freeze({
  sun: BODY_RADIUS_KM.sun / AU_KM,
  earth: BODY_RADIUS_KM.earth / AU_KM,
  moon: BODY_RADIUS_KM.moon / AU_KM,
});
/** Enhanced glyph radii in screen pixels, independent of actual distance. */
export const ENHANCED_RADIUS_PX = Object.freeze({
  sun: 66,
  earth: 25,
  moon: 25 * 1737.4 / 6371,
});
export const SURFACE_EMISSIVE_INTENSITY = 0;
export function renderedRadius(
  body: CelestialName, mode: SizeMode, worldUnitsPerPixel: number,
): number {
  if (!Number.isFinite(worldUnitsPerPixel) || worldUnitsPerPixel < 0)
    throw Error("Invalid renderer scale");
  const physical = BODY_GEOMETRIC_RADIUS_AU[body];
  return mode === "physical" ? physical
    : Math.max(physical, ENHANCED_RADIUS_PX[body] * worldUnitsPerPixel);
}
