import type { Point } from '../paint'
import { sprite } from '../paint'

export const PAGE = 480
export const HEIGHT = 620
export const finishes = ['paper', 'clear', 'metal', 'holo'] as const
export type Finish = typeof finishes[number]
export interface Pose extends Point { angle: number }
export interface Sticker extends Pose {
  name: string
  id: number
  opacity?: number
  squeeze?: number
  elevation?: number
  home: Pose
  finish: Finish
  favorite: boolean
  size: number
  w: number
  h: number
  ink: HTMLCanvasElement
  cut: HTMLCanvasElement
  contains: (x: number, y: number) => boolean
  rim: (point: Point) => number
  edge: (normal: Point) => number
}

export interface Card {
  id: number
  name: string
  poster: string
  finish: Finish
  favorite: boolean
}

// Art is keyed by the immutable project ID. Replacing a video or changing
// the title never unlinks a custom design.
export const designs: Partial<Record<number, [file: string, finish: Finish]>> = {
  1: ['svg-drawing', 'clear'],
  2: ['ipad-cursor', 'holo'],
  3: ['dockbar', 'paper'],
  4: ['masonry-flow', 'paper'],
  5: ['ssr-contribution-wall', 'paper'],
  6: ['noise', 'metal'],
  7: ['css-curve-paper', 'paper'],
  8: ['figma-sticker-paper', 'paper'],
  9: ['leopold-keyboard', 'metal'],
  10: ['clock-clock', 'metal'],
  11: ['text-morph', 'holo'],
  12: ['canvas-calendar', 'paper'],
  13: ['sticker-forge', 'paper'],
  14: ['medal-forge', 'metal'],
  15: ['keypop', 'holo'],
  16: ['astro-shot', 'holo'],
  17: ['random-city', 'paper'],
  18: ['starfall-parking', 'holo'],
  19: ['racing-pro', 'metal'],
  20: ['velvet-river-holdem', 'paper'],
  21: ['terra-works', 'paper'],
  22: ['car-wash', 'paper'],
  23: ['photo-parallax', 'clear'],
  24: ['tian-zi-fang', 'paper'],
  25: ['covelet', 'paper'],
  26: ['nerina', 'clear'],
}
const files = import.meta.glob<string>('./art/*.svg', { eager: true, import: 'default', query: '?url' })

export async function decode(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

// A scalloped photo print for future projects without approved artwork.
// Never put a cross-origin image into the poster export or the picking mask.
async function souvenir(card: Card) {
  const { ctx, canvas } = sprite(360, 284, 2)
  const accent = [
    '#fa6942',
    '#3784cc',
    '#8962da',
    '#078570',
  ][card.id % 4]!
  ctx.fillStyle = '#172345'
  ctx.beginPath()
  ctx.roundRect(8, 9, 344, 237, 24)
  ctx.fill()
  for (let i = 0; i < 10; i++) {
    ctx.beginPath()
    ctx.arc(27 + 34 * i, 15, 15, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(17, 21, 326, 208, 15)
  ctx.clip()
  ctx.fillStyle = '#fff9e5'
  ctx.fillRect(15, 20, 330, 215)
  const poster = new URL(card.poster, location.href)
  const image = poster.origin === location.origin && card.poster
    ? await decode(poster.href).catch(() => null)
    : null
  if (image) {
    const scale = Math.max(326 / image.width, 208 / image.height)
    const w = image.width * scale
    const h = image.height * scale
    ctx.drawImage(image, 180 - w / 2, 125 - h / 2, w, h)
  }
  else {
    ctx.fillStyle = accent
    ctx.font = '900 112px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText(card.name.slice(0, 2), 180, 151, 295)
  }
  ctx.restore()
  ctx.translate(180, 238)
  ctx.rotate(-0.04)
  ctx.beginPath()
  ctx.roundRect(-157, -31, 314, 66, 30)
  ctx.fillStyle = accent
  ctx.fill()
  ctx.strokeStyle = '#172345'
  ctx.lineWidth = 7
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.font = '900 36px system-ui'
  ctx.textAlign = 'center'
  ctx.fillText(card.name, 0, 14, 275)
  return canvas
}

async function artwork(card: Card) {
  const design = designs[card.id]
  const url = design && files[`./art/${design[0]}.svg`]
  return url
    ? decode(url).catch(() => souvenir(card))
    : souvenir(card)
}

type Slot = [x: number, y: number, w: number, h: number, angle: number, preferredId?: number]

// The five-cut templates preserve the original composition where possible.
// Fewer cuts get larger spaces instead of holes left by offscreen projects.
const left: Slot[] = [
  [149, 198, 251, 197, -9, 25],
  [358, 168, 164, 151, 10, 15],
  [108, 398, 173, 190, 9, 14],
  [302, 506, 240, 186, -7, 22],
  [310, 330, 266, 150, 7, 13],
]
const right: Slot[] = [
  [166, 139, 251, 218, -8, 16],
  [358, 239, 196, 211, 12, 26],
  [149, 350, 226, 218, 5, 17],
  [382, 406, 139, 135, 13, 8],
  [246, 522, 264, 147, -7, 19],
]
const smaller: Slot[][] = [
  [],
  [
    [242, 330, 370, 344, -8],
  ],
  [
    [185, 225, 287, 225, -9],
    [293, 453, 293, 242, 7],
  ],
  [
    [164, 207, 262, 205, -10],
    [337, 340, 221, 194, 9],
    [183, 472, 258, 205, -6],
  ],
  [
    [150, 205, 242, 200, -9],
    [353, 257, 192, 178, 12],
    [137, 418, 206, 203, 7],
    [333, 486, 236, 175, -9],
  ],
]

function slots(count: number): Slot[] {
  if (count <= 5) {
    return count === 5
      ? left
      : smaller[count]!
  }
  const half = Math.ceil(count / 2)
  const first = half === 5
    ? left
    : smaller[half]!
  const last: Slot[] = count - half === 5
    ? right
    : count - half === 4
      ? [
          [166, 143, 251, 202, -10],
          [363, 246, 193, 180, 8],
          [149, 378, 218, 215, 9],
          [324, 495, 260, 161, -8],
        ]
      : smaller[count - half]!
  return [
    ...first,
    ...last.map(([x, y, w, h, a, id]): Slot => [PAGE + x, y, w, h, a, id]),
  ]
}

// Only rasterize the sheet about to be shown. Fill the remaining slots by
// aspect ratio so narrow prints and wide wordmarks both have room to breathe.
export async function makeStickers(signal: AbortSignal, cards: Card[], album = false): Promise<Sticker[]> {
  const art = await Promise.all(cards.map(artwork))
  signal.throwIfAborted()
  const open = album
    ? []
    : slots(cards.length)
  const pool = cards.map((card, i) => ({ card, image: art[i]! }))
  function fit([x, y, w, h, tilt, preferred]: Slot) {
    const exact = pool.findIndex(({ card }) => card.id === preferred)
    const cost = ({ image }: typeof pool[number]) => Math.abs(Math.log((image.width / image.height) / (w / h)))
    const index = exact >= 0
      ? exact
      : pool.indexOf(pool.reduce((a, b) => cost(a) <= cost(b)
          ? a
          : b))
    const { card, image } = pool.splice(index, 1)[0]!
    const width = Math.min(266, w, Math.round(32 + (h - 32) * image.width / image.height))
    const home = { x, y, angle: tilt * Math.PI / 180 }
    const cut = dieCut(image, width - 16)
    return {
      ...card,
      ...home,
      home,
      size: Math.min(w / cut.w, h / cut.h),
      ...cut,
    }
  }
  if (album)
    return cards.map(() => fit([0, 0, 232, 212, 0, pool[0]!.card.id]))
  const reserved = new Set(cards.map(card => card.id))
  const cuts = new Map<Slot, Sticker>()
  for (const slot of open) {
    if (slot[5] && reserved.has(slot[5]))
      cuts.set(slot, fit(slot))
  }
  return open.map(slot => cuts.get(slot) ?? fit(slot))
}

// Expand the actual print silhouette, including the gaps in the lettering. Save a small
// CPU copy for touch picking and locating the first point of contact in any direction.
function dieCut(image: HTMLImageElement | HTMLCanvasElement, width: number) {
  const bleed = 8
  const w = width + 2 * bleed
  const h = Math.round((width - 2 * bleed) * image.height / image.width) + 4 * bleed
  const ink = sprite(w, h, 3)
  const cut = sprite(w, h, 3)
  ink.ctx.drawImage(image, 2 * bleed, 2 * bleed, w - 4 * bleed, h - 4 * bleed)
  const { ctx } = cut
  ctx.drawImage(ink.canvas, 0, 0, w, h)
  for (let i = 0; i < 40; i++) {
    const a = i * Math.PI / 20
    ctx.drawImage(ink.canvas, Math.cos(a) * bleed, Math.sin(a) * bleed, w, h)
  }
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, w, h)

  const small = sprite(w, h, 1).ctx
  small.drawImage(cut.canvas, 0, 0, w, h)
  const pixels = small.getImageData(0, 0, w, h).data
  const perimeter: Point[] = []
  const solid = (i: number) => pixels[i * 4 + 3]! > 100
  for (let i = 0; i < w * h; i++) {
    if (solid(i) && !(solid(i - 1) && solid(i + 1) && solid(i - w) && solid(i + w)))
      perimeter.push({ x: i % w - w / 2, y: Math.floor(i / w) - h / 2 })
  }
  return {
    ink: ink.canvas,
    cut: cut.canvas,
    w,
    h,
    contains(x: number, y: number) {
      return Math.abs(x) < w / 2 && Math.abs(y) < h / 2 && solid(Math.floor(x + w / 2) + Math.floor(y + h / 2) * w)
    },
    rim(q: Point) {
      let nearest = Infinity
      for (const p of perimeter)
        nearest = Math.min(nearest, (q.x - p.x) ** 2 + (q.y - p.y) ** 2)
      return Math.sqrt(nearest)
    },
    edge(n: Point) {
      let far = 0
      for (const p of perimeter)
        far = Math.max(far, p.x * n.x + p.y * n.y)
      return far
    },
  }
}

export function local(point: Point, sticker: Sticker): Point {
  const dx = (point.x - sticker.x) / sticker.size
  const dy = (point.y - sticker.y) / sticker.size
  const c = Math.cos(sticker.angle)
  const s = Math.sin(sticker.angle)
  return { x: dx * c + dy * s, y: dy * c - dx * s }
}
