/** Shared bits for drawing the beach from straight above. */

export type Ctx = CanvasRenderingContext2D
export type Rand = () => number

/** Where a shadow lands per px of height above the sand: the sun is up and to the left. */
export const SUN = { x: 0.55, y: 0.8 }

export interface Point { x: number, y: number }
export interface Circle { x: number, y: number, r: number }
export interface Rect { x: number, y: number, w: number, h: number }
/** A warm light at night: where, how far it reaches (px), how bright (0 → 1). */
export interface Light { x: number, y: number, r: number, power: number }

/** Seeded, so a beach can be drawn again the same. */
export function random(seed: number): Rand {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Something's soft shadow: `shape` traced at an offset for `height` px above the sand. */
export function shadow(ctx: Ctx, height: number, blur: number, alpha: number, shape: () => void): void {
  ctx.save()
  // The object may be rotated. Displace its shadow in screen space so all props share the sun.
  const { a, b, c, d, e, f } = ctx.getTransform()
  const dpr = Math.hypot(a, b)
  ctx.setTransform(a, b, c, d, e + SUN.x * height * dpr, f + SUN.y * height * dpr)
  ctx.filter = `blur(${(blur * dpr).toFixed(1)}px)`
  ctx.fillStyle = `rgba(53, 40, 39, ${alpha})`
  ctx.beginPath()
  shape()
  ctx.fill()
  ctx.restore()
}

/** An offscreen canvas `w` × `h` CSS px, its context scaled to draw in CSS px. */
export function sprite(w: number, h: number, dpr: number): { canvas: HTMLCanvasElement, ctx: Ctx } {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(w * dpr))
  canvas.height = Math.max(1, Math.ceil(h * dpr))
  const ctx = canvas.getContext('2d')!
  ctx.scale(dpr, dpr)
  return { canvas, ctx }
}

export function inRect(r: Rect, x: number, y: number, pad = 0): boolean {
  return x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad
}

/**
 * Night over whatever a canvas holds: moonlight everywhere, warm and bright again near each light.
 * Build it once with {@link nightMask}, lay it over with {@link nightfall}.
 */
export function nightMask(w: number, h: number, lights: Light[]): HTMLCanvasElement {
  const { canvas, ctx } = sprite(w, h, 0.5)
  ctx.fillStyle = 'rgba(14, 20, 44, 0.6)'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'destination-out'
  for (const l of lights) {
    const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r * 2.2)
    g.addColorStop(0, `rgba(0, 0, 0, ${0.9 * l.power})`)
    g.addColorStop(0.45, `rgba(0, 0, 0, ${0.45 * l.power})`)
    g.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = g
    ctx.fillRect(l.x - l.r * 2.2, l.y - l.r * 2.2, l.r * 4.4, l.r * 4.4)
  }
  ctx.globalCompositeOperation = 'source-over'
  for (const l of lights) {
    const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r * 1.6)
    g.addColorStop(0, `rgba(255, 150, 60, ${0.22 * l.power})`)
    g.addColorStop(1, 'rgba(255, 150, 60, 0)')
    ctx.fillStyle = g
    ctx.fillRect(l.x - l.r * 1.6, l.y - l.r * 1.6, l.r * 3.2, l.r * 3.2)
  }
  return canvas
}

/** Lays the night over a canvas, down to `bottom` px (the rest is left alone: nothing there). */
export function nightfall(ctx: Ctx, w: number, h: number, mask: HTMLCanvasElement, bottom = h): void {
  const b = Math.min(h, Math.max(1, bottom))
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.drawImage(mask, 0, 0, mask.width, mask.height * b / h, 0, 0, w, b)
  ctx.restore()
}
