// The flyby's intro set: the hangar bay of a big carrier, built from plain shapes with painted
// canvas textures in an original brutalist look (sand slabs, charcoal plate, amber-white lamps),
// and the shuttle we board. In its own frame the bay runs along +z from the doors at z = 0 to the back
// wall; the shuttle points down -z, out through the doors. Lit by its own lamps (the rest of the
// scene draws itself in shaders, so these lights touch nothing else). update() plays one moment of
// the intro (flyby.ts `introAt`); dispose() frees it all once the flight is over.
import {
  AdditiveBlending,
  AmbientLight,
  Box3,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  FrontSide,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  Quaternion,
  RepeatWrapping,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { BAY, SEAT, type IntroMoment } from './flyby'
import { glowTexture } from './textures'

/** An original brutalist look: warm sand slabs and charcoal plate under amber-white lamps. */
const ACCENT = '#e0893a'
const SAND = '#a8957a'
const CHARCOAL = '#2b2824'
const LAMP_COLOR = new Color('#ffe2b8')
const ENGINE_COLOR = new Color('#9fd0ff')
/** The bay's number, stencilled on the deck and the doors. */
const BAY_NUMBER = '07'

/** A small seeded random, so every hangar is painted the same. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

type Paint = (ctx: CanvasRenderingContext2D, w: number, h: number, rnd: () => number) => void

/** A canvas texture painted by `paint`; tiled when `repeat` is given. Without a 2D context (tests),
 *  a blank one. */
function painted(w: number, h: number, paint: Paint, repeat?: [number, number], seed = 7): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) paint(ctx, w, h, seeded(seed))
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  if (repeat) {
    texture.wrapS = texture.wrapT = RepeatWrapping
    texture.repeat.set(repeat[0], repeat[1])
  }
  return texture
}

/** Fine grime: speckles and soft blotches, darker towards the bottom when `settle`. */
function grime(ctx: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, amount: number, settle = false): void {
  for (let i = 0; i < amount; i++) {
    const x = rnd() * w
    const y = rnd() * h
    const r = 0.5 + rnd() * 1.5
    ctx.fillStyle = `rgba(0,0,0,${0.08 + rnd() * 0.18})`
    ctx.fillRect(x, y, r, r)
  }
  for (let i = 0; i < amount / 60; i++) {
    const x = rnd() * w
    const y = rnd() * h
    const r = 10 + rnd() * 40
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(20,14,8,${0.12 + rnd() * 0.15})`)
    g.addColorStop(1, 'rgba(20,14,8,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  if (settle) {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(1, 'rgba(0,0,0,0.25)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
}

/** Deck plates: charcoal squares with bevelled edges, rivets, scuffs and oil stains. */
const deckPaint: Paint = (ctx, w, h, rnd) => {
  ctx.fillStyle = CHARCOAL
  ctx.fillRect(0, 0, w, h)
  const plate = w / 4
  for (let y = 0; y < h; y += plate) {
    for (let x = 0; x < w; x += plate) {
      const shade = 34 + Math.floor(rnd() * 14)
      ctx.fillStyle = `rgb(${shade + 6},${shade + 3},${shade})`
      ctx.fillRect(x + 3, y + 3, plate - 6, plate - 6)
      // Bevel: light top-left, dark bottom-right.
      ctx.fillStyle = 'rgba(255,240,220,0.08)'
      ctx.fillRect(x + 3, y + 3, plate - 6, 3)
      ctx.fillRect(x + 3, y + 3, 3, plate - 6)
      ctx.fillStyle = 'rgba(0,0,0,0.35)'
      ctx.fillRect(x + 3, y + plate - 6, plate - 6, 3)
      ctx.fillRect(x + plate - 6, y + 3, 3, plate - 6)
      ctx.fillStyle = 'rgba(210,200,180,0.35)'
      for (const [rx, ry] of [
        [10, 10],
        [plate - 13, 10],
        [10, plate - 13],
        [plate - 13, plate - 13],
      ] as const) {
        ctx.beginPath()
        ctx.arc(x + rx, y + ry, 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
      // A tread pattern on every other plate.
      if (rnd() < 0.5) {
        ctx.strokeStyle = 'rgba(255,255,255,0.05)'
        ctx.lineWidth = 2
        for (let k = 16; k < plate - 16; k += 10) {
          ctx.beginPath()
          ctx.moveTo(x + k, y + 16)
          ctx.lineTo(x + k + 6, y + 22)
          ctx.stroke()
        }
      }
    }
  }
  // Scuffs and oil.
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'
  for (let i = 0; i < 40; i++) {
    ctx.lineWidth = 1 + rnd() * 3
    const x = rnd() * w
    const y = rnd() * h
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + (rnd() - 0.5) * 80, y + (rnd() - 0.5) * 20)
    ctx.stroke()
  }
  grime(ctx, w, h, rnd, 2500)
}

/** Painted over the whole deck: guide line, chevrons to the doors, the landing ring round our
 *  shuttle and the bay number. The texture's top edge is the doors. */
function deckMarkings(): CanvasTexture {
  return painted(256, 2048, (ctx, w, h, rnd) => {
    ctx.clearRect(0, 0, w, h)
    const amber = '#d9a441'
    ctx.fillStyle = amber
    for (let y = 70; y < h; y += 56) ctx.fillRect(w / 2 - 3, y, 6, 30)
    // Chevrons pointing out through the doors.
    for (let y = 20; y < 260; y += 46) {
      ctx.beginPath()
      ctx.moveTo(w / 2 - 60, y + 30)
      ctx.lineTo(w / 2, y)
      ctx.lineTo(w / 2 + 60, y + 30)
      ctx.lineTo(w / 2 + 60, y + 44)
      ctx.lineTo(w / 2, y + 14)
      ctx.lineTo(w / 2 - 60, y + 44)
      ctx.closePath()
      ctx.fill()
    }
    // The landing ring under our shuttle.
    const ringY = (BAY.shuttleZ / BAY.length) * h
    ctx.strokeStyle = amber
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(w / 2, ringY, 96, 0, Math.PI * 2)
    ctx.stroke()
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(w / 2, ringY, 84, 0, Math.PI * 2)
    ctx.stroke()
    // The bay number, big and stencilled, behind the ring.
    ctx.fillStyle = 'rgba(230,220,200,0.55)'
    ctx.font = 'bold 120px Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(BAY_NUMBER, w / 2, ringY + 330)
    // Wear on the paint.
    ctx.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < 1800; i++) ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3)
    ctx.globalCompositeOperation = 'source-over'
  })
}

/** Wall slabs: monolithic sand-grey panels, deep vertical grooves, vent rows and weathering. */
const wallPaint: Paint = (ctx, w, h, rnd) => {
  ctx.fillStyle = SAND
  ctx.fillRect(0, 0, w, h)
  // Concrete-like mottling.
  for (let i = 0; i < 9000; i++) {
    const v = Math.floor(rnd() * 40) - 20
    ctx.fillStyle = `rgba(${v > 0 ? '255,245,225' : '40,30,20'},${Math.abs(v) / 260})`
    ctx.fillRect(rnd() * w, rnd() * h, 2, 2)
  }
  const slab = w / 2
  for (let x = 0; x < w; x += slab) {
    // A deep groove between slabs, with a lit edge.
    ctx.fillStyle = 'rgba(20,16,12,0.85)'
    ctx.fillRect(x, 0, 8, h)
    ctx.fillStyle = 'rgba(255,240,215,0.18)'
    ctx.fillRect(x + 8, 0, 2, h)
    // A horizontal seam and a row of vent slots on each slab.
    ctx.fillStyle = 'rgba(30,24,18,0.6)'
    ctx.fillRect(x, h * 0.62, slab, 4)
    for (let k = 0; k < 7; k++) {
      ctx.fillStyle = 'rgba(25,20,15,0.85)'
      ctx.fillRect(x + 30 + k * 28, h * 0.72, 18, 46)
      ctx.fillStyle = 'rgba(255,240,215,0.12)'
      ctx.fillRect(x + 30 + k * 28, h * 0.72 + 46, 18, 2)
    }
    // The slit where its light sits (lit by the emissive map).
    ctx.fillStyle = 'rgba(25,20,15,0.9)'
    ctx.fillRect(x + 40, h * 0.18, slab - 80, 10)
  }
  // Streaks running down.
  for (let i = 0; i < 60; i++) {
    const x = rnd() * w
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, 'rgba(40,30,20,0.12)')
    g.addColorStop(1, 'rgba(40,30,20,0)')
    ctx.fillStyle = g
    ctx.fillRect(x, rnd() * h * 0.5, 1 + rnd() * 3, h)
  }
  grime(ctx, w, h, rnd, 1800, true)
}

/** The walls' glowing light slits, for the emissive map. */
const wallGlow: Paint = (ctx, w, h) => {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  const slab = w / 2
  for (let x = 0; x < w; x += slab) {
    const g = ctx.createLinearGradient(0, h * 0.18 - 6, 0, h * 0.18 + 16)
    g.addColorStop(0, 'rgba(255,200,140,0)')
    g.addColorStop(0.45, 'rgba(255,220,170,1)')
    g.addColorStop(1, 'rgba(255,200,140,0)')
    ctx.fillStyle = g
    ctx.fillRect(x + 40, h * 0.18 - 6, slab - 80, 22)
  }
}

/** Ceiling coffers: dark recessed squares in a charcoal grid. */
const ceilingPaint: Paint = (ctx, w, h, rnd) => {
  ctx.fillStyle = '#3a352f'
  ctx.fillRect(0, 0, w, h)
  const cell = w / 4
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      ctx.fillStyle = '#1c1915'
      ctx.fillRect(x + 12, y + 12, cell - 24, cell - 24)
      ctx.fillStyle = 'rgba(255,235,205,0.08)'
      ctx.fillRect(x + 12, y + cell - 14, cell - 24, 2)
    }
  }
  grime(ctx, w, h, rnd, 800)
}

/** Ribs and frames: worn ribbed metal. */
const metalPaint: Paint = (ctx, w, h, rnd) => {
  ctx.fillStyle = '#4d4740'
  ctx.fillRect(0, 0, w, h)
  for (let y = 0; y < h; y += 12) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)'
    ctx.fillRect(0, y, w, 3)
    ctx.fillStyle = 'rgba(255,240,220,0.06)'
    ctx.fillRect(0, y + 3, w, 1)
  }
  grime(ctx, w, h, rnd, 900)
}

/** The doors: dark plate, hazard bands at the meeting edge and the bay number. */
function doorPaint(side: number): Paint {
  return (ctx, w, h, rnd) => {
    metalPaint(ctx, w, h, rnd)
    ctx.save()
    ctx.beginPath()
    const edge = side > 0 ? 0 : w - 60
    ctx.rect(edge, 0, 60, h)
    ctx.clip()
    for (let y = -60; y < h + 60; y += 40) {
      ctx.fillStyle = '#d9a441'
      ctx.beginPath()
      ctx.moveTo(edge, y)
      ctx.lineTo(edge + 60, y - 30)
      ctx.lineTo(edge + 60, y - 10)
      ctx.lineTo(edge, y + 20)
      ctx.fill()
    }
    ctx.restore()
    ctx.fillStyle = 'rgba(230,220,200,0.5)'
    ctx.font = 'bold 90px Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(BAY_NUMBER, w / 2, h * 0.4)
  }
}

/** The shuttle's hull: pale sand with panel lines, a hull number and the accent stripe. */
const hullPaint: Paint = (ctx, w, h, rnd) => {
  ctx.fillStyle = '#d8cdb8'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(60,50,40,0.45)'
  ctx.lineWidth = 1.5
  for (let x = 0; x < w; x += w / 8) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = 0; y < h; y += h / 6) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  ctx.fillStyle = ACCENT
  ctx.fillRect(0, h * 0.42, w, h * 0.06)
  ctx.fillStyle = 'rgba(40,32,24,0.8)'
  ctx.font = 'bold 28px Arial, sans-serif'
  ctx.fillText(`S-${BAY_NUMBER}`, w * 0.15, h * 0.36)
  ctx.fillText(`S-${BAY_NUMBER}`, w * 0.65, h * 0.36)
  grime(ctx, w, h, rnd, 700)
}

/** The Space Shuttle orbiter from NASA 3D Resources (logos removed), served with the website. The
 *  hand-built shuttle stands in until it has loaded, and for good if it cannot. */
export const ORBITER_URL = '/models/space-shuttle.glb'
/** Three's Draco decoder, which the model's compressed geometry needs. */
const DRACO_PATH = '/draco/'

/** Loaded once per page and shared by every flight's carrier, so it is never freed with one. */
let orbiter: Promise<Group> | null = null

function loadOrbiter(url: string): Promise<Group> {
  orbiter ??= new Promise<Group>((resolve, reject) => {
    const draco = new DRACOLoader().setDecoderPath(DRACO_PATH)
    new GLTFLoader().setDRACOLoader(draco).load(
      url,
      (gltf) => {
        draco.dispose()
        // From inside the cockpit the hull must not block the view: front faces only.
        gltf.scene.traverse((o) => {
          if (o instanceof Mesh) for (const m of [o.material].flat()) (m as Material).side = FrontSide
        })
        resolve(gltf.scene)
      },
      undefined,
      (error) => {
        draco.dispose()
        // Tried again on the next flight.
        orbiter = null
        reject(error)
      },
    )
  })
  return orbiter
}

/** One part of a model by its material's name, and its bounds in the model's own frame. */
export type PartBox = { name: string; min: Vector3; max: Vector3 }

/** How to place the orbiter in the shuttle's frame: turned nose to -z and tail fin up, scaled so
 *  its belly clears the deck while its cockpit windows are at the eye height of `seat`, and moved
 *  back so its nose is just behind the seat: the camera rides in front of it and never sees it.
 *  Also where its main engines end up. Found from the parts by name: `tail`, the aft engine section, the cockpit
 *  windows. Null when a part is missing. */
export type OrbiterFit = { quaternion: Quaternion; scale: number; position: Vector3; engines: Vector3; length: number }

/** The camera is this far under the windows' height; the belly this far over the deck; the nose
 *  this far behind the camera. */
const EYE_BELOW_WINDOWS = 0.35
const DECK_CLEARANCE = 0.6
export const NOSE_BEHIND_SEAT = 1

export function fitOrbiter(parts: PartBox[], seat: Vector3): OrbiterFit | null {
  const union = (list: PartBox[]) => {
    const box = new Box3()
    for (const p of list) box.union(new Box3(p.min, p.max))
    return box
  }
  const find = (pattern: RegExp) => parts.filter((p) => pattern.test(p.name))
  const tail = find(/^tail$/i)
  const aft = find(/aft eng/i)
  const windows = find(/^winodws top|^windows top/i)
  if (!parts.length || !tail.length || !aft.length || !windows.length) return null
  const whole = union(parts)
  const centre = whole.getCenter(new Vector3())
  const size = whole.getSize(new Vector3())
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
  const sizes = size.toArray()
  const long = sizes.indexOf(Math.max(...sizes))
  // The nose is the cockpit's end, the tail fin's the other: both sure cues, unlike part names
  // such as the aft engine section, which can span much of the hull.
  const windowsCentre = union(windows).getCenter(new Vector3())
  const tailCentre = union(tail).getCenter(new Vector3())
  const nose = axes[long]!.clone().multiplyScalar(windowsCentre.getComponent(long) > tailCentre.getComponent(long) ? 1 : -1)
  // Up is where the tail fin sticks out, across the length.
  const others = [0, 1, 2].filter((k) => k !== long)
  const offsets = others.map((k) => tailCentre.getComponent(k) - centre.getComponent(k))
  const upAxis = Math.abs(offsets[0]!) >= Math.abs(offsets[1]!) ? 0 : 1
  const up = axes[others[upAxis]!]!.clone().multiplyScalar(Math.sign(offsets[upAxis]!) || 1)
  // The turn that takes nose to -z and up to +y.
  const back = nose.clone().negate()
  const right = new Vector3().crossVectors(up, back)
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, back).transpose())
  // Scale: from the belly to the windows is from the deck (plus clearance) to just above the seat.
  const belly = Math.min(whole.min.dot(up), whole.max.dot(up))
  const scale = (seat.y + EYE_BELOW_WINDOWS - DECK_CLEARANCE) / (windowsCentre.dot(up) - belly)
  const place = (p: Vector3) => p.clone().multiplyScalar(scale).applyQuaternion(quaternion)
  const position = seat.clone().add(new Vector3(0, EYE_BELOW_WINDOWS, 0)).sub(place(windowsCentre))
  // Back along z until the nose tip is just behind the seat.
  const tip = centre.clone().setComponent(long, nose.getComponent(long) > 0 ? whole.max.getComponent(long) : whole.min.getComponent(long))
  position.z = seat.z + NOSE_BEHIND_SEAT - place(tip).z
  // The engines: at the very back, at the height of the aft engine section, on the centre line.
  const aftCentre = union(aft).getCenter(new Vector3())
  const rear = nose.getComponent(long) > 0 ? whole.min.getComponent(long) : whole.max.getComponent(long)
  const engines = centre.clone().setComponent(long, rear)
  engines.addScaledVector(up, aftCentre.dot(up) - engines.dot(up))
  return { quaternion, scale, position, engines: place(engines).add(position), length: sizes[long]! * scale }
}

/** The shuttle: a pale hull with panel lines and a stripe, delta wings, a tail fin and two engines.
 *  Its nose points down -z; the cockpit seat is at SEAT (see flyby.ts). `lit`: engines that can
 *  glow. `hullMap`: its painted hull. */
function buildShuttle(materials: Material[], lit: boolean, hullMap: CanvasTexture): { group: Group; engines: MeshBasicMaterial; flames: Sprite[] } {
  const hull = new MeshStandardMaterial({ map: hullMap, metalness: 0.3, roughness: 0.55 })
  const dark = new MeshStandardMaterial({ color: '#2a2722', metalness: 0.6, roughness: 0.45 })
  const stripe = new MeshStandardMaterial({ color: ACCENT, emissive: new Color(ACCENT), emissiveIntensity: 0.15 })
  const glass = new MeshStandardMaterial({ color: '#0d1a2e', metalness: 0.9, roughness: 0.1, transparent: true, opacity: 0.55 })
  const engines = new MeshBasicMaterial({ color: ENGINE_COLOR.clone().multiplyScalar(lit ? 0.25 : 0.05) })
  materials.push(hull, dark, stripe, glass, engines)
  const group = new Group()

  const body = new Mesh(new CylinderGeometry(1.6, 1.8, 9, 20), hull)
  body.rotation.x = Math.PI / 2
  body.position.set(0, 2.6, 0)
  const nose = new Mesh(new ConeGeometry(1.6, 3.6, 20), hull)
  nose.rotation.x = -Math.PI / 2
  nose.position.set(0, 2.6, -6.3)
  const band = new Mesh(new CylinderGeometry(1.65, 1.65, 0.6, 20), stripe)
  band.rotation.x = Math.PI / 2
  band.position.set(0, 2.6, -2.8)
  // The canopy over the seat; seen from inside it is not drawn (front faces only).
  const canopy = new Mesh(new SphereGeometry(1.45, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass)
  canopy.scale.set(1, 0.75, 1.6)
  canopy.position.set(0, 3.9, -2)

  // Delta wings from a triangle, extruded thin.
  const wingShape = new Shape()
  wingShape.moveTo(0, 0)
  wingShape.lineTo(5.2, 3.2)
  wingShape.lineTo(5.2, 4.6)
  wingShape.lineTo(0, 4.4)
  wingShape.lineTo(0, 0)
  const wingGeometry = new ExtrudeGeometry(wingShape, { depth: 0.25, bevelEnabled: false })
  for (const side of [1, -1]) {
    const wing = new Mesh(wingGeometry, hull)
    wing.rotation.x = Math.PI / 2
    wing.scale.x = side
    wing.position.set(side * 1.4, 2.3, -1.6)
    const tip = new Mesh(new BoxGeometry(0.3, 0.9, 1.6), stripe)
    tip.position.set(side * 6.5, 2.6, 2.3)
    group.add(wing, tip)
  }
  const fin = new Mesh(new BoxGeometry(0.25, 2.6, 2.6), hull)
  fin.position.set(0, 4.8, 3.2)
  fin.rotation.x = -0.35

  const flames: Sprite[] = []
  for (const side of [1, -1]) {
    const pod = new Mesh(new CylinderGeometry(0.75, 0.9, 2.4, 14), dark)
    pod.rotation.x = Math.PI / 2
    pod.position.set(side * 1.3, 2.4, 4.6)
    const glow = new Mesh(new CylinderGeometry(0.6, 0.6, 0.05, 14), engines)
    glow.rotation.x = Math.PI / 2
    glow.position.set(side * 1.3, 2.4, 5.85)
    group.add(pod, glow)
    if (lit) {
      const flame = new Sprite(
        new SpriteMaterial({ map: glowTexture(), color: ENGINE_COLOR, transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending }),
      )
      flame.position.set(side * 1.3, 2.4, 6.6)
      flame.scale.setScalar(2)
      materials.push(flame.material)
      flames.push(flame)
    }
  }
  // Landing struts.
  for (const [x, z] of [
    [1.2, -4],
    [-1.2, -4],
    [1.6, 3],
    [-1.6, 3],
  ] as const) {
    const strut = new Mesh(new BoxGeometry(0.25, 1.2, 0.25), dark)
    strut.position.set(x, 0.6, z)
    group.add(strut)
  }
  group.add(body, nose, band, canopy, fin)
  return { group, engines, flames }
}

export class Carrier {
  /** The whole set, placed and turned in the world by the scene. */
  readonly group = new Group()
  /** Our shuttle; it moves down the bay on launch. Holds the hand-built body, or the orbiter once
   *  loaded, and the engine flames. */
  readonly shuttle = new Group()
  /** The hand-built shuttle, and the two parked ones; hidden once the orbiter is in. */
  private readonly body: Group
  private readonly parked: Group[] = []
  private disposed = false
  private readonly doors: Mesh[] = []
  private readonly lamps: MeshBasicMaterial[] = []
  private readonly runway: { material: MeshBasicMaterial; z: number }[] = []
  private readonly lights: PointLight[] = []
  private readonly ambient = new AmbientLight('#b8a58a', 0)
  /** The walls, whose light slits come on with the lamps. */
  private readonly wall: MeshStandardMaterial
  private readonly engines: MeshBasicMaterial
  private readonly flames: Sprite[]
  private readonly materials: Material[] = []
  private readonly geometries = new Set<BufferGeometry>()
  private readonly textures: CanvasTexture[] = []

  /** How big the engine flames grow at full power. */
  private flameSize = 5

  /** `model`: the orbiter to load in place of the hand-built shuttle; null keeps the hand-built one. */
  constructor(model: string | null = ORBITER_URL) {
    const { width, height, length, doorWidth, doorHeight } = BAY
    // Textures: tiled plates, slabs, coffers and metal; painted once across the deck and doors.
    const deckTexture = painted(512, 512, deckPaint, [width / 12, length / 12], 11)
    const wallTexture = painted(512, 512, wallPaint, [length / 24, 1], 23)
    const wallLights = painted(512, 512, wallGlow, [length / 24, 1])
    const ceilingTexture = painted(256, 256, ceilingPaint, [width / 11, length / 11], 31)
    const metalTexture = painted(128, 256, metalPaint, [1, 3], 41)
    const marks = deckMarkings()
    const hullTexture = painted(512, 256, hullPaint, undefined, 53)
    this.textures.push(deckTexture, wallTexture, wallLights, ceilingTexture, metalTexture, marks, hullTexture)
    const deck = new MeshStandardMaterial({ map: deckTexture, metalness: 0.45, roughness: 0.75 })
    const wall = new MeshStandardMaterial({
      map: wallTexture,
      emissiveMap: wallLights,
      emissive: LAMP_COLOR.clone(),
      emissiveIntensity: 0,
      metalness: 0.1,
      roughness: 0.92,
      side: DoubleSide,
    })
    const ceilingMaterial = new MeshStandardMaterial({ map: ceilingTexture, metalness: 0.2, roughness: 0.9, side: DoubleSide })
    const frame = new MeshStandardMaterial({ map: metalTexture, metalness: 0.65, roughness: 0.55 })
    const marking = new MeshBasicMaterial({ map: marks, transparent: true, depthWrite: false, opacity: 0.9 })
    const amber = new MeshBasicMaterial({ color: '#f0a43a' })
    this.wall = wall
    this.materials.push(deck, wall, ceilingMaterial, frame, marking, amber)

    // Deck, its markings, ceiling, side and back walls.
    const floor = new Mesh(new PlaneGeometry(width, length), deck)
    floor.rotation.x = -Math.PI / 2
    floor.position.set(0, 0, length / 2)
    const lines = new Mesh(new PlaneGeometry(width * 0.5, length), marking)
    lines.rotation.x = -Math.PI / 2
    lines.position.set(0, 0.02, length / 2)
    const ceiling = new Mesh(new PlaneGeometry(width, length), ceilingMaterial)
    ceiling.rotation.x = Math.PI / 2
    ceiling.position.set(0, height, length / 2)
    const back = new Mesh(new PlaneGeometry(width, height), wall)
    back.position.set(0, height / 2, length)
    this.group.add(floor, lines, ceiling, back)
    for (const side of [1, -1]) {
      const wallSide = new Mesh(new PlaneGeometry(length, height), wall)
      wallSide.rotation.y = side * -Math.PI / 2
      wallSide.position.set((side * width) / 2, height / 2, length / 2)
      this.group.add(wallSide)
    }

    // The front: wall around the door opening, thick enough to read as hull.
    const sidePiece = (width - doorWidth) / 2
    for (const side of [1, -1]) {
      const piece = new Mesh(new BoxGeometry(sidePiece, height, 3), frame)
      piece.position.set(side * (doorWidth / 2 + sidePiece / 2), height / 2, -1.5)
      this.group.add(piece)
    }
    const lintel = new Mesh(new BoxGeometry(doorWidth, height - doorHeight, 3), frame)
    lintel.position.set(0, doorHeight + (height - doorHeight) / 2, -1.5)
    this.group.add(lintel)
    // Amber edge lights around the opening.
    for (const [w, h, x, y] of [
      [doorWidth, 0.3, 0, doorHeight],
      [0.3, doorHeight, doorWidth / 2, doorHeight / 2],
      [0.3, doorHeight, -doorWidth / 2, doorHeight / 2],
    ] as const) {
      const strip = new Mesh(new BoxGeometry(w, h, 0.3), amber)
      strip.position.set(x, y, 0.2)
      this.group.add(strip)
    }
    // The doors: two halves that slide apart, each with its hazard band at the meeting edge.
    for (const side of [1, -1]) {
      const doorTexture = painted(256, 256, doorPaint(side), undefined, 61 + side)
      const doorMaterial = new MeshStandardMaterial({ map: doorTexture, metalness: 0.6, roughness: 0.6 })
      this.textures.push(doorTexture)
      this.materials.push(doorMaterial)
      const door = new Mesh(new BoxGeometry(doorWidth / 2, doorHeight, 1), doorMaterial)
      door.position.set((side * doorWidth) / 4, doorHeight / 2, -0.5)
      door.userData.closedX = (side * doorWidth) / 4
      door.userData.side = side
      this.doors.push(door)
      this.group.add(door)
    }

    // Ribs every 10 units, each with a ceiling lamp that switches on in turn.
    for (let z = 8, i = 0; z < length; z += 10, i++) {
      for (const side of [1, -1]) {
        const rib = new Mesh(new BoxGeometry(1.2, height, 1.4), frame)
        rib.position.set((side * (width - 1.2)) / 2, height / 2, z)
        this.group.add(rib)
      }
      const beam = new Mesh(new BoxGeometry(width, 1, 1.4), frame)
      beam.position.set(0, height - 0.5, z)
      const lampMaterial = new MeshBasicMaterial({ color: LAMP_COLOR.clone().multiplyScalar(0.05) })
      lampMaterial.userData.index = i
      this.lamps.push(lampMaterial)
      this.materials.push(lampMaterial)
      for (const x of [-8, 8]) {
        const lamp = new Mesh(new BoxGeometry(3.5, 0.3, 0.8), lampMaterial)
        lamp.position.set(x, height - 1.1, z)
        this.group.add(lamp)
      }
      this.group.add(beam)
    }
    // Runway lights either side of the guide line; they chase towards the doors on launch.
    for (let z = 4; z < length - 4; z += 6) {
      for (const x of [-3, 3]) {
        const material = new MeshBasicMaterial({ color: '#3a2a18' })
        const light = new Mesh(new BoxGeometry(0.5, 0.12, 0.5), material)
        light.position.set(x, 0.06, z)
        this.runway.push({ material, z })
        this.materials.push(material)
        this.group.add(light)
      }
    }
    // Crates along the walls.
    const crate = new MeshStandardMaterial({ map: metalTexture, color: '#8a7a5a', metalness: 0.2, roughness: 0.9 })
    this.materials.push(crate)
    for (const [x, z, s] of [
      [-17, 28, 3],
      [-17, 32, 2.4],
      [-14.5, 29, 2],
      [17, 58, 3],
      [16, 62, 2.2],
      [17, 116, 3.2],
      [-16.5, 120, 2.6],
    ] as const) {
      const box = new Mesh(new BoxGeometry(s, s, s), crate)
      box.position.set(x, s / 2, z)
      box.rotation.y = (x * z) % 1
      this.group.add(box)
    }

    // Lamps: a soft fill and four hangar lights.
    for (const z of [18, 48, 78, 108]) {
      const light = new PointLight(LAMP_COLOR, 0, 75, 0)
      light.position.set(0, height - 3, z)
      this.lights.push(light)
      this.group.add(light)
    }
    this.group.add(this.ambient)

    // Our shuttle in the middle of the bay, and two parked along the walls.
    const ours = buildShuttle(this.materials, true, hullTexture)
    this.body = ours.group
    this.engines = ours.engines
    this.flames = ours.flames
    this.shuttle.add(this.body, ...this.flames)
    // Its nose tip (at -8.1 in its own frame) just behind the seat, as the orbiter's is.
    const setBack = SEAT.z - BAY.shuttleZ + NOSE_BEHIND_SEAT + 8.1
    this.body.position.z = setBack
    for (const flame of this.flames) flame.position.z += setBack
    this.shuttle.position.set(0, 0, BAY.shuttleZ)
    this.group.add(this.shuttle)
    for (const [x, z, turn] of [
      [-13, 96, 0.5],
      [13, 40, -0.5],
    ] as const) {
      const parked = buildShuttle(this.materials, false, hullTexture).group
      parked.position.set(x, 0, z)
      parked.rotation.y = turn
      this.parked.push(parked)
      this.group.add(parked)
    }

    this.group.traverse((o) => {
      if (o instanceof Mesh) this.geometries.add(o.geometry)
    })
    if (model) void this.board(model)
  }

  /** Swaps the hand-built shuttle for the orbiter once it has loaded; keeps it if it cannot. */
  private async board(url: string): Promise<void> {
    let scene: Group
    try {
      scene = await loadOrbiter(url)
    } catch (error) {
      console.warn('galaxy: the shuttle model did not load; using the built-in one', error)
      return
    }
    if (this.disposed) return
    const model = scene.clone(true)
    model.updateMatrixWorld(true)
    const parts: PartBox[] = []
    model.traverse((o) => {
      if (!(o instanceof Mesh)) return
      const box = new Box3().setFromObject(o)
      parts.push({ name: ([o.material].flat()[0] as Material).name, min: box.min, max: box.max })
    })
    const fit = fitOrbiter(parts, SEAT.clone().sub(new Vector3(0, 0, BAY.shuttleZ)))
    if (!fit) {
      console.warn('galaxy: the shuttle model has no tail, engines or cockpit windows; using the built-in one')
      return
    }
    model.quaternion.copy(fit.quaternion)
    model.scale.setScalar(fit.scale)
    model.position.copy(fit.position)
    this.shuttle.add(model)
    this.body.visible = false
    // It fills the bay's middle: the parked ones would stand in its wings.
    for (const parked of this.parked) parked.visible = false
    // Its engine flames, bigger to match.
    this.flames.forEach((flame, i) => flame.position.copy(fit.engines).add(new Vector3((i ? -1 : 1) * fit.length * 0.03, 0, fit.length * 0.04)))
    this.flameSize = fit.length / 6
  }

  /** Where a point in the bay's frame is in the world. */
  toWorld(local: Vector3): Vector3 {
    return this.group.localToWorld(local.clone())
  }

  /** Plays one moment of the intro: lamps, doors, runway lights, engines and the shuttle's run. */
  update(moment: IntroMoment, t: number): void {
    for (const lamp of this.lamps) {
      const on = moment.lamps > lamp.userData.index * 0.075 ? 1 : 0.05
      lamp.color.copy(LAMP_COLOR).multiplyScalar(on)
    }
    for (const light of this.lights) light.intensity = 1.6 * moment.lamps
    this.ambient.intensity = 0.2 + 0.45 * moment.lamps
    this.wall.emissiveIntensity = 1.4 * moment.lamps
    for (const door of this.doors) {
      door.position.x = door.userData.closedX + door.userData.side * (BAY.doorWidth / 2) * moment.doors
    }
    // A pulse running down the runway lights towards the doors once the engines spool.
    for (const { material, z } of this.runway) {
      const wave = moment.engines > 0 ? Math.max(0, Math.sin(z * 0.25 + t * 14)) : 0
      material.color.set('#3a2a18').lerp(new Color(ACCENT), Math.min(1, 0.25 + wave * moment.engines))
    }
    this.engines.color.copy(ENGINE_COLOR).multiplyScalar(0.25 + 0.75 * moment.engines)
    for (const flame of this.flames) {
      ;(flame.material as SpriteMaterial).opacity = moment.engines * (0.8 + Math.sin(t * 40) * 0.2)
      flame.scale.setScalar(2 + moment.engines * this.flameSize)
    }
    this.shuttle.position.z = BAY.shuttleZ - moment.run
  }

  /** Frees the bay. The orbiter's geometry and textures are shared and stay loaded for the next flight. */
  dispose(): void {
    this.disposed = true
    this.group.removeFromParent()
    for (const geometry of this.geometries) geometry.dispose()
    for (const material of this.materials) material.dispose()
    for (const texture of this.textures) texture.dispose()
  }
}
