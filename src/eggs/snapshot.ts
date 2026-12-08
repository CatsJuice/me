import { toCanvas } from 'html-to-image'
import { isDark } from '../core/theme'

/**
 * Pictures of the page's elements (html-to-image), for the eggs that turn cards into something
 * else. Taking one costs the main thread a good while, so each is kept: the next egg that wants the
 * same card, looking the same, gets it at once. Read-only: draw from them, never on them.
 */

const cache = new WeakMap<HTMLElement, { key: string, shot: Promise<HTMLCanvasElement | null> }>()

/** Cards and the work entries: what the snapshotting eggs lend out. */
const CARDS = '.toys > li, .posts > li, .app-item, .job'

function ratio(): number {
  return Math.min(2, devicePixelRatio || 1)
}

/** Whatever would make it look different: theme, language, size, pictures that have loaded since. */
function keyOf(el: HTMLElement): string {
  let loaded = 0
  for (const img of el.querySelectorAll('img')) {
    if (img.complete && img.naturalWidth)
      loaded++
  }
  return `${isDark()
    ? 'd'
    : 'l'}|${document.documentElement.lang}|${el.offsetWidth}x${el.offsetHeight}|${ratio()}|${loaded}`
}

/** A picture of `el` as it sits on the page (its videos drawn as their posters), or null. */
export function snapshot(el: HTMLElement): Promise<HTMLCanvasElement | null> {
  const key = keyOf(el)
  const had = cache.get(el)
  if (had?.key === key)
    return had.shot
  const shot = toCanvas(el, {
    pixelRatio: ratio(),
    skipFonts: true,
    cacheBust: false,
    width: el.offsetWidth,
    height: el.offsetHeight,
    // a cross-origin video frame would taint the canvas
    filter: n => !(n instanceof HTMLVideoElement),
    style: {
      transform: 'none',
      opacity: '1',
      margin: '0',
    },
  }).then(c => c.width && c.height
    ? c
    : null, () => null)
  cache.set(el, { key, shot })
  return shot
}

let warming = false
/**
 * Takes the on-screen cards' pictures ahead, one per idle moment, so an egg that needs them
 * starts at once. Stops when the page gets busy (an egg starts) and picks up where it left off.
 */
export function prewarm(): void {
  if (warming)
    return
  warming = true
  const els = [
    ...document.querySelectorAll<HTMLElement>(CARDS),
  ].filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width >= 1 && r.height >= 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
  })
  const idle = (fn: () => void): void => {
    if ('requestIdleCallback' in window)
      requestIdleCallback(fn, { timeout: 1500 })
    else
      setTimeout(fn, 30)
  }
  const next = (): void => {
    // an egg is on: it takes the rest itself
    const el = document.documentElement.classList.contains('egg-on')
      ? undefined
      : els.shift()
    if (!el) {
      warming = false
      return
    }
    void snapshot(el).then(() => idle(next))
  }
  idle(next)
}
