import { clamp } from '../core/math'

export type Pen = CanvasRenderingContext2D
export interface Point { x: number, y: number }

export function smooth(from: number, to: number, v: number): number {
  const t = clamp((v - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

export function surface(w: number, h: number, scale = 1): Pen {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const c = canvas.getContext('2d')!
  c.scale(scale, scale)
  return c
}

export function stripe(c: Pen, left: number, right: number, ...colors: string[]): CanvasGradient {
  const fill = c.createLinearGradient(left, 0, right, 0)
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color))
  return fill
}

export function brass(c: Pen, left: number, right: number): CanvasGradient {
  return stripe(c, left, right, '#713a17', '#ffc675', '#a66736', '#ffe69e', '#d09039', '#693118')
}

export function disc(c: Pen, x: number, y: number, r: number, color: string | CanvasGradient): void {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, 2 * Math.PI)
  c.fill()
}

export function halo(c: Pen, x: number, y: number, r: number, color: string): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, `${color.slice(0, 7)}00`)
  c.fillStyle = g
  c.fillRect(x - r, y - r, 2 * r, 2 * r)
}

/**
 * Blur the outline once, in its own space. Cropping away the source leaves the
 * shadow alone. Works on WebKit too, without per-frame canvas filters.
 */
export function penumbra(path: Path2D, w: number, h: number, blur: number): HTMLCanvasElement {
  const c = surface(w, h)
  c.translate(-w / 2, h / 2)
  c.shadowOffsetX = w
  c.shadowColor = '#150f1d'
  c.shadowBlur = blur
  c.fill(path)
  return c.canvas
}

/** A tile of sawn walnut, with long pores running along the growth rings. */
export function walnut(c: Pen): CanvasPattern {
  // The grain varies much more slowly along the board than across it.
  // Sample every row, but only every fourth column.
  const w = 256
  const h = 768
  const tile = surface(w, h)
  const img = tile.createImageData(w, h)
  let seed = 317
  const rand = () => ((seed = Math.imul(seed, 16807) >>> 0) / 4294967296 - 0.5)
  const bands = Float32Array.from({ length: h * 4 }, rand)
  const grain = (i: number) => bands[Math.floor(i + h * 8) % bands.length]!
  for (let y = 0; y < h; y++) {
    const knot = Math.sin(y * Math.PI / 96)
    let pore = 0
    for (let x = 0; x < w; x++) {
      const u = x * 2 * Math.PI / w
      const z = y + 3 * Math.sin(u + y * 0.032) + knot * (Math.sin(u * 3 + knot) + 0.4 * Math.sin(u * 7 + y * 0.04))
      pore = 0.935 * pore + rand() * 3
      const line = Math.sin(z * 1.4 + 2 * Math.sin(z * 0.39))
      const v = 15 * grain(z * 3) + 7 * line + 8 * Math.cos(z * 0.18) + pore + rand() * 14
      const k = (w * y + x) * 4
      img.data[k] = 140 + v
      img.data[k + 1] = 83 + v * 0.79
      img.data[k + 2] = 52 + v * 0.58
      img.data[k + 3] = 255
    }
  }
  tile.putImageData(img, 0, 0)
  for (let i = 0; i < h; i += 192) {
    tile.fillStyle = '#240e09a8'
    tile.fillRect(0, i, w, 2)
    tile.fillStyle = '#ffd7874d'
    tile.fillRect(0, i + 2, w, 1)
    tile.fillStyle = `rgba(46,19,14,${0.14 + rand() * 0.2})`
    tile.fillRect(0, i, w, 192)
  }
  const wood = c.createPattern(tile.canvas, 'repeat')!
  wood.setTransform(new DOMMatrix().scale(4, 1))
  return wood
}

export function paperGrain(c: Pen): CanvasPattern {
  const tile = surface(180, 180)
  const img = tile.createImageData(180, 180)
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.random() < 0.5
      ? 0
      : 255
    img.data[i + 3] = Math.random() * 23
  }
  tile.putImageData(img, 0, 0)
  return c.createPattern(tile.canvas, 'repeat')!
}

/** Enamel shade. Its mouth is centred exactly over the light's XY coordinate. */
export function lampHead(): HTMLCanvasElement {
  const c = surface(110, 111, 3)
  c.translate(55, 18)
  c.lineWidth = 2
  c.strokeStyle = '#301912'
  const foot = new Path2D('M-14 42H14V69Q14 77 0 77Q-14 77 -14 69Z')
  c.fillStyle = brass(c, -14, 14)
  c.stroke(foot)
  c.fill(foot)
  c.fillStyle = '#3a2417a1'
  for (let y = 61; y < 72; y += 3)
    c.fillRect(-14, y, 28, 1.3)
  const shade = new Path2D('M-45 1Q-44 11 -35 22 Q-24 35 -22 50Q-21 62 0 62Q21 62 22 50Q24 35 35 22Q44 11 45 1Z')
  c.fillStyle = stripe(c, -45, 45, '#0b181c', '#1c4b43', '#46947c', '#165747', '#0a282a', '#102629', '#47876f')
  c.stroke(shade)
  c.fill(shade)
  c.save()
  c.clip(shade)
  c.fillStyle = '#badfc34d'
  c.fill(new Path2D('M-31 7Q-12 30 -15 52Q-9 50 -7 52Q-5 35 -16 10Z'))
  const band = new Path2D('M-23 49Q0 61 23 49')
  c.strokeStyle = brass(c, -23, 23)
  c.lineWidth = 4
  c.stroke(band)
  c.restore()
  for (const x of [-12, -6, 0, 6, 12]) {
    disc(c, x, 45 - x * x / 140, 1.8, '#071318')
  }
  c.scale(1, 0.31)
  disc(c, 0, 0, 47, '#4f2b12')
  disc(c, 0, 0, 46, brass(c, -46, 46))
  disc(c, 0, 0, 43, '#ffba41')
  disc(c, 0, 0, 40, '#fff6ae')
  c.scale(1, 1 / 0.31)
  disc(c, 0, -2, 13, '#fffef4')
  return c.canvas
}

export function drawLamp(c: Pen, shade: HTMLCanvasElement, light: Point, bottom: number, tilt: number): void {
  c.save()
  c.translate(light.x, light.y)
  // Flexible black gooseneck, disappearing behind the edge of the desk.
  const x = -Math.sin(tilt)
  const y = Math.cos(tilt)
  const neck = new Path2D()
  const anchor = 278 - light.x
  const sag = smooth(35, -220, light.x)
  const rise = bottom - light.y
  neck.moveTo(x * 69, y * 69)
  neck.bezierCurveTo(x * 210, y * 210, anchor * (1 - sag), rise - 94 + sag * 212, anchor, rise + 24)
  for (const [width, color] of [
    [14, '#180c0a88'],
    [11, '#120f10'],
    [7, '#463d38'],
    [4, '#191818'],
  ] as const) {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke(neck)
  }
  c.lineWidth = 9
  c.setLineDash([1.15, 2.7])
  c.strokeStyle = '#050305b0'
  c.stroke(neck)
  c.rotate(tilt)
  c.drawImage(shade, -55, -18, 110, 111)
  c.globalCompositeOperation = 'lighter'
  c.scale(1, 0.57)
  halo(c, 0, 0, 83, '#ffb52e86')
  halo(c, 0, 0, 48, '#ffdd74c9')
  c.restore()
}
