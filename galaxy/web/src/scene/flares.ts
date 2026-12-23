// Solar flares. A burst is a handful of plasma loops plus, for the stronger ones, a coronal mass
// ejection: particles thrown out in a cone from one eruption site, and a short flash.
//
// The loops are meant to look grown, not drawn: each one rises from both footpoints, tapers towards
// the surface, wobbles and twists as it goes, flickers along its length, and dies at its own time.
// Some break open and erupt: the apex keeps climbing and one leg tears loose. Every number is drawn
// at random per burst, so no two bursts look alike. The tubes and the particles are moved in vertex
// shaders from a few uniforms; the CPU only sets those once per frame.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three'
import { uPixelRatio, uPointScale } from './uniforms'

const SEGMENTS = 64
const SIDES = 8

/** A unit tube: `position` holds (s along the loop 0..1, cos, sin around it); the shader bends it. */
function loopGeometry(): BufferGeometry {
  const positions: number[] = []
  const index: number[] = []
  for (let i = 0; i <= SEGMENTS; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = (j / SIDES) * Math.PI * 2
      positions.push(i / SEGMENTS, Math.cos(a), Math.sin(a))
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j, b = i * SIDES + ((j + 1) % SIDES), c = a + SIDES, d = b + SIDES
      index.push(a, c, b, b, c, d)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(index)
  return geometry
}

let sharedLoop: BufferGeometry | null = null

const LOOP_VERT = /* glsl */ `
  uniform vec3 uP0;
  uniform vec3 uP1;
  uniform vec3 uC0;
  uniform vec3 uC1;
  uniform float uRadius;
  uniform float uTime;
  uniform float uSeed;
  uniform float uWobble;
  varying float vS;
  varying float vFacing;
  void main() {
    float s = position.x;
    float o = 1.0 - s;
    // A cubic with two control points, so a loop can lean and bulge to one side.
    vec3 b = o * o * o * uP0 + 3.0 * o * o * s * uC0 + 3.0 * o * s * s * uC1 + s * s * s * uP1;
    vec3 d = normalize(3.0 * o * o * (uC0 - uP0) + 6.0 * o * s * (uC1 - uC0) + 3.0 * s * s * (uP1 - uC1));
    vec3 n1 = vec3(0.0, 0.0, 1.0);
    vec3 n2 = normalize(cross(d, n1));
    // Pinned at the footpoints, loose at the top: slow sway plus faster ripples, in two planes.
    float loose = sin(3.14159265 * s);
    float w1 = sin(s * 6.0 + uTime * 1.1 + uSeed) * 0.6 + sin(s * 15.0 - uTime * 2.3 + uSeed * 1.7) * 0.25;
    float w2 = sin(s * 9.0 - uTime * 1.6 + uSeed * 2.3) * 0.5 + sin(s * 21.0 + uTime * 3.1 + uSeed) * 0.15;
    b += (n1 * w1 + n2 * w2) * uWobble * loose;
    // Thin at the surface, swollen and lumpy higher up; the cross-section twists along the loop.
    float r = uRadius * (0.35 + 0.65 * pow(loose, 0.6)) * (1.0 + 0.3 * sin(s * 23.0 + uTime * 4.0 + uSeed * 3.0));
    float twist = s * 7.0 + uTime * 0.8 + uSeed;
    vec3 side = (n1 * cos(twist) - n2 * sin(twist)) * position.y + (n1 * sin(twist) + n2 * cos(twist)) * position.z;
    vec4 mv = modelViewMatrix * vec4(b + side * r, 1.0);
    vFacing = abs(dot(normalize(normalMatrix * side), normalize(-mv.xyz)));
    vS = s;
    gl_Position = projectionMatrix * mv;
  }`

const LOOP_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uFlow;
  uniform float uBeads;
  uniform float uGrow;
  uniform float uTime;
  uniform float uSeed;
  varying float vS;
  varying float vFacing;
  void main() {
    // The loop fills from both footpoints towards the apex, with a soft, bright front.
    float reach = min(vS, 1.0 - vS) * 2.0;
    if (reach > uGrow) discard;
    float front = smoothstep(uGrow - 0.12, uGrow, reach);
    // Uneven brightness that crawls along the loop.
    float flicker = 0.65 + 0.35 * sin(vS * 37.0 + uTime * 7.0 + uSeed) * sin(vS * 13.0 - uTime * 4.0 + uSeed * 2.0);
    // Knots of plasma draining down both legs.
    float bead = pow(max(0.0, sin((reach * 6.0 + uFlow) * 6.2831853)), 14.0) * uBeads;
    float a = uAlpha * (0.25 + 0.75 * vFacing) * flicker * (1.0 + front * 0.8);
    // Hotter (whiter) low down, redder at the top.
    vec3 hot = mix(vec3(1.0, 0.92, 0.7), uColor, smoothstep(0.0, 0.7, reach));
    gl_FragColor = vec4(mix(hot, vec3(1.0, 0.95, 0.8), bead + front * 0.5), min(1.0, a + bead * uAlpha));
  }`

const CME_VERT = /* glsl */ `
  attribute float aV;
  attribute float aT0;
  attribute float aDur;
  attribute float aSize;
  attribute float aSeed;
  uniform float uT;
  uniform float uR;
  uniform float uScale;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying float vV;
  void main() {
    float u = (uT - aT0) / aDur;
    vV = aV;
    if (u < 0.0 || u > 1.0) {
      vAlpha = 0.0;
      gl_PointSize = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    // Fast at first, then dragging, like ejecta slowing in the solar wind.
    float travel = 1.0 - pow(1.0 - u, 2.2);
    float d = uR * (1.0 + travel * aV * 4.0);
    vec3 side = normalize(cross(position, abs(position.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 up = normalize(cross(position, side));
    // Curling streamers rather than straight rays.
    vec3 p = position * d + (side * sin(u * 7.0 + aSeed * 5.0) + up * cos(u * 5.0 + aSeed * 3.0)) * 0.08 * d * u;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aSize * (1.0 - u * 0.6) * uScale / -mv.z, 1.0, 10.0 * uPixelRatio);
    vAlpha = (1.0 - u) * (1.0 - u) * 0.9;
    gl_Position = projectionMatrix * mv;
  }`

const CME_FRAG = /* glsl */ `
  varying float vAlpha;
  varying float vV;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    gl_FragColor = vec4(1.0, (150.0 + vV * 50.0) / 255.0, (70.0 + vV * 20.0) / 255.0, vAlpha * smoothstep(0.5, 0.05, r));
  }`

/** Three strokes per loop: a wide faint halo, a middle body and a thin bright core. */
const LAYERS = [
  { width: 0.3, alpha: 0.1 },
  { width: 0.14, alpha: 0.3 },
  { width: 0.05, alpha: 0.85 },
]

type Loop = {
  meshes: Mesh[]
  materials: ShaderMaterial[]
  t0: number
  dur: number
  height: number
  /** 0 for a loop that stays closed; above 0 it breaks open and erupts. */
  erupt: number
  /** Footpoints and control points in the loop's own plane, before rising. */
  p0: Vector3
  p1: Vector3
  c0: Vector3
  c1: Vector3
  flowSpeed: number
}
type Burst = { t0: number; end: number; loops: Loop[]; cme: Points | null; cmeMaterial: ShaderMaterial | null }

const rand = (min: number, max: number) => min + Math.random() * (max - min)

export class SolarFlares {
  /** Sits at the sun's centre, inside its star system. */
  readonly group = new Group()
  private readonly bursts: Burst[] = []
  private lastTrigger = -Infinity
  private lastStrength = 0

  constructor(private readonly radius: number) {
    this.group.name = 'flares'
  }

  /** A burst at `t` seconds. `toCamera` points from the sun to the camera in the system's space, so
   *  the loops and ejecta favour the limb, where they show against the sky. `strength` 0..1: a click
   *  is 1; the sun's own random flares are often smaller, and only strong ones throw out a CME. */
  trigger(t: number, toCamera: Vector3, strength = 1): void {
    this.lastTrigger = t
    this.lastStrength = strength
    const eye = toCamera.clone().normalize()
    const R = this.radius
    sharedLoop ??= loopGeometry()
    // Loops cluster around one active region, as on the real sun, with a straggler now and then.
    const region = limbDirection(eye)
    const loops: Loop[] = []
    const n = Math.max(1, Math.round(rand(1, 3) + strength * rand(1, 4)))
    for (let i = 0; i < n; i++) {
      const normal = Math.random() < 0.8 ? near(region, 0.45) : limbDirection(eye)
      let tangent = new Vector3().crossVectors(normal, eye).add(randomUnit().multiplyScalar(0.8))
      tangent.addScaledVector(normal, -tangent.dot(normal))
      if (tangent.lengthSq() < 1e-6) tangent = new Vector3(1, 0, 0).cross(normal)
      tangent.normalize()
      const basis = new Matrix4().makeBasis(tangent, normal, new Vector3().crossVectors(tangent, normal))
      // Footpoints a random distance apart, not symmetric; control points lean the loop over.
      const a0 = rand(0.08, 0.3), a1 = rand(0.08, 0.3)
      const lean = rand(-0.5, 0.5) * R
      const loop: Loop = {
        meshes: [],
        materials: [],
        t0: t + rand(0, 0.9) * (i === 0 ? 0 : 1),
        dur: rand(2.2, 5.0) * (0.7 + strength * 0.5),
        height: rand(0.5, 2.6) * (0.6 + strength * 0.6),
        erupt: Math.random() < 0.15 + strength * 0.25 ? rand(0.6, 1.4) : 0,
        p0: new Vector3(-Math.sin(a0) * R, Math.cos(a0) * R, 0),
        p1: new Vector3(Math.sin(a1) * R, Math.cos(a1) * R, 0),
        c0: new Vector3(-Math.sin(a0) * R * rand(0.6, 1.6) + lean, R, rand(-0.3, 0.3) * R),
        c1: new Vector3(Math.sin(a1) * R * rand(0.6, 1.6) + lean, R, rand(-0.3, 0.3) * R),
        flowSpeed: rand(4, 12),
      }
      const seed = rand(0, 100)
      const wobble = rand(0.04, 0.16) * R
      const thickness = rand(0.7, 1.4)
      LAYERS.forEach((layer, k) => {
        const a = layer.alpha
        const material = new ShaderMaterial({
          uniforms: {
            uP0: { value: loop.p0.clone() },
            uP1: { value: loop.p1.clone() },
            uC0: { value: loop.c0.clone() },
            uC1: { value: loop.c1.clone() },
            uRadius: { value: Math.max(0.1, layer.width * R * thickness) },
            uColor: { value: new Color().setRGB(1, (110 + a * 110) / 255, (40 + a * 120) / 255) },
            uAlpha: { value: 0 },
            uFlow: { value: 0 },
            uBeads: { value: k === LAYERS.length - 1 ? 1 : 0 },
            uGrow: { value: 0 },
            uTime: { value: 0 },
            uSeed: { value: seed },
            uWobble: { value: wobble },
          },
          vertexShader: LOOP_VERT,
          fragmentShader: LOOP_FRAG,
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
        })
        const mesh = new Mesh(sharedLoop!, material)
        mesh.frustumCulled = false
        mesh.quaternion.setFromRotationMatrix(basis)
        mesh.visible = false
        loop.meshes.push(mesh)
        loop.materials.push(material)
        this.group.add(mesh)
      })
      loops.push(loop)
    }

    let end = t
    for (const loop of loops) end = Math.max(end, loop.t0 + loop.dur)
    let cme: Points | null = null
    let cmeMaterial: ShaderMaterial | null = null
    if (strength > 0.65) {
      // Most ejecta leave in a cone from the active region; a faint few go anywhere along the limb.
      const count = Math.round(rand(80, 200) * strength)
      const dirs = new Float32Array(count * 3)
      const v = new Float32Array(count), t0 = new Float32Array(count), dur = new Float32Array(count)
      const size = new Float32Array(count), seed = new Float32Array(count)
      const spread = rand(0.25, 0.6)
      for (let i = 0; i < count; i++) {
        const inCone = Math.random() < 0.85
        ;(inCone ? near(region, spread) : limbDirection(eye)).toArray(dirs, i * 3)
        v[i] = inCone ? rand(0.6, 2.4) : rand(0.3, 1.0)
        t0[i] = rand(0, 0.5)
        dur[i] = rand(1.6, 3.6)
        size[i] = rand(0.6, 2.4) * 0.35 * (inCone ? 1 : 0.6)
        seed[i] = rand(0, 6)
        end = Math.max(end, t + t0[i]! + dur[i]!)
      }
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(dirs, 3))
      geometry.setAttribute('aV', new BufferAttribute(v, 1))
      geometry.setAttribute('aT0', new BufferAttribute(t0, 1))
      geometry.setAttribute('aDur', new BufferAttribute(dur, 1))
      geometry.setAttribute('aSize', new BufferAttribute(size, 1))
      geometry.setAttribute('aSeed', new BufferAttribute(seed, 1))
      cmeMaterial = new ShaderMaterial({
        uniforms: { uT: { value: 0 }, uR: { value: R }, uScale: uPointScale, uPixelRatio },
        vertexShader: CME_VERT,
        fragmentShader: CME_FRAG,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      })
      cme = new Points(geometry, cmeMaterial)
      cme.frustumCulled = false
      this.group.add(cme)
    }
    this.bursts.push({ t0: t, end, loops, cme, cmeMaterial })
  }

  /** Right after a burst up to 1 for a full one, fading to 0 in 0.9 s: brightens the sun and its glow. */
  flash(t: number): number {
    return Math.max(0, 1 - (t - this.lastTrigger) / 0.9) * this.lastStrength
  }

  get active(): boolean {
    return this.bursts.length > 0
  }

  update(t: number): void {
    const R = this.radius
    const c0 = new Vector3(), c1 = new Vector3(), p1 = new Vector3()
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i]!
      if (t > burst.end) {
        this.remove(burst)
        this.bursts.splice(i, 1)
        continue
      }
      if (burst.cmeMaterial) burst.cmeMaterial.uniforms.uT!.value = t - burst.t0
      for (const loop of burst.loops) {
        const u = (t - loop.t0) / loop.dur
        const shown = u >= 0 && u <= 1
        for (const mesh of loop.meshes) mesh.visible = shown
        if (!shown) continue
        // Fills up from the footpoints in the first third, swells, then fades from the top down.
        const grow = Math.min(1, u * 3.2)
        const rise = Math.sin((Math.min(1, u * 1.5) * Math.PI) / 2)
        const fade = u < 0.6 ? 1 : 1 - Math.pow((u - 0.6) / 0.4, 1.5)
        // An erupting loop keeps climbing and tears one leg loose from the surface.
        const climb = loop.height * rise + loop.erupt * Math.max(0, u - 0.35) * 4
        const lift = R * (1 + climb)
        c0.set(loop.c0.x, lift, loop.c0.z)
        c1.set(loop.c1.x, lift * (1 + loop.erupt * 0.15), loop.c1.z)
        const tear = loop.erupt * Math.max(0, u - 0.45) * 2.5
        p1.copy(loop.p1).multiplyScalar(1 + tear)
        LAYERS.forEach((layer, k) => {
          const uniforms = loop.materials[k]!.uniforms
          ;(uniforms.uC0!.value as Vector3).copy(c0)
          ;(uniforms.uC1!.value as Vector3).copy(c1)
          ;(uniforms.uP1!.value as Vector3).copy(p1)
          uniforms.uAlpha!.value = layer.alpha * fade
          uniforms.uFlow!.value = u * loop.flowSpeed
          uniforms.uGrow!.value = grow
          uniforms.uTime!.value = t
        })
      }
    }
  }

  dispose(): void {
    for (const burst of this.bursts.splice(0)) this.remove(burst)
  }

  private remove(burst: Burst): void {
    for (const loop of burst.loops) {
      for (const mesh of loop.meshes) this.group.remove(mesh)
      for (const material of loop.materials) material.dispose()
    }
    if (burst.cme) {
      this.group.remove(burst.cme)
      burst.cme.geometry.dispose()
    }
    burst.cmeMaterial?.dispose()
  }
}

function randomUnit(): Vector3 {
  const u = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u)
  return new Vector3(Math.cos(phi) * s, u, Math.sin(phi) * s)
}

/** A random direction within about `spread` radians of `dir`. */
function near(dir: Vector3, spread: number): Vector3 {
  const d = dir.clone().addScaledVector(randomUnit(), Math.random() * spread)
  return d.lengthSq() < 1e-6 ? dir.clone() : d.normalize()
}

/** A random direction, mostly sideways to the eye so it reads against the sky rather than the disc. */
function limbDirection(eye: Vector3): Vector3 {
  const d = randomUnit()
  d.addScaledVector(eye, -d.dot(eye) * 0.85)
  return d.lengthSq() < 1e-6 ? randomUnit() : d.normalize()
}
