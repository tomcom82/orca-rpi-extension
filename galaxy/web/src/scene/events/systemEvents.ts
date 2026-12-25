// The sky events seen inside a star system. Each lives in the system's frame: the sun at the
// origin, the planets' orbits in the xz plane.
import {
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  type SpriteMaterial,
  Vector3,
} from 'three'
import { SUN_RADIUS } from '../sun'
import { spriteColor } from '../uniforms'
import { clamp01, ease, type EventMaker, Props, rand, randomDirection, shock, Sparks } from './kit'

const envelope = (age: number, duration: number, a: number, b: number) => ease(age, 0, a) * (1 - ease(age, duration - b, duration))

class Emitter {
  private last: number | null = null
  private carry = 0
  count(t: number, rate: number): number {
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, t - this.last))
    this.last = t
    this.carry += dt * rate
    const n = Math.floor(this.carry)
    this.carry -= n
    return n
  }
}

// ---------- solar storm ----------

/** The sun flares and throws off a shockwave that sweeps out through the orbits; each planet's air
 *  lights up with aurora as the wave reaches it. */
export const solarStorm: EventMaker = (ctx, t0) => {
  const system = ctx.system
  if (!system) return null
  system.flare(t0, ctx.camera.position, 1)
  const props = new Props()
  const glow = spriteColor(system.look.glow)
  const ring = props.add(system.group, shock(glow.clone().lerp(new Color(1, 1, 1), 0.35), 0.02))
  ring.rotation.x = -Math.PI / 2
  const reach = 100
  ring.scale.setScalar(reach)
  const plasma = new Sparks(700, { drag: 0.05, maxPx: 14 })
  props.add(system.group, plasma.points)
  const speed = (reach - SUN_RADIUS) / 7
  for (let i = 0; i < 700; i++) {
    const d = randomDirection()
    d.y *= 0.25
    d.normalize()
    plasma.emit(d.clone().multiplyScalar(SUN_RADIUS * 1.1), d.multiplyScalar(speed * rand(0.85, 1.05)), t0 + 0.5 + rand(0, 0.4), rand(5, 7), rand(0.8, 1.6), glow, 0.35)
  }
  const planets = [...system.planets.values()]
  const duration = 13
  return {
    update(t) {
      const age = t - t0
      plasma.update(t)
      if (age > duration) return false
      const front = SUN_RADIUS + speed * Math.max(0, age - 0.5)
      ring.material.uniforms.uR!.value = front / reach
      ring.material.uniforms.uAlpha!.value = 1.1 * ease(age, 0.5, 1) * (1 - ease(front, reach * 0.75, reach))
      for (const planet of planets) {
        const orbit = planet.group.position.length()
        const since = age - 0.5 - (orbit - SUN_RADIUS) / speed
        planet.aurora(since < 0 ? 0 : ease(since, 0, 0.6) * (1 - ease(since, 3.5, 5.5)))
      }
      return true
    },
    dispose: () => {
      for (const planet of planets) planet.aurora(0)
      props.dispose()
    },
  }
}

// ---------- sungrazing comet ----------

const ION = new Color(0.55, 0.75, 1)
const DUST = new Color(1, 0.85, 0.6)

/** Where a comet on a parabola is after `tau` (Barker's equation solved for D = tan(ν/2)). */
function parabola(tau: number, q: number, out: Vector3): Vector3 {
  // tau = D + D³/3: a few Newton steps.
  let d = tau
  for (let i = 0; i < 6; i++) d -= (d + (d * d * d) / 3 - tau) / (1 + d * d)
  return out.set(q * (1 - d * d), 0, 2 * q * d)
}

/** A comet dives past the sun, flares up at its closest and breaks into pieces on the way out. */
export const sungrazer: EventMaker = (ctx, t0) => {
  const system = ctx.system
  if (!system) return null
  const props = new Props()
  const q = SUN_RADIUS * rand(1.35, 1.6)
  const frame = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rand(0, Math.PI * 2))
  frame.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), rand(-0.35, 0.35)))
  const tauMax = 16
  const duration = 11
  // Time runs faster through perihelion than far out, as it would.
  const tauAt = (age: number) => -tauMax + (2 * tauMax * age) / duration
  const pieces = [0, 1, 2, 3].map((i) => ({
    lag: i * rand(0.25, 0.5),
    drift: randomDirection().multiplyScalar(i === 0 ? 0 : rand(0.6, 1.4)),
    head: props.glow(system.group, '230,240,255', i === 0 ? 5 : 3),
  }))
  const tails = new Sparks(2600, { drag: 0.4, maxPx: 18 })
  props.add(system.group, tails.points)
  const emit = new Emitter()
  const flash = props.glow(system.group, '255,240,220', 14, new Vector3(), 0)
  const at = new Vector3(), away = new Vector3(), vel = new Vector3(), jitter = new Vector3()
  let flared = false
  return {
    update(t) {
      const age = t - t0
      tails.update(t)
      if (age > duration) return tails.alive(t)
      const tau = tauAt(age)
      const shown = envelope(age, duration, 1.2, 1.5)
      const broken = tau > 0.6
      if (!flared && tau > 0) {
        flared = true
        system.flare(t, ctx.camera.position, 0.35)
      }
      const n = emit.count(t, 220)
      pieces.forEach((piece, i) => {
        const alive = i === 0 || broken
        piece.head.visible = alive
        if (!alive) return
        parabola(tau - (broken ? piece.lag : 0), q, at).applyQuaternion(frame)
        if (broken) at.addScaledVector(piece.drift, tau - 0.6)
        piece.head.position.copy(at)
        const near = Math.exp(-at.length() / (SUN_RADIUS * 3))
        const fadeAfter = broken && i > 0 ? Math.max(0, 1 - (tau - 0.6) / 10) : 1
        ;(piece.head.material as SpriteMaterial).opacity = shown * fadeAfter
        piece.head.scale.setScalar((i === 0 ? 5 : 3) * (1 + 2.5 * near))
        away.copy(at).normalize()
        const share = broken ? (i === 0 ? 0.45 : 0.2) : 1
        for (let k = 0; k < Math.round(n * share); k++) {
          randomDirection(jitter)
          tails.emit(at, vel.copy(away).multiplyScalar(rand(14, 24) * (1 + 2 * near)).addScaledVector(jitter, 0.8), t, 1.4, rand(1, 1.8), ION, 0.5 * shown * fadeAfter)
          if (k % 2 === 0) tails.emit(at, vel.copy(away).multiplyScalar(rand(4, 8)).addScaledVector(jitter, 1.6), t, 2.2, rand(1.4, 2.2), DUST, 0.3 * shown * fadeAfter)
        }
      })
      // A burst of light at the closest pass.
      ;(flash.material as SpriteMaterial).opacity = Math.exp(-tau * tau * 4) * 0.9
      flash.position.copy(parabola(tau, q, at).applyQuaternion(frame))
      flash.scale.setScalar(14 + 20 * Math.exp(-tau * tau * 4))
      return true
    },
    dispose: () => props.dispose(),
  }
}

// ---------- meteor strike ----------

const ROCK_HOT = new Color(1, 0.7, 0.35)

/** A meteor streaks in and hits one of the planets: a flash, a spray of debris, and a glowing
 *  spot on the surface that cools over a few seconds. */
export const meteorStrike: EventMaker = (ctx, t0) => {
  const system = ctx.system
  const planets = system ? [...system.planets.values()] : []
  if (!system || planets.length === 0) return null
  const planet = planets[Math.floor(Math.random() * planets.length)]!
  const props = new Props()
  const head = props.glow(system.group, '255,225,180', 3)
  const trail = new Sparks(900, { drag: 0.8, maxPx: 12 })
  const debris = new Sparks(220, { drag: 1.4, maxPx: 10 })
  props.add(system.group, trail.points)
  props.add(system.group, debris.points)
  const flash = props.glow(system.group, '255,240,215', planet.radius * 5, new Vector3(), 0)
  const from = randomDirection()
  from.y = Math.abs(from.y) * 0.6 + 0.2
  from.normalize().multiplyScalar(110)
  const flight = 2.4
  const target = new Vector3(), start = new Vector3(), at = new Vector3(), prev = new Vector3(), still = new Vector3(), jitter = new Vector3()
  const centre = () => system.group.worldToLocal(planet.worldPosition(target))
  start.copy(centre()).add(from)
  prev.copy(start)
  let hitAt: number | null = null
  let hitPoint: Vector3 | null = null
  return {
    update(t) {
      const age = t - t0
      trail.update(t)
      debris.update(t)
      if (hitAt === null) {
        // Falling in faster and faster, homing on the planet as it moves along its orbit.
        const k = clamp01(age / flight)
        const c = centre()
        at.lerpVectors(start, c, k * k)
        const toCentre = at.distanceTo(c)
        head.position.copy(at)
        const steps = Math.max(1, Math.ceil(prev.distanceTo(at) / 0.6))
        for (let i = 1; i <= steps; i++) trail.emit(prev.clone().lerp(at, i / steps), still, t, 0.6, 1.4, ROCK_HOT, 0.7)
        prev.copy(at)
        if (toCentre <= planet.radius * 1.02 || k >= 1) {
          hitAt = t
          hitPoint = c.clone().add(at.clone().sub(c).setLength(planet.radius))
          head.visible = false
          flash.position.copy(hitPoint)
          planet.impact(system.group.localToWorld(hitPoint.clone()), 1)
          const out = hitPoint.clone().sub(c).normalize()
          for (let i = 0; i < 220; i++) {
            randomDirection(jitter)
            if (jitter.dot(out) < 0) jitter.reflect(out)
            debris.emit(hitPoint, jitter.multiplyScalar(rand(4, 14)), t, rand(0.8, 1.8), rand(0.4, 0.9), ROCK_HOT, 0.9)
          }
        }
        return true
      }
      const since = t - hitAt
      // The flash follows the spot as the planet moves on; the spot cools.
      const c = centre()
      if (hitPoint) flash.position.copy(c).add(hitPoint.clone().sub(c))
      ;(flash.material as SpriteMaterial).opacity = Math.exp(-since * 3.5)
      planet.impact(null, Math.max(0, 1 - since / 8))
      return since < 8 || debris.alive(t)
    },
    dispose: () => {
      planet.impact(null, 0)
      props.dispose()
    },
  }
}

// ---------- asteroid swarm ----------

const ROCK_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying float vShade;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec4 world = m * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(m) * normal);
    vShade = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

const ROCK_FRAG = /* glsl */ `
  uniform vec3 uLight;
  uniform float uOpacity;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying float vShade;
  void main() {
    vec3 n = normalize(vNormalW);
    float lit = max(0.0, dot(n, normalize(uLight - vWorld)));
    vec3 rock = mix(vec3(0.42, 0.38, 0.34), vec3(0.6, 0.5, 0.4), vShade);
    gl_FragColor = vec4(rock * (0.06 + 1.1 * lit) * uOpacity, 1.0);
  }`

/** A lumpy rock: an icosahedron pushed in and out a little at each corner. */
function rockGeometry(): IcosahedronGeometry {
  const geometry = new IcosahedronGeometry(1, 1)
  const p = geometry.getAttribute('position')
  const v = new Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const bump = 0.75 + 0.5 * Math.abs(Math.sin(v.x * 5.1 + v.y * 3.7) * Math.cos(v.z * 4.3 - v.x * 2.2))
    v.multiplyScalar(bump)
    p.setXYZ(i, v.x, v.y, v.z)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** A loose stream of tumbling rocks crosses the system, lit by its sun. */
export const asteroids: EventMaker = (ctx, t0) => {
  const system = ctx.system
  if (!system) return null
  const props = new Props()
  const count = 80
  const material = new ShaderMaterial({
    uniforms: { uLight: { value: new Vector3() }, uOpacity: { value: 0 } },
    vertexShader: ROCK_VERT,
    fragmentShader: ROCK_FRAG,
  })
  const rocks = props.add(system.group, new InstancedMesh(rockGeometry(), material, count))
  rocks.frustumCulled = false
  const a = rand(0, Math.PI * 2)
  const dir = new Vector3(Math.cos(a), 0, Math.sin(a))
  const side = new Vector3(-dir.z, 0, dir.x)
  const offset = side.clone().multiplyScalar(rand(15, 45) * (Math.random() < 0.5 ? -1 : 1))
  const span = 230
  const speed = 30
  const duration = (2 * span) / speed
  const each = Array.from({ length: count }, () => ({
    at: offset.clone().addScaledVector(side, rand(-22, 22)).addScaledVector(dir, rand(-45, 45)).add(new Vector3(0, rand(-6, 6), 0)),
    speed: speed * rand(0.9, 1.1),
    size: Math.pow(Math.random(), 2.2) * 1.4 + 0.3,
    axis: randomDirection(),
    spin: rand(0.3, 2.2),
  }))
  const m = new Matrix4(), q = new Quaternion(), s = new Vector3(), p = new Vector3()
  return {
    update(t) {
      const age = t - t0
      if (age > duration) return false
      system.group.getWorldPosition(material.uniforms.uLight!.value as Vector3)
      // Opaque rocks: they grow in and shrink away at the ends rather than fade.
      material.uniforms.uOpacity!.value = 1
      const grown = envelope(age, duration, 1.5, 1.5)
      each.forEach((rock, i) => {
        p.copy(rock.at).addScaledVector(dir, -span + rock.speed * age)
        q.setFromAxisAngle(rock.axis, age * rock.spin)
        s.setScalar(rock.size * grown)
        rocks.setMatrixAt(i, m.compose(p, q, s))
      })
      rocks.instanceMatrix.needsUpdate = true
      return true
    },
    dispose: () => props.dispose(),
  }
}
