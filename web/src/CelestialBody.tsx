/** Celestial surface renderer.
 * Positions are provided in au and never changed for display. Surface
 * orientation and atmosphere/cloud coverage are illustrative, not ephemerides.
 * Earth and Moon reflect a directional solar light; only the Sun emits light.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { activateBody } from "./cameraNavigation.ts";
import type { SizeMode } from "./bodySizing.ts";
import { renderedRadius, SURFACE_EMISSIVE_INTENSITY, type CelestialName } from "./celestialScale.ts";

export type CelestialHover = {
  kind: "body"; id: CelestialName; x: number; y: number;
};

const TEXTURES: Record<CelestialName, string> = {
  earth: import.meta.env.BASE_URL + "textures/earth-day-4k.jpg",
  moon: import.meta.env.BASE_URL + "textures/moon-surface-2k.jpg",
  sun: import.meta.env.BASE_URL + "textures/sun-surface-2k.jpg",
};
const EARTH_NORMAL = import.meta.env.BASE_URL + "textures/earth-normal-2k.jpg";

export function useSurfaceMaps(body: CelestialName) {
  const { gl } = useThree();
  const [maps, setMaps] = useState<{ color?: THREE.Texture; normal?: THREE.Texture }>({});
  useEffect(() => {
    let active = true;
    const loaded: THREE.Texture[] = [];
    const loader = new THREE.TextureLoader();
    const setup = (texture: THREE.Texture, color: boolean) => {
      texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
      loaded.push(texture);
      return texture;
    };
    loader.load(TEXTURES[body], texture => {
      setup(texture, true);
      if (active) setMaps(previous => ({ ...previous, color: texture }));
      else texture.dispose();
    }, undefined, () => {
      // Keep the conservative, non-emissive material if the texture fails.
      if (active) setMaps(previous => ({ ...previous, color: undefined }));
    });
    if (body === "earth") {
      loader.load(EARTH_NORMAL, texture => {
        setup(texture, false);
        if (active) setMaps(previous => ({ ...previous, normal: texture }));
        else texture.dispose();
      }, undefined, () => {
        if (active) setMaps(previous => ({ ...previous, normal: undefined }));
      });
    }
    return () => { active = false; loaded.forEach(texture => texture.dispose()); };
  }, [body, gl]);
  return maps;
}

export function solarSurfaceTexture() {
  // Seeded, self-contained procedural photosphere. No pseudo-scientific claim
  // of representing an actual observation, flare or wavelength.
  const canvas = document.createElement("canvas");
  canvas.width = 1024; canvas.height = 512;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const pixels = context.createImageData(canvas.width, canvas.height);
  let seed = 0x7f4a7c15;
  const random = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const fx = x / canvas.width, fy = y / canvas.height;
      const grain = (random() - 0.5) * 35;
      const eddies = 16 * Math.sin(48 * fx + 12 * Math.sin(21 * fy)) *
        Math.cos(41 * fy + 5 * Math.sin(14 * fx));
      const n = Math.max(-35, Math.min(35, grain + eddies));
      const k = 4 * (y * canvas.width + x);
      pixels.data[k] = Math.min(255, 242 + n * 0.32);
      pixels.data[k + 1] = Math.min(255, 161 + n * 0.82);
      pixels.data[k + 2] = Math.min(255, 65 + n * 0.48);
      pixels.data[k + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function CelestialBody({
  body, position, mode, onHover, onSelect, onFocus, inspection = false,
}: {
  body: CelestialName;
  position: [number, number, number];
  mode: SizeMode;
  inspection?: boolean;
  onHover: (info?: CelestialHover) => void;
  onSelect?: () => void;
  onFocus?: () => void;
}) {
  const visual = useRef<THREE.Mesh>(null);
  const hitbox = useRef<THREE.Mesh>(null);
  const { camera, size, gl } = useThree();
  const [hovered, setHovered] = useState(false);
  const maps = useSurfaceMaps(body);
  const solarTexture = useMemo(() => body === "sun" ? solarSurfaceTexture() : undefined, [body]);
  useEffect(() => () => { solarTexture?.dispose(); gl.domElement.style.cursor = ""; }, [solarTexture, gl]);
  useFrame(() => {
    if (!visual.current) return;
    const depth = Math.max(1e-8, -visual.current.getWorldPosition(new THREE.Vector3())
      .applyMatrix4(camera.matrixWorldInverse).z);
    const perspective = camera as THREE.PerspectiveCamera;
    const perPixel = 2 * depth *
      Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) / Math.max(1, size.height);
    const radius = renderedRadius(body, mode, perPixel);
    visual.current.scale.setScalar(radius);
    // Hitbox stays selectable even when physically scaled below a pixel.
    hitbox.current?.scale.setScalar(Math.max(radius, perPixel * 12));
  });
  const isSun = body === "sun";
  const isEarth = body === "earth";
  return <group position={position}>
    <mesh ref={visual} raycast={() => null}>
      <sphereGeometry args={[1, 96, 64]} />
      {isSun
        ? <meshBasicMaterial key={maps.color ? "sun-atlas" : "sun-fallback"}
            map={maps.color ?? solarTexture ?? null}
            color={maps.color ? "#ffffff" : "#ffe7ab"} toneMapped={false} />
        : inspection ? <meshBasicMaterial
          key={`${body}-inspection-${maps.color ? "textured" : "fallback"}`}
          map={maps.color ?? null}
          color={maps.color ? "#ffffff" : isEarth ? "#24659a" : "#949494"}
          toneMapped
        />
        : <meshStandardMaterial
          key={`${body}-${maps.color ? "textured" : "fallback"}-${maps.normal ? "normal" : "flat"}`}
          map={maps.color ?? null}
          normalMap={isEarth ? maps.normal ?? null : null}
          normalScale={isEarth ? new THREE.Vector2(0.13, 0.13) : undefined}
          color={maps.color ? "#ffffff" : isEarth ? "#24659a" : "#949494"}
          emissive="#000000" emissiveIntensity={SURFACE_EMISSIVE_INTENSITY}
          metalness={0} roughness={isEarth ? 0.93 : 1}
        />}
    </mesh>
    <mesh ref={hitbox}
      onPointerOver={event => {
        event.stopPropagation(); setHovered(true);
        gl.domElement.style.cursor = "pointer";
        onHover({ kind: "body", id: body, x: event.nativeEvent.clientX,
          y: event.nativeEvent.clientY });
      }}
      onPointerOut={event => {
        event.stopPropagation(); setHovered(false);
        gl.domElement.style.cursor = ""; onHover(undefined);
      }}
      onClick={event => {
        event.stopPropagation();
        const action = activateBody(gl.domElement, body, event.nativeEvent);
        if (action === "focus") (onFocus ?? onSelect)?.();
        else if (action === "select") onSelect?.();
      }}>
      <sphereGeometry args={[1, 24, 16]} />
      <meshBasicMaterial colorWrite={false} depthWrite={false}
        transparent opacity={0} />
    </mesh>
    {hovered && !isSun && null}
  </group>;
}
