import { useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import * as T from "three";
import {
  position,
  type Body,
  type Dataset,
  type ViewOrigin,
  type SceneDisplay,
} from "./data";

import { AU_KM, LD_KM, ldRing, moonPosition } from "./lunar";

export type Focus = { body: Body | "reset" | "near-earth" };
type Props = {
  data: Dataset;
  index: number;
  selected: Body;
  select: (b: Body) => void;
  focus: Focus;
  lost: () => void;
  origin: ViewOrigin;
  display: SceneDisplay;
};
const colors = {
  earth: "#49dfff",
  asteroid: "#c690ff",
  sun: "#ffcf82",
  moon: "#c6d9ee",
};
const ringPoints = ldRing();
const sceneBodies = (data: Dataset): Body[] =>
  data.lunar
    ? ["sun", "earth", "asteroid", "moon"]
    : ["sun", "earth", "asteroid"];

function LunarTrail({
  data,
  origin,
  showLonger,
}: {
  data: Dataset;
  origin: ViewOrigin;
  showLonger: boolean;
}) {
  const tracks = useMemo(
    () => ({
      encounter:
        data.lunar?.samples.map((sample) => moonPosition(sample, origin)) ?? [],
      independent:
        origin === "earth" && showLonger
          ? (data.lunar?.independent_arc?.samples.map((sample) =>
              moonPosition(sample, "earth"),
            ) ?? [])
          : [],
    }),
    [data, origin, showLonger],
  );
  return (
    <>
      {tracks.independent.length > 1 && (
        <Line
          points={tracks.independent}
          color={colors.moon}
          lineWidth={1}
          transparent
          opacity={0.25}
          depthWrite={false}
        />
      )}
      {tracks.encounter.length > 1 && (
        <Line
          points={tracks.encounter}
          color={colors.moon}
          lineWidth={1.5}
          transparent
          opacity={0.78}
          depthWrite={false}
        />
      )}
    </>
  );
}
const vertexShader = `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 p;
varying vec3 n;
void main(){
 p=position;
 n=normalMatrix * normal;
 gl_Position=projectionMatrix * modelViewMatrix * vec4(position,1.);
 #include <logdepthbuf_vertex>
}`;
// Procedural illustrative material. No maps of real terrain.
const fragmentShader = `
#include <logdepthbuf_pars_fragment>
varying vec3 p;
varying vec3 n;
uniform float sun;
float rand(vec3 x){return fract(sin(dot(x,vec3(19.43,43.81,91.13)))*4171.71);}
float noise(vec3 x){
 vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
 vec3 a=vec3(1.,0.,0.),b=a.yxz,c=a.yzx;
 return mix(mix(mix(rand(i),rand(i+a),f.x),mix(rand(i+b),rand(i+b+a),f.x),f.y),
 mix(mix(rand(i+c),rand(i+c+a),f.x),mix(rand(i+c+b),rand(i+c+b+a),f.x),f.y),f.z);
}
float terrain(vec3 x){return noise(x)*.52+noise(x*2.1)*.25+noise(x*4.3)*.14+noise(x*9.)*.09;}
void main(){
 #include <logdepthbuf_fragment>
 vec3 N=normalize(n);
 float edge=pow(1.-clamp(N.z,0.,1.),2.);
 float h=terrain(p*4.);
 vec3 col=mix(vec3(.018,.19,.5),vec3(.11,.54,.56),smoothstep(.48,.53,h));
 col=mix(col,vec3(.74,.91,1.),smoothstep(.51,.73,terrain(p*vec3(5.,14.,6.))));
 col*=.08+max(0.,dot(N,normalize(vec3(-1.,.55,.48))));
 col+=vec3(.12,.65,1.)*edge;
 if(sun>0.)col=vec3(1.,.48+.55*h,.12+.5*h)+vec3(.1,.2,.26)*edge;
 gl_FragColor=vec4(col,1.);
}`;

function glow() {
  const c = document.createElement("canvas");
  c.height = c.width = 256;
  const ctx = c.getContext("2d")!,
    g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [x, a] of [
    [0, 1],
    [0.12, 0.8],
    [0.2, 0.35],
    [0.38, 0.12],
    [0.7, 0.03],
    [1, 0],
  ])
    g.addColorStop(x, "rgba(255,255,255," + a + ")");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new T.CanvasTexture(c);
}

function Field() {
  const points = useMemo(() => {
    let seed = 341;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const xyz = [],
      rgb = [];
    for (let i = 0; i < 13000; i++) {
      const a = rand() * Math.PI * 2,
        z = 2 * rand() - 1,
        r = Math.sqrt(1 - z * z),
        v = rand() ** 3;
      xyz.push(50 * r * Math.cos(a), 50 * z, 50 * r * Math.sin(a));
      rgb.push(0.04 + 0.51 * v, 0.06 + 0.62 * v, 0.1 + 0.85 * v);
    }
    return [new Float32Array(xyz), new Float32Array(rgb)];
  }, []);
  return (
    <points>
      <bufferGeometry>
        {points.map((a, i) => (
          <bufferAttribute
            key={i}
            attach={i ? "attributes-color" : "attributes-position"}
            args={[a, 3]}
          />
        ))}
      </bufferGeometry>
      <pointsMaterial
        vertexColors
        size={1.4}
        sizeAttenuation={false}
        transparent
        opacity={0.8}
      />
    </points>
  );
}

function Trail({
  data,
  index,
  body,
  viewOrigin,
  elapsed,
}: {
  data: Dataset;
  index: number;
  body: "earth" | "asteroid";
  viewOrigin: ViewOrigin;
  elapsed: boolean;
}) {
  // Offset vertices around the first sample before GPU Float32 upload.
  const origin = useMemo(
    () => new T.Vector3(...position(data.samples[0], body, viewOrigin)),
    [data, body, viewOrigin],
  );
  const pts = useMemo(
    () =>
      data.samples.map((s) =>
        new T.Vector3(...position(s, body, viewOrigin)).sub(origin),
      ),
    [data, body, origin, viewOrigin],
  );
  if (pts.length < 2) return null;
  return (
    <group position={origin}>
      {[14, 6, 1.25].map((w, i) => (
        <Line
          key={w}
          points={pts}
          color={colors[body]}
          lineWidth={w}
          transparent
          opacity={[0.035, 0.09, 0.63][i]}
          depthWrite={false}
          blending={T.AdditiveBlending}
        />
      ))}
      {elapsed && index > 0 && (
        <Line
          points={pts.slice(0, index + 1)}
          color={colors[body]}
          lineWidth={2}
          transparent
          opacity={0.88}
        />
      )}
    </group>
  );
}

function World({
  data,
  index,
  select,
  focus,
  lost,
  labels,
  origin,
  display,
}: Props & {
  labels: React.RefObject<Partial<Record<Body, HTMLDivElement | null>>>;
}) {
  const { camera, gl, invalidate } = useThree();
  const control = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const texture = useMemo(glow, []);
  const radius = useMemo(
    () =>
      Math.max(
        0.01,
        ...data.samples.flatMap((s) => [
          Math.hypot(...position(s, "earth")),
          Math.hypot(...position(s, "asteroid")),
        ]),
      ),
    [data],
  );
  const sample = data.samples[index];
  const point = (b: Body) =>
    new T.Vector3(
      ...(b === "moon"
        ? moonPosition(data.lunar!.samples[index], origin)
        : position(sample, b, origin)),
    );
  const separation = point("earth").distanceTo(point("asteroid"));
  useLayoutEffect(() => {
    const el = gl.domElement;
    el.addEventListener("webglcontextlost", lost);
    return () => el.removeEventListener("webglcontextlost", lost);
  }, [gl, lost]);
  // Explicit focus requests only. Scrubbing or selecting never writes camera state.
  useLayoutEffect(() => {
    const controls = control.current!;
    const reset = focus.body === "reset";
    const nearEarth =
      focus.body === "near-earth" || (reset && origin === "earth");
    const center = point(
      nearEarth || focus.body === "near-earth"
        ? "earth"
        : focus.body === "reset"
          ? origin
          : focus.body,
    );
    const direction =
      reset || nearEarth
        ? new T.Vector3(0, nearEarth ? 0.72 : 0.52, 1)
        : camera.position.clone().sub(controls.target);
    const aspect = gl.domElement.clientWidth / gl.domElement.clientHeight;
    const lunarScale = data.lunar
      ? Number(data.lunar.samples[index].earth_moon_km) / AU_KM
      : 0;
    const comparisonScale = Math.max(LD_KM / AU_KM, lunarScale, separation);
    const range = nearEarth
      ? comparisonScale * Math.max(3.2, 3.2 / aspect)
      : focus.body === "moon"
        ? Math.max(lunarScale, LD_KM / AU_KM) * 2.7
        : reset
          ? radius * Math.max(2.81, 3.55 / aspect)
          : focus.body === "sun"
            ? radius * 1.6
            : Math.max(0.00002, Math.min(radius * 1.9, separation * 4));
    controls.target.copy(center);
    camera.position.copy(center).add(direction.setLength(range));
    camera.lookAt(center);
    controls.update();
    invalidate();
  }, [focus]);
  useFrame(() => {
    camera.updateMatrixWorld();
    for (const body of sceneBodies(data)) {
      const el = labels.current[body];
      if (!el) continue;
      const v = point(body).project(camera);
      el.hidden =
        !display.labels ||
        Math.abs(v.z) > 1 ||
        Math.abs(v.x) > 1 ||
        Math.abs(v.y) > 1;
      el.style.left = (1 + v.x) * 50 + "%";
      el.style.top = (1 - v.y) * 50 + "%";
    }
  });
  return (
    <>
      <OrbitControls
        ref={control}
        makeDefault
        enableDamping
        dampingFactor={0.15}
        minDistance={0.00001}
        maxDistance={radius * 15}
      />
      <Field />
      {display.guides && <axesHelper args={[0.4 * radius]} />}
      <pointLight position={point("sun")} intensity={3} decay={0} />
      <ambientLight intensity={0.44} />
      {display.trajectories && (
        <>
          {origin === "sun" && (
            <Trail
              data={data}
              body="earth"
              index={index}
              viewOrigin={origin}
              elapsed={display.elapsed}
            />
          )}
          <Trail
            data={data}
            body="asteroid"
            index={index}
            viewOrigin={origin}
            elapsed={display.elapsed}
          />
        </>
      )}
      {display.moonPath && data.lunar && (
        <LunarTrail data={data} origin={origin} showLonger={display.longArc} />
      )}
      {display.ldRing && (
        <group position={point("earth")}>
          <Line
            points={ringPoints}
            color="#86d4e4"
            lineWidth={1}
            transparent
            opacity={0.42}
            depthWrite={false}
          />
        </group>
      )}
      {display.markers &&
        sceneBodies(data).map((body) => {
          const sun = body === "sun",
            rock = body === "asteroid";
          const scale =
            body === "moon"
              ? (0.035 * LD_KM) / AU_KM
              : sun
                ? 0.076 * radius
                : Math.min(
                    radius * (rock ? 0.035 : 0.072),
                    separation * 0.16 || 0.000001,
                  );

          return (
            <group
              key={body}
              position={point(body)}
              onClick={(e) => {
                e.stopPropagation();
                select(body);
              }}
            >
              <sprite scale={scale * (sun ? 13 : 7)} raycast={() => null}>
                <spriteMaterial
                  map={texture}
                  color={colors[body]}
                  transparent
                  opacity={sun ? 0.96 : 0.63}
                  blending={T.AdditiveBlending}
                  depthWrite={false}
                />
              </sprite>
              {rock ? (
                <mesh
                  scale={[scale * 1.24, scale * 0.86, scale]}
                  rotation={[0.4, 0.4, 0.6]}
                >
                  <icosahedronGeometry args={[1, 1]} />
                  <meshStandardMaterial
                    flatShading
                    color="#b6a4cc"
                    emissive="#362549"
                  />
                </mesh>
              ) : (
                <mesh scale={scale}>
                  <sphereGeometry args={[1, 56, 40]} />
                  {body === "moon" ? (
                    <meshStandardMaterial
                      color="#c6d9ee"
                      roughness={1}
                      emissive="#1c2531"
                    />
                  ) : (
                    <shaderMaterial
                      uniforms={{ sun: { value: sun ? 1 : 0 } }}
                      vertexShader={vertexShader}
                      fragmentShader={fragmentShader}
                    />
                  )}
                </mesh>
              )}
            </group>
          );
        })}
    </>
  );
}

export default function Scene(props: Props) {
  const labels = useRef<Partial<Record<Body, HTMLDivElement | null>>>({});
  return (
    <>
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        gl={{ antialias: true, logarithmicDepthBuffer: true }}
        camera={{ fov: 44, near: 1e-6, far: 1000 }}
        fallback={<p>3D rendering unavailable</p>}
      >
        <World {...props} labels={labels} />
      </Canvas>
      {sceneBodies(props.data).map((body) => (
        <div
          key={body}
          ref={(el) => {
            labels.current[body] = el;
          }}
          className="anchor"
          hidden
        >
          <div
            className={
              "tag " + body + (props.selected === body ? " active" : "")
            }
            style={{ color: colors[body] }}
          >
            {body === "sun"
              ? "Sun"
              : body === "earth"
                ? "Earth"
                : body === "moon"
                  ? "Moon"
                  : props.data.designation}
          </div>
        </div>
      ))}
    </>
  );
}
