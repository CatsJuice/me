import { clamp, damp } from './math'

export interface TrackedRect {
  el: HTMLElement
  /** Document coordinates, CSS px. */
  x: number
  y: number
  w: number
  h: number
  hover: number
  target: number
}

/**
 * Mirrors DOM element boxes into GL space.
 *
 * Boxes are measured in document coordinates only when layout may have changed
 * (ResizeObserver / fonts), never per frame; per frame we just subtract scroll.
 * On touch devices, "hover" becomes proximity to the viewport centre.
 */
export class DomTracker {
  readonly items: TrackedRect[]
  private dirty = true

  /** `hoverTarget` picks the element whose pointer/focus events count as hovering the box (e.g. its link). */
  constructor(
    selector: string,
    private readonly coarse: MediaQueryList,
    hoverTarget: (el: HTMLElement) => HTMLElement = el => el,
  ) {
    this.items = Array.from(document.querySelectorAll<HTMLElement>(selector), el => ({
      el,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      hover: 0,
      target: 0,
    }))

    const invalidate = () => {
      this.dirty = true
    }
    const ro = new ResizeObserver(invalidate)
    ro.observe(document.body)
    for (const item of this.items) {
      ro.observe(item.el)
      const target = hoverTarget(item.el)
      target.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse')
          item.target = 1
      })
      target.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse')
          item.target = 0
      })
      target.addEventListener('focusin', () => {
        item.target = 1
      })
      target.addEventListener('focusout', () => {
        item.target = 0
      })
    }
    addEventListener('resize', invalidate, { passive: true })
    void document.fonts.ready.then(invalidate)
  }

  update(dt: number, scrollY: number, viewportHeight: number): void {
    if (this.dirty)
      this.measure()

    const touch = this.coarse.matches
    const centre = scrollY + viewportHeight * 0.5
    for (const item of this.items) {
      if (touch) {
        const distance = Math.abs(item.y + item.h * 0.5 - centre)
        item.target = 1 - clamp(distance / (viewportHeight * 0.35), 0, 1)
      }
      item.hover = damp(item.hover, item.target, 0.01, dt)
    }
  }

  private measure(): void {
    this.dirty = false
    const sx = window.scrollX
    const sy = window.scrollY
    for (const item of this.items) {
      const r = item.el.getBoundingClientRect()
      item.x = r.left + sx
      item.y = r.top + sy
      item.w = r.width
      item.h = r.height
    }
  }
}
