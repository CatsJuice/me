import type { GlassShape } from './glass'

/**
 * A round glass button held down, as iOS 26 does it: under the finger the glass swells and lights
 * up (the whole of it brightens, most of all where it's touched); dragged, it reaches after the
 * finger like a drop of liquid, longer towards it and thinner across, against a rubber band; let
 * go, it springs back with a little wobble. Every value is a spring, and a quick tap is held lit
 * for a moment, so it always swells and settles rather than blinking.
 */

interface Spring {
  value: number
  velocity: number
  target: number
}

const SWELL = { k: 420, c: 20 }
const LIGHT = { k: 260, c: 26 }
/** Loose enough to wobble when let go. */
const PULL = { k: 420, c: 24 }
/** Swollen this much when held. */
const PRESSED = 1.08
/** The furthest the glass reaches, as a share of its size, however far the finger goes. */
const REACH = 0.16
/** Of the reach: how much the glass moves, grows along it and thins across it. */
const SHIFT = 0.45
const GROW = 0.5
const THIN = 0.2
/** Let go this far out (in sizes from the centre) and it's no press at all. */
const CANCEL = 1.1
/** A tap stays lit at least this long (s). */
const MIN_HOLD = 0.14

function spring(value = 0): Spring {
  return { value, velocity: 0, target: value }
}

/** Steps a spring `dt` seconds in fixed small steps; true while it moves. */
function step(s: Spring, { k, c }: { k: number, c: number }, dt: number): boolean {
  let left = Math.min(dt, 0.1)
  while (left > 0) {
    const h = Math.min(left, 1 / 240)
    s.velocity += (-k * (s.value - s.target) - c * s.velocity) * h
    s.value += s.velocity * h
    left -= h
  }
  if (Math.abs(s.value - s.target) < 0.0005 && Math.abs(s.velocity) < 0.005) {
    s.value = s.target
    s.velocity = 0
    return false
  }
  return true
}

/** As far as `d`, but never further than `limit`: a rubber band. */
function rubber(d: number, limit: number): number {
  return limit <= 0
    ? 0
    : limit * (1 - 1 / (d / limit * 0.8 + 1))
}

export class Press {
  private readonly swell = spring(1)
  private readonly light = spring(0)
  private readonly px = spring(0)
  private readonly py = spring(0)
  /** Where the finger is, box px (the light stays where it was let go as it fades). */
  private finger = { x: 0, y: 0 }
  private held = false
  private downAt = 0
  /** Let go, but a tap is kept lit until this time (ms). */
  private releaseAt = 0

  down(shape: GlassShape, x: number, y: number): void {
    this.held = true
    this.downAt = performance.now()
    this.releaseAt = 0
    this.swell.target = PRESSED
    this.light.target = 1
    this.move(shape, x, y)
  }

  move(shape: GlassShape, x: number, y: number): void {
    if (!this.held)
      return
    this.finger = { x, y }
    const dx = x - (shape.x + shape.w / 2)
    const dy = y - (shape.y + shape.h / 2)
    const d = Math.hypot(dx, dy)
    const r = d > 0
      ? rubber(d, shape.w * REACH) / d
      : 0
    this.px.target = dx * r
    this.py.target = dy * r
  }

  /** Let go; false if it was let go too far out to count as a press of the button. */
  up(shape: GlassShape | undefined, x: number, y: number): boolean {
    this.held = false
    this.releaseAt = this.downAt + MIN_HOLD * 1000
    this.px.target = 0
    this.py.target = 0
    this.settle()
    if (!shape)
      return false
    const d = Math.hypot(x - (shape.x + shape.w / 2), y - (shape.y + shape.h / 2))
    return d <= shape.w * CANCEL
  }

  private settle(): void {
    if (this.held || !this.releaseAt || performance.now() < this.releaseAt)
      return
    this.releaseAt = 0
    this.swell.target = 1
    this.light.target = 0
  }

  /** Advances the springs; true while anything is still moving (or a tap is still held lit). */
  step(dt: number): boolean {
    this.settle()
    const a = step(this.swell, SWELL, dt)
    const b = step(this.light, LIGHT, dt)
    const c = step(this.px, PULL, dt)
    const d = step(this.py, PULL, dt)
    return a || b || c || d || this.releaseAt > 0
  }

  get resting(): boolean {
    return !this.held && !this.releaseAt && this.swell.value === 1 && this.light.value === 0
      && this.px.value === 0 && this.py.value === 0
  }

  /** `shape` as it is now: swollen, reaching after the finger, lit where it's touched. */
  apply(shape: GlassShape): GlassShape {
    if (this.resting)
      return shape
    const size = shape.w * this.swell.value
    const dx = this.px.value
    const dy = this.py.value
    const w = Math.max(size * 0.6, size + Math.abs(dx) * GROW - Math.abs(dy) * THIN)
    const h = Math.max(size * 0.6, size + Math.abs(dy) * GROW - Math.abs(dx) * THIN)
    const cx = shape.x + shape.w / 2 + dx * SHIFT
    const cy = shape.y + shape.h / 2 + dy * SHIFT
    const light = Math.max(0, this.light.value)
    return {
      key: shape.key,
      x: cx - w / 2,
      y: cy - h / 2,
      w,
      h,
      radius: Math.min(w, h) / 2,
      press: light > 0.002
        ? {
            amount: Math.min(1, light),
            x: this.finger.x,
            y: this.finger.y,
          }
        : undefined,
    }
  }

  /** The icon rides with the glass: moved with it, and swollen (never stretched). */
  get transform(): string {
    return this.resting
      ? ''
      : `translate(${this.px.value * SHIFT}px, ${this.py.value * SHIFT}px) scale(${this.swell.value})`
  }
}
