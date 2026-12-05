import { debug } from './debug'

/** The theme switch's wave (see reveal.ts), in terms of what one spot on the page does. */
export interface Wave {
  /** How far the page is pushed at most, px. */
  amplitude: number
  /** How long a spot keeps rising and falling after the wave reaches it: its sway dies away to about a third in this time, ms. */
  decay: number
  /** How long one rise and fall takes at a spot, ms. */
  period: number
  /** How fast the wave spreads, px/s. */
  speed: number
  /** How much the colours split as the page bends, 0–1. */
  dispersion: number
}

export const defaultWave: Wave = {
  amplitude: 19,
  decay: 90,
  period: 570,
  speed: 3200,
  dispersion: 0.36,
}

const STORAGE_KEY = 'debug:wave:v2'

/** The wave in effect. Debug mode (?debug=true) can tune and persist it. */
export const wave: Wave = {
  ...defaultWave,
  ...(debug
    ? stored()
    : {}),
}

function stored(): Partial<Wave> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Wave>
  }
  catch {
    return {}
  }
}

export function saveWave(next: Wave): void {
  Object.assign(wave, next)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
  catch {}
}
