/** Room kept below the sticky column, CSS px. */
const BOTTOM = 24

/**
 * The left column (Work, Indie) sticks below the header while the page scrolls, but only when it
 * fits in the window: a taller one would hide its own end. CSS decides the layout (two columns
 * only); this marks whether it fits, again whenever its size or the window's changes.
 */
export function setupSide(): void {
  const side = document.querySelector<HTMLElement>('.index-side')
  if (!side)
    return
  const update = (): void => {
    const top = Number.parseFloat(getComputedStyle(side).getPropertyValue('--sticky-top')) || 0
    side.classList.toggle('fits', top + side.offsetHeight + BOTTOM <= innerHeight)
  }
  new ResizeObserver(update).observe(side)
  addEventListener('resize', update)
  update()
}
