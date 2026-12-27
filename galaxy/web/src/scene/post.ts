// After the scene is drawn: light spills round whatever is brighter than white (bloom), and the
// brightest parts roll off towards white instead of clipping there (tone mapping).
//
// The scene is painted in display values, as the mockup's 2D canvas was: our shaders write colours
// as they are, and glows add up in that space, which is what every alpha in the scene was tuned
// in. So the picture is drawn into a buffer of display values that may pass 1 (white), and only
// then becomes light:
//
//   display values → light → bloom → roll-off → display values (the renderer's last step)
//
// Below white the trip there and back changes nothing, so the galaxy keeps its look; what used to
// clip at white now glows. Three's own materials (sprites, lines, the orb's metal) work in light
// and convert as their last step, which for a buffer is no conversion at all: `display()` makes
// them write display values into it like everything else.
import { Color, type ColorRepresentation, HalfFloatType, type Material, Vector2, type WebGLRenderer, type WebGLRendererParameters } from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'

/** The renderer option that gives the scene its buffer, antialiased as the canvas was. */
export const HDR_BUFFER = { outputBufferType: HalfFloatType } satisfies WebGLRendererParameters

/** The bloom. `strength`: how much of the light that blooms spills (1: as much again). `from` and
 *  `over`: light blooms from this much (1 is white) and in full `over` more above that, so nothing
 *  pops as it brightens. `reach`: how far it spills, as a share of the view's height. */
export const BLOOM = { strength: 1.5, from: 1, over: 1.5, reach: 0.03 } as const
/** Light above this rolls off towards white; below it nothing changes. */
export const KNEE = 0.8
/** No light counts for more than this (white is 1). The sun in the orb's mirror plates is a
 *  pinprick thousands bright, which would bloom into a white blob and flicker as it moves. */
export const MOST_LIGHT = 16

/** How wide each of the bloom's five blurs is, in pixels of the picture, tightest first: each is
 *  made at half the size of the one before it, with a longer kernel (UnrealBloomPass's). */
const BLUR_WIDTHS = [4, 40 / 3, 112 / 3, 96, 704 / 3] as const

/** The share of the bloom each blur gets, tightest first, in a picture `height` pixels high. A
 *  blur counts for less the wider it is against the view: light stays near what gives it and no
 *  haze settles over the whole picture. And as the same blur is narrower on a sharper screen, the
 *  shares move to the wider ones there, so the bloom looks the same. */
export function bloomShares(height: number): number[] {
  const raw = BLUR_WIDTHS.map((width) => 1 / (1 + (width / (height * BLOOM.reach)) ** 2))
  const total = raw.reduce((sum, share) => sum + share, 0)
  return raw.map((share) => share / total)
}

/** Three's bloom, with our shares for its blurs instead of its own fixed ones. */
class Bloom extends UnrealBloomPass {
  constructor() {
    // Sized by the renderer, with its buffer. Its own strength counts the blurs three times over;
    // its radius (0) leaves the blurs' shares as we set them.
    super(new Vector2(256, 256), BLOOM.strength / 3, 0, BLOOM.from)
    ;(this.highPassUniforms as { smoothWidth: { value: number } }).smoothWidth.value = BLOOM.over
  }

  override setSize(width: number, height: number): void {
    super.setSize(width, height)
    this.compositeMaterial.uniforms.bloomFactors!.value = bloomShares(height)
  }
}

/** The last step of Three's own fragment shaders: light to the output's colours. */
const CONVERT = '#include <colorspace_fragment>'

function writeDisplayValues(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace(CONVERT, 'gl_FragColor = sRGBTransferOETF( gl_FragColor );')
}

/** Makes one of Three's own materials write display values. Every one that is drawn needs this;
 *  our shaders write display values by themselves. */
export function display<M extends Material>(material: M): M {
  material.onBeforeCompile = writeDisplayValues
  return material
}

/** Whether `material` was made to write display values. */
export const isDisplay = (material: Material): boolean => material.onBeforeCompile === writeDisplayValues

const WHOLE_VIEW = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`

/** Display values to light. What added up past white becomes light brighter than white, up to
 *  `uMost`. */
const TO_LIGHT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uMost;
  varying vec2 vUv;
  void main() {
    vec4 light = sRGBTransferEOTF(max(texture2D(tDiffuse, vUv), 0.0));
    gl_FragColor = vec4(min(light.rgb, uMost), light.a);
  }`

/** The roll-off, per colour: unchanged up to the knee, then a curve that leaves the knee at the
 *  same slope and nears 1 without reaching it. Per colour, so a hot orange still turns yellow and
 *  then white, as it did when it clipped. */
const ROLL_OFF = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uKnee;
  varying vec2 vUv;
  void main() {
    vec4 texel = texture2D(tDiffuse, vUv);
    vec3 light = max(texel.rgb, 0.0);
    float room = 1.0 - uKnee;
    vec3 rolled = 1.0 - room * room / (max(light, uKnee) + room - uKnee);
    // Up to the knee the curve gives the knee itself, so the light is the smaller of the two.
    gl_FragColor = vec4(min(light, rolled), texel.a);
  }`

/** A black hole's lens over the picture (the sky event): light bent round a dark disc into a
 *  bright ring. Off (and skipped) until `set` is given a strength above 0. `center` is in 0..1 of
 *  the view, `radius` (the dark disc's) in shares of the view's height. */
export type Lens = { set(center: Vector2, radius: number, strength: number, aspect: number): void }

/** Thin-lens bending: a point seen at distance r from the hole shows what lies at r - θ²/r, so
 *  the stars behind crowd into a ring round it; inside the horizon nothing comes back. Before the
 *  bloom, so the ring of light it gathers glows. */
const LENS = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uCenter;
  uniform float uRadius;
  uniform float uStrength;
  uniform float uAspect;
  varying vec2 vUv;
  void main() {
    vec2 d = vUv - uCenter;
    d.x *= uAspect;
    float r = length(d);
    vec2 dir = d / max(r, 1e-5);
    float einstein = uRadius * 2.6;
    float bend = einstein * einstein / max(r, uRadius * 0.6) * uStrength;
    vec2 seen = d - dir * bend;
    seen.x /= uAspect;
    vec4 light = texture2D(tDiffuse, uCenter + seen);
    float horizon = 1.0 - smoothstep(uRadius * 0.96, uRadius * 1.04, r);
    // The photon ring: a thin bright circle just outside the horizon.
    float ring = exp(-pow((r - uRadius * 1.25) / (uRadius * 0.07), 2.0));
    light.rgb = light.rgb * (1.0 - horizon * uStrength) + vec3(1.0, 0.86, 0.66) * ring * 1.6 * uStrength;
    gl_FragColor = light;
  }`

/** Draws `background` behind the scene, and blooms and rolls off what the renderer draws. A GPU
 *  whose buffers cannot hold more than white gets the scene straight on the canvas, clipped as
 *  before, and no lens. Answers a function that frees it all, and the lens. */
export function postProcess(renderer: WebGLRenderer, background: ColorRepresentation): { stop: () => void; lens: Lens | null } {
  const holdsMoreThanWhite = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
  if (!holdsMoreThanWhite) {
    renderer.setClearColor(background, 1)
    return { stop: () => {}, lens: null }
  }
  // The buffer takes numbers as they are: the background's display values, not its light.
  renderer.setClearColor(new Color(background).convertLinearToSRGB(), 1)
  const toLight = new ShaderPass({
    name: 'ToLight',
    uniforms: { tDiffuse: { value: null }, uMost: { value: MOST_LIGHT } },
    vertexShader: WHOLE_VIEW,
    fragmentShader: TO_LIGHT,
  })
  const lensPass = new ShaderPass({
    name: 'Lens',
    uniforms: { tDiffuse: { value: null }, uCenter: { value: new Vector2(0.5, 0.5) }, uRadius: { value: 0 }, uStrength: { value: 0 }, uAspect: { value: 1 } },
    vertexShader: WHOLE_VIEW,
    fragmentShader: LENS,
  })
  lensPass.enabled = false
  const bloom = new Bloom()
  const rollOff = new ShaderPass({
    name: 'RollOff',
    uniforms: { tDiffuse: { value: null }, uKnee: { value: KNEE } },
    vertexShader: WHOLE_VIEW,
    fragmentShader: ROLL_OFF,
  })
  const passes = [toLight, lensPass, bloom, rollOff]
  renderer.setEffects(passes)
  const lens: Lens = {
    set(center, radius, strength, aspect) {
      const u = lensPass.uniforms
      ;(u.uCenter!.value as Vector2).copy(center)
      u.uRadius!.value = radius
      u.uStrength!.value = strength
      u.uAspect!.value = aspect
      lensPass.enabled = strength > 0
    },
  }
  return {
    stop: () => {
      renderer.setEffects(null)
      for (const pass of passes) pass.dispose()
    },
    lens,
  }
}
