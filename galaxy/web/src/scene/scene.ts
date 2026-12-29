// The Three.js scene: renderer, the camera rig that flies between the galaxy and a star system, and
// the star systems kept in step with state through @preact/signals effect(). Endings follow state
// too: a task in `closing` spirals into its star, a project in `dying` goes supernova. Clicks and
// finished endings call state actions; the scene never changes state any other way. Pinch and
// wheel zoom the camera rig (zoom.ts) without touching state. Flyby (flyby.ts) takes the camera
// past every star in first person and ends on its orb ship jumping away; then, or when it is
// stopped, the camera glides back into the normal view.
import { effect } from '@preact/signals'
import {
  MathUtils,
  Matrix4,
  type Object3D,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import {
  closing,
  countLabel,
  dying,
  endClosing,
  endDying,
  flyby,
  flybyStatus,
  fps,
  openGalaxy,
  openPlanet,
  openSystem,
  RINGS,
  showRings,
  stateLabel,
  taskName,
  view,
  type ProjectView,
} from '../state'
import { visibleProjects } from '../people'
import { type SkyEventId, skyEventRequest, skyEventView, type SkyView } from '../skyEvents'
import { SkyEvents } from './events'
import {
  currentStar,
  ellipseRoute,
  flightProgress,
  INTRO_SECONDS,
  introAt,
  OUTRO_SECONDS,
  outroAt,
  starLabels,
  turn,
  type FlybyRoute,
} from './flyby'
import { FrameCounter } from './frameCounter'
import { buildGalaxy, type Galaxy } from './galaxy'
import { Orb } from './orb'
import { ringRadiusAt } from './orbit'
import { type Pick3D } from './planet'
import { Quality } from './quality'
import { HDR_BUFFER, type Lens, postProcess } from './post'
import { StarSystem, SUN_RADIUS } from './sun'
import { Supernova } from './supernova'
import { FORM_SECONDS, formedAt, now, spriteColor, uDetail, uForm, uPixelRatio, uPointScale, uTime } from './uniforms'
import { GALAXY_ZOOM, restRig, SYSTEM_ZOOM, wheelFactor, zoomAbout, type ZoomRig } from './zoom'

/** Empty space: almost black, a little blue. */
const BACKGROUND = 0x03040a
/** The disc's plane, which a galaxy zoom centres on. */
const DISC_PLANE = new Plane(new Vector3(0, 1, 0), 0)

/** Safari's trackpad pinch (it sends no ctrl+wheel); `scale` grows from 1 since gesturestart. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number }

/** Where the camera looks from in the galaxy view: about 60° above the disc. */
const GALAXY_EYE = new Vector3(0, 1000, 580)
/** The camera relative to a sun when looking at its system. */
const SYSTEM_EYE = new Vector3(0, 162, 108)
/** How long the camera takes to glide from a stopped flight into the normal view; and from the
 *  outro, which leaves it further out and looking the other way. */
const HANDOFF_SECONDS = 1.8
const LANDING_SECONDS = 2.6
/** How far out the outro keeps the point the camera looks at; and the nearest it takes the point
 *  the flight left it looking at to be. */
const LOOK_REACH = 200
const LOOK_NEAREST = 60

/** The side panel covers the right; centre the view in what is left (as the mockup does). */
const SIDE_PANEL_SHIFT = 170
const NARROW = 820
/** How far above the disc the orb's light comes from, against one unit towards the core. */
const SUN_HEIGHT = 0.5

/** A flyby in progress. */
type Flight = {
  /** The stars in visiting order. */
  names: string[]
  /** Take-off, and when the intro hands over to the flight. */
  t0: number
  flightT0: number
  /** The orb ship: on screen in the intro and the outro, hidden while flying. */
  orb: Orb
  /** The orbit, in the disc's frame. */
  route: FlybyRoute
  /** Once the flight is over: where it left the camera looking, in the disc's frame, and the side
   *  of the orb the last star is on (flyby.ts `outroAt`). */
  outro: { look: Vector3; side: 1 | -1 } | null
}

/** The camera on its way from a flyby into the normal view: the pose and field of view the flyby
 *  left it with. `landed`: at the last star, whose system it glides into. */
type Handoff = { pos: Vector3; look: Vector3; fov: number; t0: number; seconds: number; landed: boolean }

export class GalaxyScene {
  private readonly renderer: WebGLRenderer
  /** Frees the bloom and roll-off (post.ts). */
  private readonly post: { stop: () => void; lens: Lens | null }
  private readonly camera = new PerspectiveCamera(50, 1, 1, 10000)
  private readonly scene = new Scene()
  private readonly galaxy: Galaxy
  private readonly systems = new Map<string, StarSystem>()
  /** Exploding stars and their fading remnants. */
  private readonly supernovae: Supernova[] = []
  /** Projects with open tasks, as of the last sync. */
  private alive = new Set<string>()
  private readonly labels: Labels
  private readonly raycaster = new Raycaster()
  private readonly pointer = new Vector2()
  private readonly stops: (() => void)[] = []
  /** 0 = galaxy view, 1 = inside a system; eased towards the view's target every frame. */
  private zoom = 0
  /** The system being flown to or from. */
  private focus: string | null = null
  /** The user's zoom in the galaxy view (about the point pinched) and in a system (about its sun). */
  private galaxyRig = restRig()
  private systemRig = restRig()
  /** The system `systemRig` belongs to; another system starts unzoomed. */
  private systemRigFor: string | null = null
  /** Touch points on the canvas, for a two-finger pinch. */
  private readonly touches = new Map<number, { x: number; y: number }>()
  private last = 0
  /** Steps the picture down when frames run slow (quality.ts). */
  private readonly quality = new Quality()
  /** Counts frames for the F key's fps readout (frameCounter.ts). */
  private readonly frameCounter = new FrameCounter()
  /** Sky events, random and from the menu (events/). */
  private readonly events = new SkyEvents(() => ({
    scene: this.scene,
    disc: this.galaxy.disc,
    galaxy: this.galaxy,
    camera: this.camera,
    renderer: this.renderer,
    lens: this.post.lens,
    system: this.eventSystem ? (this.systems.get(this.eventSystem) ?? null) : null,
    systems: [...this.systems.values()],
  }))
  /** The system that system events play in: the one in view once the camera has settled there. */
  private eventSystem: string | null = null
  private readonly reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
  /** When the galaxy started forming (the first frame), in seconds. */
  private formStart: number | null = null
  /** The core sprites' full opacity and size, which the forming galaxy grows them to. */
  private coreLook: { opacity: number; scale: number }[] = []
  private frameId = 0
  private width = 1
  private height = 1
  private fly: Flight | null = null
  /** After a flyby: the camera gliding into the normal view. */
  private handoff: Handoff | null = null
  /** Where the camera looked last frame. */
  private readonly look = new Vector3()

  constructor(
    private readonly canvas: HTMLCanvasElement,
    labelRoot: HTMLElement,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', ...HDR_BUFFER })
    this.renderer.outputColorSpace = SRGBColorSpace
    this.post = postProcess(this.renderer, BACKGROUND)
    this.labels = new Labels(labelRoot)

    this.galaxy = buildGalaxy()
    this.coreLook = this.galaxy.core.map((s) => ({ opacity: s.material.opacity, scale: s.scale.x }))
    // Bodies are lit in their own shaders (planets by their sun), so the scene has no lights.
    this.scene.add(this.galaxy.sky, this.galaxy.disc)
  }

  start(): () => void {
    this.resize()
    const onResize = () => this.resize()
    const onMove = (e: PointerEvent) => {
      this.canvas.style.cursor = !this.fly && this.pick(e) ? 'pointer' : 'default'
    }
    const onClick = (e: MouseEvent) => {
      // A flight is watched, not steered.
      if (this.fly) return
      const hit = this.pick(e)
      if (!hit) return
      // A star in the galaxy only flies in; flares are for the sun of the system in view.
      if (hit.kind === 'star') openSystem(hit.project)
      else if (hit.kind === 'sun') this.systems.get(hit.project)?.flare(now(), this.camera.position)
      else openPlanet(hit.taskId)
    }
    addEventListener('resize', onResize)
    this.canvas.addEventListener('pointermove', onMove)
    this.canvas.addEventListener('click', onClick)
    this.stops.push(
      () => removeEventListener('resize', onResize),
      () => this.canvas.removeEventListener('pointermove', onMove),
      () => this.canvas.removeEventListener('click', onClick),
      ...this.listenForZoom(),
      // Bodies follow state; the effect reads the projects shown (people.ts), `closing` and `dying`.
      effect(() => this.syncSystems(visibleProjects.value, closing.value, dying.value)),
      // The header button: take off, or stop and glide back.
      effect(() => (flyby.value ? this.takeOff() : this.land(false))),
      // The event menu: fly to where the event plays (out of a flyby, into a system or back out to
      // the galaxy) and play it once the camera has settled there.
      effect(() => {
        const request = skyEventRequest.value
        if (request) this.playEvent(request.id)
      }),
    )
    const loop = (ms: number) => {
      this.frame(ms / 1000)
      this.frameId = requestAnimationFrame(loop)
    }
    this.frameId = requestAnimationFrame(loop)
    return () => this.stop()
  }

  /** Plays a sky event from the menu, flying to its view first when needed. A system event from
   *  the galaxy goes to the system last looked at, or the one with the most tasks. */
  private playEvent(id: SkyEventId): void {
    if (flyby.peek()) flyby.value = false
    const v = view.peek()
    if (skyEventView(id) === 'galaxy') {
      if (v.mode !== 'galaxy') openGalaxy()
    } else if (v.mode !== 'system') {
      const projects = visibleProjects.peek()
      const project =
        v.mode !== 'galaxy' ? v.project
        : this.focus && this.systems.has(this.focus) ? this.focus
        : [...projects].sort((a, b) => b.tasks.length - a.tasks.length)[0]?.name
      if (!project) return
      openSystem(project)
    }
    this.events.request(id)
  }

  /** Which kind of sky event fits the screen right now: the galaxy view or a system's, once the
   *  camera has settled there; none during a flyby or its glide back, or in the planet view. */
  private eventView(): SkyView | null {
    if (this.fly || this.handoff) return null
    const v = view.peek()
    if (v.mode === 'galaxy' && this.zoom < 0.02) return 'galaxy'
    if (v.mode === 'system' && this.zoom > 0.98 && this.systems.has(v.project)) return 'system'
    return null
  }

  /** Pinch (trackpad, Safari gesture or two fingers) and wheel zoom; double-click resets it. Answers
   *  the listeners' removers. */
  private listenForZoom(): (() => void)[] {
    const canvas = this.canvas
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      canvas.addEventListener(type, fn, { passive: false })
      return () => canvas.removeEventListener(type, fn)
    }
    const onGesture = (fn: (e: GestureEvent) => void) => {
      canvas.addEventListener('gesturestart', fn as EventListener, { passive: false })
      canvas.addEventListener('gesturechange', fn as EventListener, { passive: false })
      return () => {
        canvas.removeEventListener('gesturestart', fn as EventListener)
        canvas.removeEventListener('gesturechange', fn as EventListener)
      }
    }
    let gestureScale = 1
    const pinchSpan = () => {
      const [a, b] = [...this.touches.values()]
      return a && b ? { span: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null
    }
    return [
      on('wheel', (e) => {
        // Also keeps a trackpad pinch from zooming the whole page.
        e.preventDefault()
        this.zoomAt(wheelFactor(e), e.clientX, e.clientY)
      }),
      onGesture((e) => {
        e.preventDefault()
        if (e.type === 'gesturestart') gestureScale = 1
        else if (e.scale > 0) this.zoomAt(gestureScale / e.scale, e.clientX, e.clientY)
        gestureScale = e.scale || 1
      }),
      on('pointerdown', (e) => {
        if (e.pointerType === 'touch') this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }),
      on('pointermove', (e) => {
        if (!this.touches.has(e.pointerId)) return
        const before = pinchSpan()
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
        const after = pinchSpan()
        if (before && after && after.span > 0) this.zoomAt(before.span / after.span, after.x, after.y)
      }),
      on('pointerup', (e) => this.touches.delete(e.pointerId)),
      on('pointercancel', (e) => this.touches.delete(e.pointerId)),
      on('dblclick', () => {
        if (this.fly) return
        if (view.peek().mode === 'galaxy') this.galaxyRig = restRig()
        else this.systemRig = restRig()
      }),
    ]
  }

  /** Zooms by `factor` (< 1 in) at a screen point: about the disc point under it in the galaxy view,
   *  about the sun inside a system. The reader leaves the scene alone. */
  private zoomAt(factor: number, clientX: number, clientY: number): void {
    const v = view.peek()
    if (this.fly || v.mode === 'reader' || !Number.isFinite(factor) || factor <= 0) return
    if (v.mode !== 'galaxy') {
      this.systemRig = zoomAbout(this.systemRig, factor, null, SYSTEM_ZOOM)
      return
    }
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const point = this.raycaster.ray.intersectPlane(DISC_PLANE, new Vector3())
    this.galaxyRig = zoomAbout(this.galaxyRig, factor, point, GALAXY_ZOOM)
  }

  /** Takes off: lays the orbit around every star, then places the orb ship in the disc so the
   *  launch leaves its bore exactly at the orbit's start, along it. The intro starts beside it. */
  private takeOff(): void {
    if (this.fly) return
    const all = visibleProjects.peek().filter((p) => this.systems.has(p.name)).map((p) => p.name)
    const route = ellipseRoute(all.map((name) => this.systems.get(name)!.localPosition.clone()))
    if (!route) {
      queueMicrotask(() => (flyby.value = false))
      return
    }
    const orb = new Orb()
    this.galaxy.disc.add(orb.group)
    // Where the launch ends, in the orb's frame, lands on the orbit's start, heading along it.
    this.placeOrb(orb, route.heading, introAt(INTRO_SECONDS).camera, route.start)
    // Its sun is the galaxy's core; its hull mirrors the galaxy as it is now.
    this.lightFromCore(orb)
    orb.reflect(this.renderer, this.scene)
    this.fly = { names: route.order.map((i) => all[i]!), t0: this.last, flightT0: this.last + INTRO_SECONDS, orb, route, outro: null }
    this.handoff = null
    // The overlay shows the galaxy list behind the flight; the zoom starts from the whole galaxy.
    openGalaxy()
    this.zoom = 0
    this.focus = null
    this.galaxyRig = restRig()
    // The view is centred: the side panel steps aside while flying.
    this.applyViewOffset(0)
  }

  /** Turns the orb so that out of its bore (-z) is `heading`, up being up, and puts it where
   *  `seat`, a point in its own frame, lies on `at`. Both are in the disc's frame. */
  private placeOrb(orb: Orb, heading: Vector3, seat: Vector3, at: Vector3): void {
    const z = heading.clone().negate()
    const y = new Vector3(0, 1, 0)
    const x = new Vector3().crossVectors(y, z).normalize()
    orb.group.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, z))
    orb.group.position.copy(at).sub(seat.clone().applyQuaternion(orb.group.quaternion))
    this.galaxy.disc.updateMatrixWorld(true)
  }

  /** Lights the orb by the galaxy's core, raised a little so the light falls from above. */
  private lightFromCore(orb: Orb): void {
    const core = orb.fromWorld(this.galaxy.disc.getWorldPosition(new Vector3())).setY(0).normalize()
    orb.lightFrom(core.add(new Vector3(0, SUN_HEIGHT, 0)))
  }

  /** The flight is over: the orb, at whose nose the camera rode, comes back into the picture. Puts
   *  it where it will come to rest, so that the outro starts on the orbit's end and heads on along
   *  it; lit by the last star, in something of that star's colour, and mirroring the sky as it is
   *  there. Answers the outro's start. */
  private arrive(fly: Flight): NonNullable<Flight['outro']> {
    const { orb, route } = fly
    this.placeOrb(orb, route.arrival, outroAt(0).camera, route.end)
    orb.group.visible = true
    // The last star may have gone out during the flight.
    const system = this.systems.get(fly.names[fly.names.length - 1]!)
    const star = system ? orb.fromWorld(system.worldPosition()) : null
    if (system && star) orb.lightFrom(star, spriteColor(system.look.glow))
    else this.lightFromCore(orb)
    orb.reflect(this.renderer, this.scene)
    // The point the flight left the camera looking at, kept in the disc as it turns: the camera
    // goes on sliding past it as it did. Only a point right in front of the camera is pushed out
    // along that line, or the view would swing round it.
    const facing = this.look.clone().sub(this.camera.position)
    const reach = Math.max(facing.length(), LOOK_NEAREST)
    return {
      look: this.galaxy.disc.worldToLocal(this.camera.position.clone().addScaledVector(facing.normalize(), reach)),
      side: star && star.x < 0 ? -1 : 1,
    }
  }

  /** Ends the flyby. `landed`: the outro played out, and the last star's system opens; else it was
   *  stopped and the camera glides back to the galaxy. */
  private land(landed: boolean): void {
    const fly = this.fly
    if (!fly) return
    this.fly = null
    fly.orb.dispose()
    this.handoff = {
      pos: this.camera.position.clone(),
      look: this.look.clone(),
      fov: this.camera.fov,
      t0: this.last,
      seconds: landed ? LANDING_SECONDS : HANDOFF_SECONDS,
      landed,
    }
    flybyStatus.value = null
    if (landed) {
      const last = fly.names[fly.names.length - 1]!
      // Already in the system: the camera glides the last bit instead of flying in from afar.
      this.focus = last
      this.zoom = 1
      flyby.value = false
      openSystem(last)
    }
  }

  /** Tells the overlay what is happening, when that changed. */
  private status(next: NonNullable<typeof flybyStatus.value>): void {
    const now = flybyStatus.peek()
    if (!now || now.stage !== next.stage || now.index !== next.index) flybyStatus.value = next
  }

  /** One frame of the flyby. The intro plays round and through the orb, in its frame; then the
   *  orbit is flown at SPEED from where the launch left the camera, looking ahead and turning
   *  smoothly towards the star coming up; and the outro plays round the orb again, where it stops. */
  private flyFrame(t: number, dt: number): void {
    const fly = this.fly!
    const { orb, route } = fly
    const disc = this.galaxy.disc
    const total = fly.names.length
    const s = t - fly.t0
    if (s < INTRO_SECONDS) {
      const moment = introAt(s)
      orb.update(moment, t)
      this.camera.position.copy(orb.toWorld(moment.camera))
      this.look.copy(orb.toWorld(moment.look))
      this.camera.lookAt(this.look)
      this.setFov(moment.fov)
      this.status({ name: fly.names[0]!, index: 0, total, stage: moment.stage })
      return
    }
    const flown = t - fly.flightT0
    if (flown >= route.duration) {
      // The outro. The camera turns from where the flight left it looking to the orb, and from
      // there on looks where the outro has it look.
      const left = flown - route.duration
      if (left >= OUTRO_SECONDS) {
        this.land(true)
        return
      }
      fly.outro ??= this.arrive(fly)
      const moment = outroAt(left, fly.outro.side)
      orb.update(moment, t)
      this.camera.position.copy(orb.toWorld(moment.camera))
      const from = disc.localToWorld(fly.outro.look.clone()).sub(this.camera.position).normalize()
      const to = orb.toWorld(moment.look).sub(this.camera.position).normalize()
      this.look.copy(this.camera.position).addScaledVector(turn(from, to, moment.turned), LOOK_REACH)
      this.camera.lookAt(this.look)
      this.setFov(moment.fov)
      this.status({ name: fly.names[total - 1]!, index: total - 1, total, stage: moment.stage })
      return
    }
    // Out of the orb at SPEED, on the orbit. The orb is behind the camera, and out of the picture
    // until the outro.
    orb.group.visible = false
    const u = flightProgress(flown, route.duration)
    const index = currentStar(u, route.passes)
    const name = fly.names[index]!
    this.status({ name, index, total, stage: 'flying' })
    const position = disc.localToWorld(route.curve.getPointAt(u))
    const ahead = disc.localToWorld(route.curve.getPointAt(Math.min(1, u + 0.025)))
    const star = this.systems.get(name)?.worldPosition() ?? ahead
    // Look along the orbit, leaning a little towards the star coming up, and at the last one at the end.
    const lastPass = route.passes[route.passes.length - 1]!
    const lean = 0.3 + 0.7 * MathUtils.smootherstep(u, lastPass - 0.1, lastPass)
    const want = ahead.lerp(star, lean)
    // Eased, so passing a star turns the view towards the next one instead of snapping.
    this.look.lerp(want, 1 - Math.exp(-dt * 2.5))
    this.camera.position.copy(position)
    this.camera.lookAt(this.look)
    // The launch's wide view narrows back to normal.
    this.setFov(50 + 12 * (1 - MathUtils.smootherstep(flown, 0, 1.6)))
  }

  private setFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) < 1e-3) return
    this.camera.fov = fov
    this.camera.updateProjectionMatrix()
  }

  /** How far the view shifts left to clear the side panel, in pixels. */
  private panelShift(): number {
    return this.width > NARROW ? SIDE_PANEL_SHIFT : 0
  }

  /** Shifts the view left of the side panel (or by `shift` pixels). */
  private applyViewOffset(shift = this.panelShift()): void {
    this.camera.setViewOffset(this.width, this.height, shift, 0, this.width, this.height)
    this.camera.updateProjectionMatrix()
  }

  stop(): void {
    cancelAnimationFrame(this.frameId)
    for (const stop of this.stops.splice(0)) stop()
    for (const system of this.systems.values()) system.dispose()
    this.systems.clear()
    for (const nova of this.supernovae.splice(0)) nova.dispose()
    this.labels.clear()
    this.events.stopAll()
    this.post.stop()
    this.renderer.dispose()
  }

  private syncSystems(list: ProjectView[], closingTasks: ReadonlyMap<string, unknown>, dyingProjects: ReadonlySet<string>): void {
    const t = now()
    this.alive = new Set(list.map((p) => p.name))
    for (const project of list) {
      const system = this.systems.get(project.name)
      if (system) system.sync(project, closingTasks, t)
      else {
        const created = new StarSystem(project)
        created.sync(project, closingTasks, t)
        this.systems.set(project.name, created)
        this.galaxy.disc.add(created.group)
      }
    }
    // A star without open tasks stays while planets fall into it and, if it is dying, until it
    // explodes (see frame); without either it simply goes.
    for (const [name, system] of this.systems) {
      system.dying = dyingProjects.has(name)
      if (this.alive.has(name)) continue
      system.sync({ name, tasks: [], ready: 0 }, closingTasks, t)
      if (!system.dying && system.spirals.size === 0) this.removeSystem(name)
    }
    // Endings the scene cannot show (no planet or star for them) are over at once.
    const falling = new Set([...this.systems.values()].flatMap((s) => [...s.spirals.keys()]))
    const shown = [...closingTasks.keys()].filter((id) => !falling.has(id))
    const gone = [...dyingProjects].filter((name) => !this.systems.has(name))
    if (shown.length || gone.length) {
      queueMicrotask(() => {
        for (const id of shown) endClosing(id)
        for (const name of gone) endDying(name)
      })
    }
  }

  private removeSystem(name: string): void {
    const system = this.systems.get(name)
    if (!system) return
    this.galaxy.disc.remove(system.group)
    system.dispose()
    this.systems.delete(name)
  }

  private resize(): void {
    this.width = innerWidth
    this.height = innerHeight
    const { maxPixelRatio, detail } = this.quality.current
    const dpr = Math.min(maxPixelRatio, devicePixelRatio || 1)
    uDetail.value = detail
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(this.width, this.height, false)
    this.camera.aspect = this.width / this.height
    this.applyViewOffset(this.fly ? 0 : undefined)
    const [disc, sky] = this.galaxy.materials
    disc!.uniforms.uScale!.value = 2200 * dpr
    disc!.uniforms.uMaxSize!.value = 4 * dpr
    sky!.uniforms.uScale!.value = 4000 * dpr
    sky!.uniforms.uMaxSize!.value = 3 * dpr
    uPointScale.value = 2200 * dpr
    uPixelRatio.value = dpr
  }

  private frame(t: number): void {
    const gap = t - this.last
    const dt = Math.min(0.1, Math.max(0, gap))
    this.last = t
    const rate = this.frameCounter.frame(gap)
    if (rate !== null) fps.value = rate
    if (this.quality.frame(gap)) this.resize()
    uTime.value = t
    this.form(t)
    this.galaxy.disc.rotation.y = t * 0.02
    this.galaxy.disc.updateMatrixWorld()
    let e = 0
    let focused: StarSystem | null = null
    if (this.fly) {
      this.flyFrame(t, dt)
    } else {
      const v = view.peek()
      if (v.mode !== 'galaxy') this.focus = v.project
      // When the last task of the system in view closes, the view steps out at once; the camera
      // stays a moment so the last planet is seen falling in.
      const held = v.mode === 'galaxy' && !!this.focus && !!this.systems.get(this.focus)?.holding(t)
      this.zoom += ((v.mode === 'galaxy' && !held ? 0 : 1) - this.zoom) * (1 - Math.exp(-dt * 2.4))
      if (v.mode === 'galaxy' && this.zoom < 0.001) this.focus = null
      e = MathUtils.smootherstep(this.zoom, 0, 1)

      focused = this.focus ? this.systems.get(this.focus) ?? null : null
      const centre = focused ? focused.worldPosition() : new Vector3()
      if (this.focus !== this.systemRigFor) {
        this.systemRigFor = this.focus
        this.systemRig = restRig()
      }
      const galaxyEye = this.galaxyRig.target.clone().addScaledVector(GALAXY_EYE, this.galaxyRig.scale)
      const systemEye = centre.clone().addScaledVector(SYSTEM_EYE, this.systemRig.scale)
      const position = new Vector3().lerpVectors(galaxyEye, systemEye, e)
      const look = new Vector3().lerpVectors(this.galaxyRig.target, centre, e)
      // Just after a flyby: from where it left the camera into this view, which slides back to the
      // left of the side panel as that comes back.
      if (this.handoff) {
        const { pos, look: from, fov, t0, seconds } = this.handoff
        const k = MathUtils.smootherstep((t - t0) / seconds, 0, 1)
        position.lerpVectors(pos, position, k)
        look.lerpVectors(from, look, k)
        this.setFov(MathUtils.lerp(fov, 50, k))
        this.applyViewOffset(this.panelShift() * k)
        // A landing is in the system at once, as far as the zoom goes; what the zoom shows (the
        // dimmed galaxy, the orbits, the labels) comes in with the camera.
        e *= k
        if (k >= 1) this.handoff = null
      }
      this.camera.position.copy(position)
      this.look.copy(look)
      this.camera.lookAt(look)
    }
    const dim = 1 - 0.6 * e
    this.galaxy.materials[0]!.uniforms.uOpacity!.value = dim
    for (const material of this.galaxy.blobs) material.uniforms.uOpacity!.value = dim

    // Clean stars and planets, with no status rings or worker moons, while R has them off (a flyby
    // turns them off as it starts).
    const clean = !showRings.peek()
    for (const [name, system] of [...this.systems]) {
      for (const id of system.update(t, system === focused ? e : 0, this.camera.position, clean)) endClosing(id)
      if (system.readyToExplode(t)) {
        this.supernovae.push(new Supernova(system.localPosition.clone(), system.look, system.starSeed, t, this.galaxy.disc))
        this.removeSystem(name)
        endDying(name)
      } else if (!this.alive.has(name) && !system.dying && system.spirals.size === 0) this.removeSystem(name)
    }
    for (let i = this.supernovae.length - 1; i >= 0; i--) {
      if (this.supernovae[i]!.update(t)) continue
      this.supernovae[i]!.dispose()
      this.supernovae.splice(i, 1)
    }
    this.camera.updateMatrixWorld()
    this.updateEvents(t)
    // No star labels over the orb, nor on the way from the outro into the last star's system: at
    // the end of that the zoom hides them anyway.
    const stars = this.fly ? starLabels(t - this.fly.flightT0, this.fly.route.duration) : this.handoff?.landed ? 0 : 1
    this.placeLabels(this.fly ? null : this.focus ? this.systems.get(this.focus) ?? null : null, e, stars)
    this.renderer.render(this.scene, this.camera)
  }

  /** Sky events: system events end when their system is left (or the flyby takes off); galaxy
   *  events play on over the zoom, but none start until the camera has settled. */
  private updateEvents(t: number): void {
    const v = view.peek()
    const system = v.mode === 'system' && !this.fly ? v.project : null
    if (system !== this.eventSystem) {
      this.events.stopAll('system')
      this.eventSystem = system
    }
    if (this.fly) this.events.stopAll('galaxy')
    const quiet = v.mode === 'reader' || document.hidden || !!this.reducedMotion?.matches || uForm.value < 1
    this.events.update(t, { view: this.eventView(), quiet })
  }

  /** The galaxy forming on page load: the core ignites with a flash, the shaders sweep the stars,
   *  glow and nebulae out from the middle (`uForm`), and each project's sun grows in as the front
   *  reaches it. Runs once; afterwards everything stays at full size. */
  private form(t: number): void {
    if (uForm.value >= 1) return
    this.formStart ??= t
    const form = Math.min(1, (t - this.formStart) / FORM_SECONDS)
    uForm.value = form
    // The core: from nothing to a bright flash in the first half second, then settling.
    const ignite = MathUtils.smootherstep(form, 0, 0.1)
    const flash = 1 + 1.4 * Math.max(0, 1 - Math.abs(form - 0.1) / 0.12)
    this.galaxy.core.forEach((sprite, i) => {
      const look = this.coreLook[i]!
      sprite.material.opacity = Math.min(1, look.opacity * ignite * flash)
      sprite.scale.setScalar(look.scale * (0.15 + 0.85 * ignite) * (0.85 + 0.15 * flash))
    })
    for (const system of this.systems.values()) system.group.scale.setScalar(this.formedHere(system))
  }

  /** How far the galaxy has formed where `system` sits: 1 once formed. */
  private formedHere(system: StarSystem): number {
    if (uForm.value >= 1) return 1
    const p = system.localPosition
    return Math.max(0.001, formedAt(uForm.value, Math.hypot(p.x, p.z)))
  }

  /** `stars`: how much the star labels show, 0..1. */
  private placeLabels(focused: StarSystem | null, e: number, stars = 1): void {
    const labels = this.labels
    labels.begin()
    const starAlpha = stars * (1 - Math.min(1, e * 1.6))
    if (starAlpha > 0.01) {
      for (const system of this.systems.values()) {
        if (!this.alive.has(system.name)) continue
        const at = system.worldPosition()
        labels.show(`star:${system.name}`, this.below(at, SUN_RADIUS * 3), [system.name, countLabel(system)], {
          cls: system.ready ? 'star ready' : 'star',
          // A star's label shows once its sun has formed.
          opacity: starAlpha * Math.max(0, (this.formedHere(system) - 0.7) / 0.3),
        })
      }
    }
    const systemAlpha = focused ? Math.max(0, (e - 0.55) / 0.45) : 0
    if (focused && systemAlpha > 0.01) {
      focused.rings.forEach((ring, i) => {
        const at = focused.group.localToWorld(new Vector3(0, 0, -ringRadiusAt(ring, -Math.PI / 2)))
        labels.show(`ring:${i}`, this.screen(at, -14), [RINGS[i]!.label], { cls: 'ring', opacity: systemAlpha })
      })
      for (const planet of focused.planets.values()) {
        const task = planet.view
        const at = planet.group.getWorldPosition(new Vector3())
        labels.show(`planet:${task.id}`, this.below(at, planet.radius * 1.5), [taskName(task), `${task.owner} · ${stateLabel(task)}`], {
          cls: task.ready ? 'planet ready' : 'planet',
          opacity: systemAlpha,
        })
      }
    }
    labels.end()
  }

  /** Screen position of a world point, `dy` pixels lower; null when behind the camera. */
  private screen(world: Vector3, dy = 0): { x: number; y: number } | null {
    const p = world.clone().project(this.camera)
    if (p.z > 1) return null
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height + dy }
  }

  /** Just under a body of `radius` world units at `world`. */
  private below(world: Vector3, radius: number): { x: number; y: number } | null {
    const distance = this.camera.position.distanceTo(world)
    const pixels = (radius / (distance * Math.tan(MathUtils.degToRad(this.camera.fov / 2)))) * (this.height / 2)
    return this.screen(world, pixels + 8)
  }

  /** The star (galaxy view) or planet (system view) under the pointer. */
  private pick(e: MouseEvent): Pick3D | null {
    const v = view.peek()
    let targets: Object3D[]
    if (v.mode === 'galaxy') targets = [...this.systems.values()].filter((s) => this.alive.has(s.name)).map((s) => s.hit)
    else if (v.mode === 'system') {
      const system = this.systems.get(v.project)
      targets = system ? [system.sunHit, ...[...system.planets.values()].map((p) => p.hit)] : []
    } else return null
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects(targets, false)[0]
    return (hit?.object.userData.pick as Pick3D | undefined) ?? null
  }
}

type LabelOptions = { cls: string; opacity: number }

/** HTML labels over the canvas, one element per key, reused between frames. */
class Labels {
  private readonly elements = new Map<string, HTMLDivElement>()
  private readonly seen = new Set<string>()

  constructor(private readonly root: HTMLElement) {}

  begin(): void {
    this.seen.clear()
  }

  show(key: string, at: { x: number; y: number } | null, lines: string[], options: LabelOptions): void {
    if (!at) return
    this.seen.add(key)
    let el = this.elements.get(key)
    if (!el) {
      el = document.createElement('div')
      this.root.appendChild(el)
      this.elements.set(key, el)
    }
    const text = lines.join('\n')
    if (el.dataset.text !== text) {
      el.dataset.text = text
      el.replaceChildren(...lines.map((line) => Object.assign(document.createElement('span'), { textContent: line })))
    }
    el.className = `label ${options.cls}`
    el.style.opacity = String(options.opacity)
    el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translateX(-50%)`
  }

  end(): void {
    for (const [key, el] of this.elements) {
      if (this.seen.has(key)) continue
      el.remove()
      this.elements.delete(key)
    }
  }

  clear(): void {
    for (const el of this.elements.values()) el.remove()
    this.elements.clear()
  }
}
