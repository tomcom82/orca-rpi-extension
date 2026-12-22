// Small canvas textures shared by every sprite: a soft glow and a thin ring. Made once, tinted per use.
import { CanvasTexture, SRGBColorSpace } from 'three'

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) draw(ctx, size)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

let glow: CanvasTexture | null = null
let ring: CanvasTexture | null = null

/** White in the middle, fading to nothing at the edge; nebulae, star glow, the galaxy core. */
export function glowTexture(): CanvasTexture {
  glow ??= canvasTexture(128, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.25, 'rgba(255,255,255,0.45)')
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, s, s)
  })
  return glow
}

/** A thin circle near the edge: the status ring around planets and the ready pulse around stars. */
export function ringTexture(): CanvasTexture {
  ring ??= canvasTexture(128, (ctx, s) => {
    ctx.strokeStyle = 'rgba(255,255,255,1)'
    ctx.lineWidth = s * 0.035
    ctx.beginPath()
    ctx.arc(s / 2, s / 2, s * 0.44, 0, Math.PI * 2)
    ctx.stroke()
  })
  return ring
}
