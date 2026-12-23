// A worktree's task as a planet on its age-ring orbit. Its surface is drawn on the GPU from 3D noise
// in object space: gas bands, continents, lava or ice, picked from a hash of the task id. It spins
// on a tilted axis (spin as a uniform, tilt in the model matrix) and is lit by its own sun only.
// A status ring around it pulses yellow when the task is ready for review. While an agent in the
// worktree is working, a bright worker moon races around it with a fading comet trail.
import {
  AdditiveBlending,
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
} from 'three'
import type { TaskView } from '@protocol'
import { COLORS, hashString, planetLook, type PlanetKind } from '../palette'
import { statusOf, type TaskStatus } from '../state'
import { display } from './post'
import bodyVert from './shaders/body.vert?raw'
import gasFrag from './shaders/gas.frag?raw'
import iceFrag from './shaders/ice.frag?raw'
import lavaFrag from './shaders/lava.frag?raw'
import noise from './shaders/noise.glsl?raw'
import planetLight from './shaders/planet.glsl?raw'
import rockFrag from './shaders/rock.frag?raw'
import { glowTexture, ringTexture } from './textures'
import { shaderColor, spriteColor, uTime } from './uniforms'

/** What a click on a 3D object means; kept in `userData.pick` of the hit meshes. */
export type Pick3D =
  | { kind: 'star'; project: string }
  | { kind: 'sun'; project: string }
  | { kind: 'planet'; project: string; taskId: string }

const bodyGeometry = new SphereGeometry(1, 48, 32)
const hitGeometry = new SphereGeometry(1, 10, 8)
const hitMaterial = new MeshBasicMaterial({ visible: false })
/** Orbit radius per age ring: this week, last week, older. */
export const ORBITS = [30, 47, 64] as const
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

/** One compiled program per kind: the materials differ only in uniforms. */
function planetFragment(kind: PlanetKind): string {
  return [
    'uniform vec3 uPal[4];',
    'uniform float uOff;',
    'uniform float uTime;',
    'varying vec3 vObj;',
    noise,
    SURFACES[kind],
    planetLight,
  ].join('\n')
}

export function planetMaterial(kind: PlanetKind, palette: [number, number, number][], offset: number, glow: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uPal: { value: palette.map(([r, g, b]) => new Vector3(r, g, b)) },
      uOff: { value: offset },
      uTime,
      uSpin: { value: 0 },
      uLight: { value: new Vector3() },
      uGlow: { value: glow.clone() },
      uHeat: { value: 0 },
    },
    vertexShader: bodyVert,
    fragmentShader: planetFragment(kind),
  })
}

export class Planet {
  /** Moves along the orbit; the body spins inside it. */
  readonly group = new Group()
  readonly radius: number
  readonly hit: Mesh
  private readonly body: Mesh
  private readonly material: ShaderMaterial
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

  sync(task: TaskView, ring: number, slot: number): void {
    this.task = task
    this.ring = ring
    this.slot = slot
    ;(this.halo.material as SpriteMaterial).color.set(STATUS_COLOR[statusOf(task)])
  }

  /** Where on its orbit the planet is at `t` seconds: angle and radius. */
  orbitAt(t: number): { angle: number; radius: number } {
    const ring = this.ring
    return { angle: this.slot * 2.3 + ring * 1.1 + (t * 0.18) / (1 + ring), radius: ORBITS[ring] ?? ORBITS[ORBITS.length - 1] }
  }

  /** `t` in seconds; `light` is the sun's world position. */
  update(t: number, light: Vector3): void {
    const { angle, radius } = this.orbitAt(t)
    this.place(angle, radius, 1)
    this.turn(t, light)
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
    this.material.uniforms.uSpin!.value = t * this.spin
    ;(this.material.uniforms.uLight!.value as Vector3).copy(light)
  }

  /** 0..1: how hot the surface glows while it falls into the star. */
  heat(amount: number): void {
    this.material.uniforms.uHeat!.value = amount
    this.halo.visible = amount === 0
    ;(this.glow.material as SpriteMaterial).opacity = 0.3 + amount * 0.5
  }

  dispose(): void {
    this.material.dispose()
    ;(this.halo.material as SpriteMaterial).dispose()
    ;(this.glow.material as SpriteMaterial).dispose()
    ;(this.moon.material as SpriteMaterial).dispose()
    this.trail.geometry.dispose()
    ;(this.trail.material as PointsMaterial).dispose()
  }
}
