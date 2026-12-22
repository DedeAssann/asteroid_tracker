import type { Body } from "./data.ts";
import { AU_KM } from "./lunar.ts";

export type SizeMode = "physical" | "enhanced";

// NASA reference radii in km. The required AU conversion is shared with positions.
export const BODY_RADIUS_KM = {
  sun: 695700,
  earth: 6371,
  moon: 1737.4,
} as const;

export function bodySizing(body: Body, mode: SizeMode, auPerPixel: number) {
  // The rock is a screen-size symbol in both modes. Its size carries no measurement.
  let visual = 6 * auPerPixel;
  if (body !== "asteroid") {
    const physical = BODY_RADIUS_KM[body] / AU_KM;
    // Explicit, non-physical screen-space radii. Solar glyph remains
    // visually dominant over Earth/Moon at comparable viewing distances.
    const visibilityFloor = auPerPixel * (
      body === "sun" ? 66 : body === "earth" ? 25 : 25 * 1737.4 / 6371
    );
    visual =
      mode === "physical" ? physical : Math.max(physical, visibilityFloor);
  }

  return {
    visual,
    glow: visual * (body === "sun" ? 3.2 : 2),
    pointer: Math.max(22, visual / auPerPixel + 3),
  };
}

export type ScreenTarget = {
  body: Body;
  x: number;
  y: number;
  depth: number;
  radius: number;
};

export function pickBody(
  targets: ScreenTarget[],
  x: number,
  y: number,
): Body | undefined {
  let nearest: ScreenTarget | undefined;
  let distance = Infinity;
  for (const target of targets) {
    const separation = Math.hypot(x - target.x, y - target.y);
    if (
      separation <= target.radius &&
      (separation < distance ||
        (separation === distance && target.depth < nearest!.depth))
    ) {
      nearest = target;
      distance = separation;
    }
  }
  return nearest?.body;
}
