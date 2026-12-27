// The galaxy backdrop, ported from the mockup: an imperfect swirl of seeded points (uneven arms, a
// short spur, a bar, star-forming knots, a warp and gaps), a glowing core, the glow along the arms,
// dark dust lanes on their inner edge, a dark nebula, and layered coloured nebulae. Built once; the
// scene turns it slowly. The blobs are instanced billboards: one draw call per layer. The nebulae
// and the dark nebula are torn into clouds by a noise texture (nebula.ts, shaders/nebula.frag).
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  type Blending,
  type IUniform,
  Vector4,
  Vector3,
} from 'three'
import { hashString } from '../palette'
import { display } from './post'
import glowFrag from './shaders/glow.frag?raw'
import glowVert from './shaders/glow.vert?raw'
import nebulaFrag from './shaders/nebula.frag?raw'
import nebulaVert from './shaders/nebula.vert?raw'
import { nebulaTexture } from './nebula'
import { glowTexture } from './textures'
import { uForm, uTime } from './uniforms'

// ---------- seeded noise (same as the mockup) ----------

/** Park–Miller: the galaxy looks the same on every load. */
export function seededRandom(seed: number): () => number {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
const smooth = (t: number) => t * t * (3 - 2 * t)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function noise3(x: number, y: number, z: number): number {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
  const u = smooth(x - X), v = smooth(y - Y), w = smooth(z - Z)
  const c = (i: number, j: number, k: number) => hash3(X + i, Y + j, Z + k)
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  )
}

export function fbm(x: number, y: number, z: number, octaves = 5): number {
  let sum = 0, amp = 0.5, freq = 1
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq)
    freq *= 2.03
    amp *= 0.5
  }
  return sum / (1 - Math.pow(0.5, octaves))
}

// ---------- the swirl's shape ----------

export type Arm = { off: number; pitch: number; w: number; rmax: number }

/** Uneven arms: two strong, one weak, one short spur. */
export const ARMS: readonly Arm[] = [
  { off: 0, pitch: 1.95, w: 1, rmax: 600 },
  { off: 2.25, pitch: 1.7, w: 0.85, rmax: 560 },
  { off: 4.1, pitch: 2.15, w: 0.6, rmax: 470 },
  { off: 5.3, pitch: 1.4, w: 0.25, rmax: 280 },
]

export const armAngle = (arm: Arm, r: number) => arm.off + Math.log(r / 30) * arm.pitch + Math.sin(r * 0.021 + arm.off * 3) * 0.22
export const warp = (x: number, z: number) => Math.sin(Math.atan2(z, x) + 0.6) * Math.hypot(x, z) * 0.045

/** Where a project's star sits: on one of the three long arms, at a radius from its name. */
export function starPosition(project: string): Vector3 {
  const h = hashString(project)
  const arm = ARMS[h % 3]!
  const r = 170 + ((h >>> 4) % 1000) / 1000 * 330
  const a = armAngle(arm, r)
  const x = Math.cos(a) * r * 1.07
  const z = Math.sin(a) * r * 0.95
  return new Vector3(x, warp(x, z) + 6, z)
}

// ---------- points ----------

class PointCloud {
  readonly positions: number[] = []
  readonly tints: number[] = []
  readonly sizes: number[] = []
  private readonly color = new Color()

  add(x: number, y: number, z: number, size: number, hue: number, sat: number, light: number, alpha: number): void {
    this.color.setHSL((((hue % 360) + 360) % 360) / 360, sat, Math.min(1, light))
    this.positions.push(x, y, z)
    this.tints.push(this.color.r, this.color.g, this.color.b, alpha)
    this.sizes.push(size)
  }

  build(material: ShaderMaterial): Points {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    geometry.setAttribute('tint', new BufferAttribute(new Float32Array(this.tints), 4))
    geometry.setAttribute('size', new BufferAttribute(new Float32Array(this.sizes), 1))
    return new Points(geometry, material)
  }
}

/** Round, soft points with their own size and alpha; `uScale` turns size into pixels at a distance.
 *  `swirl`: the disc's stars form on page load by sweeping out from the core along the spiral (see
 *  `uForm`); without it (the sky) the points only fade in. */
export function pointMaterial(swirl = false): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uScale: { value: 2200 }, uMaxSize: { value: 4 }, uOpacity: { value: 1 }, uForm, uSwirl: { value: swirl ? 1 : 0 } },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec4 tint;
      uniform float uScale;
      uniform float uMaxSize;
      uniform float uForm;
      uniform float uSwirl;
      varying vec4 vTint;
      void main() {
        vTint = tint;
        vec3 p = position;
        float grow = 1.0;
        if (uSwirl > 0.5 && uForm < 1.0) {
          // Per star: a fixed random number, and how far the front has reached it. Inner stars go
          // first; each has its own small delay, so the front is ragged rather than a ring.
          float h = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float r = length(position.xz);
          float x = clamp((uForm - (0.06 + 0.62 * clamp(r / 700.0, 0.0, 1.0) + h * 0.08)) / 0.24, 0.0, 1.0);
          float e = 1.0 - pow(1.0 - x, 3.0);
          // Swirl in from near the core: turned back along the spiral, pulled in, scattered in height.
          float back = (1.0 - e) * (2.2 + r * 0.004 + h * 0.9);
          float c = cos(back), s = sin(back);
          p.xz = mat2(c, s, -s, c) * position.xz * mix(0.1 + h * 0.15, 1.0, e);
          p.y = mix((h - 0.5) * 50.0, position.y, e);
          // Brighter and larger on the way, settling as it lands.
          grow = 1.0 + 6.0 * e * (1.0 - e);
          vTint.a *= smoothstep(0.0, 0.2, x);
        } else if (uSwirl < 0.5) {
          vTint.a *= clamp(uForm * 2.5, 0.0, 1.0);
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(size * grow * uScale / -mv.z, 1.0, uMaxSize * grow);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec4 vTint;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        if (r > 0.5) discard;
        gl_FragColor = vec4(vTint.rgb, vTint.a * uOpacity * smoothstep(0.5, 0.15, r));
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

// ---------- blobs: instanced soft billboards ----------

/** `cloud`: shaped by the nebula texture (nebula.frag) instead of plain round glows; `glowing`
 *  gas gets filaments, dust lanes and hot cores, a dark cloud only the ragged shape. */
type BlobLayer = { blending: Blending; mid: number; pulse: number; order: number; cloud?: 'glowing' | 'dark' }

/** World units per repeat of the nebula texture. */
const NEBULA_TILE = 640

class BlobField {
  readonly centers: number[] = []
  readonly sizes: number[] = []
  readonly tints: number[] = []
  readonly phases: number[] = []

  /** `rgb` as the mockup's "r,g,b" string or a Color; `radius` in world units. */
  add(x: number, y: number, z: number, radius: number, rgb: string | Color, alpha: number, phase = 0): void {
    const c = typeof rgb === 'string' ? new Color().setRGB(...(rgb.split(',').map((n) => Number(n) / 255) as [number, number, number])) : rgb
    this.centers.push(x, y, z)
    this.sizes.push(radius)
    this.tints.push(c.r, c.g, c.b, alpha)
    this.phases.push(phase)
  }

  build(layer: BlobLayer): { mesh: Mesh; material: ShaderMaterial } {
    const base = new PlaneGeometry(1, 1)
    const geometry = new InstancedBufferGeometry()
    geometry.index = base.index
    geometry.setAttribute('position', base.getAttribute('position'))
    geometry.setAttribute('aCenter', new InstancedBufferAttribute(new Float32Array(this.centers), 3))
    geometry.setAttribute('aSize', new InstancedBufferAttribute(new Float32Array(this.sizes), 1))
    geometry.setAttribute('aTint', new InstancedBufferAttribute(new Float32Array(this.tints), 4))
    geometry.setAttribute('aPhase', new InstancedBufferAttribute(new Float32Array(this.phases), 1))
    geometry.instanceCount = this.sizes.length
    const cloud: Record<string, IUniform> = layer.cloud
      ? {
          uNoise: { value: nebulaTexture() },
          uTile: { value: NEBULA_TILE },
          uGlowing: { value: layer.cloud === 'glowing' ? 1 : 0 },
          // A nebula storm (sky event): centre x, z and radius on the disc, strength; the ripple's front.
          uStorm: { value: new Vector4(0, 0, 1, 0) },
          uStormFront: { value: 0 },
        }
      : {}
    const material = new ShaderMaterial({
      uniforms: { uTime, uForm, uPulse: { value: layer.pulse }, uMid: { value: layer.mid }, uOpacity: { value: 1 }, ...cloud },
      vertexShader: layer.cloud ? nebulaVert : glowVert,
      fragmentShader: layer.cloud ? nebulaFrag : glowFrag,
      transparent: true,
      depthWrite: false,
      blending: layer.blending,
    })
    const mesh = new Mesh(geometry, material)
    // The instances spread far beyond the base quad's bounds.
    mesh.frustumCulled = false
    mesh.renderOrder = layer.order
    return { mesh, material }
  }
}

/** Draw order inside the disc, as the mockup paints: nebulae, stars, arm glow, core, dust, dark nebula. */
const ORDER = { nebulae: 0, stars: 1, armGlow: 2, core: 3, dust: 4, darkNebula: 5 } as const
/** Star systems and endings draw over the whole backdrop. */
export const BODIES_ORDER = 10

export type Galaxy = {
  /** The disc: swirl, core and nebulae; the scene turns it and puts the stars in it. */
  disc: Group
  /** Far background stars, still while the disc turns. */
  sky: Points
  /** Every point material, so the scene can set pixel scale and dim the disc in a system view. */
  materials: ShaderMaterial[]
  /** The blob layers' materials (arm glow, dust, nebulae), dimmed with the disc. */
  blobs: ShaderMaterial[]
  /** The core glow and its haze, which ignite first when the galaxy forms. */
  core: Sprite[]
  /** The star-forming knots on the arms, in the disc's frame (sky event: star birth). */
  knots: { at: Vector3; pink: boolean }[]
}

/** The coloured nebulae: where each sits on the disc and its two colours. */
export const NEBULAE = [
  { x: -540, z: -250, c: ['255,70,160', '120,60,255'] },
  { x: 480, z: -400, c: ['60,180,255', '40,255,200'] },
  { x: 360, z: 460, c: ['150,90,255', '255,90,140'] },
  { x: -430, z: 470, c: ['255,140,60', '255,70,90'] },
] as const

/** A random point on one of the three long arms, in the disc's frame, between `rmin` and the
 *  arm's end: where a star could be. */
export function armPoint(random: () => number = Math.random, rmin = 140): Vector3 {
  const arm = ARMS[Math.floor(random() * 3)]!
  const r = rmin + random() * (arm.rmax * 0.9 - rmin)
  const a = armAngle(arm, r) + (random() - 0.5) * 0.12
  const x = Math.cos(a) * r * 1.07, z = Math.sin(a) * r * 0.95
  return new Vector3(x, warp(x, z), z)
}

export function buildGalaxy(seed = 7): Galaxy {
  const rnd = seededRandom(seed)
  const totalW = ARMS.reduce((sum, arm) => sum + arm.w, 0)
  const pickArm = () => {
    let x = rnd() * totalW
    for (const arm of ARMS) if ((x -= arm.w) < 0) return arm
    return ARMS[0]!
  }
  const cloud = new PointCloud()

  // Arms, with gaps where the noise is low.
  for (let i = 0; i < 11000; i++) {
    const arm = pickArm()
    const r = 30 + Math.pow(rnd(), 1.45) * arm.rmax
    if (fbm(r * 0.012, arm.off, 3, 3) < 0.36 && rnd() < 0.7) continue
    const a = armAngle(arm, r) + (rnd() - 0.5) * (0.75 - r / 1100) * (1 + rnd())
    const x = Math.cos(a) * r * 1.07 + (rnd() - 0.5) * 22
    const z = Math.sin(a) * r * 0.95 + (rnd() - 0.5) * 22
    const hue = 205 + rnd() * 60 - r / 14 + (rnd() < 0.08 ? 120 : 0)
    const y = warp(x, z) + (rnd() - 0.5) * 12 * (1 - r / 700)
    cloud.add(x, y, z, rnd() * 1.3 + 0.3, hue, 0.75, (68 + rnd() * 28) / 100, 0.2 + rnd() * 0.65)
  }
  // The bar: a tilted, warm ellipse of old stars.
  const ca = Math.cos(0.5), sa = Math.sin(0.5)
  for (let i = 0; i < 1400; i++) {
    const a = rnd() * 2 * Math.PI, r = Math.pow(rnd(), 2.2) * 110
    const x = Math.cos(a) * r * 1.6, z = Math.sin(a) * r * 0.7
    cloud.add(x * ca - z * sa, (rnd() - 0.5) * 26 * (1 - r / 120), x * sa + z * ca, rnd() * 1.2 + 0.4, 30 + rnd() * 25, 0.9, (75 + rnd() * 20) / 100, 0.3 + rnd() * 0.5)
  }
  // The halo: faint stars around the disc.
  for (let i = 0; i < 700; i++) {
    const a = rnd() * 7, r = 80 + rnd() * 650
    cloud.add(Math.cos(a) * r, (rnd() - 0.5) * 120, Math.sin(a) * r, rnd() + 0.3, 220, 0.3, 0.85, 0.1 + rnd() * 0.3)
  }
  // Star-forming knots: pink and blue clumps on the arms.
  const knots: { at: Vector3; pink: boolean }[] = []
  for (let n = 0; n < 34; n++) {
    const arm = pickArm(), r = 70 + rnd() * arm.rmax * 0.85, a = armAngle(arm, r) + (rnd() - 0.5) * 0.2
    const cx = Math.cos(a) * r * 1.07, cz = Math.sin(a) * r * 0.95, pink = rnd() < 0.55, count = 10 + rnd() * 30
    knots.push({ at: new Vector3(cx, warp(cx, cz), cz), pink })
    for (let i = 0; i < count; i++) {
      cloud.add(cx + (rnd() - 0.5) * 18, warp(cx, cz), cz + (rnd() - 0.5) * 18, rnd() * 1.6 + 0.6, pink ? 330 : 200, pink ? 0.9 : 1, pink ? 0.75 : 0.82, 0.4 + rnd() * 0.5)
    }
  }

  // Dust lanes: dark blobs just inside the three long arms, broken up by noise. The random draws
  // follow the mockup's order, so the lanes, nebulae and dark nebula sit where they do there.
  const dust = new BlobField()
  const black = new Color().setRGB(3 / 255, 2 / 255, 6 / 255)
  for (let i = 0; i < 900; i++) {
    const arm = ARMS[Math.floor(rnd() * 3)]!, r = 60 + Math.pow(rnd(), 1.2) * arm.rmax * 0.8
    if (fbm(r * 0.02, arm.off + 5, 1, 3) < 0.42) continue
    const a = armAngle(arm, r) - 0.16 + (rnd() - 0.5) * 0.08, x = Math.cos(a) * r * 1.07, z = Math.sin(a) * r * 0.95
    dust.add(x, warp(x, z) + 1, z, 4 + rnd() * 9, black, 0.05 + rnd() * 0.12)
  }

  // Arm glow: warm near the core, blue further out, fading along each arm, with the arms' gaps.
  const armGlow = new BlobField()
  for (const arm of ARMS) {
    for (let r = 40; r < arm.rmax; r += 14) {
      if (fbm(r * 0.012, arm.off, 3, 3) < 0.33) continue
      const a = armAngle(arm, r), x = Math.cos(a) * r * 1.07, z = Math.sin(a) * r * 0.95
      armGlow.add(x, warp(x, z), z, 30 + r * 0.06, r < 200 ? '255,200,150' : '140,170,255', 0.045 * arm.w * (1.2 - r / arm.rmax))
    }
  }
  // The mockup draws 300 screen-space background stars here; the sky shell below replaces them,
  // but their draws are kept so what follows matches the mockup.
  for (let i = 0; i < 300 * 4; i++) rnd()

  // Nebulae, layered: the mockup's seven coloured blobs each, plus broad faint veils behind and a
  // few small bright knots in front, at different heights so they part as the camera moves.
  const nebulae = new BlobField()
  for (const n of NEBULAE) {
    for (let i = 0; i < 7; i++) {
      const dx = (rnd() - 0.5) * 320, dz = (rnd() - 0.5) * 220, r = 70 + rnd() * 190, a = 0.05 + rnd() * 0.09, ph = rnd() * 6
      nebulae.add(n.x + dx, -40, n.z + dz, r, n.c[i % 2]!, a, ph)
    }
  }
  // The dark nebula: an opaque cloud against the far side of the disc.
  const darkNebula = new BlobField()
  const dark = new Color().setRGB(2 / 255, 2 / 255, 5 / 255)
  for (let i = 0; i < 6; i++) {
    darkNebula.add(120 + (rnd() - 0.5) * 260, -20, -560 + (rnd() - 0.5) * 140, 60 + rnd() * 110, dark, 0.55)
  }
  for (const n of NEBULAE) {
    for (let i = 0; i < 4; i++) {
      nebulae.add(n.x + (rnd() - 0.5) * 420, -70 + rnd() * 20, n.z + (rnd() - 0.5) * 300, 200 + rnd() * 140, n.c[(i + 1) % 2]!, 0.018 + rnd() * 0.02, rnd() * 6)
    }
    for (let i = 0; i < 5; i++) {
      nebulae.add(n.x + (rnd() - 0.5) * 240, -30 + rnd() * 25, n.z + (rnd() - 0.5) * 160, 22 + rnd() * 30, n.c[i % 2]!, 0.1 + rnd() * 0.08, rnd() * 6)
    }
  }

  const discMaterial = pointMaterial(true)
  const disc = new Group()
  disc.name = 'galaxy-disc'
  const stars = cloud.build(discMaterial)
  stars.renderOrder = ORDER.stars
  disc.add(stars)

  // The core glow: a hot centre inside a wider warm haze.
  const core = glowSprite(new Color('rgb(255,225,185)'), 0.6, 300, new Vector3(0, 0, 0))
  const haze = glowSprite(new Color('rgb(255,170,100)'), 0.25, 520, new Vector3(0, 0, 0))
  core.renderOrder = haze.renderOrder = ORDER.core
  disc.add(haze, core)

  const layers = [
    nebulae.build({ blending: AdditiveBlending, mid: 0.35, pulse: 0.06, order: ORDER.nebulae, cloud: 'glowing' }),
    armGlow.build({ blending: AdditiveBlending, mid: 0.4, pulse: 0, order: ORDER.armGlow }),
    dust.build({ blending: NormalBlending, mid: 1, pulse: 0, order: ORDER.dust }),
    darkNebula.build({ blending: NormalBlending, mid: 0.4, pulse: 0, order: ORDER.darkNebula, cloud: 'dark' }),
  ]
  for (const layer of layers) disc.add(layer.mesh)

  // The sky: a still shell of background stars.
  const sky = new PointCloud()
  for (let i = 0; i < 1500; i++) {
    const u = rnd() * 2 - 1, phi = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u), R = 3000
    sky.add(Math.cos(phi) * s * R, u * R, Math.sin(phi) * s * R, rnd() * 1.4 + 0.6, 220, 0.2, 0.92, rnd() * 0.7)
  }
  const skyMaterial = pointMaterial()
  const skyPoints = sky.build(skyMaterial)
  skyPoints.renderOrder = -1

  return { disc, sky: skyPoints, materials: [discMaterial, skyMaterial], blobs: layers.map((l) => l.material), core: [core, haze], knots }
}

export function glowSprite(color: Color, opacity: number, size: number, at: Vector3): Sprite {
  const sprite = new Sprite(
    display(new SpriteMaterial({ map: glowTexture(), color, opacity, transparent: true, depthWrite: false, blending: AdditiveBlending })),
  )
  sprite.scale.setScalar(size)
  sprite.position.copy(at)
  return sprite
}
