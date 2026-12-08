import type Lenis from 'lenis'
import type { MessageKey } from '../data/i18n'
import type { Cleanup, Egg, EggEntry } from './types'
import { setLabel, t } from '../core/i18n'
import { sound } from './sfx'
import { Stage } from './stage'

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

  async function play(): Promise<void> {
    busy = true
    const entry = pick()
    let egg: Egg
    try {
      egg = (await entry.load()).default
    }
    catch (error) {
      // Its code didn't load (offline, or a stale chunk after a deploy): the button still works.
      console.error(`[egg] ${entry.id}`, error)
      busy = false
      return
    }
    lenis?.stop()
    root.classList.add('egg-on')
    root.dataset.egg = egg.id
    button!.setAttribute('aria-pressed', 'true')
    setLabel(button!, 'eggExit')
    const current = stage = new Stage(() => void stop())
    lockScroll(current)
    showHint(egg.hint ?? 'eggHint')
    busy = false
    try {
      const done = await egg.start(current)
      // Put back already (Esc while it was starting): its cleanup is due now.
      if (current.ended)
        void done?.(true)
      else
        cleanup = done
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
  const speaker = document.querySelector<HTMLButtonElement>('#sound')
  if (speaker) {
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

  button.addEventListener('click', () => {
    if (busy)
      return
    if (stage)
      void stop()
    else
      void play()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stage)
      void stop()
  })
  // The page lays itself out again at a new size; the pieces' homes are gone with it.
  window.addEventListener('resize', () => {
    if (stage)
      void stop(true)
  })
}
