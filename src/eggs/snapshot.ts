import type { Piece } from './stage'
import { toCanvas } from 'html-to-image'
import { detectTier } from '../core/quality'
import { isDark } from '../core/theme'

/**
 * Pictures of the page's elements (html-to-image), for the eggs that turn cards into something
 * else. Taking one costs the main thread a good while, so each is kept: the next egg that wants the
 * same card, looking the same, gets it at once. Read-only: draw from them, never on them.
 */

const cache = new WeakMap<HTMLElement, { key: string, shot: Promise<HTMLCanvasElement | null> }>()

/** Cards and the work entries: what the snapshotting eggs lend out. */
const CARDS = '.toys > li, .posts > li, .app-item, .job'

// Copy the properties used by cards, labels and icons. Copying every computed
// property (including all inherited custom properties) bloats every SVG clone.
const shotStyles = `
  display position top right bottom left box-sizing width height min-width min-height max-width max-height
  margin padding border border-radius box-shadow background-color background-image background-size
  background-repeat background-position overflow clip-path opacity visibility color fill stroke
  object-fit object-position font-family font-size font-style font-weight line-height letter-spacing
  text-align text-decoration text-overflow text-transform white-space word-break vertical-align
  gap flex flex-direction flex-wrap align-items align-self justify-content grid-template-columns
  grid-template-rows grid-column grid-row aspect-ratio transform transform-origin translate
`.trim().split(/\s+/)

function ratio(): number {
  return Math.min(detectTier().maxDpr, devicePixelRatio || 1)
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
    includeStyleProperties: shotStyles,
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
  void shot.then((result) => {
    if (!result && cache.get(el)?.shot === shot)
      cache.delete(el)
  })
  return shot
}

/** Keep only a few DOM clones in flight. Preserve input order and yield between expensive batches. */
export async function snapshots(pieces: readonly Piece[], signal: AbortSignal): Promise<(HTMLCanvasElement | null)[]> {
  const shots = pieces.map((): HTMLCanvasElement | null => null)
  const limit = detectTier().name === 'low'
    ? 3
    : 6
  let start = performance.now()
  let cursor = 0
  async function worker(): Promise<void> {
    while (cursor < pieces.length && !signal.aborted) {
      if (performance.now() - start > 8) {
        await new Promise(resolve => setTimeout(resolve, 0))
        start = performance.now()
        continue
      }
      const i = cursor++
      shots[i] = await snapshot(pieces[i]!.el)
    }
  }
  await Promise.all(Array.from({
    length: Math.min(limit, pieces.length),
  }, worker))
  return shots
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
