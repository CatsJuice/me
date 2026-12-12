/**
 * Things on the beach, drawn from straight above onto a 2D canvas: umbrellas, towels, loungers,
 * toys, shells, footprints, and the crabs the waves wash up. The sun is up and to the left, as
 * in the surf shader, so every shadow falls down and to the right.
 */

import type { Circle, Ctx, Light, Point, Rand, Rect } from './paint'
import { drawFront, duneToe } from './beachfront'
import { shadow, sprite, SUN } from './paint'

export { random } from './paint'

const UMBRELLAS: [string, string][] = [
  ['#e8543f', '#f6efe4'],
  ['#2f7fc1', '#f4f1ea'],
  ['#f2b632', '#e8543f'],
  ['#3aa58a', '#f3efe6'],
  ['#e86f9a', '#fbe3a6'],
]
const TOWELS: string[][] = [
  ['#f2d24b', '#ef7b45', '#f2d24b'],
  ['#5fb3d9', '#ffffff', '#5fb3d9'],
  ['#e85d75', '#f7c6cf', '#e85d75'],
  ['#4b9b6e', '#f1e5c8', '#4b9b6e'],
]

export interface BeachArea {
  width: number
  height: number
  /** Where the dune comes down to the beach, on average, px. */
  dune: number
  /** Open sand from `top` to `bottom`, px. */
  top: number
  bottom: number
  /** Where the high-water mark runs, for shells. */
  wrack: (x: number) => number
  /** Where the water's edge rests, for footprints to walk to. */
  shore: (x: number) => number
}

/** A beach umbrella, drawn live so it can be shaken: its canopy and that canopy's shadow, pre-drawn. */
export interface Umbrella {
  x: number
  y: number
  r: number
  canopy: HTMLCanvasElement
  shade: HTMLCanvasElement
  /** Time since it was last knocked, s, how hard, and which way (rad). */
  t: number
  amp: number
  dir: number
}

/** The beach ball: on the sand at (x, y), `z` px up; velocities in px/s; `turn` its roll (rad). */
export interface Ball {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  r: number
  turn: number
}

export interface Beach {
  /** The fire pit (lit only at night): its flames are drawn live. */
  fire: { x: number, y: number, r: number } | null
  umbrellas: Umbrella[]
  ball: Ball | null
  /** Lights at night (the fire's is added live). */
  lights: Light[]
  /** What people and the ball can't go through. */
  solids: Rect[]
  /** What people walk round. */
  avoid: Circle[]
  /** Ways down onto the beach: each from where someone comes out to where they reach the sand. */
  paths: Point[][]
  /** How high a point stands over the sand (decks, the boardwalk), px. */
  raised: (x: number, y: number) => number
  /** The night's lamps and lit windows, drawn live over everything. */
  glow: (ctx: Ctx, t: number) => void
  /** Open sand to put something down on (gulls), or null when there is none. */
  spot: (r: number) => { x: number, y: number } | null
}

/**
 * Lays out the whole beach and draws what never moves onto `ctx`; footprints go on `prints`. The
 * things that move (umbrellas, the ball) come back to be drawn live.
 */
export function drawBeach(ctx: Ctx, prints: Ctx | null, area: BeachArea, rand: Rand, night: boolean, dpr: number): Beach {
  const taken: Circle[] = []
  const free = (x: number, y: number, r: number): boolean => taken.every(c => Math.hypot(c.x - x, c.y - y) > c.r + r)
  const span = area.bottom - area.top
  // A narrow, tall screen can fit large umbrellas vertically but leaves no room beside the deck.
  const size = Math.max(22, Math.min(54, span * 0.38, area.width * 0.09))
  function spot(r: number, tries = 40, top = area.top, bottom = area.bottom): { x: number, y: number } | null {
    for (let i = 0; i < tries; i++) {
      const x = r + rand() * (area.width - r * 2)
      const y = top + r * 0.6 + rand() * Math.max(1, bottom - top - r * 1.2)
      if (y + r < area.wrack(x) + 8 && free(x, y, r))
        return { x, y }
    }
    return null
  }

  // The dune, the house on it and the boardwalk down from it: they claim their sand first.
  const front = drawFront(ctx, area.width, area.dune, size, rand, night, dpr)
  for (const s of front.solids) {
    const step = Math.max(14, Math.min(s.w, s.h) * 0.5)
    for (let y = s.y + step / 2; y < s.y + s.h + step / 2; y += step) {
      for (let x = s.x + step / 2; x < s.x + s.w + step / 2; x += step) {
        taken.push({
          x: Math.min(x, s.x + s.w),
          y: Math.min(y, s.y + s.h),
          r: step * 0.75,
        })
      }
    }
  }
  // Room at the foot of each way down, so nobody steps out onto a towel.
  for (const path of front.paths) {
    const end = path[path.length - 1]!
    taken.push({ x: end.x, y: end.y + size * 0.3, r: size * 0.7 })
  }
  const solid = taken.length

  // A fire pit somewhere in the middle, given room. Laid out by day too (cold, and not drawn), so
  // the beach looks the same, only darker, when night falls.
  let fire: Beach['fire'] = null
  {
    const at = spot(size * 1.1, 60, area.top + span * 0.25, area.bottom)
    if (at) {
      fire = { ...at, r: size * 0.32 }
      taken.push({ ...at, r: size * 1.2 })
    }
  }

  // Old footprints, pressed into the sand under everything else; the waves and time wear them away.
  // (Drawn again for a change of theme, they go nowhere: the first ones are still there.)
  const pressed = prints ?? sprite(1, 1, 1).ctx
  for (let i = 0, n = 1 + Math.round(area.width / 900); i < n; i++)
    footprints(pressed, area, rand, size)

  // Umbrellas, each with a towel or a lounger in its shade.
  const umbrellas: Umbrella[] = []
  const count = Math.max(2, Math.round(area.width / 380))
  const palette = Math.floor(rand() * UMBRELLAS.length)
  for (let i = 0; i < count; i++) {
    // Match the local tide line instead of lining every parasol up on the shallowest strip.
    const r = Math.max(22, size * (0.79 + 0.21 * rand()))
    const at = spot(r * 1.35, 60, area.top, area.bottom + size * 0.65)
    if (!at)
      continue
    taken.push({ ...at, r: r * 1.3 })
    const towelAngle = (rand() - 0.5) * 0.8
    const sideways = rand() < 0.5
      ? -1
      : 1
    const tx = at.x + sideways * r * 0.66
    const ty = at.y + r * 0.52
    if (rand() < 0.6) {
      towel(ctx, tx, ty, r * 0.67, r * 1.31, towelAngle + Math.PI / 2 * (rand() < 0.5
        ? 1
        : 0), TOWELS[Math.floor(rand() * TOWELS.length)]!, rand)
    }
    else {
      lounger(ctx, tx, ty, r * 0.56, r * 1.34, towelAngle, rand)
    }
    const colors = UMBRELLAS[(i + palette) % UMBRELLAS.length]!
    umbrellas.push(umbrella(ctx, at.x, at.y, r, colors, rand() * Math.PI, dpr))
  }

  // A towel or two out in the sun.
  for (let i = 0, n = Math.round(area.width / 700); i < n; i++) {
    const at = spot(size * 0.8)
    if (!at)
      continue
    taken.push({ ...at, r: size * 0.75 })
    towel(ctx, at.x, at.y, size * 0.6, size * 1.2, (rand() - 0.5) * 0.9, TOWELS[Math.floor(rand() * TOWELS.length)]!, rand)
  }

  // The ball, out in the open.
  let ball: Ball | null = null
  const ballAt = spot(size * 0.5, 60)
  if (ballAt) {
    ball = {
      ...ballAt,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      r: Math.max(8, size * 0.2),
      turn: rand() * Math.PI * 2,
    }
  }

  // Toys and things.
  const things: [number, (x: number, y: number) => void][] = [
    [
      size * 0.75,
      (x, y) => surfboard(ctx, x, y, size * 1.6, rand() * Math.PI),
    ],
    [
      size * 0.25,
      (x, y) => bucket(ctx, x, y, size * 0.14, rand() * Math.PI * 2),
    ],
    [
      size * 0.25,
      (x, y) => flipflops(ctx, x, y, size * 0.17, rand() * Math.PI * 2),
    ],
    [
      size * 0.25,
      (x, y) => sunscreen(ctx, x, y, size * 0.2, rand() * Math.PI * 2),
    ],
    [
      size * 0.4,
      (x, y) => cooler(ctx, x, y, size * 0.34, (rand() - 0.5) * 1.2),
    ],
    [
      size * 0.35,
      (x, y) => bag(ctx, x, y, size * 0.3, rand() * Math.PI * 2, rand),
    ],
    [
      size * 0.35,
      (x, y) => hat(ctx, x, y, size * 0.28),
    ],
    [
      size * 0.2,
      (x, y) => sunglasses(ctx, x, y, size * 0.16, rand() * Math.PI * 2),
    ],
    [
      size * 0.25,
      (x, y) => book(ctx, x, y, size * 0.22, rand() * Math.PI * 2, rand),
    ],
    [
      size * 0.2,
      (x, y) => bottle(ctx, x, y, size * 0.2, rand() * Math.PI * 2),
    ],
  ]
  // On a wide screen, a second round of the small things.
  if (area.width > 1100)
    things.push(...things.slice(1, 3))
  for (const [r, draw] of things) {
    const at = spot(r)
    if (!at)
      continue
    taken.push({ ...at, r })
    draw(at.x, at.y)
  }

  // Shells and a starfish along the wrack line.
  for (let i = 0, n = Math.round(area.width / 70); i < n; i++) {
    const x = rand() * area.width
    const y = area.wrack(x) + (rand() - 0.5) * 22
    if (rand() < 0.12)
      starfish(ctx, x, y, size * 0.13, rand() * Math.PI * 2)
    else
      shell(ctx, x, y, size * (0.05 + rand() * 0.05), rand() * Math.PI * 2, rand)
  }

  if (fire && night)
    firePit(ctx, fire.x, fire.y, fire.r, rand)

  // People walk round what's on the sand (not the structures: those are solid), a little inside it.
  const avoid = taken.slice(solid).map(c => ({ ...c, r: c.r * 0.75 }))
  for (const u of umbrellas)
    avoid.push({ x: u.x, y: u.y, r: 6 })

  return {
    fire,
    umbrellas,
    ball,
    lights: front.lights,
    solids: front.solids,
    avoid,
    paths: front.paths,
    raised: front.raised,
    glow: front.glow,
    spot: (r) => {
      const at = spot(r, 30)
      if (at)
        taken.push({ ...at, r })
      return at
    },
  }
}

export { duneToe }

// Height of the canopy hem above the ground, in radii. Its crown sits higher on the pole.
const HEM = 0.97
const PAD = 0.28

/** Bake the cloth and its exact projected outline once. Both rock when the pole is knocked. */
function umbrella(ctx: Ctx, x: number, y: number, r: number, colors: [string, string], spin: number, dpr: number): Umbrella {
  // Diffuse occlusion beneath the shade, and a narrower line from the pole to the crown.
  const pole = r * (HEM + 0.39)
  const soft = ctx.createRadialGradient(x, y, 0, x, y, r * 1.42)
  soft.addColorStop(0, 'rgba(64, 38, 22, .24)')
  soft.addColorStop(1, 'rgba(64, 38, 22, 0)')
  ctx.save()
  ctx.fillStyle = soft
  ctx.fillRect(x - r * 1.5, y - r * 1.5, 3 * r, 3 * r)
  ctx.strokeStyle = 'rgba(48, 39, 33, .3)'
  ctx.lineWidth = Math.max(1, r * 0.04)
  ctx.filter = `blur(${dpr}px)`
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + SUN.x * pole, y + SUN.y * pole)
  ctx.stroke()
  ctx.restore()

  const canopy = sprite(r * 2 + 4, r * 2 + 4, dpr)
  drawCanopy(canopy.ctx, r, colors, spin)
  const h = r * (1 + PAD)
  const shade = sprite(h * 2, h * 2, dpr)
  const g = shade.ctx
  // Light through the dyed panels tints the sand. The cream panels let a little more through.
  g.filter = `blur(${(r * dpr * 0.07).toFixed(1)}px)`
  g.drawImage(canopy.canvas, h - r - 2, h - r - 2, r * 2 + 4, r * 2 + 4)
  g.filter = 'none'
  g.globalCompositeOperation = 'source-atop'
  const penumbra = g.createRadialGradient(h, h, 0, h, h, r)
  penumbra.addColorStop(0, 'rgba(33, 26, 34, .91)')
  penumbra.addColorStop(1, 'rgba(62, 53, 53, .74)')
  g.fillStyle = penumbra
  g.fillRect(0, 0, 2 * h, 2 * h)
  return {
    x,
    y,
    r,
    canopy: canopy.canvas,
    shade: shade.canvas,
    t: 10,
    amp: 0,
    dir: 0,
  }
}

/** Knocks an umbrella: it rocks on its pole and settles. `power` 0 → 1. */
export function shakeUmbrella(u: Umbrella, power: number, dir = Math.random() * Math.PI * 2): void {
  u.amp = Math.min(1.4, (u.t < 1.5
    ? u.amp * Math.exp(-3 * u.t)
    : 0) + power)
  u.t = 0
  u.dir = dir
}

/** Draws an umbrella as it stands this moment: rocking if it was knocked, its shadow rocking too. */
export function drawUmbrella(ctx: Ctx, u: Umbrella, dt: number): void {
  u.t += dt
  const k = u.amp * Math.exp(-3.2 * u.t)
  const wob = Math.sin(u.t * 15) * k
  // The canopy tips off its pole: it slides that way, turns a little, and dips (a touch smaller).
  const ox = Math.cos(u.dir) * wob * u.r * 0.12
  const oy = Math.sin(u.dir) * wob * u.r * 0.12
  const h = u.r * HEM
  const extent = u.r * (1 + PAD)
  const scale = 1 - wob * wob * 0.05
  ctx.save()
  ctx.translate(u.x + SUN.x * h + ox, u.y + SUN.y * h + oy)
  ctx.rotate(wob * 0.16)
  ctx.scale(scale, scale)
  ctx.globalAlpha = 0.39
  ctx.drawImage(u.shade, -extent, -extent, extent * 2, extent * 2)
  ctx.restore()
  ctx.save()
  ctx.translate(u.x + ox, u.y + oy)
  ctx.rotate(wob * 0.16)
  ctx.scale(scale, scale)
  ctx.drawImage(u.canopy, -u.r - 2, -u.r - 2, u.r * 2 + 4, u.r * 2 + 4)
  ctx.restore()
}

/** The cloth droops between taut ribs. Each panel has a lit shoulder and a shadowed fold. */
function drawCanopy(ctx: Ctx, r: number, [a, b]: [string, string], spin: number): void {
  const ribs = r > 48
    ? 10
    : 8
  const half = Math.PI / ribs
  const dx = r * Math.cos(half)
  const dy = r * Math.sin(half)
  ctx.translate(r + 2, r + 2)
  // A scalloped edge where the fabric sags between each pair of rib tips.
  const rim = (): void => {
    ctx.moveTo(dx, -dy)
    ctx.bezierCurveTo(dx - r * 0.065, -dy * 0.7, dx - r * 0.065, dy * 0.7, dx, dy)
  }
  const falloff = ctx.createRadialGradient(-r * 0.19, -r * 0.25, 0, 0, 0, r)
  falloff.addColorStop(0, 'rgba(255, 246, 215, .19)')
  falloff.addColorStop(0.49, 'rgba(255, 245, 232, 0)')
  falloff.addColorStop(0.84, 'rgba(66, 33, 25, .08)')
  falloff.addColorStop(1, 'rgba(35, 25, 38, .32)')
  for (let i = 0; i < ribs; i++) {
    const mid = spin + (i * 2 + 1) * half
    const lit = -Math.cos(mid) * SUN.x - Math.sin(mid) * SUN.y
    const cross = Math.sin(mid) * SUN.x - Math.cos(mid) * SUN.y
    ctx.save()
    ctx.rotate(mid)
    ctx.beginPath()
    rim()
    ctx.lineTo(0, 0)
    ctx.closePath()
    ctx.fillStyle = i % 2
      ? b
      : a
    ctx.fill()
    // Radial folds converge at the crown. Reverse the light across the fold on the far side.
    const fold = ctx.createConicGradient(-half, 0, 0)
    const light = (u: number, v: number): void => {
      const shade = lit * 0.21 - 0.085 + v
      fold.addColorStop(u / ribs, shade > 0
        ? `rgba(255, 249, 218, ${shade})`
        : `rgba(48, 26, 34, ${-shade})`)
    }
    light(0, 0.12)
    light(0.07, cross * 0.21 - 0.06)
    light(0.31, cross * 0.06)
    light(0.52, 0.04)
    light(0.88, -cross * 0.13)
    light(0.97, -cross * 0.21 - 0.14)
    light(1, 0.13)
    ctx.fillStyle = fold
    ctx.fill()
    ctx.fillStyle = falloff
    ctx.fill()
    // Short tension creases, tapering as they approach the crown.
    for (const side of [-1, 1]) {
      const into = 0.6 + 0.14 * Math.sin(7 * mid + side)
      ctx.beginPath()
      ctx.moveTo(dx * 0.98, side * dy * 0.95)
      ctx.quadraticCurveTo(dx * 0.84, side * dy * 0.61, dx * into, side * dy * into * 0.65)
      ctx.lineTo(dx * 0.85, side * dy * 0.68)
      ctx.closePath()
      ctx.fillStyle = side * cross > 0
        ? 'rgba(83, 29, 20, .11)'
        : 'rgba(255, 241, 206, .2)'
      ctx.fill()
    }
    // A rolled hem and its stitching, inside the silhouette. A raised rib catches the sun.
    ctx.beginPath()
    rim()
    ctx.strokeStyle = 'rgba(56, 32, 30, .29)'
    ctx.lineWidth = r * 0.033
    ctx.stroke()
    ctx.scale(0.98, 0.98)
    ctx.beginPath()
    rim()
    ctx.strokeStyle = 'rgba(255, 240, 205, .67)'
    ctx.lineWidth = r * 0.028
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(dx, -dy)
    ctx.strokeStyle = 'rgba(255, 247, 226, .39)'
    ctx.lineWidth = r * 0.017
    ctx.stroke()
    ctx.scale(0.96, 0.96)
    ctx.beginPath()
    rim()
    ctx.setLineDash([r * 0.028, r * 0.016])
    ctx.strokeStyle = 'rgba(255, 242, 218, .75)'
    ctx.lineWidth = r * 0.011
    ctx.stroke()
    ctx.restore()
  }
  // The raised cap shades the seams and casts a short shadow onto the fabric.
  ctx.fillStyle = 'rgba(42, 21, 20, .38)'
  ctx.beginPath()
  ctx.ellipse(r * 0.042, r * 0.06, r * 0.105, r * 0.068, 0.96, 0, Math.PI * 2)
  ctx.fill()
  const cap = ctx.createRadialGradient(-r * 0.028, -r * 0.034, 0, 0, 0, r * 0.08)
  cap.addColorStop(0, '#fffef1')
  cap.addColorStop(0.62, '#f6e9cf')
  cap.addColorStop(1, '#938279')
  ctx.fillStyle = cap
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2)
  ctx.fill()
}

function towel(ctx: Ctx, x: number, y: number, w: number, h: number, angle: number, colors: string[], rand: Rand): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  shadow(ctx, 2, 2, 0.18, () => ctx.rect(-w / 2, -h / 2, w, h))
  ctx.beginPath()
  ctx.roundRect(-w / 2, -h / 2, w, h, 2)
  ctx.clip()
  const bands = colors.length * 3
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = colors[i % colors.length]!
    ctx.fillRect(-w / 2, -h / 2 + (i / bands) * h, w, h / bands + 0.5)
  }
  // Folds and rumples.
  for (let i = 0; i < 4; i++) {
    const fy = -h / 2 + rand() * h
    const g = ctx.createLinearGradient(0, fy - 6, Math.sin(i * 8 + angle) * 3.5, fy + 6)
    g.addColorStop(0, 'rgba(0, 0, 0, 0)')
    g.addColorStop(0.5, `rgba(0, 0, 0, ${0.06 + rand() * 0.06})`)
    g.addColorStop(0.55, 'rgba(255, 255, 255, 0.1)')
    g.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = g
    ctx.fillRect(-w / 2, fy - 12, w, 24)
  }
  // Woven selvage at the edges, a few raised threads along the length.
  ctx.fillStyle = 'rgba(255, 252, 222, 0.13)'
  for (let fx = -w / 2; fx < w / 2; fx += 1.7)
    ctx.fillRect(fx, -h / 2, 0.52, h)
  ctx.strokeStyle = 'rgba(58, 27, 12, .15)'
  ctx.lineWidth = 0.75
  ctx.strokeRect(-w / 2 + 1.5, -h / 2 + 1.5, w - 3, h - 3)
  ctx.restore()
  // Fringe at the ends.
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)'
  ctx.lineWidth = 0.8
  for (const end of [-1, 1]) {
    for (let fx = -w / 2 + 2; fx < w / 2; fx += 3) {
      ctx.beginPath()
      ctx.moveTo(fx, end * h / 2)
      ctx.lineTo(fx + (rand() - 0.5), end * (h / 2 + 3 + rand() * 2))
      ctx.stroke()
    }
  }
  ctx.restore()
}

function lounger(ctx: Ctx, x: number, y: number, w: number, h: number, angle: number, rand: Rand): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  shadow(ctx, 12, 3, 0.25, () => ctx.rect(-w / 2, -h / 2, w, h))
  ctx.fillStyle = '#f4f1ea'
  ctx.beginPath()
  ctx.roundRect(-w / 2, -h / 2, w, h, 3)
  ctx.fill()
  // Slats, the head end tilted up (lighter, as it faces the sun).
  const slats = 12
  for (let i = 0; i < slats; i++) {
    const sy = -h / 2 + 2 + (i / slats) * (h - 4)
    ctx.fillStyle = i < 4
      ? '#ffffff'
      : '#e5dfd2'
    ctx.fillRect(-w / 2 + 2, sy, w - 4, (h - 4) / slats - 1.2)
  }
  // A cushion.
  ctx.fillStyle = rand() < 0.5
    ? '#2f7fc1'
    : '#e8543f'
  ctx.beginPath()
  ctx.roundRect(-w / 2 + 3, -h / 2 + 3, w - 6, h * 0.82, 3)
  ctx.globalAlpha = 0.85
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(-w / 2 + 3, -h / 2 + h * 0.3)
  ctx.lineTo(w / 2 - 3, -h / 2 + h * 0.3)
  ctx.stroke()
  ctx.restore()
}

function surfboard(ctx: Ctx, x: number, y: number, len: number, angle: number): void {
  const w = len * 0.26
  const outline = (): void => {
    ctx.moveTo(0, -len / 2)
    ctx.bezierCurveTo(w * 0.62, -len * 0.3, w * 0.55, len * 0.32, w * 0.2, len / 2)
    ctx.lineTo(-w * 0.2, len / 2)
    ctx.bezierCurveTo(-w * 0.55, len * 0.32, -w * 0.62, -len * 0.3, 0, -len / 2)
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  shadow(ctx, 5, 2.5, 0.28, outline)
  ctx.beginPath()
  outline()
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0)
  g.addColorStop(0, '#fbfaf6')
  g.addColorStop(0.5, '#f2efe6')
  g.addColorStop(1, '#d9d4c7')
  ctx.fillStyle = g
  ctx.fill()
  ctx.clip()
  ctx.fillStyle = '#2f9fc1'
  ctx.fillRect(-w, -len * 0.08, w * 2, len * 0.05)
  ctx.fillStyle = '#e8543f'
  ctx.fillRect(-w, -len * 0.02, w * 2, len * 0.02)
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(0, -len / 2)
  ctx.lineTo(0, len / 2)
  ctx.stroke()
  ctx.restore()
}

function bucket(ctx: Ctx, x: number, y: number, r: number, angle: number): void {
  // The bucket's base touches the sand. The sides connect it to the rim's cast shadow.
  const height = r * 1.55
  const sx = x + height * SUN.x
  const sy = y + height * SUN.y
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineWidth = r * 1.9
  ctx.strokeStyle = 'rgba(49, 34, 29, .29)'
  ctx.filter = `blur(${(r * 0.23).toFixed(1)}px)`
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(sx, sy)
  ctx.stroke()
  ctx.restore()
  ctx.fillStyle = '#e8543f'
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#b8381f'
  ctx.beginPath()
  ctx.arc(x, y, r * 0.78, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#cdb184'
  ctx.beginPath()
  ctx.arc(x + r * 0.08, y + r * 0.1, r * 0.62, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#f2c232'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(x, y, r * 1.05, angle, angle + Math.PI)
  ctx.stroke()
  // A spade beside it.
  ctx.save()
  ctx.translate(x + r * 2.2, y + r * 0.4)
  ctx.rotate(angle + 0.6)
  shadow(ctx, 3, 1, 0.25, () => ctx.rect(-r * 0.12, -r * 1.6, r * 0.24, r * 2.4))
  ctx.fillStyle = '#2f7fc1'
  ctx.fillRect(-r * 0.1, -r * 1.6, r * 0.2, r * 1.6)
  ctx.beginPath()
  ctx.roundRect(-r * 0.45, 0, r * 0.9, r * 0.9, [0, 0, r * 0.4, r * 0.4])
  ctx.fill()
  ctx.restore()
}

function flipflops(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(side * s * 0.75, side * s * 0.3)
    ctx.rotate(side * 0.15)
    const sole = (): void => {
      ctx.ellipse(0, -s * 0.45, s * 0.48, s * 0.7, 0, Math.PI, 0)
      ctx.ellipse(0, s * 0.55, s * 0.42, s * 0.65, 0, 0, Math.PI)
    }
    shadow(ctx, 2, 1, 0.25, sole)
    ctx.fillStyle = '#f2c232'
    ctx.beginPath()
    sole()
    ctx.fill()
    ctx.strokeStyle = '#2f7fc1'
    ctx.lineWidth = s * 0.16
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(-s * 0.42, s * 0.05)
    ctx.lineTo(0, -s * 0.6)
    ctx.lineTo(s * 0.42, s * 0.05)
    ctx.stroke()
    ctx.restore()
  }
  ctx.restore()
}

function sunscreen(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  shadow(ctx, s * 0.6, 1.5, 0.28, () => ctx.roundRect(-s * 0.35, -s, s * 0.7, s * 2, s * 0.3))
  const g = ctx.createLinearGradient(-s * 0.35, 0, s * 0.35, 0)
  g.addColorStop(0, '#fffdf5')
  g.addColorStop(1, '#e6dfcc')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.roundRect(-s * 0.35, -s, s * 0.7, s * 2, s * 0.3)
  ctx.fill()
  ctx.fillStyle = '#f08a24'
  ctx.fillRect(-s * 0.35, -s * 0.2, s * 0.7, s * 0.5)
  ctx.fillStyle = '#2f7fc1'
  ctx.fillRect(-s * 0.2, -s * 1.25, s * 0.4, s * 0.3)
  ctx.restore()
}

function shell(ctx: Ctx, x: number, y: number, r: number, angle: number, rand: Rand): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const fan = (): void => {
    ctx.moveTo(0, r * 0.7)
    ctx.arc(0, 0, r, Math.PI * 1.1, Math.PI * 1.9)
    ctx.closePath()
  }
  shadow(ctx, r * 0.5, 0.8, 0.25, fan)
  const tones = [
    '#f4e6d4',
    '#ead2c2',
    '#f1d9b8',
    '#e9e2d6',
  ]
  ctx.fillStyle = tones[Math.floor(rand() * tones.length)]!
  ctx.beginPath()
  fan()
  ctx.fill()
  ctx.strokeStyle = 'rgba(140, 100, 70, 0.4)'
  ctx.lineWidth = 0.6
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (1.15 + i * 0.15)
    ctx.beginPath()
    ctx.moveTo(0, r * 0.6)
    ctx.lineTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95)
    ctx.stroke()
  }
  ctx.restore()
}

function starfish(ctx: Ctx, x: number, y: number, r: number, angle: number): void {
  const star = (): void => {
    for (let i = 0; i < 10; i++) {
      const a = angle + (i / 10) * Math.PI * 2
      const rr = i % 2
        ? r * 0.42
        : r
      const px = x + Math.cos(a) * rr
      const py = y + Math.sin(a) * rr
      i
        ? ctx.lineTo(px, py)
        : ctx.moveTo(px, py)
    }
    ctx.closePath()
  }
  shadow(ctx, r * 0.3, 1, 0.3, star)
  ctx.lineJoin = 'round'
  ctx.lineWidth = r * 0.25
  ctx.strokeStyle = '#e0743a'
  ctx.fillStyle = '#e0743a'
  ctx.beginPath()
  star()
  ctx.fill()
  ctx.stroke()
  const g = ctx.createRadialGradient(x - r * 0.2, y - r * 0.2, 0, x, y, r)
  g.addColorStop(0, 'rgba(255, 220, 160, 0.5)')
  g.addColorStop(1, 'rgba(120, 40, 10, 0.2)')
  ctx.fillStyle = g
  ctx.beginPath()
  star()
  ctx.fill()
}

/** A wandering line of prints down to the water: each one pressed in, dark on the side away from the sun. */
function footprints(ctx: Ctx, area: BeachArea, rand: Rand, size: number): void {
  let x = area.width * (0.1 + rand() * 0.8)
  let y = area.top - 10
  let heading = Math.PI / 2 + (rand() - 0.5) * 0.6
  const stride = size * 0.3
  const foot = size * 0.12
  let left = true
  while (y < area.shore(x) - 6) {
    heading += (rand() - 0.5) * 0.25
    heading = Math.min(Math.PI * 0.8, Math.max(Math.PI * 0.2, heading))
    x += Math.cos(heading) * stride
    y += Math.sin(heading) * stride
    const side = left
      ? -1
      : 1
    left = !left
    const px = x + Math.cos(heading + Math.PI / 2) * side * foot * 0.7
    const py = y + Math.sin(heading + Math.PI / 2) * side * foot * 0.7
    // Fainter up in the dry sand, crisper on the firm wet sand.
    const crisp = Math.min(1, Math.max(0.35, (y - area.top) / Math.max(1, area.shore(x) - area.top)))
    print(ctx, px, py, foot, heading + Math.PI / 2, crisp)
  }
}

export function print(ctx: Ctx, x: number, y: number, s: number, angle: number, crisp: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  // Sun-facing rim of the impression. Its orientation stays fixed as the walker turns.
  const relief = Math.min(1.4, s * 0.24)
  const ox = relief * (SUN.x * Math.cos(angle) + SUN.y * Math.sin(angle))
  const oy = relief * (SUN.y * Math.cos(angle) - SUN.x * Math.sin(angle))
  const shape = (): void => {
    ctx.beginPath()
    ctx.ellipse(0, -s * 0.26, s * 0.4, s * 0.52, 0, 0, Math.PI * 2)
    ctx.moveTo(s * 0.32, s * 0.55)
    ctx.ellipse(0, s * 0.55, s * 0.32, s * 0.4, 0, 0, Math.PI * 2)
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(s * i * 0.23, -s * 0.91)
      ctx.arc(s * i * 0.23, -s * 0.91, s * 0.105, 0, Math.PI * 2)
    }
  }
  ctx.filter = 'blur(0.52px)'
  ctx.translate(ox, oy)
  ctx.fillStyle = `rgba(255, 245, 225, ${0.24 * crisp})`
  shape()
  ctx.fill()
  ctx.translate(-ox, -oy)
  ctx.fillStyle = `rgba(93, 65, 38, ${0.27 * crisp})`
  shape()
  ctx.fill()
  ctx.restore()
}

/** A crab, from above, at the origin; claws towards -y. `step` (rad) runs its legs. */
export function drawCrab(ctx: Ctx, size: number, step: number, wet: number): void {
  const s = size
  // Shadow.
  ctx.save()
  ctx.translate(2, 3)
  ctx.filter = 'blur(1.5px)'
  ctx.fillStyle = 'rgba(50, 30, 10, 0.35)'
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.55, s * 0.4, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const shell = '#c8471f'
  const dark = '#8f2d12'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  // Legs: four a side, the two sides out of step.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const swing = Math.sin(step + i * 1.6 + (side > 0
        ? Math.PI
        : 0)) * 0.28
      const base = -0.15 + i * 0.32 + swing
      const hx = side * s * 0.4
      const hy = -s * 0.12 + i * s * 0.13
      const kx = hx + side * Math.cos(base) * s * 0.38
      const ky = hy + Math.sin(base) * s * 0.38
      const fx = kx + side * Math.cos(base + 0.9) * s * 0.3
      const fy = ky + Math.sin(base + 0.9) * s * 0.3
      ctx.strokeStyle = dark
      ctx.lineWidth = s * 0.075
      ctx.beginPath()
      ctx.moveTo(hx, hy)
      ctx.lineTo(kx, ky)
      ctx.lineTo(fx, fy)
      ctx.stroke()
    }
  }
  // Claws, held up front.
  for (const side of [-1, 1]) {
    const big = side > 0
      ? 1.15
      : 1
    const wave = Math.sin(step * 0.5 + side) * 0.08
    const ax = side * s * 0.3
    const ay = -s * 0.25
    const ex = ax + side * s * 0.22
    const ey = ay - s * 0.25
    ctx.strokeStyle = shell
    ctx.lineWidth = s * 0.11
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.lineTo(ex, ey)
    ctx.stroke()
    ctx.save()
    ctx.translate(ex, ey)
    ctx.rotate(side * 0.35 + wave)
    ctx.fillStyle = shell
    ctx.beginPath()
    ctx.ellipse(0, -s * 0.12 * big, s * 0.13 * big, s * 0.2 * big, 0, 0, Math.PI * 2)
    ctx.fill()
    // The pincer's gap.
    ctx.strokeStyle = dark
    ctx.lineWidth = s * 0.03
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.06 * big)
    ctx.lineTo(side * -s * 0.02, -s * 0.3 * big)
    ctx.stroke()
    ctx.restore()
  }
  // Shell: wider than long, lit from the top left, glossy while wet.
  const g = ctx.createRadialGradient(-s * 0.15, -s * 0.15, 0, 0, 0, s * 0.55)
  g.addColorStop(0, '#ef7a4a')
  g.addColorStop(0.6, shell)
  g.addColorStop(1, dark)
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.48, s * 0.36, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(90, 25, 5, 0.35)'
  ctx.beginPath()
  ctx.ellipse(0, s * 0.05, s * 0.12, s * 0.08, 0, 0, Math.PI * 2)
  ctx.fill()
  if (wet > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${0.45 * wet})`
    ctx.beginPath()
    ctx.ellipse(-s * 0.16, -s * 0.14, s * 0.12, s * 0.05, -0.4, 0, Math.PI * 2)
    ctx.fill()
  }
  // Eyes on stalks.
  ctx.fillStyle = '#1b1410'
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(side * s * 0.1, -s * 0.38, s * 0.05, 0, Math.PI * 2)
    ctx.fill()
  }
}

function cooler(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  const w = s * 1.5
  const h = s
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const outline = (): void => ctx.roundRect(-w / 2, -h / 2, w, h, s * 0.15)
  shadow(ctx, s * 0.72, 2, 0.23, outline)
  shadow(ctx, s * 0.24, 1.4, 0.24, outline)
  ctx.fillStyle = '#2f7fc1'
  ctx.beginPath()
  outline()
  ctx.fill()
  ctx.fillStyle = '#f4f1ea'
  ctx.beginPath()
  ctx.roundRect(-w / 2 + s * 0.08, -h / 2 + s * 0.08, w - s * 0.16, h - s * 0.16, s * 0.1)
  ctx.fill()
  ctx.fillStyle = 'rgba(0, 0, 0, 0.12)'
  ctx.fillRect(-w / 2 + s * 0.08, h * 0.15, w - s * 0.16, h * 0.27)
  // Handle.
  ctx.fillStyle = '#d9d4c7'
  ctx.beginPath()
  ctx.roundRect(-w * 0.25, -s * 0.06, w * 0.5, s * 0.12, s * 0.06)
  ctx.fill()
  ctx.restore()
}

function bag(ctx: Ctx, x: number, y: number, s: number, angle: number, rand: Rand): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const body = (): void => {
    ctx.moveTo(-s * 0.7, -s * 0.4)
    ctx.quadraticCurveTo(0, -s * 0.55, s * 0.7, -s * 0.4)
    ctx.quadraticCurveTo(s * 0.85, s * 0.45, 0, s * 0.55)
    ctx.quadraticCurveTo(-s * 0.85, s * 0.45, -s * 0.7, -s * 0.4)
  }
  shadow(ctx, s * 0.4, 2, 0.28, body)
  ctx.fillStyle = rand() < 0.5
    ? '#d8b77a'
    : '#c9d6c3'
  ctx.beginPath()
  body()
  ctx.fill()
  // Woven texture.
  ctx.save()
  ctx.clip()
  ctx.strokeStyle = 'rgba(90, 60, 20, 0.18)'
  ctx.lineWidth = 0.8
  for (let i = -s; i < s; i += 3) {
    ctx.beginPath()
    ctx.moveTo(i, -s)
    ctx.lineTo(i + s * 0.3, s)
    ctx.stroke()
  }
  ctx.restore()
  // Straps flopped over.
  ctx.strokeStyle = '#8a5a30'
  ctx.lineWidth = s * 0.08
  ctx.beginPath()
  ctx.moveTo(-s * 0.4, -s * 0.45)
  ctx.quadraticCurveTo(-s * 0.1, -s * 1.05, s * 0.3, -s * 0.45)
  ctx.stroke()
  // A towel poking out.
  ctx.fillStyle = '#e85d75'
  ctx.beginPath()
  ctx.ellipse(s * 0.15, -s * 0.38, s * 0.3, s * 0.1, 0.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function hat(ctx: Ctx, x: number, y: number, r: number): void {
  shadow(ctx, r * 0.5, 2, 0.3, () => ctx.arc(x, y, r, 0, Math.PI * 2))
  const brim = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r)
  brim.addColorStop(0, '#f3e2b5')
  brim.addColorStop(1, '#d9bf86')
  ctx.fillStyle = brim
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  // Straw weave as rings.
  ctx.strokeStyle = 'rgba(140, 105, 50, 0.22)'
  ctx.lineWidth = 0.7
  for (let rr = r * 0.6; rr < r; rr += 2.5) {
    ctx.beginPath()
    ctx.arc(x, y, rr, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = '#2b2b2b'
  ctx.beginPath()
  ctx.arc(x, y, r * 0.55, 0, Math.PI * 2)
  ctx.fill()
  const crown = ctx.createRadialGradient(x - r * 0.15, y - r * 0.15, 0, x, y, r * 0.5)
  crown.addColorStop(0, '#f6e7c0')
  crown.addColorStop(1, '#d4b77a')
  ctx.fillStyle = crown
  ctx.beginPath()
  ctx.arc(x, y, r * 0.48, 0, Math.PI * 2)
  ctx.fill()
}

function sunglasses(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const lenses = (): void => {
    ctx.ellipse(-s * 0.55, 0, s * 0.45, s * 0.35, 0, 0, Math.PI * 2)
    ctx.moveTo(s, 0)
    ctx.ellipse(s * 0.55, 0, s * 0.45, s * 0.35, 0, 0, Math.PI * 2)
  }
  shadow(ctx, s * 0.4, 1, 0.3, lenses)
  ctx.fillStyle = '#1d2530'
  ctx.beginPath()
  lenses()
  ctx.fill()
  ctx.fillStyle = 'rgba(160, 200, 255, 0.35)'
  ctx.beginPath()
  ctx.ellipse(-s * 0.7, -s * 0.12, s * 0.15, s * 0.07, -0.4, 0, Math.PI * 2)
  ctx.ellipse(s * 0.4, -s * 0.12, s * 0.15, s * 0.07, -0.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#1d2530'
  ctx.lineWidth = s * 0.1
  ctx.beginPath()
  ctx.moveTo(-s * 1, -s * 0.1)
  ctx.lineTo(-s * 1.2, s * 0.6)
  ctx.moveTo(s * 1, -s * 0.1)
  ctx.lineTo(s * 1.2, s * 0.6)
  ctx.stroke()
  ctx.restore()
}

function book(ctx: Ctx, x: number, y: number, s: number, angle: number, rand: Rand): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  shadow(ctx, 2, 1.5, 0.25, () => ctx.rect(-s, -s * 0.7, s * 2, s * 1.4))
  // Open, face down? Face up: two pages and a spine.
  ctx.fillStyle = '#fbf8f0'
  ctx.fillRect(-s, -s * 0.7, s * 2, s * 1.4)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.08)'
  ctx.fillRect(-s * 0.08, -s * 0.7, s * 0.16, s * 1.4)
  ctx.fillStyle = 'rgba(60, 60, 60, 0.35)'
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const lw = s * (0.55 + rand() * 0.25)
      ctx.fillRect(side > 0
        ? s * 0.18
        : -s * 0.18 - lw, -s * 0.55 + i * s * 0.16, lw, s * 0.04)
    }
  }
  ctx.restore()
}

function bottle(ctx: Ctx, x: number, y: number, s: number, angle: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const shape = (): void => {
    ctx.roundRect(-s * 0.3, -s, s * 0.6, s * 1.6, s * 0.25)
    ctx.rect(-s * 0.13, -s * 1.3, s * 0.26, s * 0.35)
  }
  shadow(ctx, s * 0.6, 1.5, 0.3, shape)
  const g = ctx.createLinearGradient(-s * 0.3, 0, s * 0.3, 0)
  g.addColorStop(0, 'rgba(170, 220, 240, 0.95)')
  g.addColorStop(0.35, 'rgba(230, 248, 255, 0.95)')
  g.addColorStop(1, 'rgba(120, 180, 210, 0.95)')
  ctx.fillStyle = g
  ctx.beginPath()
  shape()
  ctx.fill()
  ctx.fillStyle = '#2f7fc1'
  ctx.fillRect(-s * 0.15, -s * 1.42, s * 0.3, s * 0.18)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.fillRect(-s * 0.3, -s * 0.3, s * 0.6, s * 0.4)
  ctx.restore()
}

/** A ring of stones with charred logs; the flames are drawn live by {@link drawFlames}. */
function firePit(ctx: Ctx, x: number, y: number, r: number, rand: Rand): void {
  // Ash and scorch.
  const ash = ctx.createRadialGradient(x, y, 0, x, y, r * 1.6)
  ash.addColorStop(0, 'rgba(40, 35, 30, 0.75)')
  ash.addColorStop(0.7, 'rgba(70, 60, 50, 0.4)')
  ash.addColorStop(1, 'rgba(70, 60, 50, 0)')
  ctx.fillStyle = ash
  ctx.beginPath()
  ctx.arc(x, y, r * 1.6, 0, Math.PI * 2)
  ctx.fill()
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + rand() * 0.2
    const sx = x + Math.cos(a) * r * 1.35
    const sy = y + Math.sin(a) * r * 1.35
    const sr = r * (0.22 + rand() * 0.1)
    shadow(ctx, sr * 0.6, 1, 0.35, () => ctx.arc(sx, sy, sr, 0, Math.PI * 2))
    const g = ctx.createRadialGradient(sx - sr * 0.3, sy - sr * 0.3, 0, sx, sy, sr)
    g.addColorStop(0, '#b9b2a6')
    g.addColorStop(1, '#6f6a62')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(sx, sy, sr, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.lineCap = 'round'
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI + rand() * 0.4
    ctx.strokeStyle = '#3b2a1e'
    ctx.lineWidth = r * 0.28
    ctx.beginPath()
    ctx.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r)
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(20, 15, 10, 0.6)'
    ctx.lineWidth = r * 0.1
    ctx.stroke()
  }
}

/** The fire's flames and embers, from above: a flickering glow of tongues. `t` in seconds. */
export function drawFlames(ctx: Ctx, x: number, y: number, r: number, t: number): number {
  const flicker = 0.8 + 0.12 * Math.sin(t * 13) + 0.08 * Math.sin(t * 29 + 1.3)
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2)
  glow.addColorStop(0, `rgba(255, 150, 60, ${0.35 * flicker})`)
  glow.addColorStop(1, 'rgba(255, 90, 20, 0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(x, y, r * 3.2, 0, Math.PI * 2)
  ctx.fill()
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4 + t * (1.5 + (i % 3) * 0.7)
    const d = r * (0.15 + 0.45 * ((Math.sin(t * 3 + i * 1.7) + 1) / 2))
    const fx = x + Math.cos(a) * d
    const fy = y + Math.sin(a) * d
    const fr = r * (0.45 + 0.25 * Math.sin(t * 9 + i)) * flicker
    const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr)
    g.addColorStop(0, 'rgba(255, 240, 190, 0.9)')
    g.addColorStop(0.4, 'rgba(255, 150, 40, 0.6)')
    g.addColorStop(1, 'rgba(220, 50, 10, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(fx, fy, fr, 0, Math.PI * 2)
    ctx.fill()
  }
  // Sparks drifting off with the breeze.
  for (let i = 0; i < 6; i++) {
    const life = (t * 0.6 + i / 6) % 1
    const sx = x + Math.sin(i * 7.1 + t) * r * 0.4 + life * r * 2.2
    const sy = y - life * r * 1.4 + Math.sin(i * 3.3) * r * 0.3
    ctx.fillStyle = `rgba(255, 200, 120, ${(1 - life) * 0.9})`
    ctx.fillRect(sx, sy, 1.6, 1.6)
  }
  ctx.restore()
  return flicker
}

/**
 * A gull, from above, at the origin, heading towards -y. `flap` (rad) beats the wings when
 * `flying` (0 → 1: folded on the sand → wings out); `height` lifts its shadow away.
 */
export function drawGull(ctx: Ctx, s: number, flap: number, flying: number, height: number): void {
  const spread = flying * (0.55 + 0.45 * Math.cos(flap))
  const wing = (side: number): void => {
    const span = s * (0.35 + 0.95 * spread)
    ctx.moveTo(side * s * 0.12, -s * 0.12)
    ctx.quadraticCurveTo(side * span * 0.6, -s * (0.25 + 0.1 * spread), side * span, s * (0.05 + 0.15 * (1 - spread)))
    ctx.quadraticCurveTo(side * span * 0.55, s * 0.12, side * s * 0.1, s * 0.18)
    ctx.closePath()
  }
  // Shadow, further away the higher it flies.
  ctx.save()
  ctx.translate(SUN.x * height, SUN.y * height)
  ctx.filter = `blur(${(1 + height * 0.04).toFixed(1)}px)`
  ctx.fillStyle = `rgba(60, 45, 25, ${0.3 - Math.min(0.18, height * 0.002)})`
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.16, s * 0.42, 0, 0, Math.PI * 2)
  wing(-1)
  wing(1)
  ctx.fill()
  ctx.restore()
  // Wings: pale grey, black tips.
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#c3c8cf'
    ctx.beginPath()
    wing(side)
    ctx.fill()
    ctx.save()
    ctx.clip()
    ctx.fillStyle = '#2a2d33'
    const span = s * (0.35 + 0.95 * spread)
    ctx.beginPath()
    ctx.arc(side * span, s * 0.05, s * 0.22 + spread * s * 0.1, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  // Body, tail, head, beak.
  ctx.fillStyle = '#f4f5f6'
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.15, s * 0.4, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#e9eaec'
  ctx.beginPath()
  ctx.moveTo(-s * 0.1, s * 0.3)
  ctx.lineTo(0, s * 0.55)
  ctx.lineTo(s * 0.1, s * 0.3)
  ctx.fill()
  ctx.fillStyle = '#fafafa'
  ctx.beginPath()
  ctx.arc(0, -s * 0.38, s * 0.11, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f0b429'
  ctx.beginPath()
  ctx.moveTo(-s * 0.03, -s * 0.46)
  ctx.lineTo(0, -s * 0.6)
  ctx.lineTo(s * 0.03, -s * 0.46)
  ctx.fill()
}
