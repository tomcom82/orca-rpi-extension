import { Points, Sprite, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { StarSystem } from '../src/scene/sun'
import { ringTexture } from '../src/scene/textures'
import { task } from './fixtures'

/** What the system shows besides the star and its planets: status rings and worker moons. */
function extras(system: StarSystem): { rings: number; moons: number } {
  let rings = 0
  let moons = 0
  system.group.traverseVisible((o) => {
    if (o instanceof Sprite && o.material.map === ringTexture()) rings++
    if (o instanceof Points) moons++
  })
  return { rings, moons }
}

describe('the flyby', () => {
  it('shows clean stars and planets, and the status rings come back after it', () => {
    const project = { name: 'orca-rpi-extension', tasks: [task('a', { ready: true }), task('b', { working: true })], ready: 1 }
    const system = new StarSystem(project)
    system.sync(project, new Map(), 0)
    const camera = new Vector3(0, 100, 100)

    system.update(1, 0, camera)
    // The star's ready pulse and both planets' rings; the busy planet's moon trail.
    expect(extras(system)).toEqual({ rings: 3, moons: 1 })

    system.update(2, 0, camera, true)
    expect(extras(system)).toEqual({ rings: 0, moons: 0 })

    system.update(3, 0, camera)
    expect(extras(system)).toEqual({ rings: 3, moons: 1 })
  })
})
