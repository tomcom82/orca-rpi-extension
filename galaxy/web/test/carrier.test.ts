import { Box3, Mesh, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Carrier, fitOrbiter, NOSE_BEHIND_SEAT, type PartBox } from '../src/scene/carrier'
import { BAY, INTRO, INTRO_SECONDS, introAt, SEAT } from '../src/scene/flyby'

describe('Carrier', () => {
  it('builds the bay, plays the intro on it, and frees it all', () => {
    // No model in tests: the hand-built shuttle.
    const carrier = new Carrier(null)
    let meshes = 0
    carrier.group.traverse((o) => {
      if (o instanceof Mesh) meshes++
    })
    expect(meshes).toBeGreaterThan(50)

    // The seat is just in front of our shuttle's nose: the whole hull is behind it (+z).
    expect(carrier.shuttle.position.z).toBe(BAY.shuttleZ)
    carrier.group.updateMatrixWorld(true)
    const hull = new Box3().setFromObject(carrier.shuttle)
    expect(hull.min.z).toBeGreaterThan(SEAT.z)

    carrier.update(introAt(0), 0)
    const doors = () => carrier.group.children.filter((o) => o instanceof Mesh && o.userData.side !== undefined).map((o) => o.position.x)
    const closed = doors()
    carrier.update(introAt(INTRO.launch), INTRO.launch)
    const open = doors()
    open.forEach((x, i) => expect(Math.abs(x)).toBeGreaterThan(Math.abs(closed[i]!) + BAY.doorWidth / 4))

    // The launch carries the shuttle out through the doors.
    carrier.update(introAt(INTRO_SECONDS), INTRO_SECONDS)
    expect(carrier.shuttle.position.z).toBeLessThan(0)

    // Placed in the world, the bay's frame maps through the group.
    carrier.group.position.set(100, 0, 0)
    carrier.group.updateMatrixWorld(true)
    expect(carrier.toWorld(new Vector3()).x).toBeCloseTo(100, 5)

    carrier.dispose()
    expect(carrier.group.parent).toBeNull()
  })
})

describe('fitOrbiter', () => {
  // Laid out like the NASA model: z up, the length along x, the engines at +x, the nose at -x.
  const part = (name: string, min: [number, number, number], max: [number, number, number]): PartBox => ({
    name,
    min: new Vector3(...min),
    max: new Vector3(...max),
  })
  const parts = [
    part('side stb', [-700, -120, -140], [760, 120, 150]),
    part('wingtop', [-200, -468, -60], [700, 468, -20]),
    part('tail', [450, -15, 150], [760, 15, 415]),
    part('fusolage aft eng', [680, -90, -60], [765, 90, 90]),
    part('winodws top whi1', [-560, -60, 110], [-480, 60, 140]),
  ]
  const seat = new Vector3(0, 4.5, -2)

  it('turns the nose to -z and the tail fin up, with the camera just in front of the nose at cockpit height', () => {
    const fit = fitOrbiter(parts, seat)!
    const place = (p: Vector3) => p.clone().multiplyScalar(fit.scale).applyQuaternion(fit.quaternion).add(fit.position)
    // Nose (-x in the model) ahead of the engines along -z.
    expect(place(new Vector3(-700, 0, 0)).z).toBeLessThan(place(new Vector3(760, 0, 0)).z)
    // The tail fin above the belly.
    expect(place(new Vector3(600, 0, 415)).y).toBeGreaterThan(place(new Vector3(600, 0, -140)).y + 5)
    // Windows at eye height; the nose tip just behind the seat, so the camera never sees the shuttle.
    expect(place(new Vector3(-520, 0, 125)).y).toBeCloseTo(seat.y + 0.35, 5)
    expect(place(new Vector3(-700, 0, 5)).z).toBeCloseTo(seat.z + NOSE_BEHIND_SEAT, 5)
    expect(place(new Vector3(-520, 0, 125)).z).toBeGreaterThan(seat.z + NOSE_BEHIND_SEAT)
    expect(place(new Vector3(0, 0, -140)).y).toBeCloseTo(0.6, 5)
    // The engines are behind the seat.
    expect(fit.engines.z).toBeGreaterThan(seat.z + 10)
    expect(fit.length).toBeCloseTo(1465 * fit.scale, 3)
  })

  it('finds the nose from the cockpit and tail, even when the aft engine part spans most of the hull', () => {
    // An "aft engine" section reaching far forward put the old guess of the nose the wrong way round.
    const misleading = parts.map((p) => (p.name === 'fusolage aft eng' ? part(p.name, [-650, -90, -60], [765, 90, 90]) : p))
    const fit = fitOrbiter(misleading, seat)!
    const place = (p: Vector3) => p.clone().multiplyScalar(fit.scale).applyQuaternion(fit.quaternion).add(fit.position)
    expect(place(new Vector3(-700, 0, 0)).z).toBeLessThan(place(new Vector3(760, 0, 0)).z)
    // The flames at the very back.
    expect(fit.engines.z).toBeCloseTo(place(new Vector3(765, 0, 0)).z, 5)
  })

  it('is null without a tail, engines or cockpit windows', () => {
    expect(fitOrbiter(parts.filter((p) => p.name !== 'tail'), seat)).toBeNull()
    expect(fitOrbiter([], seat)).toBeNull()
  })
})
