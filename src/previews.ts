import { media } from './core/media'
import { isDark } from './core/theme'
import { videoExtension } from './core/video'

interface Preview {
  el: HTMLElement
  base: { light: string, dark: string }
  video?: HTMLVideoElement
  /** Should be playing right now. */
  active: boolean
  timer?: ReturnType<typeof setTimeout>
}

export interface Previews {
  cover: (on: boolean, tile?: HTMLElement) => void
  /** While the cards move, only play a preview on desktop hover or keyboard focus. */
  focusOnly: (on: boolean) => void
  /** Theme changed: drop loaded videos so the next play uses the matching variant. */
  syncTheme: () => void
}

/** Desktop: start fetching a little before a tile scrolls into view. */
const PRELOAD_MARGIN = '300px 0px'
/** Touch: only the toy crossing this central band of the viewport plays. */
const CENTER_BAND = '-45% 0px -45% 0px'
/** Wait before loading on touch, so flinging past doesn't download every video. */
const TOUCH_DWELL_MS = 350

/** The user asked the browser to save data. */
function saveData(): boolean {
  return (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true
}

/**
 * Toys show a poster until their <video> is playing; the video fades in over it.
 *
 * - Desktop: every tile in the viewport plays, tiles off-screen pause, and a
 *   video is only created as its tile nears the viewport.
 * - Touch: one tile at a time, the one settled in the middle of the screen.
 * - Save-Data: nothing autoplays; hover/focus plays.
 * - Reduced motion: nothing plays (autoplay: false).
 *
 * All playback pauses while the tab is hidden.
 */
export function setupPreviews({ autoplay }: { autoplay: boolean }): Previews {
  let covered = false
  let focused = false
  let current: Preview | undefined
  let keyboard: Preview | undefined
  let hovered: Preview | undefined
  const previews: Preview[] = Array.from(
    document.querySelectorAll<HTMLElement>('[data-video-light]'),
    el => ({
      el,
      base: { light: el.dataset.videoLight!, dark: el.dataset.videoDark ?? el.dataset.videoLight! },
      active: false,
    }),
  )
  const byElement = new Map(previews.map(p => [p.el, p]))
  const observe = (callback: (preview: Preview, visible: boolean) => void, rootMargin: string): void => {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const preview = byElement.get(entry.target as HTMLElement)
        if (preview)
          callback(preview, entry.isIntersecting)
      }
    }, { rootMargin })
    previews.forEach(p => observer.observe(p.el))
  }

  // Keep the last decoded frame visible while an egg moves the cards. Do not
  // start every decoder again when a group of tiles moves through the viewport.
  function select(next?: Preview): void {
    if (!focused || next === current)
      return
    const previous = current
    current = next
    if (previous)
      sync(previous)
    if (next)
      sync(next)
  }
  function blocked(preview: Preview): boolean {
    return covered || (focused && preview !== current)
  }
  function activate(preview: Preview, restart = false): void {
    preview.active = true
    if (blocked(preview))
      return
    const video = ensureVideo(preview)
    if (restart && video.readyState > 0)
      video.currentTime = 0
    sync(preview)
  }

  const auto = autoplay && !saveData()
  if (auto) {
    for (const preview of previews) {
      const link = preview.el.closest('a') ?? preview.el
      link.addEventListener('focusin', () => {
        if (focused) {
          keyboard = preview
          select(preview)
        }
      })
      link.addEventListener('focusout', () => {
        if (keyboard === preview) {
          keyboard = undefined
          if (current === preview)
            select(hovered)
        }
      })
      if (media.coarsePointer.matches)
        continue
      link.addEventListener('pointerenter', () => {
        if (focused) {
          hovered = preview
          select(preview)
        }
      })
      link.addEventListener('pointerleave', () => {
        if (hovered === preview) {
          hovered = undefined
          if (current === preview)
            select(keyboard)
        }
      })
    }

    if (media.coarsePointer.matches) {
      observe((preview, visible) => {
        clearTimeout(preview.timer)
        if (visible)
          preview.timer = setTimeout(activate, TOUCH_DWELL_MS, preview)
        else
          deactivate(preview)
      }, CENTER_BAND)
    }
    else {
      observe((preview, near) => {
        if (near && !blocked(preview))
          ensureVideo(preview)
      }, PRELOAD_MARGIN)
      observe((preview, visible) => {
        if (visible)
          activate(preview)
        else
          deactivate(preview)
      }, '0px')
    }
  }
  else if (autoplay) {
    for (const preview of previews) {
      const link = preview.el.closest('a') ?? preview.el
      link.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse')
          activate(preview, true)
      })
      link.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse')
          deactivate(preview)
      })
      link.addEventListener('focusin', () => activate(preview, true))
      link.addEventListener('focusout', () => deactivate(preview))
    }
  }

  function sync(preview: Preview): void {
    if (!preview.active)
      return
    if (document.hidden || blocked(preview) || preview.el.closest('[inert]'))
      preview.video?.pause()
    else
      play(ensureVideo(preview))
  }
  function syncPlayback(): void {
    previews.forEach(sync)
  }
  document.addEventListener('visibilitychange', syncPlayback)

  return {
    focusOnly(on) {
      // Moving cards cross the touch autoplay band without a scroll gesture.
      // Keep those decoders paused until the stage has restored the layout.
      if (!auto || focused === on)
        return
      focused = on
      current = hovered = keyboard = undefined
      syncPlayback()
    },
    cover(on, tile) {
      if (tile) {
        const el = tile.querySelector<HTMLElement>('[data-video-light]')
        const preview = el && byElement.get(el)
        if (preview)
          sync(preview)
      }
      else if (covered !== on) {
        covered = on
        syncPlayback()
      }
    },
    syncTheme() {
      for (const preview of previews) {
        if (preview.base.light === preview.base.dark || !preview.video)
          continue
        preview.video.pause()
        preview.video.remove()
        preview.video = undefined
        preview.el.classList.remove('playing')
        if (preview.active)
          activate(preview)
      }
    },
  }
}

function ensureVideo(preview: Preview): HTMLVideoElement {
  if (preview.video)
    return preview.video
  const video = document.createElement('video')
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.preload = 'auto'
  video.disablePictureInPicture = true
  video.setAttribute('aria-hidden', 'true')
  video.addEventListener('playing', () => {
    if (preview.active)
      preview.el.classList.add('playing')
  })
  video.src = (isDark()
    ? preview.base.dark
    : preview.base.light) + videoExtension()
  preview.el.append(video)
  preview.video = video
  return video
}

/** `restart`: start from the top (hover) rather than resume (scrolling back into view). */
function deactivate(preview: Preview): void {
  clearTimeout(preview.timer)
  preview.active = false
  preview.el.classList.remove('playing')
  preview.video?.pause()
}

function play(video: HTMLVideoElement): void {
  video.play().catch(() => {})
}
