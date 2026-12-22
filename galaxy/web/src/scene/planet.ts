// A worktree's task as a planet on its age-ring orbit. Its surface is drawn on the GPU from 3D noise
// in object space: gas bands, continents, lava or ice, picked from a hash of the task id. It spins
// on a tilted axis (spin as a uniform, tilt in the model matrix) and is lit by its own sun only.
// A status ring around it pulses yellow when the task is ready for review.
import {
  AdditiveBlending,
  type Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'
import type { TaskView } from '@protocol'
import { COLORS, hashString, planetLook, type PlanetKind } from '../palette'
import { statusOf, type TaskStatus } from '../state'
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

const STATUS_COLOR: Record<TaskStatus, string> = { ready: COLORS.ready, done: COLORS.done, working: COLORS.work }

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
      new SpriteMaterial({ map: glowTexture(), color: spriteColor(glow), opacity: 0.3, transparent: true, depthWrite: false, blending: AdditiveBlending }),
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

    this.halo = new Sprite(new SpriteMaterial({ map: ringTexture(), transparent: true, depthWrite: false, blending: AdditiveBlending }))
    this.group.add(this.halo)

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
    const ready = this.task.ready
    const wave = Math.sin(t * 4)
    const material = this.halo.material as SpriteMaterial
    material.opacity = ready ? 0.5 + wave * 0.35 : 0.6
    this.halo.scale.setScalar(this.radius * (ready ? 3 + wave * 0.15 : 2.7))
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
  }
}
