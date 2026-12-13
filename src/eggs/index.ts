import type Lenis from 'lenis'
import type { MessageKey } from '../data/i18n'
import type { Stage } from './stage'
import type { Cleanup, Egg, EggEntry } from './types'
import { setLabel, t } from '../core/i18n'
import { media } from '../core/media'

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
    id: 'dive',
    load: () => import('./dive'),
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
    id: 'freeze',
    load: () => import('./freeze'),
  },
  {
    id: 'fold',
    load: () => import('./fold'),
  },
  {
    id: 'outside',
    load: () => import('./outside'),
  },
  {
    id: 'explode',
    load: () => import('./explode'),
  },
  {
    id: 'back',
    load: () => import('./back'),
  },
  {
    id: 'cat',
    load: () => import('./cat'),
  },
  {
    id: 'shadow',
    load: () => import('./shadow'),
  },
  {
    id: 'stickers',
    load: () => import('./stickers'),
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
 * The egg button: play every egg once in random order before repeating. Pressing it
 * again, or Esc, puts the page back. While an egg plays the page doesn't scroll and links don't
 * open, so pieces can be grabbed.
 */
export function setupEggs(button: HTMLButtonElement | null, { lenis, cover, focusPreviews }: {
  lenis: Lenis | null
  cover: (on: boolean, tile?: HTMLElement) => void
  focusPreviews: (on: boolean) => void
}): void {
  if (!button)
    return
  const root = document.documentElement
  const speaker = document.querySelector<HTMLButtonElement>('#sound')
  let stage: Stage | null = null
  let cleanup: void | Cleanup
  let exiting: Stage | null = null
  let hint: HTMLElement | null = null
  /** The egg the next press plays: picked ahead when the button is in reach, so it can load. */
  let next: EggEntry | null = null
  /** Bumped by a press while an egg is loading: that one doesn't start. */
  let ticket = 0
  let loading = false
  /** Pressed while the last egg was still on its way out: the next one plays once it's gone. */
  let again = false

  /** The eggs that start from pictures of the cards: those can be taken ahead. */
  // Vacuum only needs the next few cards under its head.
  const SNAPSHOTS = new Set(['city', 'magic', 'freeze'])

  const forced = new URLSearchParams(location.search).get('egg')
  const chosen = EGGS.find(e => e.id === forced)
  const visited = new Set<string>()
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST_KEY)
  }
  catch {}

  function pick(): EggEntry {
    if (chosen)
      return chosen
    // Avoid a repeat across rounds (or a reload) even when the new round is empty.
    const pool = EGGS.filter(e => !visited.has(e.id) && (EGGS.length === 1 || e.id !== last))
    return pool[Math.floor(Math.random() * pool.length)]!
  }

  function markPlayed(entry: EggEntry): void {
    if (chosen)
      return
    visited.add(entry.id)
    if (visited.size === EGGS.length)
      visited.clear()
    last = entry.id
    try {
      localStorage.setItem(LAST_KEY, last)
    }
    catch {}
  }

  /** Starts fetching what the next press needs (its pick, its code), once the press is likely. */
  function warm(): void {
    if (stage || (loading && !again))
      return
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
    const current = stage = new Stage(() => {
      if (current === stage)
        void stop(true)
    }, cover)
    lockScroll(current)
    try {
      if (egg.id === 'dive' || egg.id === 'claw' || egg.id === 'city' || egg.id === 'magic' || egg.id === 'shadow' || egg.id === 'freeze' || egg.id === 'fold' || egg.id === 'outside' || egg.id === 'back' || egg.id === 'explode' || egg.id === 'stickers') {
        const main = document.querySelector('main')
        if (main)
          current.disable(main)
        cover(true)
      }
      else if (!media.coarsePointer.matches || egg.id === 'surf' || egg.id === 'boom' || egg.id === 'vacuum') {
        focusPreviews(true)
        current.untilRestored(() => focusPreviews(false))
      }
      // Some get ready first (snapshots of the page, a scene): the button keeps loading till then.
      const done = await egg.start(current)
      // Put back already (Esc while it was starting): its cleanup is due now.
      if (current.ended) {
        void done?.(true)
        return
      }
      cleanup = done
      markPlayed(entry)
      setLoading(false)
      if (egg.hintDelay && !current.reduced) {
        await current.wait(egg.hintDelay)
        if (current !== stage)
          return
      }
      const touch = media.coarsePointer.matches ? egg.touchHint : undefined
      const still = current.reduced ? egg.stillHint : undefined
      showHint(still ?? touch ?? egg.hint ?? 'eggHint')
    }
    catch (error) {
      console.error(`[egg] ${egg.id}`, error)
      if (current === stage)
        void stop(true)
    }
  }

  async function stop(instant = false): Promise<void> {
    if (!stage || exiting)
      return
    const ending = exiting = stage
    instant ||= loading || ending.reduced || document.hidden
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
    await ending.dispose(instant || ending.skip.aborted)
    root.classList.remove('egg-on')
    delete root.dataset.egg
    button!.setAttribute('aria-pressed', 'false')
    setLabel(button!, 'egg')
    lenis?.start()
    cover(false)
    exiting = null
    if (again) {
      again = false
      void play()
    }
  }

  function showHint(key: MessageKey): void {
    hint = document.createElement('div')
    hint.className = 'egg-hint'
    hint.setAttribute('role', 'status')
    hint.textContent = t(key)
    document.body.append(hint)
    const el = hint
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (hint === el)
        el.classList.add('is-visible')
    }))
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
    el.classList.remove('is-visible')
    el.classList.add('is-leaving')
    setTimeout(() => el.remove(), 180)
  }

  function lockScroll(s: Stage): void {
    const lock = new AbortController()
    const { signal } = lock
    s.untilRestored(() => lock.abort())
    const block = (e: Event): void => e.preventDefault()
    window.addEventListener('wheel', block, { passive: false, signal })
    window.addEventListener('touchmove', block, { passive: false, signal })
    window.addEventListener('keydown', (e) => {
      if (SCROLL_KEYS.has(e.key) && !(e.target instanceof HTMLInputElement) && e.target !== speaker)
        e.preventDefault()
    }, { signal })
    // Pieces are for grabbing now: their links mustn't open, nor be dragged out as links.
    document.addEventListener('click', (e) => {
      if (s.pieceOf(e.target)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }, { capture: true, signal })
    document.addEventListener('dragstart', block, { capture: true, signal })
  }

  // The sound switch, next to the egg: there only while an egg is making sound. Pressed is muted.
  // Wired once the eggs' sound has loaded: before that nothing can be making any.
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
    if (exiting) {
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
      exiting.skipExit()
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
    if (stage) {
      void stop()
      return
    }
    if (loading || again)
      cancel()
    exiting?.skipExit()
  })
  // The page lays itself out again at a new size; the pieces' homes are gone with it.
  window.addEventListener('resize', () => {
    exiting?.skipExit()
    if (stage)
      void stop(true)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden)
      exiting?.skipExit()
  })
  if (forced === 'stickers')
    void play()
}
