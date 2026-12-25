// The texture that shapes the nebulae (shaders/nebula.frag): tileable 2D noise made once on the
// CPU, so a nebula covering half the screen costs two texture reads per pixel instead of dozens of
// noise evaluations. Each channel is one ingredient:
//   r: the cloud's body, domain-warped fbm (billowy, folded shapes);
//   g: filaments, ridged fbm (thin bright strands along the folds);
//   b: dust, a separate fbm that cuts dark lanes where it is high.
// The noise is periodic in both directions, so the texture repeats without seams.
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat } from 'three'

/** Texels along each side. */
export const NEBULA_TEXTURE_SIZE = 256
/** Lattice cells along each side at the lowest octave; higher octaves double it, so all tile. */
const PERIOD = 4

/** 256 evenly spread gradient directions; a corner's hash picks one (no trig per lookup). */
const GX = new Float64Array(256), GY = new Float64Array(256)
for (let i = 0; i < 256; i++) {
  GX[i] = Math.cos((i / 256) * Math.PI * 2)
  GY[i] = Math.sin((i / 256) * Math.PI * 2)
}

/** The gradient index of a lattice corner, from an integer hash of it (wrapped to `period`). */
function gradient(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period
  const y = ((iy % period) + period) % period
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return (h ^ (h >>> 16)) & 255
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

/** 2D gradient noise, about -0.7..0.7, periodic in `period` along both axes. */
export function periodicNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const g00 = gradient(ix, iy, period, seed), g10 = gradient(ix + 1, iy, period, seed)
  const g01 = gradient(ix, iy + 1, period, seed), g11 = gradient(ix + 1, iy + 1, period, seed)
  const d00 = GX[g00]! * fx + GY[g00]! * fy
  const d10 = GX[g10]! * (fx - 1) + GY[g10]! * fy
  const d01 = GX[g01]! * fx + GY[g01]! * (fy - 1)
  const d11 = GX[g11]! * (fx - 1) + GY[g11]! * (fy - 1)
  const u = fade(fx), v = fade(fy)
  const a = d00 + (d10 - d00) * u
  const b = d01 + (d11 - d01) * u
  return a + (b - a) * v
}

/** fbm of the periodic noise, -1..1-ish; octaves double the frequency so the result still tiles. */
function fbm(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(x * f, y * f, PERIOD * f, seed + i * 17)
    norm += amp
    f *= 2
    amp *= 0.5
  }
  return (sum / norm) * 1.4
}

/** Filaments: 1 along the zero lines of the noise, falling off fast either side. */
function ridged(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, f = 1, norm = 0
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.min(1, Math.abs(periodicNoise(x * f, y * f, PERIOD * f, seed + i * 31)) * 1.6)
    sum += amp * n * n * n
    norm += amp
    f *= 2
    amp *= 0.55
  }
  return sum / norm
}

/** The texels, RGBA bytes, row by row. Each channel is stretched to the full 0..255, so the
 *  shader's thresholds work on a known spread. */
export function nebulaTexels(size = NEBULA_TEXTURE_SIZE): Uint8Array {
  const raw = [new Float32Array(size * size), new Float32Array(size * size), new Float32Array(size * size)] as const
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size) * PERIOD, y = (j / size) * PERIOD
      // Folded clouds: the body's own lookup is pushed around by two more fbms.
      const wx = fbm(x + 1.7, y + 9.2, 3, 3)
      const wy = fbm(x + 8.3, y + 2.8, 3, 5)
      const k = j * size + i
      raw[0][k] = fbm(x + wx * 0.9, y + wy * 0.9, 5, 7)
      raw[1][k] = ridged(x + wx * 0.6, y + wy * 0.6, 4, 11)
      raw[2][k] = fbm(x + wy * 0.5 + 3.1, y + wx * 0.5, 4, 13)
    }
  }
  const data = new Uint8Array(size * size * 4).fill(255)
  raw.forEach((channel, c) => {
    let lo = Infinity, hi = -Infinity
    for (const v of channel) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    const span = hi - lo || 1
    for (let k = 0; k < channel.length; k++) data[k * 4 + c] = Math.round(((channel[k]! - lo) / span) * 255)
  })
  return data
}

let texture: DataTexture | null = null

/** Made on first use and shared by every nebula layer. */
export function nebulaTexture(): DataTexture {
  if (texture) return texture
  texture = new DataTexture(nebulaTexels(), NEBULA_TEXTURE_SIZE, NEBULA_TEXTURE_SIZE, RGBAFormat)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.colorSpace = NoColorSpace
  texture.needsUpdate = true
  return texture
}
