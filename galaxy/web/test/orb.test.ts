import {
  type Camera,
  Color,
  type ColorRepresentation,
  type DirectionalLight,
  Group,
  type Material,
  Mesh,
  type MeshBasicMaterial,
  type MeshStandardMaterial,
  type PointLight,
  Scene,
  type ShaderMaterial,
  type Sprite,
  Vector3,
  WebGLCoordinateSystem,
  type WebGLRenderer,
} from 'three'
import { describe, expect, it } from 'vitest'
import { HOLD, INTRO, INTRO_SECONDS, introAt, LEAP, ORB, OUTRO, OUTRO_SECONDS, outroAt, RUN_SECONDS, SPEED } from '../src/scene/flyby'
import { Orb, portProfile, revolve, RIM_Z } from '../src/scene/orb'

describe("the orb's shape", () => {
  it('steps down from each mouth to the bore, inside the hull, the far side a mirror of the port', () => {
    const profile = portProfile()
    // From the port's rim, which lies on the hull, to the far mouth's.
    expect(profile[0]).toEqual([ORB.mouth, RIM_Z])
    expect(profile.at(-1)).toEqual([ORB.mouth, -RIM_Z])
    expect(Math.hypot(ORB.mouth, RIM_Z)).toBeCloseTo(ORB.radius, 9)
    // Down the port: every corner further in or further down than the last, ending at the bore.
    const half = profile.slice(0, profile.length / 2)
    half.slice(1).forEach(([radius, z], i) => {
      const [beforeRadius, beforeZ] = half[i]!
      expect(radius).toBeLessThanOrEqual(beforeRadius)
      expect(z).toBeLessThanOrEqual(beforeZ)
      // Steps: straight in, or straight down.
      expect(radius === beforeRadius || z === beforeZ).toBe(true)
    })
    expect(half.at(-1)![0]).toBe(ORB.bore)
    profile.forEach(([radius, z], i) => {
      const [mirrorRadius, mirrorZ] = profile[profile.length - 1 - i]!
      expect(mirrorRadius).toBe(radius)
      expect(mirrorZ).toBeCloseTo(-z, 9)
      expect(Math.hypot(radius, z)).toBeLessThanOrEqual(ORB.radius + 1e-9)
    })
  })

  it('revolve turns a profile round z in crisp runs, each facing its own way and wound to match', () => {
    // A floor going inwards, then a tube going down -z.
    const around = 8
    const geometry = revolve(
      [
        [10, 5],
        [4, 5],
        [4, -5],
      ],
      around,
    )
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const at = (attribute: typeof position, i: number) => new Vector3().fromBufferAttribute(attribute, i)
    const perRun = (around + 1) * 2
    expect(position.count).toBe(perRun * 2)
    // The floor faces out of the mouth (+z); the tube faces the axis.
    for (let i = 0; i < perRun; i++) expect(at(normal, i).distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-6)
    for (let i = perRun; i < perRun * 2; i++) {
      const p = at(position, i)
      expect(at(normal, i).distanceTo(new Vector3(-p.x, -p.y, 0).normalize())).toBeLessThan(1e-6)
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(4, 5)
    }
    // Every triangle is wound so its front is the side its normals face: nothing is drawn inside out.
    const index = geometry.getIndex()!
    expect(index.count).toBe(around * 2 * 3 * 2)
    for (let t = 0; t < index.count; t += 3) {
      const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)]
      const face = at(position, b).sub(at(position, a)).cross(at(position, c).sub(at(position, a)))
      expect(face.dot(at(normal, a))).toBeGreaterThan(0)
    }
  })
})

describe('Orb', () => {
  const named = <T>(orb: Orb, name: string) => orb.group.getObjectsByProperty('name', name) as unknown as T[]
  const lamps = (orb: Orb) => orb.group.getObjectsByProperty('isPointLight', true) as PointLight[]
  const glow = (ring: Mesh) => (ring.material as MeshBasicMaterial).color.r
  const play = (orb: Orb, s: number) => {
    const moment = introAt(s)
    orb.update(moment, s)
    return moment
  }

  it('is a hull with a port through it and rings along the port, dark until the intro plays', () => {
    const orb = new Orb()
    expect(named(orb, 'hull')).toHaveLength(1)
    expect(named(orb, 'port')).toHaveLength(1)
    const rings = named<Mesh>(orb, 'ring')
    // Five down each mouth's steps and five along the bore, on its axis, inside the hull.
    expect(rings).toHaveLength(15)
    for (const ring of rings) {
      expect([ring.position.x, ring.position.y]).toEqual([0, 0])
      expect(Math.abs(ring.position.z)).toBeLessThanOrEqual(RIM_Z)
    }
    // In the order they come on: from the port (+z) through to the far mouth.
    rings.slice(1).forEach((ring, i) => expect(ring.position.z).toBeLessThan(rings[i]!.position.z))
    // Halos only on the steps: along the bore they would pile up into one band.
    expect(named(orb, 'halo')).toHaveLength(10)

    expect((named<Mesh>(orb, 'hull')[0]!.material as MeshStandardMaterial).emissiveIntensity).toBe(0)
    for (const ring of rings) expect(glow(ring)).toBeLessThan(0.05)
    expect(lamps(orb)).toHaveLength(3)
    for (const lamp of lamps(orb)) expect(lamp.intensity).toBe(0)
    for (const name of ['heart', 'flash', 'glint', 'burst', 'spark']) {
      const sprites = named<Sprite>(orb, name)
      expect(sprites.length).toBeGreaterThan(0)
      for (const sprite of sprites) expect(sprite.material.opacity).toBe(0)
    }
  })

  it('lights its windows, then its rings from the port through to the far mouth, and glows as power builds', () => {
    const orb = new Orb()
    const hull = named<Mesh>(orb, 'hull')[0]!.material as MeshStandardMaterial
    const rings = named<Mesh>(orb, 'ring')
    const lit = lamps(orb)
    const heart = named<Sprite>(orb, 'heart')

    play(orb, 0)
    expect(hull.emissiveIntensity).toBe(0)
    play(orb, 2)
    expect(hull.emissiveIntensity).toBeGreaterThan(1)
    for (const ring of rings) expect(glow(ring)).toBeLessThan(0.05)

    // Halfway: the port's rings and lamp are on, the far mouth's are not yet.
    play(orb, (INTRO.ringsOn[0] + INTRO.ringsOn[1]) / 2)
    expect(glow(rings[0]!)).toBeGreaterThan(0.6)
    expect(glow(rings.at(-1)!)).toBeLessThan(0.05)
    expect(lit[0]!.intensity).toBeGreaterThan(0)
    expect(lit.at(-1)!.intensity).toBe(0)

    // All on before the launch, brighter than white so they bloom, with the heart lit.
    play(orb, INTRO.ringsOn[1])
    for (const ring of rings) expect(glow(ring)).toBeGreaterThan(1.5)
    for (const lamp of lit) expect(lamp.intensity).toBeGreaterThan(0)
    const resting = heart.map((sprite) => sprite.material.opacity)
    for (const opacity of resting) expect(opacity).toBeGreaterThan(0.3)

    // Power: the heart swells and brightens, the windows too.
    const windows = hull.emissiveIntensity
    play(orb, INTRO.launch)
    heart.forEach((sprite, i) => expect(sprite.material.opacity).toBeGreaterThan(resting[i]!))
    expect(hull.emissiveIntensity).toBeGreaterThan(windows)
  })

  it("shows the sun's glint where the hull mirrors it, in front of the orb, and not in a mouth or from inside", () => {
    const orb = new Orb()
    const glints = named<Sprite>(orb, 'glint')
    const hold = INTRO.aligned
    const shown = () => glints.map((glint) => glint.material.opacity)

    // From the hold, on the bore's axis, with the sun off to one side and a little behind the orb:
    // the glint is on the side the sun is.
    orb.lightFrom(new Vector3(1, 0.5, -0.5))
    const moment = play(orb, hold)
    for (const glint of glints) {
      expect(glint.material.opacity).toBeGreaterThan(0.5)
      expect(glint.position.x).toBeGreaterThan(0)
      expect(glint.position.y).toBeGreaterThan(0)
      // Nearer than any of the hull, so the hull never cuts it, and past the camera's near plane.
      const depth = glint.position.clone().sub(moment.camera).dot(moment.camera.clone().negate().normalize())
      expect(depth).toBeLessThan(moment.camera.length() - ORB.radius)
      expect(depth).toBeGreaterThan(1)
      // On a line from the camera that meets the hull.
      const line = glint.position.clone().sub(moment.camera).normalize()
      const nearest = moment.camera.clone().addScaledVector(line, -moment.camera.dot(line))
      expect(nearest.length()).toBeLessThan(ORB.radius)
    }
    orb.lightFrom(new Vector3(-1, 0.5, -0.5))
    play(orb, hold)
    for (const glint of glints) expect(glint.position.x).toBeLessThan(0)

    // The sun straight behind the camera would shine back out of the port: there is no hull there.
    orb.lightFrom(new Vector3(0, 0, 1))
    play(orb, hold)
    expect(shown()).toEqual([0, 0])

    // And none from inside the orb.
    orb.lightFrom(new Vector3(1, 0.5, -0.5))
    const inside = play(orb, INTRO.launch + RUN_SECONDS * 0.8)
    expect(inside.camera.length()).toBeLessThan(ORB.radius)
    expect(shown()).toEqual([0, 0])

    // In the outro the camera pans down the sunlit side: the glint is there, until the orb is
    // drawn out of the shape that mirrors the sun.
    orb.lightFrom(new Vector3(1, -0.2, 0.3))
    orb.update(outroAt(OUTRO.spool), 0)
    for (const glint of glints) expect(glint.material.opacity).toBeGreaterThan(0.5)
    orb.update(outroAt(OUTRO.jump + 0.2), 0)
    expect(shown()).toEqual([0, 0])
  })

  it('is lit from where its sun is, in something of the colour of a star of its own', () => {
    const orb = new Orb()
    const sun = orb.group.getObjectsByProperty('isDirectionalLight', true)[0] as DirectionalLight
    const plain = sun.color.clone()
    orb.lightFrom(new Vector3(0, 0, -2), new Color(0, 0, 1))
    // From that way, however long the vector.
    expect(sun.position.clone().sub(sun.target.position).normalize().distanceTo(new Vector3(0, 0, -1))).toBeLessThan(1e-9)
    // Half the star's colour, half its own.
    expect(sun.color.r).toBeCloseTo(plain.r / 2, 6)
    expect(sun.color.b).toBeCloseTo((plain.b + 1) / 2, 6)
    // Its own light again for a sun without a colour.
    orb.lightFrom(new Vector3(1, 0, 0))
    expect(sun.color.equals(plain)).toBe(true)
  })

  it('comes to rest for the outro, then draws out along its bore and is gone; its frame stays put', () => {
    const orb = new Orb()
    const body = named<Mesh>(orb, 'hull')[0]!.parent!
    expect(body.parent).toBe(orb.group)
    // Its whole braking run short of where it rests: behind that, along +z, in its own shape.
    const start = outroAt(0)
    orb.update(start, 0)
    expect(body.position.z).toBeCloseTo(-start.ahead, 9)
    expect(body.position.z).toBeGreaterThan(ORB.radius * 4)
    expect(body.scale.toArray()).toEqual([1, 1, 1])
    expect(body.visible).toBe(true)

    // At rest, with every ring lit.
    orb.update(outroAt(OUTRO.spool), 0)
    expect(body.position.z).toBeCloseTo(0, 9)
    for (const ring of named<Mesh>(orb, 'ring')) expect(glow(ring)).toBeGreaterThan(1.5)

    // The jump: on along -z, longer and thinner.
    const going = outroAt(OUTRO.jump + 0.2)
    orb.update(going, 0)
    expect(body.position.z).toBeCloseTo(-going.ahead, 9)
    expect(body.position.z).toBeLessThan(-ORB.radius)
    expect(body.scale.z).toBe(going.stretch)
    expect(body.scale.z).toBeGreaterThan(5)
    expect(body.scale.x).toBeCloseTo(1 / Math.sqrt(going.stretch), 9)
    expect(body.scale.y).toBe(body.scale.x)
    expect(body.visible).toBe(true)

    // Drawn out to nothing: gone, lamps and all.
    orb.update(outroAt(OUTRO.jump + LEAP.seconds), 0)
    expect(body.visible).toBe(false)
    for (const lamp of lamps(orb)) expect(lamp.parent).toBe(body)
    // Its frame is where it was.
    expect(orb.group.position.toArray()).toEqual([0, 0, 0])
    expect(orb.group.scale.toArray()).toEqual([1, 1, 1])
    expect(orb.group.visible).toBe(true)
  })

  it('leaves a wake from its tail to the orb, a burst where it left and a spark where it went', () => {
    const orb = new Orb()
    const wake = named<Mesh>(orb, 'wake')[0]!
    const level = () => (wake.material as ShaderMaterial).uniforms.uLevel!.value as number
    const burst = named<Sprite>(orb, 'burst')[0]!
    const spark = named<Sprite>(orb, 'spark')[0]!
    // They are in the frame, not on the orb, which leaves them behind.
    for (const left of [wake, burst, spark]) expect(left.parent).toBe(orb.group)
    expect(burst.position.length()).toBe(0)
    expect(spark.position.toArray()).toEqual([0, 0, -LEAP.reach])
    // The wake's tube runs from z = 0 to z = -1: from its tail on to the orb.
    const tube = wake.geometry.getAttribute('position')
    const along = Array.from({ length: tube.count }, (_, i) => tube.getZ(i))
    expect(Math.max(...along)).toBeCloseTo(0, 6)
    expect(Math.min(...along)).toBeCloseTo(-1, 6)

    // None of it before the jump: not in the intro, not while the orb brakes and waits.
    for (const moment of [introAt(INTRO.launch), outroAt(0), outroAt(OUTRO.jump)]) {
      orb.update(moment, 0)
      expect(level()).toBe(0)
      expect([burst.material.opacity, spark.material.opacity]).toEqual([0, 0])
    }

    // Just gone: the burst, and a wake from where the orb was to where it is.
    const early = outroAt(OUTRO.jump + 0.1)
    orb.update(early, 0)
    expect(burst.material.opacity).toBeGreaterThan(0.8)
    expect(level()).toBeGreaterThan(0)
    expect(wake.position.z).toBeCloseTo(0, 9)
    expect(wake.scale.z).toBeCloseTo(early.ahead, 9)

    // Then its tail has left too: the wake is the stretch behind the orb.
    const late = outroAt(OUTRO.jump + LEAP.seconds)
    orb.update(late, 0)
    expect(late.wake).toBeGreaterThan(0)
    expect(wake.position.z).toBeCloseTo(-late.wake, 9)
    expect(wake.scale.z).toBeCloseTo(late.ahead - late.wake, 9)

    // The spark looks the same size from near and from far.
    const lit = outroAt(OUTRO.jump + 0.55)
    orb.update(lit, 0)
    expect(spark.material.opacity).toBeCloseTo(1, 6)
    const looks = () => spark.scale.x / spark.position.distanceTo(lit.camera)
    const near = looks()
    lit.camera.multiplyScalar(4)
    orb.update(lit, 0)
    expect(looks()).toBeCloseTo(near, 9)

    // All of it out by the end.
    orb.update(outroAt(OUTRO_SECONDS), 0)
    expect(level()).toBe(0)
    expect([burst.material.opacity, spark.material.opacity]).toEqual([0, 0])
  })

  it('flashes over the whole view as the camera passes its heart, and only then', () => {
    const orb = new Orb()
    const flash = named<Sprite>(orb, 'flash')[0]!
    play(orb, INTRO.launch)
    expect(flash.material.opacity).toBeLessThan(1e-6)

    // The run covers HOLD.z to the middle: distance = accel × time² / 2, accel = SPEED / RUN_SECONDS.
    const middle = INTRO.launch + Math.sqrt((2 * HOLD.z * RUN_SECONDS) / SPEED)
    const moment = play(orb, middle)
    expect(Math.abs(moment.camera.z)).toBeLessThan(1e-6)
    expect(flash.material.opacity).toBeGreaterThan(0.99)
    // Just in front of the camera, past its near plane, and far wider than the view.
    expect(moment.camera.z - flash.position.z).toBeGreaterThan(1)
    expect(moment.camera.z - flash.position.z).toBeLessThan(ORB.bore)
    expect(flash.scale.x).toBeGreaterThan(50)

    play(orb, INTRO_SECONDS)
    expect(flash.material.opacity).toBeLessThan(1e-6)
  })

  it('mirrors its surroundings: their picture is taken from its middle without the orb in it', () => {
    const orb = new Orb()
    const parent = new Group()
    parent.position.set(100, 40, -30)
    orb.group.position.set(5, 0, 0)
    parent.add(orb.group)

    // A renderer that only notes what it is asked to draw; anything else asked of it does nothing.
    const anything: unknown = new Proxy(() => anything, { get: () => anything })
    const renderer = (render: (camera: Camera) => void) =>
      new Proxy({ coordinateSystem: WebGLCoordinateSystem, xr: { enabled: false }, render: (_scene: Scene, camera: Camera) => render(camera) } as Record<string | symbol, unknown>, {
        get: (target, key) => (key in target ? target[key] : anything),
      }) as unknown as WebGLRenderer

    const hidden: boolean[] = []
    const from: Vector3[] = []
    orb.reflect(
      renderer((camera) => {
        hidden.push(!orb.group.visible)
        from.push(camera.getWorldPosition(new Vector3()))
      }),
      new Scene(),
    )
    // Six faces of a cube, each without the orb, from where it is in the world.
    expect(hidden).toEqual([true, true, true, true, true, true])
    for (const point of from) expect(point.distanceTo(new Vector3(105, 40, -30))).toBeLessThan(1e-6)
    expect(orb.group.visible).toBe(true)

    // Shown again even when the picture fails.
    const failing = renderer(() => {
      throw new Error('context lost')
    })
    expect(() => orb.reflect(failing, new Scene())).toThrow('context lost')
    expect(orb.group.visible).toBe(true)
  })

  it("takes that picture against black space, and puts the page's background back", () => {
    const orb = new Orb()
    const page = new Color(0.2, 0.3, 0.4)
    const background = { color: page.clone(), alpha: 0.5 }
    const anything: unknown = new Proxy(() => anything, { get: () => anything })
    const renderer = (render: () => void) =>
      new Proxy(
        {
          coordinateSystem: WebGLCoordinateSystem,
          xr: { enabled: false },
          getClearColor: (target: Color) => target.copy(background.color),
          getClearAlpha: () => background.alpha,
          setClearColor: (color: ColorRepresentation, alpha: number) => Object.assign(background, { color: new Color(color), alpha }),
          render,
        } as Record<string | symbol, unknown>,
        { get: (target, key) => (key in target ? target[key] : anything) },
      ) as unknown as WebGLRenderer

    const during: string[] = []
    orb.reflect(
      renderer(() => during.push(`${background.color.getHexString()} ${background.alpha}`)),
      new Scene(),
    )
    expect(during).toEqual(Array(6).fill('000000 1'))
    expect(background.color.equals(page)).toBe(true)
    expect(background.alpha).toBe(0.5)

    // Put back even when the picture fails.
    const failing = renderer(() => {
      throw new Error('context lost')
    })
    expect(() => orb.reflect(failing, new Scene())).toThrow('context lost')
    expect(background.color.equals(page)).toBe(true)
    expect(background.alpha).toBe(0.5)
  })

  it('maps its frame into the world, and frees everything it made', () => {
    const orb = new Orb()
    const parent = new Group()
    parent.add(orb.group)
    orb.group.position.set(100, 0, 0)
    parent.updateMatrixWorld(true)
    expect(orb.toWorld(new Vector3(0, 0, 1)).toArray()).toEqual([100, 0, 1])
    expect(orb.fromWorld(new Vector3(100, 0, 1)).toArray()).toEqual([0, 0, 1])

    // Every geometry and material in it, each once: shared ones (a ring's shape, the halos' quad) too.
    type Freeable = { addEventListener(type: 'dispose', listener: () => void): void }
    const made = new Set<Freeable>()
    orb.group.traverse((o) => {
      const { geometry, material } = o as Mesh
      // Sprites share one quad across the whole page; it is not the orb's to free.
      if (geometry && !(o as Sprite).isSprite) made.add(geometry as unknown as Freeable)
      for (const one of [material ?? []].flat() as Material[]) made.add(one as unknown as Freeable)
    })
    expect(made.size).toBeGreaterThan(30)
    // And the picture of its surroundings that the hull mirrors.
    made.add((named<Mesh>(orb, 'hull')[0]!.material as MeshStandardMaterial).envMap as unknown as Freeable)
    let freed = 0
    for (const thing of made) thing.addEventListener('dispose', () => freed++)
    orb.dispose()
    expect(freed).toBe(made.size)
    expect(orb.group.parent).toBeNull()
  })
})
