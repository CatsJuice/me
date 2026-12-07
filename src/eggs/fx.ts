/**
 * Particle looks for explosions, made once at the start: ragged, lit puffs of smoke and dust, and
 * balls of fire hot at the core. Each is a small canvas, drawn scaled and rotated per particle; the
 * noise in them is what gives fire and smoke their body, where plain gradients look like discs.
 */

/** Value noise and fbm, seeded, for the sprites. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy, seed)
  const b = hash(ix + 1, iy, seed)
  const c = hash(ix, iy + 1, seed)
  const d = hash(ix + 1, iy + 1, seed)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let s = 0
  let a = 0.5
  let total = 0
  for (let i = 0; i < octaves; i++) {
    total += a
    s += a * noise(x, y, seed + i * 17)
    x = x * 2.03 + 5.1
    y = y * 2.03 + 1.7
    a *= 0.5
  }
  return s / total
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export type Tone = [number, number, number]

/**
 * A puff of smoke or dust: a ragged ball, its billows lit from above-left and shaded below.
 * `tone` is its colour in full light.
 */
export function puff(size: number, seed: number, tone: Tone): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const height = (x: number, y: number): number => {
    const r = Math.hypot(x, y)
    // Big soft billows only: smoke has no fine grain.
    const n = fbm(x * 1.6 + 9, y * 1.6 + 3, seed, 3)
    // Round overall, billowed at the edge; well inside the square so nothing is cut straight.
    return (1 - smooth(0.15, 0.9, r + (n - 0.5) * 0.5)) * (0.7 + 0.45 * n)
  }
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size) * 2 - 1
      const y = (j / size) * 2 - 1
      const h = height(x, y)
      if (h <= 0.002)
        continue
      // Light from the slope of the billows, and more on the upper-left of the whole puff.
      const e = 6 / size
      const gx = height(x + e, y) - h
      const gy = height(x, y + e) - h
      const light = Math.min(1.12, Math.max(0.55, 0.88 - (gx * 0.6 + gy * 0.8) * 3.2 - (x * 0.16 + y * 0.26)))
      const k = (i + j * size) * 4
      img.data[k] = tone[0] * light
      img.data[k + 1] = tone[1] * light
      img.data[k + 2] = tone[2] * light
      img.data[k + 3] = Math.min(1, h * 1.25) ** 1.3 * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return soften(canvas, size * 0.02)
}

/** A copy, blurred a little. */
function soften(src: HTMLCanvasElement, px: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = src.width
  out.height = src.height
  const ctx = out.getContext('2d')!
  ctx.filter = `blur(${px.toFixed(1)}px)`
  ctx.drawImage(src, 0, 0)
  return out
}

/** A ball of fire for additive drawing: white-hot in its densest folds, orange, then deep red at the edge. */
export function flame(size: number, seed: number, heat: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size) * 2 - 1
      const y = (j / size) * 2 - 1
      const r = Math.hypot(x, y)
      const n = fbm(x * 2.2 + 2, y * 2.2 + 7, seed, 4)
      const d = (1 - smooth(0.1, 0.88, r + (n - 0.5) * 0.7)) * (0.45 + 0.8 * n)
      if (d <= 0.002)
        continue
      const t = Math.min(1, d * (0.6 + heat * 0.7))
      // Black-body-ish ramp.
      const R = 255 * Math.min(1, t * 2.2)
      const G = 255 * Math.min(1, Math.max(0, t * 1.9 - 0.35)) ** 1.2
      const B = 255 * Math.max(0, t * 2 - 1.15) ** 1.5
      const k = (i + j * size) * 4
      img.data[k] = R
      img.data[k + 1] = G
      img.data[k + 2] = B
      img.data[k + 3] = Math.min(1, d * 1.6) * 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

export interface Sprites {
  smoke: HTMLCanvasElement[]
  dust: HTMLCanvasElement[]
  trail: HTMLCanvasElement[]
  hot: HTMLCanvasElement[]
  warm: HTMLCanvasElement[]
}

/** The whole set, for light or dark pages (smoke reads darker on light, greyer on dark). */
export function sprites(dark: boolean): Sprites {
  const n = 4
  const make = <T>(f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i))
  return {
    smoke: make(i => puff(112, 11 + i, dark
      ? [104, 98, 94]
      : [70, 62, 56])),
    dust: make(i => puff(96, 41 + i, dark
      ? [140, 126, 108]
      : [196, 182, 160])),
    trail: make(i => puff(80, 71 + i, dark
      ? [190, 190, 196]
      : [236, 236, 238])),
    hot: make(i => flame(96, 101 + i, 1)),
    warm: make(i => flame(96, 131 + i, 0.35)),
  }
}
