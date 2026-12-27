import {
  Color,
  type ColorRepresentation,
  Group,
  type Material,
  type Mesh,
  type Object3D,
  ShaderLib,
  ShaderMaterial,
  SpriteMaterial,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three'
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { describe, expect, it } from 'vitest'
import { starLook } from '../src/palette'
import { buildGalaxy } from '../src/scene/galaxy'
import { Orb } from '../src/scene/orb'
import { bloomShares, display, isDisplay, postProcess } from '../src/scene/post'
import { StarSystem } from '../src/scene/sun'
import { Supernova } from '../src/scene/supernova'
import { task } from './fixtures'

/** The last step of Three's own fragment shaders, which `display()` replaces. */
const CONVERT = '#include <colorspace_fragment>'

describe('display', () => {
  it("makes one of Three's materials write display values as its last step", () => {
    const material = display(new SpriteMaterial())
    expect(isDisplay(material)).toBe(true)
    expect(isDisplay(new SpriteMaterial())).toBe(false)

    const shader = { fragmentShader: ShaderLib.sprite.fragmentShader }
    material.onBeforeCompile(shader as never, null as never)
    expect(shader.fragmentShader).not.toContain(CONVERT)
    expect(shader.fragmentShader).toContain('gl_FragColor = sRGBTransferOETF( gl_FragColor );')
  })

  it("finds that step, once, in every kind of Three's shaders the scene draws", () => {
    // Sprites, the moon's trail, lines and the orb's lamps, the orb's metal.
    for (const kind of ['sprite', 'points', 'basic', 'physical'] as const) {
      expect(ShaderLib[kind].fragmentShader.split(CONVERT)).toHaveLength(2)
    }
  })

  it('is on every material of Three’s that the scene draws; our own shaders need none', () => {
    const project = { name: 'orca-rpi-extension', tasks: [task('a'), task('b', { ready: true })], ready: 1 }
    const system = new StarSystem(project)
    system.sync(project, new Map(), 0)
    const galaxy = buildGalaxy()
    const nova = new Supernova(new Vector3(), starLook('exchange-rebuild'), 7, 0, new Group())
    const roots: Object3D[] = [galaxy.disc, galaxy.sky, system.group, nova.group, new Orb().group]

    const ours = new Set<Material>()
    const threes = new Set<Material>()
    for (const root of roots) {
      root.traverse((o) => {
        for (const material of [(o as Mesh).material ?? []].flat()) (material instanceof ShaderMaterial ? ours : threes).add(material)
      })
    }
    expect(ours.size).toBeGreaterThan(8)
    expect(threes.size).toBeGreaterThan(30)
    // What is never drawn (the meshes that only catch clicks) writes nothing.
    const drawn = [...threes].filter((material) => material.visible)
    expect(drawn.length).toBeGreaterThan(30)
    for (const material of drawn) expect(isDisplay(material), material.type).toBe(true)
    for (const material of ours) expect(isDisplay(material)).toBe(false)
  })
})

describe('bloomShares', () => {
  const sum = (shares: number[]) => shares.reduce((total, share) => total + share, 0)

  it('shares the bloom out over its five blurs, the tighter the more, with next to none for the widest', () => {
    const shares = bloomShares(720)
    expect(shares).toHaveLength(5)
    expect(sum(shares)).toBeCloseTo(1, 9)
    shares.slice(1).forEach((share, i) => expect(share).toBeLessThan(shares[i]!))
    // No haze over the whole picture.
    expect(shares[4]).toBeLessThan(0.01)
  })

  it('moves to wider blurs in a picture with more pixels, where each blur is narrower against the view', () => {
    const plain = bloomShares(720)
    const sharp = bloomShares(1440)
    expect(sum(sharp)).toBeCloseTo(1, 9)
    expect(sharp[0]).toBeLessThan(plain[0]!)
    for (const i of [2, 3, 4]) expect(sharp[i]).toBeGreaterThan(plain[i]!)
  })
})

describe('postProcess', () => {
  /** A renderer that only notes what it is told; `extensions`: what its GPU can do. */
  const stub = (extensions: string[]) => {
    const told = { effects: [] as (unknown[] | null)[], background: [] as Color[] }
    const renderer = {
      extensions: { has: (name: string) => extensions.includes(name) },
      setEffects: (effects: unknown[] | null) => told.effects.push(effects),
      setClearColor: (color: ColorRepresentation) => told.background.push(new Color(color)),
    } as unknown as WebGLRenderer
    return { renderer, told }
  }

  it('turns display values to light, lenses (when on), blooms, then rolls off; the background goes in as a display value', () => {
    for (const extension of ['EXT_color_buffer_float', 'EXT_color_buffer_half_float']) {
      const { renderer, told } = stub([extension])
      const { stop, lens } = postProcess(renderer, 0x03040a)

      expect(told.effects).toHaveLength(1)
      const [toLight, lensPass, bloom, rollOff] = told.effects[0] as [ShaderPass, ShaderPass, UnrealBloomPass, ShaderPass]
      expect(toLight.material.name).toBe('ToLight')
      expect(lensPass.material.name).toBe('Lens')
      expect(bloom).toBeInstanceOf(UnrealBloomPass)
      expect(rollOff.material.name).toBe('RollOff')
      // The bloom adds to the picture it is given; the others write a new one.
      expect([toLight.needsSwap, lensPass.needsSwap, bloom.needsSwap, rollOff.needsSwap]).toEqual([true, true, false, true])
      // The lens is skipped until a black hole switches it on, and again after.
      expect(lensPass.enabled).toBe(false)
      lens!.set(new Vector2(0.4, 0.6), 0.05, 1, 16 / 9)
      expect(lensPass.enabled).toBe(true)
      expect(lensPass.uniforms.uRadius!.value).toBe(0.05)
      lens!.set(new Vector2(0.4, 0.6), 0.05, 0, 16 / 9)
      expect(lensPass.enabled).toBe(false)

      // The numbers of #03040a as they are, not converted to light.
      expect(told.background).toHaveLength(1)
      expect(told.background[0]!.r).toBeCloseTo(3 / 255, 6)
      expect(told.background[0]!.g).toBeCloseTo(4 / 255, 6)
      expect(told.background[0]!.b).toBeCloseTo(10 / 255, 6)

      stop()
      expect(told.effects).toEqual([[toLight, lensPass, bloom, rollOff], null])
    }
  })

  it('sizes the bloom’s blurs with the picture', () => {
    const { renderer, told } = stub(['EXT_color_buffer_float'])
    postProcess(renderer, 0x000000)
    const bloom = (told.effects[0] as UnrealBloomPass[])[2]!
    const shares = () => bloom.compositeMaterial.uniforms.bloomFactors!.value as number[]
    bloom.setSize(1280, 720)
    expect(shares()).toEqual(bloomShares(720))
    bloom.setSize(2560, 1440)
    expect(shares()).toEqual(bloomShares(1440))
    // Its own spread of the blurs is off: the shares are all there is.
    expect(bloom.radius).toBe(0)
  })

  it('leaves the scene on the canvas as it was where buffers cannot hold more than white', () => {
    const { renderer, told } = stub([])
    const { stop, lens } = postProcess(renderer, 0x03040a)
    expect(lens).toBeNull()
    expect(told.effects).toEqual([])
    expect(told.background.map((color) => color.getHex())).toEqual([0x03040a])
    stop()
    expect(told.effects).toEqual([])
  })
})
