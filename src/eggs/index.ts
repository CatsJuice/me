import type Lenis from 'lenis'
import type { MessageKey } from '../data/i18n'
import type { Stage } from './stage'
import type { Cleanup, Egg, EggEntry } from './types'
import { setLabel, t } from '../core/i18n'

/**
 * Every egg. Add one by writing `src/eggs/<id>.ts` (default export: an {@link Egg}) and listing
 * it here; its code loads only when it is picked. `?egg=<id>` always picks that one.
 */
const EGGS: EggEntry[] = [
  {
    id: 'boom',
    load: () => import('./boom'),
  },
  {
    id: 'surf',
    load: () => import('./surf'),
  },
  {
    id: 'claw',
    load: () => import('./claw'),
  },
  {
    id: 'vacuum',
    load: () => import('./vacuum'),
  },
  {
    id: 'snow',
    load: () => import('./snow'),
  },
  {
    id: 'city',
    load: () => import('./city'),
  },
  {
    id: 'magic',
    load: () => import('./magic'),
  },
  {
    id: 'cat',
    load: () => import('./cat'),
  },
]

const LAST_KEY = 'egg:last'

/**
 * What every egg runs on (the stage, the sound), in a chunk of its own: nothing of the eggs is in
 * the page's first load. Fetched once the page is idle, or as soon as the button is in reach.
 */
let kit: Promise<[typeof import('./stage'), typeof import('./sfx')]> | null = null
function loadKit(): Promise<[typeof import('./stage'), typeof import('./sfx')]> {
  kit ??= Promise.all([import('./stage'), import('./sfx')])
  // a failed fetch (offline) may be tried again next time
  kit.catch(() => {
    kit = null
  })
  return kit
}

/** Keys that would scroll the page. */
const SCROLL_KEYS = new Set([
  ' ',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'ArrowUp',
  'ArrowDown',
])

/**
 * The egg button: each press plays a random egg (never the same one twice running); pressing it
 * again, or Esc, puts the page back. While an egg plays the page doesn't scroll and links don't
 * open, so pieces can be grabbed.
 */
export function setupEggs(button: HTMLButtonElement | null, { lenis }: { lenis: Lenis | null }): void {
  if (!button)
    return
  const root = document.documentElement
  let stage: Stage | null = null
  let cleanup: void | Cleanup
  let busy = false
  let hint: HTMLElement | null = null
  /** The egg the next press plays: picked ahead when the button is in reach, so it can load. */
  let next: EggEntry | null = null
  /** Bumped by a press while an egg is loading: that one doesn't start. */
  let ticket = 0
  let loading = false
  /** Pressed while the last egg was still on its way out: the next one plays once it's gone. */
  let again = false

  /** The eggs that start from pictures of the cards: those can be taken ahead. */
  const SNAPSHOTS = new Set(['city', 'magic', 'vacuum'])

  const forced = new URLSearchParams(location.search).get('egg')

  function pick(): EggEntry {
    const chosen = EGGS.find(e => e.id === forced)
    if (chosen)
      return chosen
    let last: string | null = null
    try {
      last = localStorage.getItem(LAST_KEY)
    }
    catch {}
    const pool = EGGS.length > 1
      ? EGGS.filter(e => e.id !== last)
      : EGGS
    const entry = pool[Math.floor(Math.random() * pool.length)]!
    try {
      localStorage.setItem(LAST_KEY, entry.id)
    }
    catch {}
    return entry
  }

  /** Starts fetching what the next press needs (its pick, its code), once the press is likely. */
  function warm(): void {
    next ??= pick()
    void loadKit().then(([, sfx]) => wire(sfx), () => {})
    void next.load().catch(() => {})
    if (SNAPSHOTS.has(next.id))
      void import('./snapshot').then(m => m.prewarm(), () => {})
  }

  /** The button as a loading egg, rocking about to hatch; a press now calls it off. */
  function setLoading(on: boolean): void {
    loading = on
    button!.classList.toggle('is-loading', on)
    if (on)
      button!.setAttribute('aria-busy', 'true')
    else
      button!.removeAttribute('aria-busy')
  }

  async function play(): Promise<void> {
    const entry = next ?? pick()
    next = null
    const mine = ++ticket
    setLoading(true)
    let egg: Egg
    let Stage: typeof import('./stage').Stage
    try {
      const [mod, [stageMod, sfxMod]] = await Promise.all([
        entry.load(),
        loadKit(),
      ])
      egg = mod.default
      Stage = stageMod.Stage
      wire(sfxMod)
    }
    catch (error) {
      // Its code didn't load (offline, or a stale chunk after a deploy): the button still works.
      console.error(`[egg] ${entry.id}`, error)
      if (mine === ticket)
        setLoading(false)
      return
    }
    // Called off while it loaded.
    if (mine !== ticket)
      return
    lenis?.stop()
    root.classList.add('egg-on')
    root.dataset.egg = egg.id
    button!.setAttribute('aria-pressed', 'true')
    setLabel(button!, 'eggExit')
    const current = stage = new Stage(() => void stop())
    lockScroll(current)
    try {
      // Some get ready first (snapshots of the page, a scene): the button keeps loading till then.
      const done = await egg.start(current)
      // Put back already (Esc while it was starting): its cleanup is due now.
      if (current.ended) {
        void done?.(true)
        return
      }
      cleanup = done
      setLoading(false)
      showHint(egg.hint ?? 'eggHint')
    }
    catch (error) {
      console.error(`[egg] ${egg.id}`, error)
      void stop()
    }
  }

  async function stop(instant = false): Promise<void> {
    if (!stage || busy)
      return
    busy = true
    const ending = stage
    stage = null
    setLoading(false)
    hideHint()
    try {
      if (typeof cleanup === 'function')
        await cleanup(instant)
    }
    catch (error) {
      console.error('[egg] cleanup', error)
    }
    cleanup = undefined
    await ending.dispose(instant)
    root.classList.remove('egg-on')
    delete root.dataset.egg
    button!.setAttribute('aria-pressed', 'false')
    setLabel(button!, 'egg')
    lenis?.start()
    busy = false
    if (again) {
      again = false
      void play()
    }
  }

  function showHint(key: MessageKey): void {
    hint = document.createElement('div')
    hint.className = 'egg-hint'
    hint.textContent = t(key)
    document.body.append(hint)
    // Only a reminder at the start: it fades in (CSS, done by 1s), stays 2s, and goes.
    const el = hint
    setTimeout(() => {
      if (hint === el)
        hideHint()
    }, 3000)
  }

  function hideHint(): void {
    const el = hint
    hint = null
    if (!el)
      return
    el.classList.add('is-leaving')
    setTimeout(() => el.remove(), 400)
  }

  function lockScroll(s: Stage): void {
    const block = (e: Event): void => e.preventDefault()
    s.on(window, 'wheel', block, { passive: false })
    s.on(window, 'touchmove', block, { passive: false })
    s.on(window, 'keydown', (e) => {
      if (SCROLL_KEYS.has(e.key) && !(e.target instanceof HTMLInputElement))
        e.preventDefault()
    })
    // Pieces are for grabbing now: their links mustn't open, nor be dragged out as links.
    s.on(document, 'click', (e) => {
      if (s.pieceOf(e.target)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }, { capture: true })
    s.on(document, 'dragstart', e => e.preventDefault(), { capture: true })
  }

  // The sound switch, next to the egg: there only while an egg is making sound. Pressed is muted.
  // Wired once the eggs' sound has loaded: before that nothing can be making any.
  const speaker = document.querySelector<HTMLButtonElement>('#sound')
  let wired = false
  function wire({ sound }: typeof import('./sfx')): void {
    if (wired || !speaker)
      return
    wired = true
    const show = (): void => {
      speaker.hidden = !sound.playing
      speaker.setAttribute('aria-pressed', String(sound.muted))
      setLabel(speaker, sound.muted
        ? 'unmute'
        : 'mute')
    }
    sound.watch(show)
    show()
    speaker.addEventListener('click', () => sound.mute(!sound.muted))
  }

  // In reach: a pointer over it, a finger on it, the keyboard on it.
  for (const type of ['pointerenter', 'pointerdown', 'focus'])
    button.addEventListener(type, warm, { passive: true })
  // And the kit once the page has settled, so a first press only waits for its own egg.
  addEventListener('load', () => {
    const go = (): void => void loadKit().then(([, sfx]) => wire(sfx), () => {})
    if ('requestIdleCallback' in window)
      requestIdleCallback(go, { timeout: 4000 })
    else
      setTimeout(go, 1500)
  }, { once: true })

  /** Calls off an egg whose code is still loading, or one waiting for the last to leave. */
  function cancel(): void {
    ticket++
    again = false
    setLoading(false)
  }

  button.addEventListener('click', () => {
    if (busy) {
      // The last one is still leaving: this press is for the next, as soon as it's gone (and
      // a second press takes it back).
      if (again) {
        cancel()
      }
      else {
        again = true
        setLoading(true)
        warm()
      }
      return
    }
    if (stage)
      void stop()
    else if (loading)
      cancel()
    else
      void play()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape')
      return
    if (stage)
      void stop()
    else if (loading || again)
      cancel()
  })
  // The page lays itself out again at a new size; the pieces' homes are gone with it.
  window.addEventListener('resize', () => {
    if (stage)
      void stop(true)
  })
}
