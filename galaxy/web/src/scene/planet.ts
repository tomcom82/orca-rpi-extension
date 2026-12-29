// A worktree's task as a planet on its age-ring orbit, an ellipse it runs round by Kepler's laws. Its surface is drawn on the GPU from 3D noise
// in object space: gas bands, continents, lava or ice, picked from a hash of the task id. It spins
// on a tilted axis (spin as a uniform, tilt in the model matrix) and is lit by its own sun only.
// A status ring around it pulses yellow when the task is ready for review. While an agent in the
// worktree is working, a bright worker moon races around it with a fading comet trail. The R key
// hides both (and a flyby starts with them hidden), leaving a clean planet.
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  Vector4,
} from 'three'
import type { TaskView } from '@protocol'
import { COLORS, hashString, planetLook, type PlanetKind } from '../palette'
import { statusOf, type TaskStatus } from '../state'
import { keplerAt, ringOrbits, type RingOrbit } from './orbit'
import { display } from './post'
import atmosphereFrag from './shaders/atmosphere.frag?raw'
import atmosphereVert from './shaders/atmosphere.vert?raw'
import bodyVert from './shaders/body.vert?raw'
import gasFrag from './shaders/gas.frag?raw'
import iceFrag from './shaders/ice.frag?raw'
import lavaFrag from './shaders/lava.frag?raw'
import noise from './shaders/noise.glsl?raw'
import planetLight from './shaders/planet.glsl?raw'
import rockFrag from './shaders/rock.frag?raw'
import { glowTexture, ringTexture } from './textures'
import { shaderColor, spriteColor, uDetail, uTime } from './uniforms'

/** What a click on a 3D object means; kept in `userData.pick` of the hit meshes. */
export type Pick3D =
  | { kind: 'star'; project: string }
  | { kind: 'sun'; project: string }
  | { kind: 'planet'; project: string; taskId: string }

const bodyGeometry = new SphereGeometry(1, 64, 48)
const hitGeometry = new SphereGeometry(1, 10, 8)
/** The atmosphere shell, in body radii. */
const ATMOSPHERE_SCALE = 1.12
const atmosphereGeometry = new SphereGeometry(1, 48, 32)
const hitMaterial = new MeshBasicMaterial({ visible: false })
const TILTS = [0.4, -0.25, 0.15, 0.55, -0.1]

const STATUS_COLOR: Record<TaskStatus, string> = { ready: COLORS.ready, done: COLORS.done, working: COLORS.work, busy: COLORS.busy }

/** The worker moon: laps per second, orbit in planet radii, trail length and the time it spans. */
const MOON_LAPS = 0.85
const MOON_ORBIT = 1.9
const TRAIL_POINTS = 48
const TRAIL_SECONDS = 0.45
const MOON_COLOR = new Color('#d6ecff')

/** Where the worker moon is at `t` seconds, in the planet's frame: a tilted circle. */
export function moonAt(t: number, radius: number, tilt: number, out = new Vector3()): Vector3 {
  const a = t * MOON_LAPS * Math.PI * 2
  const r = radius * MOON_ORBIT
  const x = Math.cos(a) * r
  const z = Math.sin(a) * r
  return out.set(x, z * Math.sin(tilt), z * Math.cos(tilt))
}

const SURFACES: Record<PlanetKind, string> = { gas: gasFrag, rock: rockFrag, lava: lavaFrag, ice: iceFrag }

/** What a kind's `surface()` fills in, for the lighting in planet.glsl. */
const SURFACE_STRUCT = /* glsl */ `
struct Surface {
  vec3 col;       // colour, 0..255
  float emissive; // 0..1: glows by itself (lava cracks)
  float height;   // relief, in body radii
  float gloss;    // 0..1: how strongly the sun glints off it
  float shine;    // the glint's tightness (Blinn-Phong exponent)
  vec3 night;     // light of its own on the night side (cities), 0..1
  float cloud;    // 0..1: cloud cover
};`

/** One compiled program per kind: the materials differ only in uniforms. */
function planetFragment(kind: PlanetKind): string {
  return [
    'uniform vec3 uPal[4];',
    'uniform float uOff;',
    'uniform float uTime;',
    'uniform float uWet;',
    'uniform vec3 uLightObj;',
    'varying vec3 vObj;',
    noise,
    SURFACE_STRUCT,
    SURFACES[kind],
    planetLight,
  ].join('\n')
}

/** The air around a planet: its colour (display values) and how much of it there is. A rocky world
 *  is wet when its lowlands are blue: seas that glint, a blue sky and city lights. */
export function atmosphereOf(kind: PlanetKind, palette: [number, number, number][]): { color: Vector3; strength: number; wet: boolean } {
  const [low, , light] = palette
  const wet = kind === 'rock' && low![2] > low![0]
  switch (kind) {
    case 'rock':
      return wet ? { color: new Vector3(0.4, 0.65, 1), strength: 1, wet } : { color: new Vector3(0.85, 0.55, 0.35), strength: 0.55, wet }
    case 'gas':
      return { color: new Vector3(light![0] / 255, light![1] / 255, light![2] / 255), strength: 0.75, wet }
    case 'ice':
      return { color: new Vector3(0.65, 0.85, 1), strength: 0.45, wet }
    case 'lava':
      return { color: new Vector3(1, 0.42, 0.18), strength: 0.6, wet }
  }
}

export function planetMaterial(kind: PlanetKind, palette: [number, number, number][], offset: number, glow: Color): ShaderMaterial {
  const air = atmosphereOf(kind, palette)
  return new ShaderMaterial({
    uniforms: {
      uPal: { value: palette.map(([r, g, b]) => new Vector3(r, g, b)) },
      uOff: { value: offset },
      uTime,
      uDetail,
      uSpin: { value: 0 },
      uLight: { value: new Vector3() },
      uLightObj: { value: new Vector3(1, 0, 0) },
      uGlow: { value: glow.clone() },
      uHeat: { value: 0 },
      uWet: { value: air.wet ? 1 : 0 },
      uAtmo: { value: air.color },
      uAtmoStrength: { value: air.strength },
      uAurora: { value: 0 },
      uImpact: { value: new Vector4(0, 1, 0, 0) },
    },
    vertexShader: bodyVert,
    fragmentShader: planetFragment(kind),
  })
}

/** The shell of air past the planet's edge; shares the body's light position. */
function atmosphereMaterial(body: ShaderMaterial): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uLight: body.uniforms.uLight!,
      uAtmo: body.uniforms.uAtmo!,
      uAurora: body.uniforms.uAurora!,
      uStrength: { value: body.uniforms.uAtmoStrength!.value as number },
      uEdge: { value: Math.sqrt(1 - 1 / ATMOSPHERE_SCALE ** 2) },
    },
    vertexShader: atmosphereVert,
    fragmentShader: atmosphereFrag,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
}

/** `light` (world) as a direction in the surface's own frame (body.vert's vObj): into the body's
 *  local space, then turned by the spin as the shader turns the surface. */
export function lightInSurface(light: Vector3, body: Mesh, spin: number, out: Vector3): Vector3 {
  body.updateWorldMatrix(true, false)
  const local = body.worldToLocal(out.copy(light)).normalize()
  const c = Math.cos(spin), s = Math.sin(spin)
  return out.set(c * local.x - s * local.z, local.y, s * local.x + c * local.z)
}

export class Planet {
  /** Moves along the orbit; the body spins inside it. */
  readonly group = new Group()
  readonly radius: number
  readonly hit: Mesh
  private readonly body: Mesh
  private readonly material: ShaderMaterial
  private readonly air: Mesh<SphereGeometry, ShaderMaterial>
  private readonly airStrength: number
  private readonly halo: Sprite
  private readonly glow: Sprite
  private readonly spin: number
  /** The worker moon and its trail; shown only while an agent works. */
  private readonly moon: Sprite
  private readonly trail: Points
  private readonly moonTilt: number
  private task: TaskView
  private ring = 0
  private slot = 0
  private orbit: RingOrbit = ringOrbits(0)[0]!
  /** Set while the planet falls into its sun: the air and the status ring burn off. */
  private hot = false

  /** `glow` is the sun's "r,g,b" glow colour. */
  constructor(task: TaskView, glow: string) {
    this.task = task
    const h = hashString(task.id)
    const look = planetLook(task.id)
    this.radius = 2.6 + (h % 4) * 0.45
    this.spin = 0.35 + ((h >>> 3) % 4) * 0.18
    this.group.name = `planet:${task.id}`

    // The glow of the sun's colour around the planet, as in the mockup.
    this.glow = new Sprite(
      display(new SpriteMaterial({ map: glowTexture(), color: spriteColor(glow), opacity: 0.3, transparent: true, depthWrite: false, blending: AdditiveBlending })),
    )
    this.glow.scale.setScalar(this.radius * 2.9)
    this.group.add(this.glow)

    const tilt = new Group()
    tilt.rotation.z = TILTS[(h >>> 6) % TILTS.length]!
    this.material = planetMaterial(look.kind, look.surface, ((h >>> 10) % 1000) / 1000 * 40, shaderColor(glow))
    this.body = new Mesh(bodyGeometry, this.material)
    this.body.scale.setScalar(this.radius)
    tilt.add(this.body)
    this.group.add(tilt)
    this.air = new Mesh(atmosphereGeometry, atmosphereMaterial(this.material))
    this.air.scale.setScalar(this.radius * ATMOSPHERE_SCALE)
    this.airStrength = this.air.material.uniforms.uStrength!.value as number
    this.group.add(this.air)

    this.halo = new Sprite(display(new SpriteMaterial({ map: ringTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending })))
    this.group.add(this.halo)

    // Each planet's moon orbits on its own slant, so two busy planets do not move in step.
    this.moonTilt = 0.35 + ((h >>> 14) % 5) * 0.22
    this.moon = new Sprite(
      display(new SpriteMaterial({ map: glowTexture(), color: MOON_COLOR, transparent: true, depthWrite: false, blending: AdditiveBlending })),
    )
    this.moon.scale.setScalar(this.radius * 0.9)
    this.moon.visible = false
    this.group.add(this.moon)
    // The trail: points along the path the moon just took, fading to black (invisible when added).
    const trail = new BufferGeometry()
    trail.setAttribute('position', new BufferAttribute(new Float32Array(TRAIL_POINTS * 3), 3))
    const colors = new Float32Array(TRAIL_POINTS * 3)
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const fade = (1 - i / TRAIL_POINTS) ** 1.6
      colors.set([MOON_COLOR.r * fade, MOON_COLOR.g * fade, MOON_COLOR.b * fade], i * 3)
    }
    trail.setAttribute('color', new BufferAttribute(colors, 3))
    this.trail = new Points(
      trail,
      display(
        new PointsMaterial({
          map: glowTexture(),
          size: this.radius * 0.55,
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
        }),
      ),
    )
    this.trail.visible = false
    this.trail.frustumCulled = false
    this.group.add(this.trail)

    this.hit = new Mesh(hitGeometry, hitMaterial)
    this.hit.scale.setScalar(this.radius * 2.2)
    this.hit.userData.pick = { kind: 'planet', project: task.project, taskId: task.id } satisfies Pick3D
    this.group.add(this.hit)
  }

  get view(): TaskView {
    return this.task
  }

  /** `orbit` is the ellipse of age ring `ring`; `slot` spreads the ring's planets along it. */
  sync(task: TaskView, ring: number, slot: number, orbit: RingOrbit): void {
    this.task = task
    this.ring = ring
    this.slot = slot
    this.orbit = orbit
    ;(this.halo.material as SpriteMaterial).color.set(STATUS_COLOR[statusOf(task)])
  }

  /** Where on its ring the planet is at `t` seconds: direction from the sun and distance. */
  orbitAt(t: number): { angle: number; radius: number } {
    return keplerAt(this.orbit, this.slot * 2.3 + this.ring * 1.1 + t * this.orbit.motion)
  }

  /** `t` in seconds; `light` is the sun's world position. `clean`: just the planet, without its
   *  status ring or worker moon (R off, or a flyby). */
  update(t: number, light: Vector3, clean = false): void {
    const { angle, radius } = this.orbitAt(t)
    this.place(angle, radius, 1)
    this.turn(t, light)
    this.halo.visible = !clean && !this.hot
    const status = statusOf(this.task)
    const material = this.halo.material as SpriteMaterial
    if (status === 'ready') {
      // A quick pulse: waiting for you.
      const wave = Math.sin(t * 4)
      material.opacity = 0.5 + wave * 0.35
      this.halo.scale.setScalar(this.radius * (3 + wave * 0.15))
    } else {
      material.opacity = 0.6
      this.halo.scale.setScalar(this.radius * 2.7)
    }
    this.updateMoon(t, status === 'busy')
  }

  /** Races the worker moon around the planet and lays its trail along the path just taken. */
  private updateMoon(t: number, busy: boolean): void {
    const show = busy && this.halo.visible
    this.moon.visible = show
    this.trail.visible = show
    if (!show) return
    moonAt(t, this.radius, this.moonTilt, this.moon.position)
    // A faint flicker, as if it is busy.
    ;(this.moon.material as SpriteMaterial).opacity = 0.85 + Math.sin(t * 23) * 0.15
    const position = this.trail.geometry.getAttribute('position') as BufferAttribute
    const point = new Vector3()
    for (let i = 0; i < TRAIL_POINTS; i++) {
      moonAt(t - (i / TRAIL_POINTS) * TRAIL_SECONDS, this.radius, this.moonTilt, point)
      position.setXYZ(i, point.x, point.y, point.z)
    }
    position.needsUpdate = true
  }

  /** Puts the planet on its orbit plane, `scale` times its size. */
  place(angle: number, radius: number, scale: number): void {
    this.group.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    this.group.scale.setScalar(scale)
  }

  /** Spins the surface and points its light at the sun. */
  turn(t: number, light: Vector3): void {
    const spin = t * this.spin
    this.material.uniforms.uSpin!.value = spin
    ;(this.material.uniforms.uLight!.value as Vector3).copy(light)
    lightInSurface(light, this.body, spin, this.material.uniforms.uLightObj!.value as Vector3)
  }

  /** Sky events: 0..1 of a solar storm's aurora round the poles and in the air. */
  aurora(amount: number): void {
    this.material.uniforms.uAurora!.value = amount
  }

  /** Sky events: a meteor's impact glowing at `world` (a point on or near the surface), `heat`
   *  0..1. The spot stays where it hit as the planet turns. */
  impact(world: Vector3 | null, heat: number): void {
    const u = this.material.uniforms.uImpact!.value as Vector4
    if (world) {
      const at = lightInSurface(world, this.body, this.material.uniforms.uSpin!.value as number, new Vector3())
      u.set(at.x, at.y, at.z, heat)
    } else u.w = heat
  }

  /** The planet's centre in world space. */
  worldPosition(target = new Vector3()): Vector3 {
    return this.group.getWorldPosition(target)
  }

  /** 0..1: how hot the surface glows while it falls into the star. */
  heat(amount: number): void {
    this.material.uniforms.uHeat!.value = amount
    // The air burns off first.
    this.air.material.uniforms.uStrength!.value = this.airStrength * Math.max(0, 1 - amount * 2)
    this.hot = amount > 0
    this.halo.visible = !this.hot
    ;(this.glow.material as SpriteMaterial).opacity = 0.3 + amount * 0.5
  }

  dispose(): void {
    this.material.dispose()
    this.air.material.dispose()
    ;(this.halo.material as SpriteMaterial).dispose()
    ;(this.glow.material as SpriteMaterial).dispose()
    ;(this.moon.material as SpriteMaterial).dispose()
    this.trail.geometry.dispose()
    ;(this.trail.material as PointsMaterial).dispose()
  }
}
