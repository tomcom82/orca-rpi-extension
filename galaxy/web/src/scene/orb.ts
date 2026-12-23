// The flyby's ship: an orb. A polished sphere of sand-coloured plate that mirrors the galaxy around
// it, with a bore through its middle that widens in lit steps to a round mouth at each end. Our own
// design, built from plain shapes with painted canvas textures. In its own frame the bore runs
// along z: the port is the mouth at +z, and the launch leaves through the one at -z, which is also
// the way the orb itself flies. Lit by its own lights (the rest of the scene draws itself in
// shaders, so these touch nothing else). update() plays one moment of the intro or the outro
// (flyby.ts `introAt`, `outroAt`); dispose() frees it all once the flyby is over.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CubeCamera,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  type Material,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PlaneGeometry,
  PointLight,
  RepeatWrapping,
  type Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  TorusGeometry,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
} from 'three'
import { LEAP, ORB, type OrbMoment } from './flyby'
import { BODIES_ORDER } from './galaxy'
import { display } from './post'
import wakeFrag from './shaders/wake.frag?raw'
import wakeVert from './shaders/wake.vert?raw'
import { glowTexture } from './textures'
import { shaderColor } from './uniforms'

/** Warm lamps, the white of the sun the hull catches, and the heart: an amber glow round a
 *  pale, hot middle. */
const LAMP_COLOR = new Color('#ffe2b8')
const SUN_COLOR = new Color('#fff1dc')
const SUN_INTENSITY = 7
/** How much of a star's own colour the light it throws on the hull has. */
const STAR_TINT = 0.5
const HEART_COLOR = new Color('#ff9840')
const HEART_CORE_COLOR = new Color('#fff0cc')
const FLASH_COLOR = new Color('#ffe9c8')

/** How far along z the mouths' rims sit: where a circle of the mouth's radius meets the hull. */
export const RIM_Z = Math.sqrt(ORB.radius ** 2 - ORB.mouth ** 2)
/** The steps down from each mouth to the bore: the radius each narrows to, and how deep below the
 *  rim its floor lies. The last one is the bore. */
const STEPS = [
  [18.5, 0],
  [16, 2],
  [13.5, 4.5],
  [11, 7.5],
  [ORB.bore, 11],
] as const
/** Where the bore's own rings sit along it. */
const BORE_RINGS = [11, 5.5, 0, -5.5, -11] as const
/** How bright a ring is while it is off, as a share of its lamp colour; and lit, in light: well
 *  past white (1), so it shows white-hot and the bloom spills its colour round it (post.ts). */
const RING_OFF = 0.04
const RING_LIT = 2.5
/** The painted halo at a lit step's lip: faint, as the bloom does most of the glowing. */
const HALO = 0.3
/** The flash of passing the orb's heart: how far from the middle it reaches. At the middle it
 *  takes the whole view, for about a tenth of a second at launch speed. */
const FLASH_REACH = 8
/** The wake of a jump: how wide the tube of light is at the orb, how bright seen from the side
 *  (as a display value: past 1 it blooms), and its colour, as our shaders take it. */
const WAKE = { radius: 5, level: 0.45, rgb: '255,233,200' } as const
/** The burst where a jump starts and the spark where it ends, in light: well past white. The
 *  spark is sized by how wide it looks (the tangent of half that angle), wherever the camera is. */
const BURST_LIGHT = 2.5
const SPARK_LIGHT = 4
const SPARK_LOOKS = 0.05

/** A small seeded random, so every orb is painted the same. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

type Paint = (ctx: CanvasRenderingContext2D, w: number, h: number) => void

/** A canvas texture painted by `paint`. `data`: numbers for the shader (height, roughness), not
 *  colours. `tiled`: repeated both ways, not only round the axis. Without a 2D context (tests), a
 *  blank one. */
function painted(w: number, h: number, paint: Paint, options: { data?: boolean; tiled?: boolean } = {}): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) paint(ctx, w, h)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = options.data ? NoColorSpace : SRGBColorSpace
  texture.anisotropy = 8
  // Round the axis every picture meets itself.
  texture.wrapS = RepeatWrapping
  if (options.tiled) texture.wrapT = RepeatWrapping
  return texture
}

// ---------- the hull's plating ----------

/** The hull's picture: its width goes round the bore's axis, its height from the port's rim (top)
 *  to the far mouth's. */
const HULL = { w: 2048, h: 1024 } as const

/** How a plate is finished: its colour, and how rough it is (0 mirror .. 255 dull). */
const FINISHES = [
  { rgb: [228, 220, 204], rough: [6, 16] },
  { rgb: [204, 186, 156], rough: [28, 52] },
  { rgb: [170, 152, 124], rough: [66, 92] },
  { rgb: [86, 74, 60], rough: [50, 78] },
] as const

type Plate = { x: number; y: number; w: number; h: number; finish: number; tone: number; rough: number; height: number; detail: number }
type WindowLight = { x: number; y: number; w: number; h: number; rgb: string }
type Plating = { plates: Plate[]; seams: number[]; windows: WindowLight[] }

/** Lays the hull out in rows of plates round the axis, with a few heavy seams between rows and
 *  strips of lit windows along some of them. */
function plating(): Plating {
  const rnd = seeded(101)
  const plates: Plate[] = []
  const windows: WindowLight[] = []
  const rows: number[] = []
  for (let y = 0; y < HULL.h; ) {
    let h = 30 + Math.floor(rnd() * 58)
    if (HULL.h - (y + h) < 30) h = HULL.h - y
    // Each row starts somewhere else round the hull, so the plates' ends never line up into one
    // seam from mouth to mouth.
    const shift = Math.floor(rnd() * 170)
    for (let x = 0; x < HULL.w; ) {
      let w = 44 + Math.floor(rnd() * 124)
      if (HULL.w - (x + w) < 44) w = HULL.w - x
      const roll = rnd()
      const finish = roll < 0.3 ? 0 : roll < 0.78 ? 1 : roll < 0.93 ? 2 : 3
      const [smooth, coarse] = FINISHES[finish]!.rough
      const pick = rnd()
      const detail = pick < 0.1 ? 1 : pick < 0.18 ? 2 : pick < 0.24 ? 3 : 0
      const plate = { x: x + shift, y, w, h, finish, tone: rnd(), rough: smooth + rnd() * (coarse - smooth), height: 170 + rnd() * 70, detail }
      plates.push(plate)
      // Over the picture's edge: the rest of it comes back in at the other side.
      if (plate.x + w > HULL.w) plates.push({ ...plate, x: plate.x - HULL.w })
      x += w
    }
    if (rnd() < 0.36) {
      // Windows: runs of small lights with dark stretches between.
      const at = y + Math.floor(h * (0.3 + rnd() * 0.4))
      for (let x = rnd() * 60; x < HULL.w - 8; x += 30 + rnd() * 170) {
        const run = 3 + Math.floor(rnd() * 15)
        for (let k = 0; k < run && x < HULL.w - 8; k++, x += 9 + Math.floor(rnd() * 4)) {
          if (rnd() < 0.2) continue
          const tint = rnd()
          const rgb = tint < 0.74 ? '255,226,184' : tint < 0.9 ? '255,170,90' : '214,232,255'
          windows.push({ x, y: at, w: 3 + Math.floor(rnd() * 3), h: 2 + Math.floor(rnd() * 2), rgb })
        }
      }
    }
    y += h
    rows.push(y)
  }
  // The heavy seams: the row edges nearest a quarter, half and three quarters of the way.
  const seams = [0.24, 0.5, 0.76].map((v) => rows.reduce((best, y) => (Math.abs(y - v * HULL.h) < Math.abs(best - v * HULL.h) ? y : best), 0))
  return { plates, seams, windows }
}

/** The detail some plates carry: an inset panel (filled with `inset`), a grille or a hatch (drawn
 *  in `line`). */
function plateDetails(ctx: CanvasRenderingContext2D, plates: Plate[], inset: string, line: string): void {
  for (const p of plates) {
    if (p.detail === 1) {
      ctx.fillStyle = inset
      ctx.fillRect(p.x + p.w * 0.2, p.y + p.h * 0.25, p.w * 0.6, p.h * 0.5)
    } else if (p.detail === 2) {
      ctx.fillStyle = line
      for (let x = p.x + p.w * 0.2; x < p.x + p.w * 0.8; x += 6) ctx.fillRect(x, p.y + p.h * 0.25, 2, p.h * 0.5)
    } else if (p.detail === 3) {
      ctx.strokeStyle = line
      ctx.lineWidth = 2
      ctx.strokeRect(p.x + p.w * 0.3, p.y + p.h * 0.2, Math.min(p.w * 0.4, p.h * 0.9), p.h * 0.6)
    }
  }
}

/** The seams between plates, and the heavy ones between some rows (`heavy` pixels to each side):
 *  rings round the bore's axis. */
function seamLines(ctx: CanvasRenderingContext2D, { plates, seams }: Plating, style: string, heavy = 3): void {
  ctx.fillStyle = style
  for (const p of plates) {
    ctx.fillRect(p.x, p.y, 2, p.h)
    ctx.fillRect(p.x, p.y, p.w, 2)
  }
  for (const y of seams) ctx.fillRect(0, y - heavy, HULL.w, heavy * 2)
}

/** The hull's colour: sand plate in four finishes, dark seams, scuffs along the turn of the hull
 *  and soot round the mouths. */
function hullColour(layout: Plating): Paint {
  return (ctx, w, h) => {
    const rnd = seeded(211)
    for (const p of layout.plates) {
      const k = 0.88 + p.tone * 0.24
      const [r, g, b] = FINISHES[p.finish]!.rgb
      ctx.fillStyle = `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`
      ctx.fillRect(p.x, p.y, p.w, p.h)
    }
    plateDetails(ctx, layout.plates, 'rgba(44,34,22,0.6)', 'rgba(30,22,14,0.75)')
    // Scuffs: thin streaks round the axis, dark and bright.
    for (let i = 0; i < 520; i++) {
      ctx.fillStyle = rnd() < 0.7 ? `rgba(30,20,10,${0.06 + rnd() * 0.16})` : `rgba(255,244,222,${0.05 + rnd() * 0.1})`
      ctx.fillRect(rnd() * w, rnd() * h, 20 + rnd() * 220, 1 + Math.floor(rnd() * 2))
    }
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = `rgba(20,14,8,${0.05 + rnd() * 0.14})`
      ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2)
    }
    seamLines(ctx, layout, 'rgba(24,17,10,0.92)')
    // Soot towards each mouth.
    for (const [from, to] of [
      [0, 90],
      [h, h - 90],
    ] as const) {
      const soot = ctx.createLinearGradient(0, from, 0, to)
      soot.addColorStop(0, 'rgba(12,8,4,0.55)')
      soot.addColorStop(1, 'rgba(12,8,4,0)')
      ctx.fillStyle = soot
      ctx.fillRect(0, Math.min(from, to), w, 90)
    }
  }
}

/** The hull's relief and polish for the shader: red is height (seams and insets lie low), green is
 *  roughness (mirror plates low, seams high). */
function hullRelief(layout: Plating): Paint {
  return (ctx, w, h) => {
    const rnd = seeded(307)
    for (const p of layout.plates) {
      ctx.fillStyle = `rgb(${Math.round(p.height)},${Math.round(p.rough)},0)`
      ctx.fillRect(p.x, p.y, p.w, p.h)
    }
    plateDetails(ctx, layout.plates, 'rgb(96,150,0)', 'rgb(40,200,0)')
    // The scuffs dull the polish a little.
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = `rgba(150,${120 + Math.floor(rnd() * 80)},0,${0.15 + rnd() * 0.25})`
      ctx.fillRect(rnd() * w, rnd() * h, 20 + rnd() * 220, 1 + Math.floor(rnd() * 2))
    }
    seamLines(ctx, layout, 'rgb(20,224,0)')
  }
}

/** The hull's lit windows, on black: each a small bright pane with a faint glow round it. */
function hullWindows(layout: Plating): Paint {
  return (ctx, w, h) => {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    for (const pane of layout.windows) {
      ctx.fillStyle = `rgba(${pane.rgb},0.3)`
      ctx.fillRect(pane.x - 2, pane.y - 2, pane.w + 4, pane.h + 4)
      ctx.fillStyle = `rgb(${pane.rgb})`
      ctx.fillRect(pane.x, pane.y, pane.w, pane.h)
    }
  }
}

/** The steps and the bore: dark bronze plate with ribs, a seam and an amber tick on each tile. */
const portPlate: Paint = (ctx, w, h) => {
  const rnd = seeded(401)
  ctx.fillStyle = '#2c2620'
  ctx.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x += w / 4) {
    ctx.fillStyle = 'rgba(0,0,0,0.42)'
    ctx.fillRect(x, 0, 5, h)
    ctx.fillStyle = 'rgba(255,236,208,0.1)'
    ctx.fillRect(x + 5, 0, 2, h)
  }
  ctx.fillStyle = 'rgba(0,0,0,0.5)'
  ctx.fillRect(0, h * 0.5, w, 4)
  ctx.fillStyle = 'rgba(224,137,58,0.8)'
  ctx.fillRect(w * 0.1, h * 0.2, w * 0.1, 5)
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.06 + rnd() * 0.2})`
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2)
  }
}

/** A soft ring of light: clear in the middle, brightest at 0.8 of the way out, fading to the edge.
 *  A ring's halo, laid across the port at its step's lip. */
const haloPaint: Paint = (ctx, w) => {
  const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2)
  g.addColorStop(0, 'rgba(255,255,255,0)')
  g.addColorStop(0.55, 'rgba(255,255,255,0)')
  g.addColorStop(0.72, 'rgba(255,255,255,0.22)')
  g.addColorStop(0.8, 'rgba(255,255,255,1)')
  g.addColorStop(0.88, 'rgba(255,255,255,0.22)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, w)
}
/** How far out the halo's ring is, as a share of the picture's half-width. */
const HALO_RING = 0.8

// ---------- shapes ----------

/** The inside of the orb from rim to rim, as [radius, z] corners: down the port's steps, along the
 *  bore, and up the far mouth's steps. */
export function portProfile(): [number, number][] {
  // Each step: in along its floor, then down its wall to the next floor.
  const corners: [number, number][] = [[ORB.mouth, RIM_Z]]
  STEPS.forEach(([radius, depth], i) => {
    corners.push([radius, RIM_Z - depth])
    const next = STEPS[i + 1]
    if (next) corners.push([radius, RIM_Z - next[1]])
  })
  const far = corners.map(([radius, z]) => [radius, -z] as [number, number]).reverse()
  return [...corners, ...far]
}

/** A surface turned round z from the straight runs of a profile. Each run has its own normals, so
 *  the steps stay crisp; they face the axis along a run that goes down -z, and out of the mouth
 *  along one that goes inwards. */
export function revolve(profile: readonly (readonly [number, number])[], around = 96, tile: readonly [number, number] = [16, 6]): BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  let along = 0
  for (let i = 0; i < profile.length - 1; i++) {
    const [r0, z0] = profile[i]!
    const [r1, z1] = profile[i + 1]!
    const length = Math.hypot(r1 - r0, z1 - z0)
    if (length === 0) continue
    const nr = (z1 - z0) / length
    const nz = -(r1 - r0) / length
    const base = positions.length / 3
    for (let j = 0; j <= around; j++) {
      const phi = (j / around) * Math.PI * 2
      const c = Math.cos(phi)
      const s = Math.sin(phi)
      positions.push(r0 * c, r0 * s, z0, r1 * c, r1 * s, z1)
      normals.push(nr * c, nr * s, nz, nr * c, nr * s, nz)
      uvs.push((j / around) * tile[0], along / tile[1], (j / around) * tile[0], (along + length) / tile[1])
    }
    for (let j = 0; j < around; j++) {
      const a = base + j * 2
      index.push(a, a + 2, a + 1, a + 2, a + 3, a + 1)
    }
    along += length
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geometry.setIndex(index)
  return geometry
}

/** One ring of light. Those on the steps have a halo round them; those along the bore do not, as
 *  seen down the axis their halos would pile up into one white band. */
type Ring = { lamp: MeshBasicMaterial; halo: MeshBasicMaterial | null }

export class Orb {
  /** The orb's frame: where it rests, placed and turned in the world by the scene. */
  readonly group = new Group()
  /** The ship itself. In the frame it only moves along its bore and stretches along it, for the
   *  outro; what a jump leaves behind stays in the frame. */
  private readonly body = new Group()
  private readonly hull: MeshStandardMaterial
  /** The rings in the order they come on: down the port's steps, along the bore, up the far steps. */
  private readonly rings: Ring[] = []
  /** Lamps in the port, the bore and the far mouth, lighting the steps as their rings come on. */
  private readonly lamps: PointLight[] = []
  private readonly sun = new DirectionalLight(SUN_COLOR, SUN_INTENSITY)
  /** Towards the sun, in the orb's frame. */
  private readonly sunward = new Vector3(1, 0.45, 0.2).normalize()
  /** The glow at the orb's middle (wide and amber, with a hot core); the flash that fills the view
   *  while the camera passes through it; and the sun's glint on the hull (a wide glow and a hot
   *  point). */
  private readonly heart: Sprite[]
  private readonly flash: Sprite
  private readonly glints: Sprite[]
  /** A jump's light: the wake after the orb, the burst where it left and the spark where it went. */
  private readonly wake: Mesh
  private readonly wakeLight: ShaderMaterial
  private readonly burst: Sprite
  private readonly spark: Sprite
  /** The orb's surroundings, mirrored in the hull. */
  private readonly mirror = new WebGLCubeRenderTarget(512)
  private readonly probe = new CubeCamera(1, 10000, this.mirror)
  private readonly materials: Material[] = []
  private readonly geometries = new Set<BufferGeometry>()
  private readonly textures: Texture[] = []

  constructor() {
    const layout = plating()
    const colour = painted(HULL.w, HULL.h, hullColour(layout))
    const relief = painted(HULL.w, HULL.h, hullRelief(layout), { data: true })
    const windows = painted(HULL.w, HULL.h, hullWindows(layout))
    const plate = painted(256, 256, portPlate, { tiled: true })
    const halo = painted(256, 256, haloPaint)
    this.textures.push(colour, relief, windows, plate, halo)

    // The hull: a sphere with a cap cut off at each mouth, its poles turned onto the bore's axis.
    const cap = Math.asin(ORB.mouth / ORB.radius)
    this.hull = display(
      new MeshStandardMaterial({
        map: colour,
        roughnessMap: relief,
        roughness: 1,
        bumpMap: relief,
        bumpScale: 0.35,
        // Mostly mirror, with enough of its own sand colour left to show in sunlight.
        metalness: 0.8,
        emissive: new Color('#ffffff'),
        emissiveMap: windows,
        emissiveIntensity: 0,
        envMap: this.mirror.texture,
        envMapIntensity: 3.8,
      }),
    )
    const shell = new Mesh(new SphereGeometry(ORB.radius, 128, 64, 0, Math.PI * 2, cap, Math.PI - cap * 2).rotateX(Math.PI / 2), this.hull)
    // The steps and the bore, from rim to rim.
    const inside = display(new MeshStandardMaterial({ map: plate, metalness: 0.75, roughness: 0.5, envMap: this.mirror.texture, envMapIntensity: 0.8 }))
    const port = new Mesh(revolve(portProfile()), inside)
    shell.name = 'hull'
    port.name = 'port'
    this.materials.push(this.hull, inside)
    this.group.add(this.body)
    this.body.add(shell, port)

    // The rings: one on the lip of every step and of the bore, then along the bore, then the same
    // up the far mouth.
    const lips = STEPS.map(([radius, depth]) => ({ radius, z: RIM_Z - depth }))
    const along = [
      ...lips,
      ...BORE_RINGS.map((z) => ({ radius: ORB.bore, z })),
      ...lips.map(({ radius, z }) => ({ radius, z: -z })).reverse(),
    ]
    const tori = new Map<number, TorusGeometry>()
    const quad = new PlaneGeometry(1, 1)
    for (const { radius, z } of along) {
      const towardsMiddle = z === 0 ? 0 : -Math.sign(z)
      const inBore = radius === ORB.bore && Math.abs(z) < RIM_Z - STEPS[STEPS.length - 1]![1]
      const lamp = display(new MeshBasicMaterial({ color: LAMP_COLOR.clone().multiplyScalar(RING_OFF) }))
      if (!tori.has(radius)) tori.set(radius, new TorusGeometry(radius - 0.1, 0.16, 8, 128))
      const ring = new Mesh(tori.get(radius)!, lamp)
      ring.name = 'ring'
      // A step's ring sits just inside its lip, on the wall below it.
      ring.position.z = z + (inBore ? 0 : towardsMiddle * 0.3)
      this.materials.push(lamp)
      this.body.add(ring)
      if (inBore) {
        this.rings.push({ lamp, halo: null })
        continue
      }
      const glow = display(
        new MeshBasicMaterial({
          map: halo,
          color: LAMP_COLOR,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: AdditiveBlending,
          side: DoubleSide,
        }),
      )
      const sheet = new Mesh(quad, glow)
      sheet.name = 'halo'
      sheet.scale.setScalar((radius * 2) / HALO_RING)
      // Clear of the floor it lies along.
      sheet.position.z = z - towardsMiddle * 0.08
      sheet.renderOrder = BODIES_ORDER
      this.rings.push({ lamp, halo: glow })
      this.materials.push(glow)
      this.body.add(sheet)
    }

    // Lamps on the axis: in the port, the middle of the bore and the far mouth.
    for (const z of [RIM_Z + 2, 0, -RIM_Z - 2]) {
      const lamp = new PointLight(LAMP_COLOR, 0, 70, 0)
      lamp.position.set(0, 0, z)
      this.lamps.push(lamp)
      this.body.add(lamp)
    }
    this.body.add(this.sun, this.sun.target)
    this.lightFrom(this.sunward)

    const sprite = (name: string, color: Color, into: Group = this.body) => {
      const made = new Sprite(display(new SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending })))
      made.name = name
      made.renderOrder = BODIES_ORDER
      this.materials.push(made.material)
      into.add(made)
      return made
    }
    this.heart = [sprite('heart', HEART_COLOR), sprite('heart', HEART_CORE_COLOR)]
    this.flash = sprite('flash', FLASH_COLOR)
    this.glints = [sprite('glint', SUN_COLOR), sprite('glint', new Color('#ffffff'))]

    // What a jump leaves in the frame. The wake is a tube from z = 0 to z = -1, placed and scaled
    // from its tail to the orb. It is drawn from the first frame on, dark and next to nothing, so
    // its shader is ready when the orb jumps.
    this.burst = sprite('burst', FLASH_COLOR.clone().multiplyScalar(BURST_LIGHT), this.group)
    this.spark = sprite('spark', new Color('#ffffff').multiplyScalar(SPARK_LIGHT), this.group)
    this.spark.position.z = -LEAP.reach
    this.wakeLight = new ShaderMaterial({
      uniforms: { uColor: { value: shaderColor(WAKE.rgb) }, uLevel: { value: 0 } },
      vertexShader: wakeVert,
      fragmentShader: wakeFrag,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    })
    this.wake = new Mesh(new CylinderGeometry(1, 1, 1, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5), this.wakeLight)
    this.wake.name = 'wake'
    this.wake.scale.set(WAKE.radius, WAKE.radius, 1e-3)
    this.wake.frustumCulled = false
    this.wake.renderOrder = BODIES_ORDER
    this.materials.push(this.wakeLight)
    this.group.add(this.wake)

    this.group.traverse((o) => {
      if (o instanceof Mesh) this.geometries.add(o.geometry)
    })
  }

  /** Lights the hull from `towards` (a direction in the orb's frame): the sun it catches. A star
   *  of its own `colour` tints that light. */
  lightFrom(towards: Vector3, colour?: Color): void {
    this.sunward.copy(towards).normalize()
    this.sun.position.copy(this.sunward).multiplyScalar(400)
    this.sun.color.copy(SUN_COLOR)
    if (colour) this.sun.color.lerp(colour, STAR_TINT)
  }

  /** Mirrors the scene in the hull: one picture of everything but the orb, taken from its middle.
   *  The disc turns too slowly to change that picture in the seconds the orb is on screen. Empty
   *  space is black in it: the page's background is a display value, far too bright to light a
   *  mirror with. */
  reflect(renderer: WebGLRenderer, scene: Scene): void {
    this.group.updateWorldMatrix(true, false)
    this.group.getWorldPosition(this.probe.position)
    const background = renderer.getClearColor(new Color())
    const alpha = renderer.getClearAlpha()
    renderer.setClearColor(0x000000, 1)
    this.group.visible = false
    try {
      this.probe.update(renderer, scene)
    } finally {
      this.group.visible = true
      renderer.setClearColor(background, alpha)
    }
  }

  /** Where a point in the orb's frame is in the world, and the other way round. */
  toWorld(local: Vector3): Vector3 {
    return this.group.localToWorld(local.clone())
  }

  fromWorld(world: Vector3): Vector3 {
    return this.group.worldToLocal(world.clone())
  }

  /** Plays one moment of the intro or the outro: where the orb is and how drawn out, the hull's
   *  windows, the rings coming on and pulsing towards the far mouth as power builds, the heart,
   *  the sun's glint where the camera sees it, and the light a jump leaves behind. */
  update(moment: OrbMoment, t: number): void {
    // Drawn out along its bore the orb thins, as a drop does; at a jump's full stretch it is gone.
    const thin = moment.stretch > 1 ? 1 / Math.sqrt(moment.stretch) : 1
    this.body.visible = moment.stretch < LEAP.stretch
    this.body.position.z = -moment.ahead
    this.body.scale.set(thin, thin, moment.stretch)
    // The wake, from its tail to the orb; the burst where the orb was; the spark where it went,
    // which looks the same size from wherever the camera is.
    const wake = Math.max(0, moment.ahead - moment.wake)
    this.wake.position.z = -moment.wake
    this.wake.scale.z = Math.max(wake, 1e-3)
    this.wakeLight.uniforms.uLevel!.value = wake > 0 ? WAKE.level : 0
    this.burst.material.opacity = moment.burst
    this.burst.scale.setScalar(ORB.radius * (1 + moment.burst))
    this.spark.material.opacity = moment.spark
    this.spark.scale.setScalar(moment.camera.distanceTo(this.spark.position) * SPARK_LOOKS * (1 + moment.spark))

    this.hull.emissiveIntensity = 2.6 * moment.lights * (1 + 0.3 * moment.power)
    const count = this.rings.length
    this.rings.forEach((ring, i) => {
      const on = MathUtils.clamp(moment.rings * count - i, 0, 1)
      const pulse = moment.power > 0 ? Math.max(0, Math.sin(i * 0.8 - t * 10)) ** 2 : 0
      const level = on * (0.7 + 0.3 * moment.power) + pulse * moment.power * 0.9
      ring.lamp.color.copy(LAMP_COLOR).multiplyScalar(RING_OFF + level * RING_LIT)
      if (ring.halo) ring.halo.opacity = Math.min(1, level * HALO)
    })
    this.lamps.forEach((lamp, i) => {
      // The bore's own lamp is the dimmest: its rings should stand out against dark walls.
      const share = i === 1 ? 0.3 : 1
      lamp.intensity = MathUtils.clamp(moment.rings * this.lamps.length - i, 0, 1) * share * (0.4 + 0.3 * moment.power)
    })

    // The camera from the orb's own middle, wherever in its frame the orb is.
    const camera = moment.camera.clone()
    camera.z += moment.ahead
    const distance = camera.length()
    // The heart: lit once the bore's rings are, swelling and beating as power builds. Both glows
    // are wider than the bore, whose walls hide what would stick out.
    const lit = MathUtils.smoothstep(moment.rings, 0.35, 0.7)
    const beat = 1 + 0.06 * Math.sin(t * 7) * moment.power
    // From inside the bore the glows would wash the whole view out: they thin as the camera
    // closes in, and the flash takes over.
    const near = MathUtils.clamp(distance / (ORB.radius * 0.7), 0.12, 1)
    this.heart.forEach((glow, i) => {
      glow.material.opacity = lit * near * (i ? 0.6 + 0.3 * moment.power : 0.8 + 0.2 * moment.power)
      glow.scale.setScalar(ORB.bore * (i ? 2.4 + 1.1 * moment.power : 6 + 2 * moment.power) * beat)
    })
    // Passing through it: a warm flash over the whole view, drawn just in front of the camera.
    const ahead = moment.look.clone().sub(moment.camera).normalize()
    this.flash.position.copy(camera).addScaledVector(ahead, 2.5)
    this.flash.scale.setScalar(120)
    this.flash.material.opacity = lit * Math.exp(-((distance / FLASH_REACH) ** 2))

    // The glint: the spot on the hull that mirrors the sun into the camera. None from inside the orb.
    const clear = distance - ORB.radius
    if (clear <= 1) {
      for (const glint of this.glints) glint.material.opacity = 0
      return
    }
    // The spot's normal halves the angle between the sun and the camera as seen from the spot:
    // from the middle of the orb at first, then from the spot that gives.
    const normal = this.sunward.clone().add(camera.clone().normalize()).normalize()
    for (let k = 0; k < 2; k++) {
      const seen = camera.clone().addScaledVector(normal, -ORB.radius).normalize()
      normal.copy(this.sunward).add(seen).normalize()
    }
    // No hull in the mouths, so no glint there; it fades as the camera closes in on the hull, and
    // as the hull is drawn out of the shape that mirrors the sun there.
    const onHull = MathUtils.smoothstep(RIM_Z / ORB.radius - Math.abs(normal.z), 0, 0.05)
    const shown = onHull * MathUtils.smoothstep(clear, 2, 24) * (1 - MathUtils.smoothstep(moment.stretch, 1, 1.5))
    // Drawn on the line to the spot but just in front of the whole orb, and smaller to look the
    // same size, so the hull never cuts it in half.
    const toSpot = normal.clone().multiplyScalar(ORB.radius).sub(camera)
    const k = (clear - 0.5) / -toSpot.dot(camera.clone().divideScalar(distance))
    const flicker = 1 + 0.04 * Math.sin(t * 9)
    this.glints.forEach((glint, i) => {
      glint.position.copy(camera).addScaledVector(toSpot, k)
      glint.scale.setScalar(ORB.radius * (i ? 0.22 : 1.1) * k * flicker)
      glint.material.opacity = shown * (i ? 1 : 0.6)
    })
  }

  /** Frees the orb. The shared glow texture stays for the rest of the scene. */
  dispose(): void {
    this.group.removeFromParent()
    for (const geometry of this.geometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
    for (const texture of this.textures) texture.dispose()
    // The mirror's picture too, not only its target: the renderer keeps a blurred copy for rough
    // plates, which it frees when the picture itself is disposed.
    this.mirror.texture.dispose()
    this.mirror.dispose()
  }
}
