// A project's star system: the sun (granulation and sunspots drawn by a shader, spinning on a tilted
// axis, flickering corona streamers, a glow), its flares, the ready pulse, the age-ring orbits and
// one planet per open task. Planets of closed tasks spiral into the sun before they go; a system
// whose last task closed is `dying`, and the scene turns it into a supernova once it is quiet.
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Group,
  LineBasicMaterial,
  LineLoop,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'
import { COLORS, hashString, starLook, type StarLook } from '../palette'
import { ringOf, type ProjectView } from '../state'
import { SolarFlares } from './flares'
import { BODIES_ORDER, glowSprite, noise3, starPosition } from './galaxy'
import { ringOrbits, ringRadiusAt, type RingOrbit } from './orbit'
import { Planet, type Pick3D } from './planet'
import { display } from './post'
import billboardVert from './shaders/billboard.vert?raw'
import bodyVert from './shaders/body.vert?raw'
import coronaFrag from './shaders/corona.frag?raw'
import noise from './shaders/noise.glsl?raw'
import sunFrag from './shaders/sun.frag?raw'
import { SpiralIn } from './spiral-in'
import { ringTexture } from './textures'
import { shaderColor, spriteColor, uDetail, uTime } from './uniforms'

export const SUN_RADIUS = 9
/** After its last planet fell in, a dying star waits this long before it explodes (the mockup
 *  waits 0.9 s, flies home, then 1.3 s more). */
export const SUPERNOVA_DELAY = 2.2
/** How long the camera stays on a dying system after its last planet fell in. */
export const HOLD_AFTER_FALL = 0.9

const STREAMERS = 14
const CORONA_EXTENT = 3

const sunGeometry = new SphereGeometry(1, 64, 40)
const quadGeometry = new PlaneGeometry(1, 1)
const hitGeometry = new SphereGeometry(SUN_RADIUS * 3, 12, 8)
const sunHitGeometry = new SphereGeometry(SUN_RADIUS * 1.15, 16, 12)
const hitMaterial = new MeshBasicMaterial({ visible: false })

const sunFragment = `${noise}\n${sunFrag}`
const coronaFragment = `${noise}\n${coronaFrag}`

/** The sun's surface: the mockup's sunTexture in a fragment shader. `seed` shifts the noise. */
export function sunMaterial(look: StarLook, seed: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uPal: { value: look.surface.map(([r, g, b]) => new Vector3(r, g, b)) },
      uOff: { value: (seed % 1000) / 1000 * 50 },
      uTime,
      uSpin: { value: 0 },
      uFlash: { value: 0 },
      uDetail,
    },
    vertexShader: bodyVert,
    fragmentShader: sunFragment,
  })
}

export class StarSystem {
  readonly group = new Group()
  readonly look: StarLook
  /** Picked in the galaxy view: a generous sphere around the star. */
  readonly hit: Mesh
  /** Picked inside the system: the sun itself, for flares. */
  readonly sunHit: Mesh
  readonly planets = new Map<string, Planet>()
  /** Planets of closed tasks, falling into the sun. */
  readonly spirals = new Map<string, SpiralIn>()
  /** The project's last task closed; set by the scene from state. */
  dying = false
  private readonly sun: Mesh
  private readonly sunShader: ShaderMaterial
  private readonly corona: Mesh
  private readonly coronaShader: ShaderMaterial
  private readonly glow: Sprite
  private readonly pulse: Sprite
  /** The age rings' ellipses, this week outwards; the planets keep to them. */
  readonly rings: RingOrbit[]
  private readonly orbits: LineLoop[] = []
  private readonly glowColor: Color
  private readonly flares = new SolarFlares(SUN_RADIUS)
  private readonly seed: number
  private readonly light = new Vector3()
  private project: ProjectView
  /** While dying: when the last planet finished falling in. */
  private quietSince: number | null = null
  /** When the sun flares on its own next; null while the system is not in view. */
  private nextFlareAt: number | null = null

  constructor(project: ProjectView) {
    this.project = project
    this.look = starLook(project.name)
    this.seed = hashString(project.name)
    this.glowColor = spriteColor(this.look.glow)
    this.group.name = `system:${project.name}`
    this.group.position.copy(starPosition(project.name))
    this.group.renderOrder = BODIES_ORDER

    this.glow = glowSprite(this.glowColor, 0.85, SUN_RADIUS * 9, new Vector3())
    this.group.add(this.glow)

    this.coronaShader = new ShaderMaterial({
      uniforms: {
        uSize: { value: SUN_RADIUS * CORONA_EXTENT },
        uExtent: { value: CORONA_EXTENT },
        uGlow: { value: shaderColor(this.look.glow) },
        uAng: { value: new Float32Array(STREAMERS) },
        uLen: { value: new Float32Array(STREAMERS) },
        uOpacity: { value: 1 },
        uTime,
        uDetail,
        uOff: { value: (this.seed % 997) / 997 * 30 },
      },
      vertexShader: billboardVert,
      fragmentShader: coronaFragment,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.corona = new Mesh(quadGeometry, this.coronaShader)
    this.corona.frustumCulled = false
    this.group.add(this.corona)

    const tilt = new Group()
    tilt.rotation.z = 0.12 + (this.seed % 5) * 0.05
    this.sunShader = sunMaterial(this.look, this.seed)
    this.sun = new Mesh(sunGeometry, this.sunShader)
    this.sun.scale.setScalar(SUN_RADIUS)
    tilt.add(this.sun)
    this.group.add(tilt)
    this.group.add(this.flares.group)

    this.pulse = new Sprite(
      display(new SpriteMaterial({ map: ringTexture(), color: new Color(COLORS.ready), transparent: true, depthWrite: false, blending: AdditiveBlending })),
    )
    this.pulse.scale.setScalar(SUN_RADIUS * 7)
    this.group.add(this.pulse)

    this.rings = ringOrbits(this.seed)
    for (const ring of this.rings) {
      const points = Array.from({ length: 160 }, (_, i) => {
        const a = (i / 160) * Math.PI * 2
        const r = ringRadiusAt(ring, a)
        return new Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)
      })
      const line = new LineLoop(
        new BufferGeometry().setFromPoints(points),
        display(new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })),
      )
      this.orbits.push(line)
      this.group.add(line)
    }

    this.hit = new Mesh(hitGeometry, hitMaterial)
    this.hit.userData.pick = { kind: 'star', project: project.name } satisfies Pick3D
    this.group.add(this.hit)
    this.sunHit = new Mesh(sunHitGeometry, hitMaterial)
    this.sunHit.userData.pick = { kind: 'sun', project: project.name } satisfies Pick3D
    this.group.add(this.sunHit)
  }

  get name(): string {
    return this.project.name
  }

  get tasks() {
    return this.project.tasks
  }

  get ready(): number {
    return this.project.ready
  }

  /** New state for this project: add and update planets; a planet whose task is closing spirals
   *  in, any other that left is dropped at once. `t` is the scene clock in seconds. */
  sync(project: ProjectView, closing: ReadonlyMap<string, unknown>, t: number): void {
    this.project = project
    const seen = new Set<string>()
    const now = Date.now()
    const perRing = [0, 0, 0]
    for (const task of project.tasks) {
      seen.add(task.id)
      const ring = ringOf(task, now)
      const slot = perRing[ring]!++
      let planet = this.planets.get(task.id)
      if (!planet) {
        planet = new Planet(task, this.look.glow)
        this.planets.set(task.id, planet)
        this.group.add(planet.group)
      }
      planet.sync(task, ring, slot, this.rings[ring] ?? this.rings[this.rings.length - 1]!)
    }
    for (const [id, planet] of this.planets) {
      if (seen.has(id)) continue
      this.planets.delete(id)
      if (closing.has(id)) {
        this.spirals.set(id, new SpiralIn(planet, t, shaderColor(this.look.glow), this.group))
      } else {
        this.group.remove(planet.group)
        planet.dispose()
      }
    }
  }

  /** A burst of flares; `camera` is the camera's world position, `strength` 0..1 (a click is 1). */
  flare(t: number, camera: Vector3, strength = 1): void {
    this.flares.trigger(t, this.group.worldToLocal(camera.clone()), strength)
  }

  /** While the system is in view, the sun flares on its own now and then, mostly small. */
  private flareAtRandom(t: number, focus: number, camera: Vector3): void {
    if (focus < 0.9) {
      this.nextFlareAt = null
      return
    }
    // The first one soon after arriving, then every 4 to 12 s.
    this.nextFlareAt ??= t + 1.5 + Math.random() * 3
    if (t < this.nextFlareAt) return
    this.flare(t, camera, 0.3 + Math.random() * Math.random() * 0.7)
    this.nextFlareAt = t + 4 + Math.random() * 8
  }

  /** A dying star whose last planet is still falling in, or only just fell in: the view has already
   *  stepped out to the galaxy, but the scene keeps the camera here a moment to show it. */
  holding(t: number): boolean {
    return this.dying && (this.spirals.size > 0 || (this.quietSince !== null && t - this.quietSince < HOLD_AFTER_FALL))
  }

  /** A dying star with nothing left falling in, quiet long enough: time for the supernova. */
  readyToExplode(t: number): boolean {
    return this.dying && this.spirals.size === 0 && this.quietSince !== null && t - this.quietSince >= SUPERNOVA_DELAY
  }

  /** `t` in seconds; `focus` 0 in the galaxy view, 1 when this is the system being looked at.
   *  `clean`: the star and its planets without their status rings (R off, or a flyby).
   *  Returns the ids of closing tasks whose planet has now fallen into the sun. */
  update(t: number, focus: number, camera: Vector3, clean = false): string[] {
    const flash = this.flares.flash(t)
    this.sunShader.uniforms.uSpin!.value = t * 0.15
    this.sunShader.uniforms.uFlash!.value = flash
    ;(this.glow.material as SpriteMaterial).opacity = Math.min(1, 0.85 + flash * 0.4)
    this.glow.scale.setScalar(SUN_RADIUS * 9 * (1 + flash * 0.5))

    const ang = this.coronaShader.uniforms.uAng!.value as Float32Array
    const len = this.coronaShader.uniforms.uLen!.value as Float32Array
    const arm = this.seed % 7
    for (let i = 0; i < STREAMERS; i++) {
      ang[i] = (i / STREAMERS) * Math.PI * 2 + Math.sin(t * 0.3 + i) * 0.2
      len[i] = 1.5 + noise3(i, t * 0.6, arm) * 1.1
    }

    // The ready ring marks the star in the galaxy; inside the system the ready planet has its own
    // ring, so the sun's fades out while zooming in.
    const pulse = (0.45 + Math.sin(t * 4) * 0.35) * (1 - focus)
    this.pulse.visible = !clean && this.project.ready > 0 && focus < 0.99
    ;(this.pulse.material as SpriteMaterial).opacity = pulse
    this.pulse.scale.setScalar(SUN_RADIUS * (7 + Math.sin(t * 4) * 0.4))
    for (const line of this.orbits) (line.material as LineBasicMaterial).opacity = 0.14 * focus

    this.group.getWorldPosition(this.light)
    for (const planet of this.planets.values()) planet.update(t, this.light, clean)

    const fallen: string[] = []
    for (const [id, spiral] of this.spirals) {
      if (!spiral.update(t, this.light)) continue
      spiral.dispose()
      this.group.remove(spiral.planet.group)
      spiral.planet.dispose()
      this.spirals.delete(id)
      this.flare(t, camera)
      fallen.push(id)
    }
    this.flareAtRandom(t, focus, camera)
    this.flares.update(t)

    if (!this.dying) this.quietSince = null
    else if (this.spirals.size === 0 && this.quietSince === null) this.quietSince = t
    return fallen
  }

  /** The sun's centre in world space. */
  worldPosition(target = new Vector3()): Vector3 {
    return this.group.getWorldPosition(target)
  }

  /** Where the sun sits in its parent (the galaxy disc); a supernova takes its place there. */
  get localPosition(): Vector3 {
    return this.group.position
  }

  get starSeed(): number {
    return this.seed
  }

  dispose(): void {
    for (const planet of this.planets.values()) planet.dispose()
    this.planets.clear()
    for (const spiral of this.spirals.values()) {
      spiral.dispose()
      spiral.planet.dispose()
    }
    this.spirals.clear()
    this.flares.dispose()
    this.sunShader.dispose()
    this.coronaShader.dispose()
    ;(this.glow.material as SpriteMaterial).dispose()
    ;(this.pulse.material as SpriteMaterial).dispose()
    for (const line of this.orbits) {
      line.geometry.dispose()
      ;(line.material as LineBasicMaterial).dispose()
    }
  }
}
