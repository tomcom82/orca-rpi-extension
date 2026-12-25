// What sky events are made of, and what they get to work with.
//
// - Sparks: GPU particles. Each is written once (where, which way, when, how long, how big, what
//   colour) and the vertex shader moves and fades it, so thousands cost nothing on the CPU. A ring
//   buffer: emitting more than it holds overwrites the oldest.
// - Beam: a cone of light along +y from its base, brightest along its axis and towards the base;
//   jets and pulsar beams.
// - Shock: a flat ring of light expanding in its plane; shockwaves.
// - Props: tracks what an event adds to the scene, so one call takes it all away again.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Color,
  ConeGeometry,
  DoubleSide,
  type Group,
  type Material,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  Points,
  RingGeometry,
  type Scene,
  ShaderMaterial,
  type Sprite,
  Vector3,
  type WebGLRenderer,
} from 'three'
import { type Galaxy, glowSprite } from '../galaxy'
import type { Lens } from '../post'
import type { StarSystem } from '../sun'
import { spriteColor, uPixelRatio, uPointScale } from '../uniforms'

/** What an event can reach. Galaxy events put their things in `disc` (so they turn with it);
 *  system events in `system.group`. */
export type EventContext = {
  scene: Scene
  disc: Group
  galaxy: Galaxy
  camera: PerspectiveCamera
  renderer: WebGLRenderer
  /** The black hole's lens; null where the GPU has no post-processing. */
  lens: Lens | null
  /** The star system in view; null in the galaxy view. */
  system: StarSystem | null
  /** Every star system, for events that pass by stars. */
  systems: readonly StarSystem[]
}

/** A playing event. `update` answers false once it is over; then it is disposed. */
export interface SkyEvent {
  update(t: number): boolean
  dispose(): void
}

/** Starts an event at `t`; null if it cannot play now (no planet to hit, say). */
export type EventMaker = (ctx: EventContext, t: number) => SkyEvent | null

export const rand = (a: number, b: number) => a + Math.random() * (b - a)
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
/** 0 → 1 over [a, b], smoothly. */
export const ease = (x: number, a: number, b: number) => {
  const k = clamp01((x - a) / (b - a))
  return k * k * (3 - 2 * k)
}

/** Everything one event added: removed and freed together. */
export class Props {
  private readonly objects: Object3D[] = []
  private readonly materials = new Set<Material>()
  private readonly geometries = new Set<BufferGeometry>()

  add<T extends Object3D>(parent: Object3D, object: T): T {
    parent.add(object)
    this.objects.push(object)
    object.traverse((o) => {
      const mesh = o as Mesh
      if (mesh.material) for (const m of [mesh.material].flat()) this.materials.add(m)
      // Sprites all share three's one quad; ours that are shared say so.
      if (mesh.geometry && !(o as Sprite).isSprite && !(mesh.geometry as { shared?: boolean }).shared) this.geometries.add(mesh.geometry)
    })
    return object
  }

  /** A soft additive glow of an "r,g,b" colour, `size` across. */
  glow(parent: Object3D, rgb: string, size: number, at = new Vector3(), opacity = 1): Sprite {
    return this.add(parent, glowSprite(spriteColor(rgb), opacity, size, at))
  }

  dispose(): void {
    for (const o of this.objects) o.removeFromParent()
    for (const m of this.materials) m.dispose()
    for (const g of this.geometries) g.dispose()
    this.objects.length = 0
  }
}

// ---------- sparks ----------

const SPARK_VERT = /* glsl */ `
  attribute vec3 aVel;
  attribute vec4 aColor;
  /** birth, life (seconds), size (world units) */
  attribute vec3 aTime;
  uniform float uT;
  uniform float uDrag;
  uniform vec3 uGravity;
  uniform float uScale;
  uniform float uPixelRatio;
  uniform float uMaxPx;
  varying vec4 vColor;
  void main() {
    float age = uT - aTime.x;
    float k = age / aTime.y;
    if (age < 0.0 || k > 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    float travel = uDrag > 0.0 ? (1.0 - exp(-uDrag * age)) / uDrag : age;
    vec3 p = position + aVel * travel + 0.5 * uGravity * age * age;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float fade = (1.0 - k) * (1.0 - k) * smoothstep(0.0, 0.04, k);
    vColor = vec4(aColor.rgb, aColor.a * fade);
    gl_PointSize = clamp(aTime.z * (0.5 + 0.5 * (1.0 - k)) * uScale / -mv.z, 1.0, uMaxPx * uPixelRatio);
    gl_Position = projectionMatrix * mv;
  }`

const SPARK_FRAG = /* glsl */ `
  varying vec4 vColor;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    float a = vColor.a * smoothstep(0.5, 0.0, r);
    gl_FragColor = vec4(vColor.rgb * a, 1.0);
  }`

export class Sparks {
  readonly points: Points
  readonly material: ShaderMaterial
  private readonly position: BufferAttribute
  private readonly vel: BufferAttribute
  private readonly color: BufferAttribute
  private readonly time: BufferAttribute
  private cursor = 0
  /** When the last spark written dies. */
  private lastDeath = 0

  constructor(
    readonly capacity: number,
    options: { drag?: number; gravity?: Vector3; maxPx?: number } = {},
  ) {
    const geometry = new BufferGeometry()
    this.position = new BufferAttribute(new Float32Array(capacity * 3), 3)
    this.vel = new BufferAttribute(new Float32Array(capacity * 3), 3)
    this.color = new BufferAttribute(new Float32Array(capacity * 4), 4)
    // Unborn sparks: born in the far future.
    const times = new Float32Array(capacity * 3)
    for (let i = 0; i < capacity; i++) times.set([1e9, 1, 0], i * 3)
    this.time = new BufferAttribute(times, 3)
    geometry.setAttribute('position', this.position)
    geometry.setAttribute('aVel', this.vel)
    geometry.setAttribute('aColor', this.color)
    geometry.setAttribute('aTime', this.time)
    this.material = new ShaderMaterial({
      uniforms: {
        uT: { value: 0 },
        uDrag: { value: options.drag ?? 0 },
        uGravity: { value: options.gravity ?? new Vector3() },
        uScale: uPointScale,
        uPixelRatio,
        uMaxPx: { value: options.maxPx ?? 48 },
      },
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.points = new Points(geometry, this.material)
    this.points.frustumCulled = false
  }

  /** One spark at `at`, moving `vel` per second, from `t` for `life` seconds. */
  emit(at: Vector3, vel: Vector3, t: number, life: number, size: number, color: Color, alpha = 1): void {
    const i = this.cursor
    this.cursor = (this.cursor + 1) % this.capacity
    this.position.setXYZ(i, at.x, at.y, at.z)
    this.vel.setXYZ(i, vel.x, vel.y, vel.z)
    this.color.setXYZW(i, color.r, color.g, color.b, alpha)
    this.time.setXYZ(i, t, life, size)
    this.lastDeath = Math.max(this.lastDeath, t + life)
    for (const a of [this.position, this.vel, this.color, this.time]) a.needsUpdate = true
  }

  update(t: number): void {
    this.material.uniforms.uT!.value = t
  }

  /** Whether any spark is still alive at `t`. */
  alive(t: number): boolean {
    return t < this.lastDeath
  }
}

/** A random direction, evenly over the sphere. */
export function randomDirection(out = new Vector3()): Vector3 {
  const u = rand(-1, 1), a = rand(0, Math.PI * 2), s = Math.sqrt(1 - u * u)
  return out.set(Math.cos(a) * s, u, Math.sin(a) * s)
}

// ---------- beams ----------

const BEAM_VERT = /* glsl */ `
  varying float vAlong;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  void main() {
    vAlong = position.y;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uKnots;
  varying float vAlong;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  void main() {
    float side = abs(dot(normalize(vNormalW), normalize(cameraPosition - vWorld)));
    float core = side * side * side;
    float along = pow(1.0 - vAlong, 1.4) * smoothstep(0.0, 0.04, vAlong);
    // Bright knots running out along the beam.
    float knots = uKnots * pow(max(0.0, sin(vAlong * 22.0 - uTime * 5.0)), 10.0) * (1.0 - vAlong);
    float a = core * (along + knots) * uAlpha;
    gl_FragColor = vec4(uColor * a, 1.0);
  }`

const beamGeometry = new ConeGeometry(1, 1, 24, 1, true).translate(0, -0.5, 0).rotateX(Math.PI)
;(beamGeometry as { shared?: boolean }).shared = true

/** A cone of light from the origin along +y, `length` long and `width` across at its far end. */
export function beam(color: Color, length: number, width: number, knots = 0): Mesh<ConeGeometry, ShaderMaterial> {
  const mesh = new Mesh(
    beamGeometry,
    new ShaderMaterial({
      uniforms: { uColor: { value: color.clone() }, uAlpha: { value: 0 }, uTime: { value: 0 }, uKnots: { value: knots } },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  )
  mesh.scale.set(width, length, width)
  mesh.frustumCulled = false
  return mesh
}

// ---------- shockwaves ----------

const SHOCK_VERT = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`

const SHOCK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uR;
  uniform float uWidth;
  uniform float uAlpha;
  uniform float uSeed;
  varying vec2 vP;
  void main() {
    float r = length(vP);
    vec2 d = vP / max(r, 1e-4);
    // Uneven: brighter and fainter along the front, and a soft wake behind it.
    float lumps = 0.6 + 0.4 * sin(d.x * 7.0 + uSeed) * sin(d.y * 5.0 - uSeed * 1.7);
    float front = exp(-pow((r - uR) / uWidth, 2.0));
    float wake = r < uR ? exp(-(uR - r) / (uWidth * 4.0)) * 0.35 : 0.0;
    gl_FragColor = vec4(uColor * (front + wake) * lumps * uAlpha, 1.0);
  }`

const shockGeometry = new RingGeometry(0, 1, 160, 1)
;(shockGeometry as { shared?: boolean }).shared = true

/** A flat ring of light in its xy plane, out to radius 1 (scale it); set uR (0..1) and uAlpha. */
export function shock(color: Color, width = 0.03): Mesh<RingGeometry, ShaderMaterial> {
  const mesh = new Mesh(
    shockGeometry,
    new ShaderMaterial({
      uniforms: { uColor: { value: color.clone() }, uR: { value: 0 }, uWidth: { value: width }, uAlpha: { value: 0 }, uSeed: { value: rand(0, 10) } },
      vertexShader: SHOCK_VERT,
      fragmentShader: SHOCK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  )
  mesh.frustumCulled = false
  return mesh
}
