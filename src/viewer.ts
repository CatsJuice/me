import type Lenis from 'lenis'
import { setLabel } from './core/i18n'
import { media } from './core/media'
import { springTiming } from './core/spring'
import { move } from './theater'

/** Room between the window and the screen's edges, CSS px; the bar sits in the top one. */
const MARGIN = 40
const MARGIN_NARROW = 12
const BAR = 44
/** The preview's blur while the toy loads, reached as the window finishes growing. */
const BLUR = 'blur(22px) saturate(1.2)'
const SHARP = 'blur(0px) saturate(1)'
/** Past its box a little when blurred, so the blur's soft edge stays outside the window. */
const BLEED = 1.08

const OPEN_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M14 3v2h3.59l-9.83 9.83l1.41 1.41L19 6.41V10h2V3m-2 16H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2z"/></svg>'
const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12z"/></svg>'

interface Open {
  tile: HTMLAnchorElement
  cover: HTMLElement
  backdrop: HTMLElement
  layer: HTMLElement
  win: HTMLElement
  shown: HTMLElement
  frame: HTMLIFrameElement
  /** The tile's own playing preview, lent to the window while it's open. */
  video: HTMLVideoElement | null
  /** Width / height of what the tile shows. */
  aspect: number
  animations: Animation[]
}

/**
 * Toys open inside the site: the tile's cover grows into a window in the middle of the screen
 * over the dimmed, blurred page (as a post's video does), and the toy loads into it in an iframe.
 * The tile's preview keeps playing in the window, blurring as it grows; once the toy has loaded it
 * blurs in over the preview, and the preview stops.
 *
 * Nothing is laid out while it moves. The window sits at its final place from the start and is
 * revealed by a clip-path growing from the tile's rectangle; the preview, sized once to cover the
 * window, is carried from the tile's place by a transform; blur is a filter. The iframe has its
 * final size from the start too, so the page inside lays out once, while it loads. Modified clicks
 * (new tab, new window) and toys that can't be framed (no data-embed) are left to the browser.
 */
export function setupViewer({ lenis }: { lenis: Lenis | null }): void {
  let current: Open | undefined

  const stage = (): DOMRect => {
    const m = innerWidth < 640
      ? MARGIN_NARROW
      : MARGIN
    const top = Math.max(m, BAR + 4)
    return new DOMRect(m, top, innerWidth - 2 * m, innerHeight - top - m)
  }

  /** The preview's box: `aspect`, covering the window, centred. */
  const cover = (win: DOMRect, aspect: number): DOMRect => {
    const width = Math.max(win.width, win.height * aspect)
    const height = width / aspect
    return new DOMRect((win.width - width) / 2, (win.height - height) / 2, width, height)
  }

  /** The window clipped to `rect` (screen px), corners `radius`. */
  const clip = (win: DOMRect, rect: DOMRect, radius: number): string =>
    `inset(${rect.top - win.top}px ${win.right - rect.right}px ${win.bottom - rect.bottom}px ${rect.left - win.left}px round ${radius}px)`

  /** The transform that lays the preview's box `box` (window px) over `rect` (screen px) as the tile shows it. */
  const onto = (win: DOMRect, box: DOMRect, rect: DOMRect): string => {
    const scale = Math.max(rect.width / box.width, rect.height / box.height)
    const dx = rect.left + rect.width / 2 - (win.left + box.left + box.width / 2)
    const dy = rect.top + rect.height / 2 - (win.top + box.top + box.height / 2)
    return `translate(${dx}px, ${dy}px) scale(${scale})`
  }

  const place = (el: HTMLElement, rect: DOMRect): void => {
    el.style.left = `${rect.x}px`
    el.style.top = `${rect.y}px`
    el.style.width = `${rect.width}px`
    el.style.height = `${rect.height}px`
  }

  /** Runs the window between the tile and full size; `growing` false runs it back. */
  const animate = (state: Open, growing: boolean): Animation[] => {
    const { win, shown, cover: tileCover } = state
    const box = win.getBoundingClientRect()
    const tile = tileCover.getBoundingClientRect()
    const inner = cover(box, state.aspect)
    const radius = Number.parseFloat(getComputedStyle(tileCover).borderTopLeftRadius) || 0
    const small = {
      clip: clip(box, tile, radius),
      transform: onto(box, inner, tile),
      filter: SHARP,
    }
    const large = {
      // The window's own corners (continuous where supported: the clip only approximates them).
      clip: clip(box, box, Number.parseFloat(getComputedStyle(win).borderTopLeftRadius) || 14),
      transform: `scale(${BLEED})`,
      filter: BLUR,
    }
    const [a, b] = growing
      ? [small, large]
      : [large, small]
    const spring = springTiming()
    const timing: KeyframeAnimationOptions = {
      duration: media.reducedMotion.matches
        ? 0
        : spring.duration,
      easing: spring.easing,
      fill: 'forwards',
    }
    for (const animation of state.animations)
      animation.cancel()
    return [
      win.animate({
        clipPath: [a.clip, b.clip],
      }, timing),
      shown.animate({
        transform: [a.transform, b.transform],
      }, timing),
      // Blur follows the growth at an even pace, not front-loaded as the movement is.
      shown.animate({
        filter: [a.filter, b.filter],
      }, { ...timing, easing: 'ease-in-out' }),
    ]
  }

  const onResize = (): void => {
    if (!current)
      return
    const { win, shown, aspect } = current
    const rect = stage()
    place(win, rect)
    place(shown, cover(rect, aspect))
    for (const animation of current.animations) {
      // A cancelled one (the clip, once grown) stays cancelled.
      if (animation.playState !== 'idle')
        animation.finish()
    }
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  /** The page behind stays put; scrolling inside the toy goes to the toy. */
  const hold = (e: Event): void => {
    if (e.target === current?.layer || e.target === current?.backdrop) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  function open(tile: HTMLAnchorElement, url: string): void {
    if (current)
      return
    const tileCover = tile.querySelector<HTMLElement>('.cover')
    if (!tileCover)
      return
    const from = tileCover.getBoundingClientRect()
    const to = stage()
    const name = tile.querySelector('.toy-name')?.textContent ?? ''
    const poster = tileCover.querySelector('img')
    const video = tileCover.classList.contains('playing')
      ? tileCover.querySelector('video')
      : null
    const contain = tileCover.classList.contains('contain')
    // The preview keeps its own proportions (so it's never cropped differently from the tile); a
    // contained thumbnail keeps the tile's, padding and all.
    const aspect = contain
      ? from.width / from.height
      : video?.videoWidth
        ? video.videoWidth / video.videoHeight
        : poster?.naturalWidth
          ? poster.naturalWidth / poster.naturalHeight
          : from.width / from.height

    const backdrop = document.createElement('div')
    backdrop.className = 'theater-backdrop'

    const layer = document.createElement('div')
    layer.className = 'theater viewer'
    layer.setAttribute('role', 'dialog')
    layer.setAttribute('aria-modal', 'true')
    layer.setAttribute('aria-label', name)

    const bar = document.createElement('div')
    bar.className = 'viewer-bar'
    bar.style.left = `${to.x}px`
    bar.style.right = `${innerWidth - to.right}px`
    bar.style.height = `${to.y}px`
    const title = document.createElement('span')
    title.className = 'viewer-title'
    title.textContent = name
    const host = document.createElement('span')
    host.className = 'viewer-host'
    host.textContent = new URL(tile.href).host
    title.append(host)
    const external = document.createElement('a')
    external.className = 'viewer-btn'
    external.href = tile.href
    external.target = '_blank'
    external.rel = 'noopener noreferrer'
    external.title = ''
    setLabel(external, 'openNewTab')
    external.innerHTML = OPEN_ICON
    external.addEventListener('click', () => close())
    const shut = document.createElement('button')
    shut.type = 'button'
    shut.className = 'viewer-btn'
    shut.title = ''
    setLabel(shut, 'close')
    shut.innerHTML = CLOSE_ICON
    shut.addEventListener('click', () => close())
    bar.append(title, external, shut)

    const win = document.createElement('div')
    win.className = `viewer-window${contain
      ? ' contain'
      : ''}`
    win.style.background = getComputedStyle(tileCover).backgroundColor
    place(win, to)
    const shown = document.createElement('div')
    shown.className = 'viewer-media'
    place(shown, cover(to, aspect))
    if (poster?.currentSrc) {
      const img = document.createElement('img')
      img.src = poster.currentSrc
      img.alt = ''
      shown.append(img)
    }
    const frame = document.createElement('iframe')
    frame.className = 'viewer-frame'
    frame.title = name
    frame.allow = 'fullscreen; clipboard-write; autoplay; gamepad; accelerometer; gyroscope'
    win.append(shown, frame)

    layer.append(bar, win)
    layer.addEventListener('click', (e) => {
      if (e.target === layer)
        close()
    })
    layer.addEventListener('wheel', hold, { passive: false })
    layer.addEventListener('touchmove', hold, { passive: false })

    const state: Open = {
      tile,
      cover: tileCover,
      backdrop,
      layer,
      win,
      shown,
      frame,
      video,
      aspect,
      animations: [],
    }
    current = state

    document.body.append(backdrop, layer)
    if (video)
      move(shown, video, null)
    tileCover.style.visibility = 'hidden'
    // Started in the same task, so the window is first painted already clipped to the tile.
    state.animations = animate(state, true)

    // The toy loads while the window grows, and blurs in over the preview once both are done.
    let loaded = false
    let grown = false
    const reveal = (): void => {
      if (!grown || !loaded || current !== state)
        return
      win.classList.add('loaded')
      frame.addEventListener('transitionend', (e) => {
        if (e.propertyName === 'filter' && current === state) {
          win.classList.add('settled')
          video?.pause()
        }
      })
    }
    frame.addEventListener('load', () => {
      loaded = true
      reveal()
    }, { once: true })
    void state.animations[0]!.finished.then(() => {
      grown = true
      // Grown: the window's own (continuous) corners clip it from here, not the round clip-path.
      if (current === state)
        state.animations[0]!.cancel()
      reveal()
    }, () => {})
    frame.src = url

    requestAnimationFrame(() => {
      backdrop.classList.add('shown')
      layer.classList.add('shown')
    })
    lenis?.stop()
    addEventListener('resize', onResize)
    document.addEventListener('keydown', onKey)
    shut.focus({ preventScroll: true })
  }

  function close(): void {
    const state = current
    if (!state)
      return
    current = undefined
    const { tile, cover: tileCover, backdrop, layer, win, frame, video } = state
    removeEventListener('resize', onResize)
    document.removeEventListener('keydown', onKey)

    // The toy blurs away and the preview comes back sharp as the window shrinks into the tile.
    if (video)
      void video.play().catch(() => {})
    win.classList.remove('loaded', 'settled')
    frame.style.pointerEvents = 'none'
    layer.classList.remove('shown')
    backdrop.classList.remove('shown')
    // Still growing: run the same motion back from where it is, without a jump.
    if (state.animations.some(a => a.playState === 'running'))
      state.animations.forEach(a => a.reverse())
    else
      state.animations = animate(state, false)
    const done = (): void => {
      if (video)
        move(tileCover, video, null)
      tileCover.style.visibility = ''
      layer.remove()
      backdrop.remove()
      lenis?.start()
    }
    void state.animations[0]!.finished.then(done, done)
    tile.focus({ preventScroll: true })
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return
    const tile = (e.target as Element).closest?.<HTMLAnchorElement>('a.toy[data-embed]')
    if (!tile)
      return
    e.preventDefault()
    open(tile, tile.dataset.embed!)
  })
}
