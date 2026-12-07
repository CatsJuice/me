/**
 * The back of the beach, from straight above: a grassy dune with a sand fence along its foot, a
 * beach house up on it with a raised deck and steps down, a boardwalk over the dune, and lamps.
 * Height shows as shadow: the further something stands above the sand, the further its shadow
 * falls (down and to the right). At night the lamps, the windows and the deck's string of bulbs
 * glow, and light the sand round them.
 */

import type { Ctx, Light, Point, Rand, Rect } from './paint'
import { inRect, shadow, SUN } from './paint'

/** Where the dune's foot runs (keep in step with the surf shader's `toe`). */
export function duneToe(x: number, dune: number): number {
  return dune + 5 * Math.sin(x * 0.011 + 1) + 3 * Math.sin(x * 0.029)
}

export interface Front {
  solids: Rect[]
  lights: Light[]
  paths: Point[][]
  raised: (x: number, y: number) => number
  glow: (ctx: Ctx, t: number) => void
}

const ROOFS = [
  { lit: '#8a9aa6', dark: '#5e6d78', ridge: '#a9b6be' },
  { lit: '#a07e62', dark: '#755a44', ridge: '#c0a080' },
  { lit: '#7f9488', dark: '#566a5f', ridge: '#a3b3a8' },
]

export function drawFront(ctx: Ctx, W: number, dune: number, size: number, rand: Rand, night: boolean, _dpr: number): Front {
  const solids: Rect[] = []
  const lights: Light[] = []
  const paths: Point[][] = []
  const raisedBy: { rect: Rect, height: (x: number, y: number) => number }[] = []
  const glows: ((ctx: Ctx, t: number) => void)[] = []
  const toe = (x: number): number => duneToe(x, dune)

  // Where things go: the house to one side, the boardwalk towards the other.
  const left = rand() < 0.5
  const houseW = Math.min(W * 0.34, size * 4.4)
  const hx = left
    ? Math.max(houseW * 0.65 + 8, W * 0.17)
    : W - Math.max(houseW * 0.65 + 8, W * 0.17)
  const walk = W > 560
  const bw = size * 0.85
  const bx = left
    ? W * (0.58 + rand() * 0.12)
    : W * (0.3 + rand() * 0.12)

  // House and deck.
  const deckH = 16
  const roofH = size * 1.35
  const roof: Rect = {
    x: hx - houseW / 2,
    y: 4,
    w: houseW,
    h: dune + size * 0.25 - 4,
  }
  const deck: Rect = {
    x: hx - houseW * 0.62,
    y: roof.y + 8,
    w: houseW * 1.24,
    h: roof.h - 8 + size * 0.95,
  }
  const stepW = size * 0.75
  const sx = hx + (left
    ? 1
    : -1) * houseW * 0.3
  const steps: Rect = {
    x: sx - stepW / 2,
    y: deck.y + deck.h,
    w: stepW,
    h: size * 0.6,
  }
  solids.push(deck, steps)
  raisedBy.push({
    rect: deck,
    height: () => deckH,
  })
  raisedBy.push({
    rect: steps,
    height: (_x, y) => deckH * (1 - (y - steps.y) / steps.h),
  })
  const door = { x: hx + (left
    ? 1
    : -1) * houseW * 0.18, y: roof.y + roof.h + 4 }
  paths.push([
    door,
    { x: sx, y: deck.y + deck.h - 6 },
    { x: sx, y: steps.y + steps.h + 8 },
  ])

  // Boardwalk over the dune and down its steps.
  const board: Rect = {
    x: bx - bw / 2,
    y: -6,
    w: bw,
    h: toe(bx) - 2 + 6,
  }
  const stairs: Rect = {
    x: bx - bw / 2,
    y: board.y + board.h,
    w: bw,
    h: size * 0.5,
  }
  if (walk) {
    solids.push(board, stairs)
    raisedBy.push({
      rect: board,
      height: () => 9,
    })
    raisedBy.push({
      rect: stairs,
      height: (_x, y) => 9 * (1 - (y - stairs.y) / stairs.h),
    })
    paths.push([
      { x: bx, y: -14 },
      { x: bx, y: stairs.y + stairs.h + 8 },
    ])
  }
  const clear = (x: number, y: number, pad: number): boolean =>
    !inRect(deck, x, y, pad) && !inRect(steps, x, y, pad) && !(walk && (inRect(board, x, y, pad) || inRect(stairs, x, y, pad)))

  // Dune grass, in tufts over the dune's top.
  for (let i = 0, n = Math.round(W / 11); i < n; i++) {
    const x = rand() * W
    const y = 4 + rand() * (toe(x) - 26)
    if (clear(x, y, 8))
      tuft(ctx, x, y, size * (0.22 + rand() * 0.18), rand)
  }

  // The sand fence along the dune's foot, gapped where the house and the boardwalk come down.
  fence(ctx, W, x => toe(x) - 15, x => clear(x, toe(x) - 15, 10), rand)

  // Shadows on the sand first, then what casts them.
  shadow(ctx, 0, 3, 0.3, () => {
    ctx.rect(deck.x + SUN.x * deckH, deck.y + SUN.y * deckH, deck.w, deck.h)
    ctx.rect(roof.x + SUN.x * roofH, roof.y + SUN.y * roofH, roof.w, roof.h)
    ctx.rect(steps.x + SUN.x * deckH * 0.5, steps.y + SUN.y * deckH * 0.5, steps.w, steps.h * 0.8)
    if (walk) {
      ctx.rect(board.x + SUN.x * 9, board.y + SUN.y * 9, board.w, board.h)
      ctx.rect(stairs.x + SUN.x * 4, stairs.y + SUN.y * 4, stairs.w, stairs.h * 0.7)
    }
  })

  if (walk) {
    planks(ctx, board, 'across', rand)
    treads(ctx, stairs, 4)
    // Rope rails on posts along both sides, down the dune.
    for (const side of [-1, 1]) {
      const px = bx + side * (bw / 2 - 2)
      const posts: Point[] = []
      for (let y = 10; y < board.y + board.h; y += 34)
        posts.push({ x: px, y })
      rail(ctx, posts, 10, 'rgba(90, 70, 45, 0.9)', 1.4, true)
    }
  }

  // The deck: boards, then its railing, gapped for the steps and along the house.
  planks(ctx, deck, 'along', rand)
  treads(ctx, steps, 5)
  const railing: Point[][] = [
    [
      { x: deck.x + 3, y: deck.y + 3 },
      { x: deck.x + 3, y: deck.y + deck.h - 3 },
      { x: steps.x, y: deck.y + deck.h - 3 },
    ],
    [
      { x: steps.x + steps.w, y: deck.y + deck.h - 3 },
      { x: deck.x + deck.w - 3, y: deck.y + deck.h - 3 },
      { x: deck.x + deck.w - 3, y: deck.y + 3 },
    ],
  ]
  for (const run of railing)
    rail(ctx, run, 14, '#efe9dd', 2.6, false)

  // A table and two chairs out on the deck, on the open side.
  const tx = hx + (left
    ? -1
    : 1) * houseW * 0.25
  const ty = roof.y + roof.h + size * 0.45
  table(ctx, tx, ty, size * 0.2)
  chair(ctx, tx - size * 0.38, ty + size * 0.06, size * 0.22, 0.4)
  chair(ctx, tx + size * 0.38, ty + size * 0.06, size * 0.22, -0.4)

  // The house's shadow on its own deck (the deck is up, so it falls shorter), then the roof.
  ctx.save()
  ctx.beginPath()
  ctx.rect(deck.x, deck.y, deck.w, deck.h)
  ctx.clip()
  shadow(ctx, roofH - deckH, 2, 0.38, () => ctx.rect(roof.x, roof.y, roof.w, roof.h))
  ctx.restore()
  const skylight = gableRoof(ctx, roof, ROOFS[Math.floor(rand() * ROOFS.length)]!, rand)

  // String lights along the deck's front rail.
  const bulbs: Point[] = []
  {
    const y0 = deck.y + deck.h - 3
    const spans: [number, number][] = [
      [deck.x + 3, steps.x],
      [steps.x + steps.w, deck.x + deck.w - 3],
    ]
    for (const [a, b] of spans) {
      const n = Math.max(2, Math.round((b - a) / 11))
      for (let i = 0; i <= n; i++) {
        const u = i / n
        bulbs.push({ x: a + (b - a) * u, y: y0 + 2 + Math.sin(u * Math.PI) * 4 })
      }
    }
    ctx.strokeStyle = 'rgba(40, 35, 30, 0.6)'
    ctx.lineWidth = 0.6
    ctx.beginPath()
    for (let i = 0; i < bulbs.length; i++) {
      const b = bulbs[i]!
      if (i === 0 || Math.abs(bulbs[i - 1]!.x - b.x) > 14)
        ctx.moveTo(b.x, b.y)
      else
        ctx.lineTo(b.x, b.y)
    }
    ctx.stroke()
    for (const b of bulbs) {
      ctx.fillStyle = night
        ? '#ffe2a8'
        : '#f1ece2'
      ctx.beginPath()
      ctx.arc(b.x, b.y, 1.3, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Lamps: at the foot of the boardwalk, and at the deck's corner by the steps.
  const lamps: Point[] = [
    { x: sx + (left
      ? 1
      : -1) * (stepW / 2 + 8), y: deck.y + deck.h + 6 },
  ]
  if (walk)
    lamps.push({ x: bx - bw / 2 - 9, y: stairs.y + 4 }, { x: bx + bw / 2 + 9, y: stairs.y + 4 })
  for (const l of lamps)
    lamp(ctx, l.x, l.y, size, night)

  // Night: what glows, and the light it throws.
  const windows = [hx - houseW * 0.24, hx + houseW * 0.24].map(x => ({ x, y: roof.y + roof.h }))
  for (const l of lamps) {
    lights.push({
      x: l.x + SUN.x * 4,
      y: l.y + 6,
      r: 42,
      power: 0.85,
    })
  }
  for (const w of windows) {
    lights.push({
      x: w.x,
      y: w.y + 12,
      r: 26,
      power: 0.75,
    })
  }
  lights.push({
    x: sx,
    y: steps.y + steps.h + 6,
    r: 30,
    power: 0.45,
  })
  glows.push((g, t) => {
    // Window light spilling out under the eaves onto the deck.
    for (const w of windows) {
      const spill = g.createLinearGradient(0, w.y, 0, w.y + 30)
      spill.addColorStop(0, 'rgba(255, 190, 110, 0.5)')
      spill.addColorStop(1, 'rgba(255, 170, 90, 0)')
      g.fillStyle = spill
      g.beginPath()
      g.moveTo(w.x - houseW * 0.08, w.y)
      g.lineTo(w.x + houseW * 0.08, w.y)
      g.lineTo(w.x + houseW * 0.14, w.y + 30)
      g.lineTo(w.x - houseW * 0.14, w.y + 30)
      g.fill()
    }
    // The skylight, lit from inside.
    if (skylight) {
      g.fillStyle = 'rgba(255, 200, 120, 0.55)'
      g.fillRect(skylight.x, skylight.y, skylight.w, skylight.h)
    }
    for (const l of lamps)
      halo(g, l.x, l.y, 30, 0.55)
    bulbs.forEach((b, i) => halo(g, b.x, b.y, 7, 0.4 + 0.2 * Math.sin(t * 2.3 + i * 1.7)))
  })

  return {
    solids,
    lights,
    paths,
    raised: (x, y) => {
      for (const r of raisedBy) {
        if (inRect(r.rect, x, y))
          return r.height(x, y)
      }
      return 0
    },
    glow: (g, t) => {
      g.save()
      g.globalCompositeOperation = 'lighter'
      for (const f of glows)
        f(g, t)
      g.restore()
    },
  }
}

function halo(ctx: Ctx, x: number, y: number, r: number, power: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, `rgba(255, 236, 190, ${power})`)
  g.addColorStop(0.15, `rgba(255, 200, 120, ${power * 0.6})`)
  g.addColorStop(1, 'rgba(255, 160, 80, 0)')
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}

/** Marram grass: blades fanning out from a clump, each with a thin shadow. */
function tuft(ctx: Ctx, x: number, y: number, len: number, rand: Rand): void {
  const blades: [number, number, number][] = []
  for (let i = 0, n = 7 + Math.floor(rand() * 7); i < n; i++)
    blades.push([-Math.PI / 2 + (rand() - 0.5) * 2.6, len * (0.5 + rand() * 0.5), (rand() - 0.5) * 0.6])
  ctx.lineCap = 'round'
  ctx.lineWidth = 1.1
  ctx.strokeStyle = 'rgba(70, 50, 20, 0.18)'
  for (const [a, l, bend] of blades) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 4, y + Math.sin(a) * l * 0.5 + 6, x + Math.cos(a + bend) * l + 8, y + Math.sin(a + bend) * l + 11)
    ctx.stroke()
  }
  const greens = [
    '#9aa35a',
    '#8b964c',
    '#b4b06c',
    '#a8a560',
  ]
  for (const [a, l, bend] of blades) {
    ctx.strokeStyle = greens[Math.floor(rand() * greens.length)]!
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5, y + Math.sin(a) * l * 0.5, x + Math.cos(a + bend) * l, y + Math.sin(a + bend) * l)
    ctx.stroke()
  }
}

/** A slatted sand fence on a wire, sagging and gappy, a few posts leaning. */
function fence(ctx: Ctx, W: number, line: (x: number) => number, open: (x: number) => boolean, rand: Rand): void {
  const h = 13
  const runs: Point[][] = []
  let run: Point[] = []
  for (let x = 0; x <= W; x += 3.2) {
    if (open(x) && rand() > 0.015) {
      run.push({ x, y: line(x) + Math.sin(x * 0.09) * 0.8 })
    }
    else if (run.length) {
      runs.push(run)
      run = []
    }
  }
  if (run.length)
    runs.push(run)
  for (const slats of runs) {
    // Shadow: the slats' tops, cast down the slope.
    ctx.save()
    ctx.filter = 'blur(0.8px)'
    ctx.fillStyle = 'rgba(70, 48, 22, 0.22)'
    for (const s of slats)
      ctx.fillRect(s.x + SUN.x * h - 0.8, s.y + SUN.y * h - 0.5, 1.8, 1.4)
    ctx.strokeStyle = 'rgba(70, 48, 22, 0.2)'
    ctx.lineWidth = 1
    ctx.beginPath()
    slats.forEach((s, i) => i
      ? ctx.lineTo(s.x + SUN.x * h * 0.7, s.y + SUN.y * h * 0.7)
      : ctx.moveTo(s.x + SUN.x * h * 0.7, s.y + SUN.y * h * 0.7))
    ctx.stroke()
    ctx.restore()
    for (const [i, s] of slats.entries()) {
      ctx.fillStyle = i % 2
        ? '#8c7458'
        : '#9d8566'
      ctx.fillRect(s.x - 0.9, s.y - 1.6, 1.8, 3.2)
      if (i % 16 === 0) {
        ctx.fillStyle = '#5d4a35'
        ctx.fillRect(s.x - 1.8, s.y - 1.8, 3.6, 3.6)
      }
    }
    ctx.strokeStyle = 'rgba(60, 50, 40, 0.5)'
    ctx.lineWidth = 0.5
    ctx.beginPath()
    slats.forEach((s, i) => i
      ? ctx.lineTo(s.x, s.y)
      : ctx.moveTo(s.x, s.y))
    ctx.stroke()
  }
}

/** Weathered boards filling a rect, running across (east-west) or along (north-south). */
function planks(ctx: Ctx, r: Rect, way: 'across' | 'along', rand: Rand): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(r.x, r.y, r.w, r.h)
  ctx.clip()
  const w = 6.5
  const tones = [
    '#b48a5c',
    '#a88052',
    '#bb946a',
    '#a27a4e',
    '#b08760',
  ]
  const n = Math.ceil((way === 'across'
    ? r.h
    : r.w) / w)
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)]!
    if (way === 'across')
      ctx.fillRect(r.x, r.y + i * w, r.w, w)
    else
      ctx.fillRect(r.x + i * w, r.y, w, r.h)
    // The gap between boards, and a butt joint here and there.
    ctx.fillStyle = 'rgba(50, 30, 15, 0.45)'
    if (way === 'across') {
      ctx.fillRect(r.x, r.y + i * w + w - 0.8, r.w, 0.8)
    }
    else {
      ctx.fillRect(r.x + i * w + w - 0.8, r.y, 0.8, r.h)
      ctx.fillRect(r.x + i * w, r.y + rand() * r.h, w, 0.7)
    }
  }
  // Sun-bleached, a little lighter towards the light.
  const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h)
  g.addColorStop(0, 'rgba(255, 245, 225, 0.12)')
  g.addColorStop(1, 'rgba(0, 0, 0, 0.05)')
  ctx.fillStyle = g
  ctx.fillRect(r.x, r.y, r.w, r.h)
  ctx.restore()
}

/** Steps down to the sand: each tread a board, its front edge a dark lip, lower ones in shadow. */
function treads(ctx: Ctx, r: Rect, n: number): void {
  const h = r.h / n
  for (let i = 0; i < n; i++) {
    const y = r.y + i * h
    ctx.fillStyle = i % 2
      ? '#a98153'
      : '#b38b5d'
    ctx.fillRect(r.x, y, r.w, h)
    ctx.fillStyle = `rgba(30, 18, 8, ${0.12 + i * 0.03})`
    ctx.fillRect(r.x, y, r.w, h)
    ctx.fillStyle = 'rgba(40, 22, 10, 0.55)'
    ctx.fillRect(r.x, y + h - 1.4, r.w, 1.4)
    ctx.fillStyle = 'rgba(255, 240, 210, 0.25)'
    ctx.fillRect(r.x, y, r.w, 0.8)
  }
  // Stringers down each side.
  ctx.fillStyle = '#8f6a43'
  ctx.fillRect(r.x - 1, r.y, 2.2, r.h)
  ctx.fillRect(r.x + r.w - 1.2, r.y, 2.2, r.h)
}

/** A rail along a run of points, posts at each turn and between: its shadow falls `height` px away. */
function rail(ctx: Ctx, run: Point[], height: number, color: string, width: number, rope: boolean): void {
  const posts: Point[] = []
  for (let i = 0; i < run.length; i++) {
    const a = run[i]!
    posts.push(a)
    const b = run[i + 1]
    if (!b)
      break
    const n = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 26)
    for (let k = 1; k < n; k++)
      posts.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })
  }
  const trace = (dx: number, dy: number): void => {
    ctx.beginPath()
    run.forEach((p, i) => i
      ? ctx.lineTo(p.x + dx, p.y + dy)
      : ctx.moveTo(p.x + dx, p.y + dy))
  }
  ctx.save()
  ctx.filter = 'blur(0.7px)'
  ctx.strokeStyle = 'rgba(60, 40, 20, 0.28)'
  ctx.lineWidth = width
  trace(SUN.x * height, SUN.y * height)
  ctx.stroke()
  ctx.restore()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.lineWidth = width
  if (rope)
    ctx.setLineDash([2.5, 1.2])
  trace(0, 0)
  ctx.stroke()
  ctx.setLineDash([])
  for (const p of posts) {
    ctx.fillStyle = rope
      ? '#6e5434'
      : '#e6dfd0'
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)'
    ctx.fillRect(p.x, p.y, 2, 2)
  }
}

/**
 * A gable roof from above, ridge running east-west: the north slope faces the sun, the south one
 * is in shade. Shingle courses, a chimney with its shadow, a skylight. Returns the skylight.
 */
function gableRoof(ctx: Ctx, r: Rect, c: { lit: string, dark: string, ridge: string }, rand: Rand): Rect | null {
  const mid = r.y + r.h * 0.48
  const course = 4.5
  for (const [y0, y1, tone] of [
    [r.y, mid, c.lit],
    [mid, r.y + r.h, c.dark],
  ] as [number, number, string][]) {
    ctx.fillStyle = tone
    ctx.fillRect(r.x, y0, r.w, y1 - y0)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)'
    for (let y = y0 + course, row = 0; y < y1; y += course, row++) {
      ctx.fillRect(r.x, y - 0.6, r.w, 0.6)
      for (let x = r.x + (row % 2) * 4 + rand() * 3; x < r.x + r.w; x += 7 + rand() * 4)
        ctx.fillRect(x, y - course, 0.5, course)
    }
    // Weathering.
    for (let i = 0; i < r.w * (y1 - y0) / 90; i++) {
      ctx.fillStyle = `rgba(${rand() < 0.5
        ? '255, 255, 255'
        : '0, 0, 0'}, 0.05)`
      ctx.fillRect(r.x + rand() * r.w, y0 + rand() * (y1 - y0), 6 + rand() * 6, course)
    }
  }
  // Ridge cap and the eaves' edges.
  ctx.fillStyle = c.ridge
  ctx.fillRect(r.x, mid - 2.5, r.w, 5)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)'
  ctx.fillRect(r.x, mid + 2, r.w, 1)
  ctx.strokeStyle = 'rgba(30, 25, 20, 0.45)'
  ctx.lineWidth = 1.2
  ctx.strokeRect(r.x, r.y, r.w, r.h)
  // Gable ends catch a little more light on the west, less on the east.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
  ctx.fillRect(r.x, r.y, 3, r.h)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.1)'
  ctx.fillRect(r.x + r.w - 3, r.y, 3, r.h)

  // Chimney on the north slope.
  const cw = Math.max(9, r.w * 0.07)
  const cx = r.x + r.w * (0.2 + rand() * 0.15)
  const cy = r.y + r.h * 0.16
  shadow(ctx, 12, 1.2, 0.35, () => ctx.rect(cx, cy, cw, cw))
  ctx.fillStyle = '#a35a44'
  ctx.fillRect(cx, cy, cw, cw)
  ctx.fillStyle = '#3a2f2a'
  ctx.fillRect(cx + 2, cy + 2, cw - 4, cw - 4)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'
  ctx.fillRect(cx, cy, cw, 1.5)

  // A skylight on the south slope.
  if (r.w < 90)
    return null
  const sky: Rect = {
    x: r.x + r.w * 0.62,
    y: mid + (r.y + r.h - mid) * 0.25,
    w: r.w * 0.14,
    h: (r.y + r.h - mid) * 0.45,
  }
  ctx.fillStyle = '#e8e2d6'
  ctx.fillRect(sky.x - 1.5, sky.y - 1.5, sky.w + 3, sky.h + 3)
  const glass = ctx.createLinearGradient(sky.x, sky.y, sky.x + sky.w, sky.y + sky.h)
  glass.addColorStop(0, '#9fc4dd')
  glass.addColorStop(0.5, '#4d6f88')
  glass.addColorStop(1, '#2c4253')
  ctx.fillStyle = glass
  ctx.fillRect(sky.x, sky.y, sky.w, sky.h)
  return sky
}

function table(ctx: Ctx, x: number, y: number, r: number): void {
  shadow(ctx, 10, 1.5, 0.3, () => ctx.arc(x, y, r, 0, Math.PI * 2))
  ctx.fillStyle = '#efe9dd'
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)'
  ctx.beginPath()
  ctx.arc(x + r * 0.15, y + r * 0.15, r * 0.85, 0, Math.PI * 2)
  ctx.fill()
}

/** An Adirondack chair from above: fanned back slats, a seat, wide arms. */
function chair(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const body = (): void => {
    ctx.rect(-s * 0.55, -s * 0.2, s * 1.1, s * 1.1)
  }
  shadow(ctx, 8, 1.5, 0.3, body)
  ctx.fillStyle = '#e8e2d6'
  ctx.beginPath()
  ctx.moveTo(-s * 0.45, -s * 0.2)
  ctx.lineTo(-s * 0.55, -s * 0.85)
  ctx.quadraticCurveTo(0, -s * 1.15, s * 0.55, -s * 0.85)
  ctx.lineTo(s * 0.45, -s * 0.2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)'
  ctx.lineWidth = 0.6
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath()
    ctx.moveTo(i * s * 0.18, -s * 0.2)
    ctx.lineTo(i * s * 0.22, -s * 0.95)
    ctx.stroke()
  }
  ctx.fillStyle = '#d8d1c3'
  ctx.fillRect(-s * 0.45, -s * 0.2, s * 0.9, s * 0.8)
  ctx.fillStyle = '#f2ede3'
  ctx.fillRect(-s * 0.7, -s * 0.25, s * 0.25, s * 0.8)
  ctx.fillRect(s * 0.45, -s * 0.25, s * 0.25, s * 0.8)
  ctx.restore()
}

/** A lamp post from above: its base, the long shadow of the post, the lamp's head. */
function lamp(ctx: Ctx, x: number, y: number, size: number, night: boolean): void {
  const h = size * 1.3
  ctx.save()
  // Lit at night, it casts no shadow of its own.
  ctx.globalAlpha = night
    ? 0
    : 1
  ctx.filter = 'blur(0.8px)'
  ctx.strokeStyle = 'rgba(60, 40, 20, 0.35)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + SUN.x * h, y + SUN.y * h)
  ctx.stroke()
  ctx.fillStyle = 'rgba(60, 40, 20, 0.35)'
  ctx.beginPath()
  ctx.arc(x + SUN.x * h, y + SUN.y * h, 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  ctx.fillStyle = '#2f3338'
  ctx.beginPath()
  ctx.arc(x, y, 4.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#8b9096'
  ctx.beginPath()
  ctx.arc(x - 1.2, y - 1.2, 1.6, 0, Math.PI * 2)
  ctx.fill()
}
