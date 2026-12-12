import type { Demo } from './demos/types'
import { media } from './core/media'
import { springTiming } from './core/spring'

/** Hover this long before a row opens, so sweeping the pointer past doesn't flap the list. */
const OPEN_DELAY = 90
/** Leaving the list, the open card lingers this long before it folds (switching rows is instant). */
const CLOSE_DELAY = 2000

const captions: Record<string, string> = {
  en: 'Click export and every zoom lands exactly where you placed it.',
  zh: '点击导出，每一次变焦都会精确落在你放置的位置。',
}

const loaders: Record<string, (canvas: HTMLCanvasElement) => Promise<Demo | null>> = {
  screencam: async (canvas) => {
    const { createScreenCamDemo } = await import('./demos/screencam')
    return createScreenCamDemo(canvas, captions[document.documentElement.dataset.locale ?? ''] ?? captions.en!)
  },
  medalsmith: async (canvas) => {
    const { createMedalsmithDemo } = await import('./demos/medalsmith')
    return createMedalsmithDemo(canvas)
  },
  hanmo: async (canvas) => {
    const { createHanmoDemo } = await import('./demos/hanmo')
    return createHanmoDemo(canvas)
  },
}

interface Card {
  item: HTMLElement
  /** The demo once loaded; null when it can't run (no WebGL, assets failed). */
  demo: Promise<Demo | null>
  /** Set once the demo is known not to run: the row stays a plain row. */
  broken: boolean
}

/**
 * Indie rows with a demo open into a fixed-height card while hovered (or focused), and play the
 * app's signature animation inside it. Each scene loads on its row's first hover.
 *
 * The list keeps at most one card open. Moving from one row to another switches in the same frame:
 * one card closes as the next opens, on the same spring, so their heights trade off exactly and
 * the row under the pointer stays under it the whole way. Coming in from outside the list waits a
 * moment, so sweeping past doesn't open anything; leaving it, the card stays a while before it
 * folds, and coming back in the meantime keeps it.
 *
 * Without hover (touch), a tap opens the row's card instead of its link, and a tap on the open card
 * follows the link. A tap anywhere outside the list folds it.
 */
export function setupIndie(): { syncTheme: () => void, cover: (on: boolean) => void } {
  const demos: Demo[] = []
  const items = [
    ...document.querySelectorAll<HTMLElement>('.app-item[data-demo]'),
  ]
  const list = items[0]?.parentElement
  if (!list) {
    return {
      syncTheme: () => {},
      cover: () => {},
    }
  }
  const { duration, easing } = springTiming()
  list.style.setProperty('--open-dur', `${duration}ms`)
  list.style.setProperty('--open-ease', easing)

  const cards = new Map<HTMLElement, Card>()
  let current: Card | null = null
  let covered = false
  let timer = 0

  function cardFor(item: HTMLElement): Card | null {
    const known = cards.get(item)
    if (known)
      return known.broken ? null : known
    const canvas = item.querySelector<HTMLCanvasElement>('.app-canvas')
    const load = loaders[item.dataset.demo ?? '']
    if (!canvas || !load)
      return null
    const card: Card = {
      item,
      broken: false,
      demo: Promise.resolve(null),
    }
    card.demo = load(canvas).then((d) => {
      if (d)
        demos.push(d)
      return d
    }, (error: unknown) => {
      console.warn(`[indie] ${item.dataset.demo} demo unavailable`, error)
      return null
    }).then((d) => {
      if (!d) {
        card.broken = true
        if (current === card)
          show(null)
      }
      return d
    })
    cards.set(item, card)
    return card
  }

  /** Makes `card` the open one (null: none), closing the previous in the same frame. */
  function show(card: Card | null): void {
    clearTimeout(timer)
    if (card === current || (covered && card))
      return
    const previous = current
    current = card
    if (previous) {
      previous.item.classList.remove('open')
      void previous.demo.then(d => current !== previous && d?.pause())
    }
    if (card) {
      card.item.classList.add('open')
      // The card opens at once; its scene starts as soon as it has loaded.
      void card.demo.then(d => current === card && d?.play(true))
    }
  }

  function enter(item: HTMLElement): void {
    const card = cardFor(item)
    clearTimeout(timer)
    if (current || !card) {
      // Already browsing the list: switch now (a row without a demo just closes the open one).
      show(card)
      return
    }
    timer = window.setTimeout(show, OPEN_DELAY, card)
  }

  if (media.coarsePointer.matches) {
    for (const item of items) {
      item.addEventListener('click', (e) => {
        const card = cardFor(item)
        // The open card (or a row whose scene can't run) is a plain link.
        if (!card || card === current)
          return
        e.preventDefault()
        show(card)
      })
    }
    document.addEventListener('click', (e) => {
      if (current && !list.contains(e.target as Node | null))
        show(null)
    })
  }
  else {
    for (const item of list.children as HTMLCollectionOf<HTMLElement>) {
      item.addEventListener('pointerenter', () => enter(item))
      item.addEventListener('focusin', () => {
        const card = cardFor(item)
        if (card)
          show(card)
      })
    }
    /** Folds the open card after CLOSE_DELAY, unless something opens or keeps one before then. */
    function leave(): void {
      clearTimeout(timer)
      if (current)
        timer = window.setTimeout(show, CLOSE_DELAY, null)
    }

    list.addEventListener('pointerleave', () => {
      // Keyboard focus inside keeps its card open (a clicked link keeps focus too, but not visibly).
      if (!list.querySelector(':focus-visible'))
        leave()
    })
    list.addEventListener('focusout', (e) => {
      if (!list.contains(e.relatedTarget as Node | null) && !list.matches(':hover'))
        leave()
    })
  }

  // Load and prime every scene in idle time once the page has loaded, one at a time, so the first
  // open doesn't fetch, compile shaders and warm caches in the frames it should be animating.
  const idle = (): Promise<void> => new Promise(resolve => 'requestIdleCallback' in window
    ? requestIdleCallback(() => resolve(), { timeout: 2000 })
    : setTimeout(resolve, 200))
  // Give an active egg the main thread. Hover/focus can still request a demo directly.
  async function whenQuiet(): Promise<void> {
    await idle()
    if (!document.documentElement.classList.contains('egg-on'))
      return
    await new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (document.documentElement.classList.contains('egg-on'))
          return
        watch.disconnect()
        resolve()
      })
      watch.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
      })
    })
    await idle()
  }
  const preload = async (): Promise<void> => {
    for (const item of items) {
      await whenQuiet()
      const demo = await cardFor(item)?.demo
      await whenQuiet()
      demo?.prime()
    }
  }
  if (document.readyState === 'complete')
    void preload()
  else
    addEventListener('load', () => void preload(), { once: true })

  return {
    cover(on) {
      covered = on
      if (on)
        show(null)
    },
    syncTheme: () => demos.forEach(d => d.syncTheme()),
  }
}
