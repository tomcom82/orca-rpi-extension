// Uniform objects shared by many materials, so the scene sets each once per frame or resize.
// Three.js reads `.value` at draw time, so one object can sit in any number of materials.
import { Color, LinearSRGBColorSpace } from 'three'

/** Seconds since the page loaded (the rAF clock). */
export const uTime = { value: 0 }
/** Turns a point's world size into pixels at a distance: size * uPointScale / depth. Includes the
 *  device pixel ratio (capped at 2). */
export const uPointScale = { value: 2200 }
/** The device pixel ratio in use, for clamping point sizes. */
export const uPixelRatio = { value: 1 }
/** 0..1: how many extra noise octaves the surfaces may add up close (noise.glsl); lowered with
 *  the rest of the quality when frames run slow (quality.ts). */
export const uDetail = { value: 1 }

/** How far the galaxy has formed on page load: 0 nothing yet, 1 fully formed. */
export const uForm = { value: 0 }
/** How long the galaxy takes to form, in seconds. */
export const FORM_SECONDS = 5

/** The formation at radius `r` from the core, 0..1 and eased: the same rule as the shaders' (inner
 *  parts form first, the front sweeps outwards), for what the scene grows from JavaScript. */
export function formedAt(form: number, r: number): number {
  const delay = 0.06 + 0.62 * Math.min(1, Math.max(0, r / 700)) + 0.04
  const x = Math.min(1, Math.max(0, (form - delay) / 0.24))
  return 1 - Math.pow(1 - x, 3)
}

/** The rAF clock in seconds, for code that runs outside the frame loop (signal effects). */
export const now = () => performance.now() / 1000

/** A mockup "r,g,b" colour for our own shaders. They write colours as they are, as display values
 *  (post.ts), so the numbers stay sRGB, unlike `new Color('rgb(…)')`, which converts to light for
 *  Three's built-in materials (sprites). */
export function shaderColor(rgb: string): Color {
  const [r, g, b] = rgb.split(',').map((n) => Number(n) / 255)
  return new Color().setRGB(r!, g!, b!, LinearSRGBColorSpace)
}

/** The same colour for Three's built-in materials (sprites, lines). */
export function spriteColor(rgb: string): Color {
  return new Color(`rgb(${rgb})`)
}
