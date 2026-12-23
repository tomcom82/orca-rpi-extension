// A project's star dies when its last open task closes, as in the mockup. Over 5 s it swells and
// brightens, flashes white, and throws off an expanding shell of gas and 320 particles around a
// small collapsed core. Then a faint remnant nebula with a flickering pulsar stays and fades over
// three minutes. Particle and shell motion run in shaders from one uniform each.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type Vector3,
} from 'three'
import type { StarLook } from '../palette'
import { BODIES_ORDER } from './galaxy'
import { display } from './post'
import { SUN_RADIUS, sunMaterial } from './sun'
import { glowTexture } from './textures'
import { shaderColor, spriteColor, uPixelRatio, uPointScale } from './uniforms'

/** The explosion; the remnant follows. */
export const SUPERNOVA_SECONDS = 5
/** How long the remnant nebula takes to fade (the mockup's 180000 ms). */
export const REMNANT_SECONDS = 180
/** How far the shell travels, in galaxy units (as in the mockup). */
const SPREAD = 190
const PARTICLES = 320

const SHELL_VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`

const SHELL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 4.0);
    gl_FragColor = vec4(uColor, uAlpha * rim);
  }`

const PARTICLE_VERT = /* glsl */ `
  attribute float aV;
  attribute float aSize;
  attribute float aSeed;
  attribute vec3 aColor;
  uniform float uE;
  uniform float uR0;
  uniform float uSpread;
  uniform float uScale;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    float d = uR0 + uE * uSpread * aV;
    vec3 side = normalize(cross(position, abs(position.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 p = position * d + side * sin(uE * 6.0 + aSeed * 7.0) * 0.04 * d;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aSize * (1.0 - uE * 0.4) * uScale / -mv.z, 1.0, 6.0 * uPixelRatio);
    vColor = aColor;
    gl_Position = projectionMatrix * mv;
  }`

const PARTICLE_FRAG = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    gl_FragColor = vec4(vColor, uAlpha * smoothstep(0.5, 0.1, r));
  }`

const shellGeometry = new SphereGeometry(1, 48, 32)
const sunGeometry = new SphereGeometry(1, 48, 32)

type Blob = { sprite: Sprite; size: number; alpha: number; phase: number }

export class Supernova {
  readonly group = new Group()
  private readonly sun: Mesh
  private readonly sunShader: ShaderMaterial
  private readonly white: Sprite
  private readonly halo: Sprite
  private readonly shells: { mesh: Mesh; material: ShaderMaterial; scale: number; alpha: number }[] = []
  private readonly particles: Points
  private readonly particleShader: ShaderMaterial
  private readonly core: Sprite
  private readonly pulsar: Sprite
  private readonly blobs: Blob[] = []
  private readonly sprites: Sprite[] = []

  /** `at` in the parent's space (the galaxy disc); `t0` in seconds. */
  constructor(
    at: Vector3,
    look: StarLook,
    seed: number,
    private readonly t0: number,
    private readonly parent: Group,
  ) {
    const glow = shaderColor(look.glow)
    const glowSprite = spriteColor(look.glow)
    this.group.name = 'supernova'
    this.group.position.copy(at)
    this.group.renderOrder = BODIES_ORDER

    this.sunShader = sunMaterial(look, seed)
    this.sunShader.uniforms.uFlash!.value = 1
    this.sun = new Mesh(sunGeometry, this.sunShader)
    this.group.add(this.sun)

    this.halo = this.sprite(glowSprite)
    this.white = this.sprite(new Color(1, 1, 1))

    for (const [color, scale, alpha] of [
      [glow, 0.92, 0.35],
      [shaderColor('150,190,255'), 1, 0.25],
    ] as const) {
      const material = new ShaderMaterial({
        uniforms: { uColor: { value: color.clone() }, uAlpha: { value: 0 } },
        vertexShader: SHELL_VERT,
        fragmentShader: SHELL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      })
      const mesh = new Mesh(shellGeometry, material)
      mesh.visible = false
      this.group.add(mesh)
      this.shells.push({ mesh, material, scale, alpha })
    }

    const palette = [glow, shaderColor('150,190,255'), new Color(1, 1, 1), shaderColor('255,120,160')]
    const dirs = new Float32Array(PARTICLES * 3), colors = new Float32Array(PARTICLES * 3)
    const v = new Float32Array(PARTICLES), size = new Float32Array(PARTICLES), seeds = new Float32Array(PARTICLES)
    for (let i = 0; i < PARTICLES; i++) {
      const u = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u)
      dirs.set([Math.cos(phi) * s, u, Math.sin(phi) * s], i * 3)
      palette[Math.floor(Math.random() * palette.length)]!.toArray(colors, i * 3)
      v[i] = 0.55 + Math.random() * 0.7
      size[i] = 0.6 + Math.random() * 1.8
      seeds[i] = Math.random() * 6
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(dirs, 3))
    geometry.setAttribute('aColor', new BufferAttribute(colors, 3))
    geometry.setAttribute('aV', new BufferAttribute(v, 1))
    geometry.setAttribute('aSize', new BufferAttribute(size, 1))
    geometry.setAttribute('aSeed', new BufferAttribute(seeds, 1))
    this.particleShader = new ShaderMaterial({
      uniforms: {
        uE: { value: 0 },
        uR0: { value: SUN_RADIUS },
        uSpread: { value: SPREAD },
        uAlpha: { value: 0 },
        uScale: uPointScale,
        uPixelRatio,
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    this.particles = new Points(geometry, this.particleShader)
    this.particles.frustumCulled = false
    this.particles.visible = false
    this.group.add(this.particles)

    this.core = this.sprite(spriteColor('200,225,255'))
    this.pulsar = this.sprite(spriteColor('190,220,255'))

    // The remnant: soft blobs in the star's colour and blue, around where it was.
    for (let i = 0; i < 7; i++) {
      const sprite = this.sprite(i % 2 ? glowSprite : spriteColor('120,160,255'))
      sprite.position.set((Math.random() - 0.5) * 70, 0, (Math.random() - 0.5) * 70)
      this.blobs.push({ sprite, size: (30 + Math.random() * 45) * 2, alpha: 0.1 + Math.random() * 0.08, phase: Math.random() * 6 })
    }

    parent.add(this.group)
  }

  /** `t` in seconds. Returns false once the remnant has faded and the supernova can be disposed. */
  update(t: number): boolean {
    const R = SUN_RADIUS
    const u = (t - this.t0) / SUPERNOVA_SECONDS
    if (u < 1) {
      // Swell and brighten.
      const swell = u < 0.2 ? u / 0.2 : 1
      this.sun.visible = u < 0.2
      this.sun.scale.setScalar(R * (1 + swell * 1.4))
      this.sunShader.uniforms.uSpin!.value = t * 0.15

      // The white flash, peaking as the swell ends.
      const peak = u < 0.2 ? u / 0.2 : Math.pow(1 - (u - 0.2) / 0.8, 2)
      const fr = R * (4 + u * 26)
      this.show(this.white, fr * 0.9, peak)
      this.show(this.halo, fr * 2, peak * 0.5 + (u < 0.2 ? 0.4 : 0))

      // The expanding shell of gas and particles, around the collapsed core.
      const e = u > 0.18 ? (u - 0.18) / 0.82 : 0
      const shown = u > 0.18
      const radius = R + e * SPREAD
      const fade = 1 - e
      for (const shell of this.shells) {
        shell.mesh.visible = shown
        shell.mesh.scale.setScalar(radius * shell.scale)
        shell.material.uniforms.uAlpha!.value = shell.alpha * fade * 2.2
      }
      this.particles.visible = shown
      this.particleShader.uniforms.uE!.value = e
      this.particleShader.uniforms.uAlpha!.value = fade * 0.85
      this.show(this.core, (2 + 2 * (1 - e)) * 2.4, shown ? 0.9 : 0)
      for (const blob of this.blobs) blob.sprite.visible = false
      this.pulsar.visible = false
      return true
    }

    // The remnant nebula and pulsar, fading over three minutes.
    const life = Math.max(0, 1 - (t - this.t0 - SUPERNOVA_SECONDS) / REMNANT_SECONDS)
    this.sun.visible = this.white.visible = this.halo.visible = this.core.visible = this.particles.visible = false
    for (const shell of this.shells) shell.mesh.visible = false
    for (const blob of this.blobs) this.show(blob.sprite, blob.size * (1 + Math.sin(t * 0.4 + blob.phase) * 0.08), blob.alpha * life * 1.6)
    this.show(this.pulsar, 3.5, (0.6 + Math.sin(t * 20) * 0.4) * life)
    return life > 0
  }

  dispose(): void {
    this.parent.remove(this.group)
    this.sunShader.dispose()
    for (const shell of this.shells) shell.material.dispose()
    this.particles.geometry.dispose()
    this.particleShader.dispose()
    for (const sprite of this.sprites) (sprite.material as SpriteMaterial).dispose()
  }

  private sprite(color: Color): Sprite {
    const sprite = new Sprite(
      display(new SpriteMaterial({ map: glowTexture(), color, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 })),
    )
    sprite.visible = false
    this.sprites.push(sprite)
    this.group.add(sprite)
    return sprite
  }

  private show(sprite: Sprite, size: number, opacity: number): void {
    sprite.visible = opacity > 0.002
    sprite.scale.setScalar(size)
    ;(sprite.material as SpriteMaterial).opacity = Math.min(1, opacity)
  }
}
