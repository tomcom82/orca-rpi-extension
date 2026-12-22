import { PerspectiveCamera, Vector2, Vector3, Raycaster, Plane } from 'three'
import { describe, expect, it } from 'vitest'
import { GALAXY_ZOOM, restRig, SYSTEM_ZOOM, wheelFactor, zoomAbout } from '../src/scene/zoom'

const EYE = new Vector3(0, 1000, 580)

/** Where a world point lands on screen (NDC) for a camera on the rig. */
function onScreen(rig: { target: Vector3; scale: number }, world: Vector3): Vector2 {
  const camera = new PerspectiveCamera(50, 1.6, 1, 10000)
  camera.position.copy(rig.target).addScaledVector(EYE, rig.scale)
  camera.lookAt(rig.target)
  camera.updateMatrixWorld()
  const p = world.clone().project(camera)
  return new Vector2(p.x, p.y)
}

describe('zoomAbout', () => {
  it('keeps the point under the fingers where it was on screen', () => {
    const rig = restRig()
    const star = new Vector3(420, 0, -180)
    const before = onScreen(rig, star)
    const zoomed = zoomAbout(rig, 0.5, star, GALAXY_ZOOM)
    expect(zoomed.scale).toBe(0.5)
    const after = onScreen(zoomed, star)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
  })

  it('finds the disc point under a screen position the way the scene does', () => {
    // The scene raycasts to the disc plane; zooming about that point keeps it in place.
    const camera = new PerspectiveCamera(50, 1.6, 1, 10000)
    camera.position.copy(EYE)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const raycaster = new Raycaster()
    raycaster.setFromCamera(new Vector2(0.6, -0.3), camera)
    const point = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3())!
    const after = onScreen(zoomAbout(restRig(), 0.6, point, GALAXY_ZOOM), point)
    expect(after.x).toBeCloseTo(0.6, 6)
    expect(after.y).toBeCloseTo(-0.3, 6)
  })

  it('clamps the scale to the limits', () => {
    expect(zoomAbout(restRig(), 0.01, null, GALAXY_ZOOM).scale).toBe(GALAXY_ZOOM.min)
    expect(zoomAbout(restRig(), 100, null, GALAXY_ZOOM).scale).toBe(GALAXY_ZOOM.max)
    expect(zoomAbout(restRig(), 100, null, SYSTEM_ZOOM).scale).toBe(SYSTEM_ZOOM.max)
  })

  it('never lets the view drift away from the galaxy', () => {
    let rig = restRig()
    // Zoom out repeatedly about a point at the edge: the target would run away without `reach`.
    rig = zoomAbout({ target: new Vector3(500, 0, 0), scale: 0.3 }, 10, new Vector3(-500, 0, 0), GALAXY_ZOOM)
    expect(rig.target.length()).toBeLessThanOrEqual(GALAXY_ZOOM.reach + 1e-9)
  })

  it('a system zoom stays centred on its sun', () => {
    const rig = zoomAbout(restRig(), 0.5, new Vector3(30, 0, 10), SYSTEM_ZOOM)
    expect(rig.target.length()).toBe(0)
  })
})

describe('wheelFactor', () => {
  it('pinching in (negative deltaY with ctrl) zooms in, and harder than a mouse wheel', () => {
    const pinch = wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true })
    const wheel = wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false })
    expect(pinch).toBeLessThan(wheel)
    expect(wheel).toBeLessThan(1)
    expect(wheelFactor({ deltaY: 10, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(1)
  })

  it('treats a line-mode wheel like 16 pixels a line', () => {
    expect(wheelFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false })).toBeCloseTo(
      wheelFactor({ deltaY: 48, deltaMode: 0, ctrlKey: false }),
      10,
    )
  })
})
