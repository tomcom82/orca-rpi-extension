// The sky events seen over the whole galaxy. Each lives in the disc's frame (so it turns with the
// galaxy), except the meteor shower, which is laid out in front of the camera.
import {
  AdditiveBlending,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  type Vector4,
} from 'three'
import { armPoint, NEBULAE } from '../galaxy'
import { LEAP, leapAt, type OrbMoment } from '../flyby'
import { Orb } from '../orb'
import { display } from '../post'
import { ringTexture } from '../textures'
import { spriteColor } from '../uniforms'
import { beam, clamp01, ease, type EventMaker, Props, rand, randomDirection, shock, Sparks } from './kit'

/** Fades in over `a` seconds and out over the last `b` of `duration`. */
const envelope = (age: number, duration: number, a: number, b: number) => ease(age, 0, a) * (1 - ease(age, duration - b, duration))

/** Sparks emitted at a steady rate between frames. */
class Emitter {
  private last: number | null = null
  private carry = 0
  /** How many to emit for the time since the last call, at `rate` per second. */
  count(t: number, rate: number): number {
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, t - this.last))
    this.last = t
    this.carry += dt * rate
    const n = Math.floor(this.carry)
    this.carry -= n
    return n
  }
}

// ---------- comet ----------

const ION = new Color(0.5, 0.72, 1)
const DUST = new Color(1, 0.82, 0.58)

/** A comet crossing the disc: a bright head in a soft coma, a straight blue ion tail streaming
 *  away from the core and a broader, curving dust tail. */
export const comet: EventMaker = (ctx, t0) => {
  const props = new Props()
  const a = rand(0, Math.PI * 2)
  const dir = new Vector3(Math.cos(a), 0, Math.sin(a))
  const side = new Vector3(-dir.z, 0, dir.x).multiplyScalar(rand(150, 330) * (Math.random() < 0.5 ? -1 : 1))
  const height = rand(50, 110)
  const start = side.clone().addScaledVector(dir, -900).setY(height)
  const end = side.clone().addScaledVector(dir, 900).setY(height * 0.6)
  const bend = side.clone().multiplyScalar(-0.35)
  const duration = 12
  const head = props.glow(ctx.disc, '225,240,255', 34)
  const coma = props.glow(ctx.disc, '150,200,255', 120, new Vector3(), 0.35)
  const ion = new Sparks(1800, { drag: 0.3 })
  const dust = new Sparks(1400, { drag: 1.1 })
  props.add(ctx.disc, ion.points)
  props.add(ctx.disc, dust.points)
  const emit = new Emitter()
  const at = new Vector3(), prev = new Vector3(), away = new Vector3(), jitter = new Vector3(), vel = new Vector3()
  const place = (k: number, out: Vector3) => out.lerpVectors(start, end, k).addScaledVector(bend, Math.sin(Math.PI * k))
  place(0, prev)
  return {
    update(t) {
      const age = t - t0
      const k = age / duration
      ion.update(t)
      dust.update(t)
      if (k >= 1) {
        head.visible = coma.visible = false
        return ion.alive(t) || dust.alive(t)
      }
      const shown = envelope(age, duration, 1, 1.5)
      place(k, at)
      vel.subVectors(at, prev)
      prev.copy(at)
      head.position.copy(at)
      coma.position.copy(at)
      ;(head.material as SpriteMaterial).opacity = shown
      ;(coma.material as SpriteMaterial).opacity = 0.35 * shown
      away.copy(at).setY(0).normalize()
      const n = emit.count(t, 260)
      for (let i = 0; i < n; i++) {
        randomDirection(jitter)
        ion.emit(at, vel.set(0, 0, 0).addScaledVector(away, rand(70, 110)).addScaledVector(jitter, 5), t, 1.7, rand(5, 8), ION, 0.6 * shown)
        if (i % 2 === 0) {
          dust.emit(at, vel.set(0, 0, 0).addScaledVector(away, rand(18, 36)).addScaledVector(dir, -rand(10, 25)).addScaledVector(jitter, 9), t, 2.8, rand(7, 11), DUST, 0.35 * shown)
        }
      }
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- the orb ship visits ----------

/** One orb for every visit: it is costly to make (hull textures, a mirror). */
let sharedOrb: Orb | null = null
const ARRIVE = 1.4
const CRUISE_SPEED = 150

/** The orb ship from the flyby drops out of a jump, cruises past a few stars and jumps away. */
export const orbVisit: EventMaker = (ctx, t0) => {
  const orb = (sharedOrb ??= new Orb())
  // Past up to three stars (or points on the arms), raised above the disc.
  const stops = ctx.systems.map((s) => s.localPosition.clone())
  while (stops.length < 3) stops.push(armPoint())
  stops.sort(() => Math.random() - 0.5)
  const via = stops.slice(0, 3).map((p) => p.clone().add(new Vector3(rand(-60, 60), rand(45, 80), rand(-60, 60))))
  const lead = via[0]!.clone().sub(via[1]!).setLength(160)
  const path = new CatmullRomCurve3([via[0]!.clone().add(lead), ...via], false, 'centripetal')
  const cruise = MathUtils.clamp(path.getLength() / CRUISE_SPEED, 7, 16)
  const jumpAt = ARRIVE + cruise
  const duration = jumpAt + 1.2
  ctx.disc.add(orb.group)
  orb.group.visible = true
  const heading = new Vector3(), x = new Vector3(), y = new Vector3(), z = new Vector3()
  const pose = (k: number) => {
    orb.group.position.copy(path.getPointAt(k))
    heading.copy(path.getTangentAt(k)).normalize()
    // Out of the bore (-z) is the heading, up is up.
    z.copy(heading).negate()
    x.crossVectors(new Vector3(0, 1, 0), z).normalize()
    y.crossVectors(z, x)
    orb.group.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, z))
    orb.group.updateMatrixWorld()
  }
  pose(0)
  const core = orb.fromWorld(ctx.disc.getWorldPosition(new Vector3())).setY(0).normalize()
  orb.lightFrom(core.add(new Vector3(0, 0.6, 0)))
  orb.reflect(ctx.renderer, ctx.scene)
  return {
    update(t) {
      const age = t - t0
      if (age > duration) return false
      const k = clamp01((age - ARRIVE) / cruise)
      pose(Math.min(k, 1))
      const camera = orb.fromWorld(ctx.camera.position)
      const look = orb.fromWorld(ctx.camera.getWorldDirection(new Vector3()).add(ctx.camera.position))
      let moment: OrbMoment
      if (age < ARRIVE) {
        // Dropping out of the jump: drawn out far behind, snapping into its own shape.
        const left = ARRIVE - age
        const s = ease(left, 0, LEAP.seconds)
        moment = {
          camera, look, fov: 50, lights: 1, rings: 1, power: 0.6 * s,
          ahead: -leapAt(left), stretch: MathUtils.lerp(1, LEAP.stretch, s), wake: 0,
          burst: ease(age, ARRIVE - 0.15, ARRIVE) * (1 - ease(age, ARRIVE, ARRIVE + 0.01)), spark: 0,
        }
      } else if (age < jumpAt) {
        const power = 0.25 + 0.75 * ease(age, jumpAt - 1.6, jumpAt)
        moment = { camera, look, fov: 50, lights: 1, rings: 1, power, ahead: 0, stretch: 1, wake: 0, burst: Math.max(0, 1 - (age - ARRIVE) / 0.5), spark: 0 }
      } else {
        const tau = age - jumpAt
        moment = {
          camera, look, fov: 50, lights: 1, rings: 1, power: 1,
          ahead: leapAt(tau), stretch: MathUtils.lerp(1, LEAP.stretch, ease(tau, 0, LEAP.seconds)), wake: leapAt(tau - LEAP.trail),
          burst: ease(tau, 0, 0.06) * (1 - ease(tau, 0.06, 0.65)), spark: ease(tau, 0.4, 0.55) * (1 - ease(tau, 0.55, 1.1)),
        }
      }
      orb.update(moment, t)
      return true
    },
    dispose: () => {
      orb.group.removeFromParent()
    },
  }
}

// ---------- nebula storm ----------

/** One nebula lights up and a shockwave ripples out through its filaments, twice. */
export const nebulaStorm: EventMaker = (ctx, t0) => {
  const material = ctx.galaxy.blobs[0]!
  const storm = material.uniforms.uStorm!.value as Vector4
  const front = material.uniforms.uStormFront!
  const n = NEBULAE[Math.floor(Math.random() * NEBULAE.length)]!
  const radius = 340
  storm.set(n.x, n.z, radius, 0)
  const props = new Props()
  const centre = new Vector3(n.x, -40, n.z)
  const flash = props.glow(ctx.disc, n.c[0], 160, centre, 0)
  const duration = 13
  return {
    update(t) {
      const age = t - t0
      if (age > duration) return false
      storm.w = envelope(age, duration, 1.2, 3.5) * 1.1
      // Two fronts, the second fainter; each runs out past the cloud's edge.
      const f1 = (age - 0.6) / 5.5, f2 = (age - 5.5) / 6
      front.value = f2 > 0 ? f2 * 1.7 : f1 * 1.7
      ;(flash.material as SpriteMaterial).opacity = Math.exp(-((age - 0.8) ** 2) * 3) * 0.9 + Math.exp(-((age - 5.7) ** 2) * 3) * 0.5
      return true
    },
    dispose: () => {
      storm.w = 0
      props.dispose()
    },
  }
}

// ---------- nova ----------

/** A background star (never a project's) flares up and fades, throwing off a faint shell. Small
 *  and white, so it is never taken for a supernova. */
export const nova: EventMaker = (ctx, t0) => {
  const props = new Props()
  const at = armPoint()
  const core = props.glow(ctx.disc, '235,242,255', 20, at)
  const halo = props.glow(ctx.disc, '170,200,255', 140, at, 0)
  const shell = props.add(ctx.disc, new Sprite(display(new SpriteMaterial({ map: ringTexture(), color: spriteColor('190,215,255'), transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }))))
  shell.position.copy(at)
  const sparks = new Sparks(120, { drag: 0.6 })
  props.add(ctx.disc, sparks.points)
  const white = new Color(0.85, 0.92, 1)
  for (let i = 0; i < 120; i++) sparks.emit(at, randomDirection().multiplyScalar(rand(20, 45)), t0 + 0.3, rand(4, 7), rand(2, 4), white, 0.5)
  const duration = 11
  return {
    update(t) {
      const age = t - t0
      sparks.update(t)
      if (age > duration) return false
      // Up in half a second, down over ten.
      const b = ease(age, 0, 0.45) * Math.exp(-Math.max(0, age - 0.45) / 2.6)
      core.scale.setScalar(20 + 70 * b)
      ;(core.material as SpriteMaterial).opacity = Math.min(1, 0.3 + b)
      ;(halo.material as SpriteMaterial).opacity = 0.6 * b
      const s = ease(age, 0.3, duration)
      shell.scale.setScalar(20 + 200 * s)
      ;(shell.material as SpriteMaterial).opacity = 0.5 * (1 - s) * ease(age, 0.3, 1)
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- pulsar ----------

/** A distant star sweeps two thin beams round, lighting up each time one points this way. */
export const pulsar: EventMaker = (ctx, t0) => {
  const props = new Props()
  const at = armPoint().add(new Vector3(0, 8, 0))
  const spin = props.add(ctx.disc, new Group())
  spin.position.copy(at)
  spin.rotation.set(rand(-0.5, 0.5), 0, rand(-0.5, 0.5))
  const tilt = new Group()
  tilt.rotation.z = rand(0.5, 0.8)
  spin.add(tilt)
  const colour = new Color(0.65, 0.78, 1)
  const beams = [beam(colour, 280, 12), beam(colour, 280, 12)]
  beams[1]!.rotation.z = Math.PI
  for (const b of beams) tilt.add(b)
  props.add(spin, tilt)
  const star = props.glow(ctx.disc, '210,225,255', 16, at)
  const duration = 17
  const toCamera = new Vector3(), axis = new Vector3(), turn = new Quaternion()
  return {
    update(t) {
      const age = t - t0
      if (age > duration) return false
      const shown = envelope(age, duration, 1.5, 2.5)
      spin.rotation.y = age * Math.PI * 1.4
      spin.updateMatrixWorld()
      // How squarely a beam faces the camera: a flash as it sweeps past.
      axis.set(0, 1, 0).applyQuaternion(tilt.getWorldQuaternion(turn))
      toCamera.copy(ctx.camera.position).sub(tilt.getWorldPosition(new Vector3())).normalize()
      const facing = Math.abs(axis.dot(toCamera))
      const pulse = Math.pow(facing, 24)
      for (const b of beams) b.material.uniforms.uAlpha!.value = 0.55 * shown
      star.scale.setScalar(16 + 50 * pulse)
      ;(star.material as SpriteMaterial).opacity = shown * (0.6 + 0.4 * pulse)
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- core jets ----------

/** Two jets shoot out of the galactic core, up and down from the disc, with knots racing along
 *  them, then fade. */
export const coreJets: EventMaker = (ctx, t0) => {
  const props = new Props()
  const colour = new Color(0.62, 0.74, 1)
  const up = props.add(ctx.disc, beam(colour, 1, 30, 1))
  const down = props.add(ctx.disc, beam(colour, 1, 30, 1))
  down.rotation.z = Math.PI
  const flare = props.glow(ctx.disc, '255,232,205', 160, new Vector3(), 0)
  const sparks = new Sparks(900, { drag: 0.15 })
  props.add(ctx.disc, sparks.points)
  const emit = new Emitter()
  const white = new Color(0.8, 0.88, 1)
  const duration = 12
  const origin = new Vector3(), vel = new Vector3(), jitter = new Vector3()
  return {
    update(t) {
      const age = t - t0
      sparks.update(t)
      if (age > duration) return sparks.alive(t)
      const shown = envelope(age, duration, 0.6, 3)
      const length = 60 + 420 * ease(age, 0, 2.2)
      for (const jet of [up, down]) {
        jet.scale.set(30, length, 30)
        jet.material.uniforms.uAlpha!.value = 0.9 * shown
        jet.material.uniforms.uTime!.value = t
      }
      ;(flare.material as SpriteMaterial).opacity = 0.8 * shown * (0.8 + 0.2 * Math.sin(t * 9))
      const n = emit.count(t, 120 * shown)
      for (let i = 0; i < n; i++) {
        const sign = i % 2 ? 1 : -1
        randomDirection(jitter)
        sparks.emit(origin, vel.set(jitter.x * 12, sign * rand(220, 300), jitter.z * 12), t, 1.8, rand(5, 9), white, 0.7)
      }
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- star birth ----------

/** A star-forming knot on an arm flashes, a ring of gas sweeps out, and a scatter of new stars
 *  drifts into place and lingers. */
export const starBirth: EventMaker = (ctx, t0) => {
  const knots = ctx.galaxy.knots
  const knot = knots[Math.floor(Math.random() * knots.length)]!
  const rgb = knot.pink ? '255,125,205' : '140,195,255'
  const props = new Props()
  const flash = props.glow(ctx.disc, rgb, 40, knot.at, 0)
  const ring = props.add(ctx.disc, shock(spriteColor(rgb), 0.05))
  ring.position.copy(knot.at)
  ring.rotation.x = -Math.PI / 2
  ring.scale.setScalar(70)
  const stars = new Sparks(90, { drag: 1.3, maxPx: 12 })
  props.add(ctx.disc, stars.points)
  const tints = [new Color(0.85, 0.92, 1), new Color(1, 0.75, 0.9), new Color(0.7, 0.85, 1)]
  for (let i = 0; i < 90; i++) {
    const d = randomDirection()
    d.y *= 0.3
    stars.emit(knot.at, d.multiplyScalar(rand(10, 34)), t0 + rand(0.2, 1.2), rand(11, 15), rand(2.5, 4.5), tints[i % 3]!, 0.9)
  }
  const duration = 15
  return {
    update(t) {
      const age = t - t0
      stars.update(t)
      if (age > duration) return false
      const b = ease(age, 0, 0.5) * Math.exp(-Math.max(0, age - 0.5) / 1.6)
      flash.scale.setScalar(40 + 110 * b)
      ;(flash.material as SpriteMaterial).opacity = b
      const s = ease(age, 0.3, 4.5)
      ring.material.uniforms.uR!.value = s
      ring.material.uniforms.uAlpha!.value = 0.9 * (1 - s) * ease(age, 0.3, 0.8)
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- black hole ----------

const ACCRETION_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uAlpha;
  varying vec2 vP;
  void main() {
    float r = length(vP);
    float a = atan(vP.y, vP.x);
    // Hot and white inside, red at the rim; streaks wound round by the spin; one side brighter,
    // coming towards us.
    float t = clamp((r - 0.4) / 0.6, 0.0, 1.0);
    vec3 col = mix(vec3(1.0, 0.92, 0.75), vec3(0.9, 0.25, 0.08), t);
    float streak = 0.65 + 0.35 * sin(a * 9.0 + 14.0 / r - uTime * 3.0) * sin(a * 4.0 - 9.0 / r + uTime * 1.7);
    float beaming = 0.55 + 0.45 * cos(a);
    float edge = smoothstep(0.4, 0.5, r) * smoothstep(1.0, 0.75, r);
    gl_FragColor = vec4(col * streak * beaming * edge * uAlpha * 1.6, 1.0);
  }`

const HORIZON = 12

/** A small black hole drifts across the disc: its accretion disc glows, and the stars behind it
 *  are bent into a ring round a dark centre (the lens pass in post.ts). */
export const blackHole: EventMaker = (ctx, t0) => {
  const props = new Props()
  const a = rand(0, Math.PI * 2)
  const dir = new Vector3(Math.cos(a), 0, Math.sin(a))
  const mid = armPoint(Math.random, 180).setY(rand(25, 50))
  const start = mid.clone().addScaledVector(dir, -380)
  const end = mid.clone().addScaledVector(dir, 380)
  const disc = props.add(
    ctx.disc,
    new Mesh(
      new RingGeometry(HORIZON * 1.6 / (HORIZON * 4), 1, 96, 1),
      new ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 } },
        vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: ACCRETION_FRAG,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
      }),
    ),
  )
  disc.scale.setScalar(HORIZON * 4)
  disc.rotation.set(-Math.PI / 2 + rand(0.25, 0.5), rand(0, Math.PI), 0)
  // Without the lens (no post-processing) a dark disc stands in for the horizon.
  const shadow = ctx.lens ? null : props.add(ctx.disc, new Sprite(new SpriteMaterial({ color: 0x000000, transparent: true, opacity: 0 })))
  shadow?.scale.setScalar(HORIZON * 2.2)
  const duration = 24
  const at = new Vector3(), world = new Vector3(), centre = new Vector2()
  return {
    update(t) {
      const age = t - t0
      if (age > duration) return false
      const shown = envelope(age, duration, 3, 3)
      at.lerpVectors(start, end, age / duration)
      disc.position.copy(at)
      disc.material.uniforms.uTime!.value = t
      disc.material.uniforms.uAlpha!.value = shown
      if (shadow) {
        shadow.position.copy(at)
        ;(shadow.material as SpriteMaterial).opacity = shown
      }
      if (ctx.lens) {
        world.copy(at)
        ctx.disc.localToWorld(world)
        const depth = world.clone().applyMatrix4(ctx.camera.matrixWorldInverse).z
        world.project(ctx.camera)
        if (depth >= 0) ctx.lens.set(centre, 0, 0, 1)
        else {
          centre.set((world.x + 1) / 2, (world.y + 1) / 2)
          const radius = HORIZON / (-depth * 2 * Math.tan(MathUtils.degToRad(ctx.camera.fov / 2)))
          ctx.lens.set(centre, radius, shown, ctx.camera.aspect)
        }
      }
      return true
    },
    dispose: () => {
      ctx.lens?.set(centre, 0, 0, 1)
      props.dispose()
    },
  }
}

// ---------- meteor shower ----------

/** A burst of shooting stars streaking across the view, all from one radiant. Laid out in front
 *  of the camera where it is when the shower starts. */
export const meteorShower: EventMaker = (ctx, t0) => {
  const props = new Props()
  const sparks = new Sparks(2400, { maxPx: 6 })
  props.add(ctx.scene, sparks.points)
  const cam = ctx.camera
  const forward = cam.getWorldDirection(new Vector3())
  const right = new Vector3().crossVectors(forward, cam.up).normalize()
  const up = new Vector3().crossVectors(right, forward)
  const distance = 600
  const half = Math.tan(MathUtils.degToRad(cam.fov / 2)) * distance
  const centre = cam.position.clone().addScaledVector(forward, distance)
  const drift = right.clone().multiplyScalar(-0.75).addScaledVector(up, -0.65).normalize()
  const meteors = Array.from({ length: 16 }, () => ({
    t: t0 + rand(0, 7),
    life: rand(0.5, 1),
    from: centre.clone().addScaledVector(right, rand(-0.6, 1.2) * half * cam.aspect).addScaledVector(up, rand(-0.2, 1.1) * half),
    vel: drift.clone().applyAxisAngle(forward, rand(-0.12, 0.12)).multiplyScalar(rand(500, 800)),
    last: null as Vector3 | null,
  }))
  const white = new Color(0.9, 0.95, 1)
  const warm = new Color(1, 0.85, 0.65)
  const p = new Vector3(), still = new Vector3()
  const duration = 9
  return {
    update(t) {
      const age = t - t0
      sparks.update(t)
      if (age > duration) return sparks.alive(t)
      for (const m of meteors) {
        const k = (t - m.t) / m.life
        if (k < 0 || k > 1) continue
        p.copy(m.from).addScaledVector(m.vel, t - m.t)
        const from = m.last ?? p.clone()
        // A streak: sparks all along the way since the last frame, so it is unbroken.
        const steps = Math.max(1, Math.ceil(from.distanceTo(p) / 3))
        const bright = Math.sin(Math.PI * k)
        for (let i = 1; i <= steps; i++) {
          sparks.emit(from.clone().lerp(p, i / steps), still, t, 0.35, 2.2, i === steps ? white : warm, 0.8 * bright)
        }
        m.last = p.clone()
      }
      return true
    },
    dispose: () => props.dispose(),
  }
}
