/**
 * What moves on the beach: people strolling down to the water and along it, leaving footprints
 * the waves wash away, and the beach ball, which bounces when clicked or kicked.
 */

import type { Ball, Beach, Umbrella } from './beach'
import type { Circle, Ctx, Point, Rect } from './paint'
import { print, shakeUmbrella } from './beach'
import { SUN } from './paint'

/** What the beach is like right now, for things moving on it. */
export interface Ground {
  W: number
  H: number
  /** The dune's foot: nothing on the sand goes above this. */
  top: (x: number) => number
  /** Where the water's edge rests, and where it is this moment. */
  shore: (x: number) => number
  edge: (x: number) => number
  /** How fast the water's edge is moving up the sand (negative: back down), px/s. */
  swash: (x: number) => number
  disturb: (x: number, y: number, power: number) => void
}

// ———————————————————————————————————————— footprints

/** A canvas of prints in the sand: the water erases what it covers, and they fade over time. */
export class Prints {
  private wear = 0
  constructor(readonly ctx: Ctx, private readonly W: number, private readonly H: number) {}

  stamp(x: number, y: number, s: number, angle: number, crisp: number): void {
    print(this.ctx, x, y, s, angle, crisp)
  }

  /**
   * Wears the prints: the water erases what it covers, the wind slowly fills in the rest. Only the
   * sand is touched (`shore`: no print lies below it), and the wind only now and then.
   */
  frame(dt: number, edge: (x: number) => number, shore: (x: number) => number): void {
    const { ctx, W } = this
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, dt * 8)})`
    ctx.beginPath()
    ctx.moveTo(0, edge(0) + 4)
    for (let x = 24; x <= W + 24; x += 24)
      ctx.lineTo(x, edge(Math.min(x, W)) + 4)
    for (let x = W + 24; x >= 0; x -= 48)
      ctx.lineTo(x, shore(Math.min(x, W)) + 40)
    ctx.fill()
    this.wear += dt
    if (this.wear > 1.5) {
      let bottom = 0
      for (let x = 0; x <= W; x += 48)
        bottom = Math.max(bottom, shore(x) + 40)
      ctx.fillStyle = `rgba(0, 0, 0, ${0.012 * this.wear / 0.5})`
      ctx.fillRect(0, 0, W, Math.min(this.H, bottom))
      this.wear = 0
    }
    ctx.restore()
  }
}

// ———————————————————————————————————————— the ball

const GRAVITY = 1100

/** Kicks the ball away from a point (a click, a foot): `power` px/s along the ground. */
export function kick(ball: Ball, fromX: number, fromY: number, power: number, lift: number): void {
  let dx = ball.x - fromX
  let dy = ball.y - fromY
  const d = Math.hypot(dx, dy)
  if (d < 2) {
    const a = Math.random() * Math.PI * 2
    dx = Math.cos(a)
    dy = Math.sin(a)
  }
  else {
    dx /= d
    dy /= d
  }
  // A little off true, as kicks are.
  const a = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.35
  ball.vx = Math.cos(a) * power
  ball.vy = Math.sin(a) * power
  ball.vz = Math.max(ball.vz, lift)
}

/**
 * The ball: flies, bounces on the sand, rolls to a stop; bounces off what's solid and knocks
 * umbrella poles; floats when it reaches the water and gets washed back up.
 */
export function moveBall(ball: Ball, dt: number, ground: Ground, solids: Rect[], umbrellas: Umbrella[]): void {
  const shore = ground.shore(ball.x)
  const edge = ground.edge(ball.x)
  const afloat = ball.y > edge
  ball.vz -= GRAVITY * dt
  ball.z += ball.vz * dt
  if (ball.z <= 0) {
    ball.z = 0
    if (afloat) {
      if (ball.vz < -90)
        ground.disturb(ball.x, ball.y, Math.min(1, -ball.vz / 360))
      ball.vz = 0
    }
    else {
      ball.vz = ball.vz < -90
        ? -ball.vz * 0.52
        : 0
    }
  }
  const low = ball.z < 2
  if (afloat && low) {
    // The water carries it: it rides the swash up and the backwash down, and drifts back in.
    const swash = ground.swash(ball.x)
    ball.vx *= Math.exp(-1.2 * dt)
    ball.vy += ((ball.y > shore + 10
      ? -70
      : 0) - ball.vy) * Math.min(1, 1.5 * dt)
    ball.vy += (swash - ball.vy) * Math.min(1, 2 * dt)
    ball.turn += Math.sin(ball.x * 0.1 + ball.y * 0.05) * dt
  }
  else if (low) {
    // Sand is soft: it doesn't roll far.
    const k = Math.exp(-1.9 * dt)
    ball.vx *= k
    ball.vy *= k
  }
  ball.x += ball.vx * dt
  ball.y += ball.vy * dt
  ball.turn += (ball.vx * 0.6 + ball.vy * 0.4) / ball.r * dt * 0.5

  // The screen's sides, the foot of the dune, the far water.
  const { r } = ball
  if (ball.x < r || ball.x > ground.W - r) {
    ball.x = Math.min(ground.W - r, Math.max(r, ball.x))
    ball.vx *= -0.6
  }
  const top = ground.top(ball.x) + r
  if (ball.y < top) {
    ball.y = top
    ball.vy = Math.abs(ball.vy) * 0.4
  }
  if (ball.y > shore + 60) {
    ball.y = shore + 60
    ball.vy = Math.min(0, ball.vy)
  }
  // Decks, steps, the boardwalk: it bounces off their sides unless it flies over.
  for (const s of solids) {
    if (ball.z > 20)
      continue
    const cx = Math.max(s.x, Math.min(ball.x, s.x + s.w))
    const cy = Math.max(s.y, Math.min(ball.y, s.y + s.h))
    const dx = ball.x - cx
    const dy = ball.y - cy
    const d = Math.hypot(dx, dy)
    if (d >= r)
      continue
    const nx = d > 0
      ? dx / d
      : 0
    const ny = d > 0
      ? dy / d
      : 1
    ball.x = cx + nx * r
    ball.y = cy + ny * r
    const vn = ball.vx * nx + ball.vy * ny
    if (vn < 0) {
      ball.vx -= 1.6 * vn * nx
      ball.vy -= 1.6 * vn * ny
    }
  }
  // Umbrella poles: a knock shakes the umbrella.
  for (const u of umbrellas) {
    if (ball.z > u.r * 1.2)
      continue
    const dx = ball.x - u.x
    const dy = ball.y - u.y
    const d = Math.hypot(dx, dy)
    const min = r + 2.5
    if (d >= min || d === 0)
      continue
    const nx = dx / d
    const ny = dy / d
    const vn = ball.vx * nx + ball.vy * ny
    ball.x = u.x + nx * min
    ball.y = u.y + ny * min
    if (vn < 0) {
      ball.vx -= 1.7 * vn * nx
      ball.vy -= 1.7 * vn * ny
      shakeUmbrella(u, Math.min(1, -vn / 400), Math.atan2(-ny, -nx))
    }
  }
}

export function drawBall(ctx: Ctx, ball: Ball, night: boolean): void {
  const { x, y, z, r } = ball
  // Shadow: further off and softer the higher it is.
  const h = z + r
  const sx = x + SUN.x * h
  const sy = y + SUN.y * h
  const spread = r * (1 + z * 0.004)
  const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, spread * 1.3)
  const a = (night ? 0.12 : 0.32) * (1 - Math.min(0.6, z / 300))
  g.addColorStop(0, `rgba(70, 48, 22, ${a})`)
  g.addColorStop(0.7, `rgba(70, 48, 22, ${a * 0.8})`)
  g.addColorStop(1, 'rgba(70, 48, 22, 0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.ellipse(sx, sy, spread * 1.3, spread * 1.2, 0.6, 0, Math.PI * 2)
  ctx.fill()

  const s = r * (1 + z * 0.0025)
  const colors = [
    '#e8543f',
    '#ffffff',
    '#2f7fc1',
    '#ffffff',
    '#f2c232',
    '#ffffff',
  ]
  for (let i = 0; i < 6; i++) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.arc(x, y, s, ball.turn + (i / 6) * Math.PI * 2, ball.turn + ((i + 1) / 6) * Math.PI * 2)
    ctx.closePath()
    ctx.fillStyle = colors[i]!
    ctx.fill()
  }
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(x + Math.cos(ball.turn) * s * 0.1, y + Math.sin(ball.turn) * s * 0.1, s * 0.2, 0, Math.PI * 2)
  ctx.fill()
  const shine = ctx.createRadialGradient(x - s * 0.4, y - s * 0.45, 0, x, y, s)
  shine.addColorStop(0, 'rgba(255, 255, 255, 0.6)')
  shine.addColorStop(0.35, 'rgba(255, 255, 255, 0)')
  shine.addColorStop(1, 'rgba(0, 0, 0, 0.35)')
  ctx.fillStyle = shine
  ctx.beginPath()
  ctx.arc(x, y, s, 0, Math.PI * 2)
  ctx.fill()
}

// ———————————————————————————————————————— people

const SKIN = [
  '#f1c7a5',
  '#e0a98a',
  '#c68863',
  '#9b6544',
  '#6e4630',
]
const HAIR = [
  '#2b1d14',
  '#4a3020',
  '#8a5a2b',
  '#d9b26a',
  '#1a1a1a',
  '#b8b2a8',
]
const WEAR = [
  '#e8543f',
  '#2f7fc1',
  '#f2c232',
  '#3aa58a',
  '#e86f9a',
  '#ffffff',
  '#24324a',
  '#f08a24',
]

type Goal
  = | { kind: 'path', points: Point[], out: boolean }
    | { kind: 'go', x: number, y: number, then: 'look' | 'kick' | 'leave' }
    | { kind: 'look', until: number }
    | { kind: 'stroll', dir: number }

export interface Person {
  x: number
  y: number
  heading: number
  speed: number
  /** Shoulder width, px. */
  s: number
  skin: string
  hair: string
  top: string | null
  bottoms: string
  hat: boolean
  /** Gait (rad): legs swing with it, a print at every half turn. */
  phase: number
  left: boolean
  goals: Goal[]
  /** How high they stand over the sand (on the deck, the boardwalk). */
  lift: number
  alpha: number
  /** Seconds left of waving back at whoever clicked them. */
  wave: number
  stuck: number
  /** The goal being worked on, and for how long, s: one that takes far too long is dropped. */
  on: Goal | null
  onFor: number
  gone: boolean
}

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)]!
}

/** Someone new: out of the house or down the boardwalk, or walking in from the side. */
export function arrive(beach: Beach, ground: Ground, s: number, midway = false): Person {
  const p: Person = {
    x: 0,
    y: 0,
    heading: Math.PI / 2,
    speed: 38 + Math.random() * 16,
    s: s * (0.9 + Math.random() * 0.2),
    skin: pick(SKIN),
    hair: pick(HAIR),
    top: Math.random() < 0.55
      ? pick(WEAR)
      : null,
    bottoms: pick(WEAR),
    hat: Math.random() < 0.25,
    phase: 0,
    left: true,
    goals: [],
    lift: 0,
    alpha: 0,
    wave: 0,
    stuck: 0,
    on: null,
    onFor: 0,
    gone: false,
  }
  const plan = (): void => {
    // Down to the water, a look at the sea, then along the shore and away, or back up.
    const x = Math.min(ground.W - 30, Math.max(30, p.x + (Math.random() - 0.5) * 300))
    p.goals.push({
      kind: 'go',
      x,
      y: ground.shore(x) - 18 - Math.random() * 20,
      then: 'look',
    })
    if (Math.random() < 0.65 || !beach.paths.length) {
      p.goals.push({
        kind: 'stroll',
        dir: Math.random() < 0.5
          ? -1
          : 1,
      })
    }
    else {
      const path = pick(beach.paths)
      const foot = path[path.length - 1]!
      p.goals.push({
        kind: 'go',
        x: foot.x,
        y: foot.y,
        then: 'leave',
      })
      p.goals.push({
        kind: 'path',
        points: [...path].reverse(),
        out: true,
      })
    }
  }
  if (midway) {
    // Already about when the beach appears.
    const at = beach.spot(p.s)
    p.x = at?.x ?? ground.W / 2
    p.y = at?.y ?? ground.top(ground.W / 2) + 40
    p.heading = Math.random() * Math.PI * 2
    p.alpha = 1
    plan()
  }
  else if (beach.paths.length && Math.random() < 0.7) {
    const path = pick(beach.paths)
    p.x = path[0]!.x
    p.y = path[0]!.y
    p.goals.push({
      kind: 'path',
      points: path.slice(1),
      out: false,
    })
    plan()
  }
  else {
    const fromLeft = Math.random() < 0.5
    p.x = fromLeft
      ? -20
      : ground.W + 20
    p.y = ground.shore(p.x) - 20 - Math.random() * 30
    p.heading = fromLeft ? 0 : Math.PI
    p.alpha = 1
    p.goals.push({
      kind: 'stroll',
      dir: fromLeft
        ? 1
        : -1,
    })
  }
  return p
}

/** Clicked: they stop, turn to face you and wave. */
export function greet(p: Person, x: number, y: number): void {
  p.wave = 1.6
  p.heading = Math.atan2(y - p.y, x - p.x)
}

export function personAt(people: Person[], x: number, y: number): Person | undefined {
  return people.find(p => !p.gone && Math.hypot(p.x - x, p.y - y) < p.s * 0.8)
}

export function movePeople(
  people: Person[],
  dt: number,
  time: number,
  ground: Ground,
  beach: Beach,
  prints: Prints,
  avoid: Circle[],
): void {
  for (const p of people) {
    p.lift += (beach.raised(p.x, p.y) - p.lift) * Math.min(1, dt * 10)
    if (p.wave > 0) {
      p.wave -= dt
      continue
    }
    const goal = p.goals[0]
    if (!goal) {
      p.gone = true
      continue
    }
    let tx = p.x
    let ty = p.y
    let walking = true
    let free = true
    if (goal.kind === 'path') {
      free = false
      p.alpha = goal.out
        ? p.alpha
        : Math.min(1, p.alpha + dt * 2.5)
      const next = goal.points[0]
      if (!next) {
        p.goals.shift()
        if (goal.out)
          p.gone = true
        continue
      }
      tx = next.x
      ty = next.y
      if (Math.hypot(tx - p.x, ty - p.y) < 4)
        goal.points.shift()
      // Going in: fade out through the door at the top.
      if (goal.out && goal.points.length <= 1 && Math.hypot(tx - p.x, ty - p.y) < 30)
        p.alpha = Math.max(0, p.alpha - dt * 2.5)
    }
    else if (goal.kind === 'go') {
      tx = goal.x
      ty = goal.y
      if (Math.hypot(tx - p.x, ty - p.y) < 12) {
        p.goals.shift()
        p.stuck = 0
        if (goal.then === 'look')
          p.goals.unshift({ kind: 'look', until: time + 2 + Math.random() * 4 })
        continue
      }
    }
    else if (goal.kind === 'look') {
      walking = false
      // Facing the sea, shifting their weight.
      const want = Math.PI / 2 + Math.sin(time * 0.4 + p.s) * 0.4
      p.heading += Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading)) * Math.min(1, dt * 2)
      if (time > goal.until)
        p.goals.shift()
    }
    else {
      // Along the wet sand, wandering in and out with the water.
      tx = p.x + goal.dir * 80
      ty = ground.shore(tx) - 22 + Math.sin(time * 0.3 + p.s * 3) * 12
      if (p.x < -30 || p.x > ground.W + 30) {
        p.gone = true
        continue
      }
    }
    // A loose ball nearby, a passer-by may give it a kick.
    if (beach.ball && free && goal.kind !== 'go' && Math.random() < dt * 0.08) {
      const b = beach.ball
      if (Math.hypot(b.x - p.x, b.y - p.y) < 260 && Math.hypot(b.vx, b.vy) < 20) {
        p.goals.unshift({
          kind: 'go',
          x: b.x,
          y: b.y,
          then: 'kick',
        })
      }
    }
    if (goal.kind === 'go' && goal.then === 'kick' && beach.ball) {
      goal.x = beach.ball.x
      goal.y = beach.ball.y
    }
    if (!walking)
      continue
    // However it happens (a ball rolling off, a crowd in the way), nobody chases a goal for ever.
    if (p.on !== goal) {
      p.on = goal
      p.onFor = 0
    }
    p.onFor += dt
    if (goal.kind === 'go' && p.onFor > 25) {
      p.goals.shift()
      continue
    }

    // Steer: towards the goal, round whatever's in the way.
    let dx = tx - p.x
    let dy = ty - p.y
    const dist = Math.hypot(dx, dy) || 1
    dx /= dist
    dy /= dist
    // Heading home up the steps or the boardwalk: walk right onto them.
    if (goal.kind === 'go' && goal.then === 'leave' && dist < p.s * 3)
      free = false
    if (free) {
      for (const c of avoid) {
        const ox = p.x - c.x
        const oy = p.y - c.y
        const d = Math.hypot(ox, oy)
        const reach = c.r + p.s * 0.8
        if (d < reach && d > 0) {
          const push = (1 - d / reach) * 2.2
          dx += (ox / d) * push
          dy += (oy / d) * push
        }
      }
      for (const s of beach.solids) {
        const cx = Math.max(s.x, Math.min(p.x, s.x + s.w))
        const cy = Math.max(s.y, Math.min(p.y, s.y + s.h))
        const ox = p.x - cx
        const oy = p.y - cy
        const d = Math.hypot(ox, oy)
        const reach = p.s * 1.2
        if (d < reach) {
          const push = (1 - d / reach) * 3
          dx += (d > 0
            ? ox / d
            : 0) * push
          dy += (d > 0
            ? oy / d
            : 1) * push
        }
      }
      for (const o of people) {
        if (o === p)
          continue
        const ox = p.x - o.x
        const oy = p.y - o.y
        const d = Math.hypot(ox, oy)
        if (d < p.s * 1.5 && d > 0) {
          dx += (ox / d) * 0.8
          dy += (oy / d) * 0.8
        }
      }
    }
    const want = Math.atan2(dy, dx)
    // Close to where they're going, they slow and turn sharper, so they step onto it rather than
    // circling it (at full pace their tightest turn is wider than the spot).
    const goalNear = goal.kind === 'go' || goal.kind === 'path'
      ? Math.min(1, dist / 40)
      : 1
    p.heading += Math.atan2(Math.sin(want - p.heading), Math.cos(want - p.heading)) * Math.min(1, dt * (4 + 10 * (1 - goalNear)))
    // Slower up the soft dry sand, and wading.
    const wet = p.y > ground.edge(p.x)
    const v = p.speed * (wet ? 0.7 : 1) * (0.35 + 0.65 * goalNear)
    const ox = p.x
    const oy = p.y
    p.x += Math.cos(p.heading) * v * dt
    p.y += Math.sin(p.heading) * v * dt
    if (free) {
      p.y = Math.max(ground.top(p.x) + p.s * 0.5, Math.min(ground.shore(p.x) + 14, p.y))
    }
    // Got nowhere for a while: give up on this goal.
    p.stuck = Math.hypot(p.x - ox, p.y - oy) < v * dt * 0.3
      ? p.stuck + dt
      : Math.max(0, p.stuck - dt)
    if (p.stuck > 2.5 && goal.kind !== 'path') {
      p.goals.shift()
      p.stuck = 0
    }
    // Footfalls: a print each half stride, on the sand (not the boards, not in the water).
    const before = Math.floor(p.phase / Math.PI)
    p.phase += (v * dt) / (p.s * 0.55) * Math.PI
    if (Math.floor(p.phase / Math.PI) !== before) {
      p.left = !p.left
      if (p.lift < 1 && p.alpha > 0.5) {
        const side = p.left
          ? -1
          : 1
        const fx = p.x + Math.cos(p.heading + Math.PI / 2) * side * p.s * 0.13
        const fy = p.y + Math.sin(p.heading + Math.PI / 2) * side * p.s * 0.13
        if (wet) {
          ground.disturb(fx, fy, 0.28)
        }
        else {
          const damp = Math.min(1, Math.max(0.4, 1 - (ground.shore(p.x) - 60 - p.y) / 120))
          prints.stamp(fx, fy, p.s * 0.2, p.heading + Math.PI / 2, damp)
        }
      }
    }
    // Reached the ball: kick it on, out along the beach.
    const b = beach.ball
    if (b && b.z < 12 && Math.hypot(b.x - p.x, b.y - p.y) < b.r + p.s * 0.35) {
      kick(b, p.x - Math.cos(p.heading) * 10, p.y - Math.sin(p.heading) * 10, 260 + Math.random() * 160, 160 + Math.random() * 160)
      if (goal.kind === 'go' && goal.then === 'kick')
        p.goals.shift()
    }
  }
  for (let i = people.length - 1; i >= 0; i--) {
    if (people[i]!.gone)
      people.splice(i, 1)
  }
}

/** Someone from straight above: shadow, legs and feet, arms, body, head. */
export function drawPerson(ctx: Ctx, p: Person, ground: Ground, time: number, night: boolean): void {
  const { s } = p
  const wading = p.lift < 1 && p.y > ground.edge(p.x) - 2
  const swing = Math.sin(p.phase)
  const still = p.goals[0]?.kind === 'look' || p.wave > 0
  const stride = still ? 0 : swing
  ctx.save()
  ctx.globalAlpha = p.alpha
  // Shadow, cast from their full height (plus whatever they stand on).
  {
    const tall = s * 2.6
    const lx = SUN.x
    const ly = SUN.y
    const nx = -ly
    const ny = lx
    const bx = p.x + SUN.x * p.lift
    const by = p.y + SUN.y * p.lift
    const at = (k: number, w: number, side: number): [number, number] => [bx + lx * tall * k + nx * w * side, by + ly * tall * k + ny * w * side]
    ctx.fillStyle = `rgba(70, 48, 22, ${night ? 0.1 : 0.26})`
    ctx.beginPath()
    const pts: [number, number][] = [
      at(0, s * 0.18, -1),
      at(0.45, s * (0.16 + Math.abs(stride) * 0.08), -1),
      at(0.72, s * 0.45, -1),
      at(0.82, s * 0.2, -1),
      at(0.82, s * 0.2, 1),
      at(0.72, s * 0.45, 1),
      at(0.45, s * (0.16 + Math.abs(stride) * 0.08), 1),
      at(0, s * 0.18, 1),
    ]
    pts.forEach(([x, y], i) => i
      ? ctx.lineTo(x, y)
      : ctx.moveTo(x, y))
    ctx.fill()
    const [hx, hy] = at(0.92, 0, 0)
    ctx.beginPath()
    ctx.ellipse(hx, hy, s * (p.hat ? 0.36 : 0.2), s * (p.hat ? 0.3 : 0.17), Math.atan2(ly, lx), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.translate(p.x, p.y)
  ctx.rotate(p.heading + Math.PI / 2)
  // Water round their legs.
  if (wading) {
    ctx.strokeStyle = 'rgba(240, 248, 250, 0.7)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.ellipse(0, 0, s * 0.42, s * 0.3, 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  else {
    // Feet, forward and back with the stride.
    for (const side of [-1, 1]) {
      const fy = -side * stride * s * 0.32
      ctx.fillStyle = p.skin
      ctx.beginPath()
      ctx.ellipse(side * s * 0.13, fy - s * 0.05, s * 0.07, s * 0.13, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'rgba(0, 0, 0, 0.12)'
      ctx.beginPath()
      ctx.ellipse(side * s * 0.13 + 0.6, fy - s * 0.03, s * 0.06, s * 0.1, 0, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  // Arms: swinging against the legs, or up and waving.
  ctx.lineCap = 'round'
  ctx.strokeStyle = p.skin
  ctx.lineWidth = s * 0.14
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(side * s * 0.4, 0)
    if (p.wave > 0) {
      const w = Math.sin(time * 14) * 0.25
      ctx.lineTo(side * s * 0.62, -s * (0.05 + (side > 0
        ? 0.25 + w
        : 0)))
    }
    else {
      ctx.lineTo(side * s * 0.46, side * stride * s * 0.3)
    }
    ctx.stroke()
  }
  // Body: shoulders and back, in a shirt or bare.
  ctx.fillStyle = p.top ?? p.skin
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.44, s * 0.19, 0, 0, Math.PI * 2)
  ctx.fill()
  if (!p.top) {
    ctx.fillStyle = p.bottoms
    ctx.beginPath()
    ctx.ellipse(0, s * 0.1, s * 0.28, s * 0.1, 0, 0, Math.PI)
    ctx.fill()
  }
  const shade = ctx.createLinearGradient(-s * 0.4, -s * 0.2, s * 0.4, s * 0.2)
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.18)')
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.16)')
  ctx.fillStyle = shade
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.44, s * 0.19, 0, 0, Math.PI * 2)
  ctx.fill()
  // Head: hair from above, or a straw hat.
  if (p.hat) {
    ctx.fillStyle = '#e6cf8f'
    ctx.beginPath()
    ctx.arc(0, -s * 0.02, s * 0.34, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(120, 90, 40, 0.35)'
    ctx.lineWidth = 0.6
    ctx.beginPath()
    ctx.arc(0, -s * 0.02, s * 0.27, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = '#d9bf7a'
    ctx.beginPath()
    ctx.arc(0, -s * 0.02, s * 0.17, 0, Math.PI * 2)
    ctx.fill()
  }
  else {
    ctx.fillStyle = p.skin
    ctx.beginPath()
    ctx.arc(0, -s * 0.07, s * 0.15, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = p.hair
    ctx.beginPath()
    ctx.arc(0, -s * 0.01, s * 0.17, 0, Math.PI * 2)
    ctx.fill()
  }
  const hl = ctx.createRadialGradient(-s * 0.06, -s * 0.08, 0, 0, 0, s * 0.2)
  hl.addColorStop(0, 'rgba(255, 255, 255, 0.3)')
  hl.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = hl
  ctx.beginPath()
  ctx.arc(0, -s * 0.02, s * 0.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}
