/**
 * The missile, seen side-on, nose along +x: drawn once in detail onto a sprite (it doesn't change),
 * then each frame just placed, turned, and given its live exhaust. Light comes from above.
 */

import type { Sprites } from './fx'

/** Missile length on screen, px, and how far behind its centre the nozzle is. */
export const LENGTH = 124
const R = 10.5 // body radius: plump, toy-like
const NOSE = LENGTH / 2
const TAIL = -LENGTH / 2
const W = LENGTH + 24
const H = 84

type Ctx = CanvasRenderingContext2D
type RGB = [number, number, number]

const RED: RGB = [222, 46, 52]
const WHITE: RGB = [246, 243, 238]

/** Soft, glossy shading across a round body from `y0` to `y1`: lit from above, a broad sheen, a gentle core shadow and a little bounce light at the bottom. */
function gloss(ctx: Ctx, y0: number, y1: number, [r, g, b]: RGB, x0 = 0, x1 = 0): CanvasGradient {
  const c = (k: number): string => `rgb(${Math.round(Math.min(255, r * k))}, ${Math.round(Math.min(255, g * k))}, ${Math.round(Math.min(255, b * k))})`
  const grad = ctx.createLinearGradient(x0, y0, x1, y1)
  grad.addColorStop(0, c(0.8))
  grad.addColorStop(0.16, c(1.04))
  grad.addColorStop(0.34, c(1.1))
  grad.addColorStop(0.62, c(0.9))
  grad.addColorStop(0.86, c(0.7))
  grad.addColorStop(1, c(0.78))
  return grad
}

/** The body outline: a rounded tail, a straight barrel, and a full, blunt nose ending in a round tip. */
function hull(ctx: Ctx): void {
  const shoulder = NOSE - 40
  const tail = TAIL + 8
  ctx.beginPath()
  ctx.moveTo(tail + 5, -R)
  ctx.lineTo(shoulder, -R)
  ctx.bezierCurveTo(shoulder + 22, -R, NOSE - 3, -R * 0.55, NOSE, 0)
  ctx.bezierCurveTo(NOSE - 3, R * 0.55, shoulder + 22, R, shoulder, R)
  ctx.lineTo(tail + 5, R)
  ctx.quadraticCurveTo(tail, R, tail, R - 5)
  ctx.lineTo(tail, -R + 5)
  ctx.quadraticCurveTo(tail, -R, tail + 5, -R)
  ctx.closePath()
}

/** A fin seen side-on, above (`side` -1) or below (+1) the body: a swept, rounded paddle. */
function fin(ctx: Ctx, side: number, span: number, shade: number): void {
  const root0 = TAIL + 38 // leading root
  const root1 = TAIL + 8 // trailing root
  const tipY = side * (R + span)
  ctx.beginPath()
  ctx.moveTo(root0, side * R * 0.5)
  ctx.bezierCurveTo(root0 - 6, side * (R + span * 0.55), root1 + 8, tipY, root1 - 2, tipY)
  ctx.quadraticCurveTo(root1 - 7, tipY, root1 - 5, tipY - side * 4)
  ctx.lineTo(root1, side * R * 0.5)
  ctx.closePath()
  const [r, g, b] = RED
  const grad = ctx.createLinearGradient(0, side * R, 0, tipY)
  grad.addColorStop(0, `rgb(${Math.round(r * shade * 0.78)}, ${Math.round(g * shade * 0.78)}, ${Math.round(b * shade * 0.78)})`)
  grad.addColorStop(1, `rgb(${Math.round(Math.min(255, r * shade * 1.05))}, ${Math.round(g * shade * 1.05)}, ${Math.round(b * shade * 1.05)})`)
  ctx.fillStyle = grad
  ctx.fill()
  ctx.strokeStyle = `rgba(90, 10, 15, ${0.35 * shade})`
  ctx.lineWidth = 0.7
  ctx.stroke()
  // A soft lit rim along the leading edge.
  ctx.strokeStyle = `rgba(255, 220, 215, ${0.5 * shade})`
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(root0 - 1, side * R * 0.7)
  ctx.bezierCurveTo(root0 - 7, side * (R + span * 0.55), root1 + 8, tipY - side * 0.6, root1 - 1, tipY - side * 0.6)
  ctx.stroke()
}

export function missileSprite(dpr: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(W * dpr * 2)
  canvas.height = Math.ceil(H * dpr * 2)
  const ctx = canvas.getContext('2d')!
  ctx.scale(dpr * 2, dpr * 2)
  ctx.translate(W / 2, H / 2)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Far fin, in shadow, behind everything.
  fin(ctx, 1, 15, 0.62)

  // Nozzle: a short rounded bell in dark gunmetal.
  {
    const x = TAIL + 8
    const g = ctx.createLinearGradient(0, -R * 0.7, 0, R * 0.7)
    g.addColorStop(0, '#5d6068')
    g.addColorStop(0.3, '#9a9ea6')
    g.addColorStop(0.65, '#45484f')
    g.addColorStop(1, '#2a2c31')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(x + 2, -R * 0.55)
    ctx.quadraticCurveTo(x - 4, -R * 0.58, x - 7, -R * 0.78)
    ctx.quadraticCurveTo(x - 8.5, 0, x - 7, R * 0.78)
    ctx.quadraticCurveTo(x - 4, R * 0.58, x + 2, R * 0.55)
    ctx.closePath()
    ctx.fill()
    // The dark mouth of the bell.
    ctx.fillStyle = '#1b1c20'
    ctx.beginPath()
    ctx.ellipse(x - 7.2, 0, 1.4, R * 0.74, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  // Body, then everything painted on it clipped to it.
  hull(ctx)
  ctx.fillStyle = gloss(ctx, -R, R, WHITE)
  ctx.fill()
  ctx.save()
  hull(ctx)
  ctx.clip()
  // Red nose.
  ctx.fillStyle = gloss(ctx, -R, R, RED)
  ctx.fillRect(NOSE - 38, -R - 1, 40, R * 2 + 2)
  // Red tail band and a thin pinstripe ahead of it, and one just behind the nose.
  ctx.fillRect(TAIL + 6, -R - 1, 22, R * 2 + 2)
  ctx.fillRect(TAIL + 32, -R - 1, 3, R * 2 + 2)
  ctx.fillRect(NOSE - 46, -R - 1, 3, R * 2 + 2)
  // Soft shading where the red meets the white, so the bands wrap the body rather than sit on it.
  for (const x of [
    NOSE - 38,
    TAIL + 28,
    TAIL + 32,
    TAIL + 35,
    NOSE - 46,
    NOSE - 43,
  ]) {
    ctx.fillStyle = 'rgba(60, 10, 10, 0.12)'
    ctx.fillRect(x - 0.4, -R, 0.8, R * 2)
  }
  // A round porthole: chrome rim, dark glass, a bright glint.
  {
    const cx = 6
    const cy = -1
    const rim = ctx.createLinearGradient(0, cy - 5, 0, cy + 5)
    rim.addColorStop(0, '#f4f5f7')
    rim.addColorStop(0.5, '#a7abb3')
    rim.addColorStop(1, '#d9dce1')
    ctx.fillStyle = rim
    ctx.beginPath()
    ctx.ellipse(cx, cy, 4.2, 5.2, 0, 0, Math.PI * 2)
    ctx.fill()
    const glass = ctx.createRadialGradient(cx - 1, cy - 1.6, 0.3, cx, cy, 4.2)
    glass.addColorStop(0, '#8fc4ec')
    glass.addColorStop(0.55, '#2d6491')
    glass.addColorStop(1, '#122a40')
    ctx.fillStyle = glass
    ctx.beginPath()
    ctx.ellipse(cx, cy, 3, 3.9, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
    ctx.beginPath()
    ctx.ellipse(cx - 1, cy - 1.7, 0.9, 1.2, -0.5, 0, Math.PI * 2)
    ctx.fill()
  }
  // Core shadow along the underside and a warm bounce light below it.
  const under = ctx.createLinearGradient(0, R * 0.2, 0, R)
  under.addColorStop(0, 'rgba(40, 20, 20, 0)')
  under.addColorStop(0.75, 'rgba(40, 20, 20, 0.14)')
  under.addColorStop(1, 'rgba(255, 220, 200, 0.12)')
  ctx.fillStyle = under
  ctx.fillRect(TAIL, -R, LENGTH, R * 2)
  // Gentle darkening into the rounded tail and the nose tip, so the ends read as round, not cut.
  const ends = ctx.createLinearGradient(TAIL + 8, 0, NOSE, 0)
  ends.addColorStop(0, 'rgba(30, 10, 10, 0.22)')
  ends.addColorStop(0.08, 'rgba(30, 10, 10, 0)')
  ends.addColorStop(0.9, 'rgba(30, 10, 10, 0)')
  ends.addColorStop(1, 'rgba(30, 10, 10, 0.18)')
  ctx.fillStyle = ends
  ctx.fillRect(TAIL, -R, LENGTH, R * 2)
  ctx.restore()

  // Glossy highlight: a long soft streak along the top, and a sharper one on the nose.
  {
    const streak = ctx.createLinearGradient(0, -R * 0.78, 0, -R * 0.3)
    streak.addColorStop(0, 'rgba(255, 255, 255, 0)')
    streak.addColorStop(0.45, 'rgba(255, 255, 255, 0.75)')
    streak.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = streak
    ctx.beginPath()
    ctx.roundRect(TAIL + 14, -R * 0.78, NOSE - 22 - (TAIL + 14), R * 0.48, R * 0.24)
    ctx.fill()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
    ctx.beginPath()
    ctx.ellipse(NOSE - 14, -R * 0.42, 5, 1.3, -0.18, 0, Math.PI * 2)
    ctx.fill()
  }

  // Outline, soft and slightly warm, so it sits on light and dark pages alike.
  hull(ctx)
  ctx.strokeStyle = 'rgba(70, 20, 25, 0.45)'
  ctx.lineWidth = 0.8
  ctx.stroke()

  // Near fin over the body, and the face-on fin as a rounded slab down the middle.
  fin(ctx, -1, 15, 1)
  {
    const x0 = TAIL + 40
    const x1 = TAIL + 7
    const g = ctx.createLinearGradient(0, -2.2, 0, 2.2)
    g.addColorStop(0, '#ff7c7c')
    g.addColorStop(0.5, '#d8333a')
    g.addColorStop(1, '#9e1d24')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(x0, 0)
    ctx.quadraticCurveTo(x0 - 8, -2.4, x1, -2.2)
    ctx.quadraticCurveTo(x1 - 2.5, 0, x1, 2.2)
    ctx.quadraticCurveTo(x0 - 8, 2.4, x0, 0)
    ctx.fill()
    ctx.strokeStyle = 'rgba(90, 10, 15, 0.4)'
    ctx.lineWidth = 0.6
    ctx.stroke()
  }
  return canvas
}

/**
 * The missile at (x, y), heading `angle`, with its exhaust: a white-hot core at the nozzle, a
 * flickering plume of fire behind it, and the glow it throws. `additive` on dark pages.
 */
export function drawMissile(ctx: Ctx, sprite: HTMLCanvasElement, look: Sprites, x: number, y: number, angle: number, time: number, additive: boolean): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  // Exhaust plume: fire puffs along a cone, each flickering, smaller and cooler further back.
  ctx.globalCompositeOperation = additive
    ? 'lighter'
    : 'source-over'
  const glow = ctx.createRadialGradient(TAIL - 20, 0, 0, TAIL - 20, 0, 80)
  glow.addColorStop(0, `rgba(255, 200, 110, ${additive ? 0.5 : 0.28})`)
  glow.addColorStop(1, 'rgba(255, 120, 30, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(TAIL - 100, -80, 160, 160)
  for (let i = 8; i >= 0; i--) {
    const k = i / 8
    const flick = 0.75 + 0.25 * Math.sin(time * (53 + i * 17) + i * 2.1)
    const px = TAIL - 4 - k * 78 * flick
    const s = (18 + k * 30) * flick
    const img = (k < 0.35
      ? look.hot
      : look.warm)[(i + Math.floor(time * 30)) % 4]!
    ctx.globalAlpha = (1 - k * 0.75) * 0.95
    ctx.drawImage(img, px - s / 2, -s / 2 + Math.sin(time * 40 + i) * 1.2, s, s)
  }
  ctx.globalAlpha = 1
  // The core of the flame, white-hot, right at the nozzle.
  const core = ctx.createLinearGradient(TAIL + 1, 0, TAIL - 30, 0)
  core.addColorStop(0, 'rgba(255, 255, 245, 1)')
  core.addColorStop(0.5, 'rgba(255, 230, 160, 0.8)')
  core.addColorStop(1, 'rgba(255, 180, 80, 0)')
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.moveTo(TAIL + 1, -R * 0.55)
  ctx.quadraticCurveTo(TAIL - 36, 0, TAIL + 1, R * 0.55)
  ctx.fill()
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(sprite, -W / 2, -H / 2, W, H)
  ctx.restore()
}
