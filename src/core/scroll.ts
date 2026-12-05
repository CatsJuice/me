import Lenis from 'lenis'
import { addTick } from './loop'

export interface ScrollState {
  y: number
  /** CSS px per frame. */
  velocity: number
}

/**
 * Lenis smooths wheel input (touch stays native) and is driven by the shared
 * loop. With reduced motion we skip Lenis and just read native scroll.
 */
export function createScroll(smooth: boolean): { state: ScrollState, lenis: Lenis | null } {
  const state: ScrollState = { y: window.scrollY, velocity: 0 }

  if (!smooth) {
    let prev = state.y
    addTick(() => {
      const y = window.scrollY
      state.velocity = y - prev
      state.y = prev = y
    }, -100)
    return { state, lenis: null }
  }

  const lenis = new Lenis({ autoRaf: false, lerp: 0.1, anchors: true })
  addTick((time) => {
    lenis.raf(time)
    state.y = lenis.scroll
    state.velocity = lenis.velocity
  }, -100)
  return { state, lenis }
}
