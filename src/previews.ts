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

  if (autoplay && !saveData()) {
    if (media.coarsePointer.matches) {
      const afterDwell = (preview: Preview): void => activate(preview, false, covered)
      observe((preview, visible) => {
        clearTimeout(preview.timer)
        if (visible)
          preview.timer = setTimeout(afterDwell, TOUCH_DWELL_MS, preview)
        else
          deactivate(preview)
      }, CENTER_BAND)
    }
    else {
      observe((preview, near) => {
        if (near)
          ensureVideo(preview)
      }, PRELOAD_MARGIN)
      observe((preview, visible) => {
        if (visible)
          activate(preview, false, covered)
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
          activate(preview, true, covered)
      })
      link.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse')
          deactivate(preview)
      })
      link.addEventListener('focusin', () => activate(preview, true, covered))
      link.addEventListener('focusout', () => deactivate(preview))
    }
  }

  function sync(preview: Preview): void {
    if (!preview.active || !preview.video)
      return
    if (document.hidden || covered || preview.el.closest('[inert]'))
      preview.video.pause()
    else
      play(preview.video)
  }
  function syncPlayback(): void {
    previews.forEach(sync)
  }
  document.addEventListener('visibilitychange', syncPlayback)

  return {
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
        preview.video.remove()
        preview.video = undefined
        preview.el.classList.remove('playing')
        if (preview.active)
          activate(preview, false, covered)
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
function activate(preview: Preview, restart: boolean, covered: boolean): void {
  preview.active = true
  const video = ensureVideo(preview)
  if (restart && video.readyState > 0)
    video.currentTime = 0
  if (!document.hidden && !covered && !preview.el.closest('[inert]'))
    play(video)
}

function deactivate(preview: Preview): void {
  clearTimeout(preview.timer)
  preview.active = false
  preview.el.classList.remove('playing')
  preview.video?.pause()
}

function play(video: HTMLVideoElement): void {
  video.play().catch(() => {})
}
