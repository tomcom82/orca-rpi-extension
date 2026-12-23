// A closed task's planet falls into its star, as in the mockup: over 2.8 s its orbit shrinks to
// nothing while it whirls faster, shrinks and heats up, leaving a short glowing trail. When it is
// gone the star flares (the caller does that once `update` reports done).
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, type Group, Points, ShaderMaterial, Vector3 } from 'three'
import type { Planet } from './planet'
import { uPixelRatio, uPointScale } from './uniforms'

export const SPIRAL_SECONDS = 2.8
const TRAIL = 40

const TRAIL_VERT = /* glsl */ `
  attribute float aAlpha;
  uniform float uSize;
  uniform float uScale;
  uniform float uPixelRatio;
  varying float vAlpha;
  void main() {
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(uSize * (0.35 + 0.65 * aAlpha) * uScale / -mv.z, 0.0, 40.0 * uPixelRatio);
    gl_Position = projectionMatrix * mv;
  }`

const TRAIL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    gl_FragColor = vec4(uColor, vAlpha * 0.5 * smoothstep(0.5, 0.0, r));
  }`

export class SpiralIn {
  private readonly trail: Points
  private readonly material: ShaderMaterial
  private readonly positions = new Float32Array(TRAIL * 3)
  private readonly alphas = new Float32Array(TRAIL)
  private head = 0
  private filled = 0
  private readonly at = new Vector3()

  constructor(
    readonly planet: Planet,
    private readonly t0: number,
    glow: Color,
    private readonly parent: Group,
  ) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3))
    geometry.setAttribute('aAlpha', new BufferAttribute(this.alphas, 1))
    this.material = new ShaderMaterial({
      uniforms: { uColor: { value: glow.clone() }, uSize: { value: planet.radius * 1.6 }, uScale: uPointScale, uPixelRatio },
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.trail = new Points(geometry, this.material)
    this.trail.frustumCulled = false
    parent.add(this.trail)
  }

  /** Moves the planet; `light` is the sun's world position. Returns true once it reached the star. */
  update(t: number, light: Vector3): boolean {
    const u = Math.min(1, Math.max(0, (t - this.t0) / SPIRAL_SECONDS))
    const { angle, radius } = this.planet.orbitAt(t)
    this.planet.place(angle + u * u * 10, radius * Math.pow(1 - u, 1.4), 1 - u * 0.65)
    this.planet.turn(t, light)
    this.planet.heat(Math.min(1, u * 1.5))

    // The trail: the last positions, fading with age.
    this.at.copy(this.planet.group.position)
    this.at.toArray(this.positions, this.head * 3)
    this.head = (this.head + 1) % TRAIL
    this.filled = Math.min(TRAIL, this.filled + 1)
    for (let i = 0; i < TRAIL; i++) {
      const age = (this.head - 1 - i + TRAIL) % TRAIL
      this.alphas[age] = i < this.filled ? (1 - i / TRAIL) * (1 - u * 0.5) : 0
    }
    const geometry = this.trail.geometry
    geometry.getAttribute('position').needsUpdate = true
    geometry.getAttribute('aAlpha').needsUpdate = true
    return u >= 1
  }

  dispose(): void {
    this.parent.remove(this.trail)
    this.trail.geometry.dispose()
    this.material.dispose()
  }
}
