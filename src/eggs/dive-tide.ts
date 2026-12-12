import type { Stage } from './stage'
import { MathUtils } from 'three'

const { clamp, lerp, smoothstep } = MathUtils

export const floodSeconds = 2.8
export const drainSeconds = 1.65

/** A height in viewport units. The lens follows the cards for a beat before going under. */
export function waterLevel(t: number) {
  const fill = 0.895 * smoothstep(t, -0.05, 0.52)
  // Ease into the crest, giving the lens time to pass between the rows.
  const crest = 0.15 * smoothstep(t, 0.55, 0.66)
  const dip = 0.115 * smoothstep(t, 0.59, 0.78) + 0.245 * smoothstep(t, 0.745, 0.98)
  return 1.07 - fill - crest - dip
}

/** Match the swell on the glass (dive-tide.frag), excluding the capillary waves. */
function swell(x: number, t: number) {
  return 0.024 * Math.sin(x * 8.3 - t * 2.4) + 0.012 * Math.sin(x * 15.3 + t * 2.9) + 0.006 * Math.sin(x * 26 - t * 4.8)
}

/**
 * Borrow the actual page tiles. The water catches the bottom of each card first.
 * Rows further down the page float nearer the lens, so their faces stay visible
 * when a whole column is afloat. Everything is reversible, including mid-fill.
 */
export function floatCards(stage: Stage) {
  const { width, height } = stage
  const { ctx, canvas } = stage.layer2d({ maxDpr: 1.25 })
  const pieces = stage.pieces(['card', 'text'])
  const cards = pieces.filter(p => p.kind === 'card')
  const text = pieces.filter(p => p.kind === 'text')
  const top = Math.min(...cards.map(p => p.home.y))
  const bottom = Math.max(...cards.map(p => p.home.y))
  const floats = cards.map((p, i) => {
    const { x, y, w, h } = p.home
    const row = (y - top) / Math.max(1, bottom - top)
    const seed = i * 13.75 + x * 0.03
    const icon = p.el.matches('.app-item:not(.open)')
    const draft = icon
      ? 0
      : (row - 0.18) * Math.min(height * 0.17, 137)
    const scale = icon
      ? 1.03
      : Math.min(0.56 + row * 0.13, height * 0.125 / h, width * 0.45 / w)
    const image = p.el.querySelector<HTMLImageElement>('.poster img')
    const stagger = Math.cos((y - top) / (h + 16) * Math.PI)
    const sidebar = width > 900 && image
      ? 0.1 * (width - x)
      : 0
    const drift = icon
      ? 0.13 * w - 14 + Math.min(w * 0.35, 79) * (i % 3)
      : (0.09 * Math.sin(seed) + 0.3 * stagger) * Math.min(144, w) - sidebar
    const offset = icon
      ? 14 - w / 2
      : 0
    p.z = Math.round(row * 35) + 2
    stage.style(p.el, { '--buoyant': '0' })
    return {
      p,
      icon,
      offset,
      draft,
      scale,
      drift,
      image,
      seed,
    }
  })
  function update(level: number, time: number) {
    const surface = (px: number) => height * (level + swell(px / height, time))
    // The nearer row stays in view a little beyond the crest, edge-on.
    const overhead = 1 - smoothstep(level, -0.084, 0.089)
    ctx.clearRect(0, 0, width, height)
    for (const p of text) {
      const contact = Math.min(p.home.y, height - 36) - surface(p.home.x)
      const wet = Math.max(smoothstep(contact, -36, height * 0.115), 1 - smoothstep(level, 0.188, 0.287))
      p.opacity = 1 - wet
      p.y = -wet * 14
    }
    for (const { p, icon, offset, draft, scale, drift, image, seed } of floats) {
      const { x, y, w, h } = p.home
      const contact = Math.min(y, height - h * 0.43) - surface(x + offset)
      const wet = smoothstep(contact, -h * 0.43, icon
        ? 51
        : h * 0.43)
      const loose = smoothstep(contact, -h * 0.36, Math.max(150, h * 1.62))
      const size = lerp(1, scale, wet)
      if (p.scale !== size)
        p.el.style.setProperty('--buoyant', wet.toFixed(3))
      const roll = Math.sin(time * 3.6 + seed)
      const slide = drift * loose + wet * (offset + 14 * Math.sin(seed + time * 1.7))
      const edge = (icon ? 40 : w) * scale * 0.56
      p.x = wet
        ? clamp(x + slide, edge, width - edge) - x
        : 0
      const cx = x + p.x + offset * (1 - wet)
      const line = surface(cx)
      // Ease into the foreground only as more rows join the flotilla.
      const lane = smoothstep(contact, -h * 0.25, height * 0.46) * smoothstep(level, -0.129, 0.072)
      const lift = y - line - draft * lane + roll * 5
      const slope = (surface(cx + edge) - surface(cx - edge)) / (edge * 2)
      p.y = -wet * (lift + Math.hypot(lift, 16)) / 2
      p.scale = size
      p.angle = (slope * 0.56 + roll * 0.095) * wet
      const tilt = (icon ? 0.36 : 0.95) + 0.14 * Math.cos(time * 3 + seed)
      p.tiltX = lerp(tilt, Math.PI / 2, overhead) * wet
      p.tiltY = 0.26 * wet * Math.cos(seed + time * 2)
      if (!wet)
        continue
      // A broken, inverted reflection and a pair of ripples below the hull.
      const span = p.scale * (icon ? 40 : w)
      const cy = y + p.y + p.scale * h * Math.cos(p.tiltX) * 0.55
      const afloat = wet * smoothstep(cy - line, -10, 22)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(p.angle * 0.75)
      if (image?.naturalWidth && image.complete) {
        ctx.save()
        ctx.scale(1, -1)
        for (let n = 0; n < 10; n++) {
          ctx.globalAlpha = 0.32 * afloat * (1 - n / 10)
          ctx.drawImage(image, 0, image.naturalHeight * (9 - n) / 10, image.naturalWidth, image.naturalHeight / 10, -span / 2 + Math.sin(1.9 * n + time * 5 + seed) * 4, -(n + 1) * 3, span, 2.5)
        }
        ctx.restore()
      }
      // A few drops kicked up by the card as its lower edge breaks free.
      ctx.fillStyle = '#fbffff'
      ctx.globalAlpha = Math.sin(wet * Math.PI) * 0.94
      const jump = 4 * wet * (1 - wet)
      if (jump > 0) {
        for (let k = 0; k < 6; k++) {
          const side = k % 2
            ? 1
            : -1
          ctx.beginPath()
          ctx.arc(side * (span * 0.49 + wet * (11 + k * 3)), -jump * (8 + k * 3), 1 + k % 3 * 0.6, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.strokeStyle = '#eaffff'
      ctx.lineWidth = 1.45
      for (let k = 0; k < 2; k++) {
        const age = (time * 0.92 + seed + k * 0.5) % 1
        ctx.globalAlpha = afloat * (1 - age) * 0.82
        ctx.beginPath()
        ctx.ellipse(0, 0, span * (0.47 + age * 0.38), 3 + age * 13, 0, -0.29, 3.42)
        ctx.stroke()
      }
      ctx.restore()
    }
  }
  return { canvas, update }
}
