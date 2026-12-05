import { debug } from './debug'

/**
 * A spring, described the way SwiftUI does: `response` is roughly how long one
 * swing takes (seconds), `damping` the damping ratio (1: settles without
 * overshoot, the ease-out we want; below 1 it bounces). Unit mass, starting at
 * rest.
 */
export interface Spring {
  response: number
  damping: number
}

export const defaultSpring: Spring = { response: 0.37, damping: 1.19 }

/** Within this fraction of the distance, the spring counts as settled. */
const SETTLE = 0.001
const STORAGE_KEY = 'debug:spring'

/** The open/close spring in effect. Debug mode (?debug=true) can tune and persist it. */
export const openSpring: Spring = {
  ...defaultSpring,
  ...(debug
    ? stored()
    : {}),
}

function stored(): Partial<Spring> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Spring>
  }
  catch {
    return {}
  }
}

export function saveSpring(spring: Spring): void {
  Object.assign(openSpring, spring)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(spring))
  }
  catch {}
}

/** Progress (0 → 1) of the spring at `t` seconds. */
export function springAt({ response, damping }: Spring, t: number): number {
  const w0 = (2 * Math.PI) / Math.max(response, 0.01)
  const z = Math.max(damping, 0.01)
  if (z < 1) {
    const wd = w0 * Math.sqrt(1 - z * z)
    return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t))
  }
  if (z === 1)
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
  const s = Math.sqrt(z * z - 1)
  const r1 = -w0 * (z - s)
  const r2 = -w0 * (z + s)
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1)
}

/** Seconds until the spring stays within SETTLE of its target. */
export function springDuration(spring: Spring): number {
  const step = 1 / 240
  let last = 0
  for (let t = 0; t < 10; t += step) {
    if (Math.abs(1 - springAt(spring, t)) > SETTLE)
      last = t
  }
  return last + step
}

const supportsLinear = typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 1)')
const FALLBACK_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

/**
 * The spring as a CSS timing: its settle time and a `linear()` easing sampled
 * from it, for transitions and the Web Animations API alike.
 */
export function springTiming(spring: Spring = openSpring): { duration: number, easing: string } {
  const seconds = springDuration(spring)
  const duration = Math.round(seconds * 1000)
  if (!supportsLinear)
    return { duration, easing: FALLBACK_EASE }
  const n = Math.min(160, Math.max(24, Math.round(seconds * 90)))
  const points: string[] = []
  for (let i = 0; i <= n; i++) {
    const v = i === n
      ? 1
      : springAt(spring, (seconds * i) / n)
    points.push(String(Math.round(v * 10000) / 10000))
  }
  return { duration, easing: `linear(${points.join(', ')})` }
}
