import type Lenis from 'lenis'
import type { Glass, GlassShape } from './glass'
import type { Theater } from './theater'
import { media } from './core/media'
import { videoExtension } from './core/video'
import { createTheater } from './theater'

export interface Posts {
  /** Theme changed: the card's letterbox colour may have too. */
  syncTheme: () => void
}

/** Light left in the video under the controls, as the iOS player dims it (measured: × 0.6). */
const DIM = 0.6
/** The glass's dark tint, so white glyphs read on a white frame too. */
const TINT: [number, number, number, number] = [0, 0, 0, 0.4]
/** Controls fade in and out over this long. */
const FADE_MS = 200
/** While playing, controls hide after the pointer rests this long. */
const IDLE_MS = 3000
/** The arrow keys and skip buttons move by this much, seconds. */
const SKIP_S = 10

const HOVER = matchMedia('(hover: hover)')

/**
 * Post cards play their video in place with our own controls, laid out as the iOS 27 video player
 * lays its own (measured on the simulator, on a 360 pt wide video), on Hanmo's dark glass drawn
 * from the video under it each frame. Until the video starts, only the centre button shows.
 *
 * Controls show while the pointer is over the card and hide when it leaves; while playing they
 * also hide after the pointer rests. On touch a tap shows or hides them. Only one post plays at
 * a time.
 */
export function setupPosts({ lenis }: { lenis: Lenis | null }): Posts {
  const roots = [
    ...document.querySelectorAll<HTMLElement>('[data-post-video]'),
  ]
  const players = roots.map(root => new Player(root, lenis))
  if (players.length) {
    // The renderer and its shaders load on their own, after the page is up.
    void import('./glass').then(({ Glass }) => {
      const glass = Glass.create()
      if (glass)
        players.forEach(p => p.useGlass(glass))
    })
  }
  return {
    syncTheme: () => players.forEach(p => p.restyle()),
  }
}

/** The video playing now: starting another pauses it. */
let playing: HTMLVideoElement | undefined

interface Layout {
  /** Scale of every length against the iOS player's 360 pt layout. */
  s: number
  rects: Record<'center' | 'back' | 'forward' | 'full' | 'mute' | 'bar', GlassShape>
}

class Player {
  private readonly image: HTMLImageElement
  private readonly controls: HTMLElement
  private readonly center: HTMLButtonElement
  private readonly track: HTMLElement
  private readonly fill: HTMLElement
  private readonly time: HTMLElement
  private readonly left: HTMLElement
  private video?: HTMLVideoElement
  private glass?: Glass
  private canvas?: HTMLCanvasElement
  private layout?: Layout
  private background: [number, number, number, number] = [0, 0, 0, 1]

  /** Controls shown, 0…1, and where it's heading. */
  private shown = 0
  private target = 0
  private hovering = false
  private scrubbing = false
  private idleTimer?: ReturnType<typeof setTimeout>
  private frame = 0
  private last = 0
  /** The scene must be drawn again though nothing moves. */
  private dirty = true

  private readonly theater: Theater

  constructor(private readonly root: HTMLElement, lenis: Lenis | null) {
    this.theater = createTheater(root, {
      lenis,
      onChange: (open) => {
        root.classList.toggle('full', open)
        root.querySelector('.pc-full')!.setAttribute('aria-label', open ? 'Exit full screen' : 'Full screen')
      },
    })
    this.image = root.querySelector('img')!
    this.controls = root.querySelector('.pc')!
    this.center = root.querySelector('.pc-center')!
    this.track = root.querySelector('.pc-track')!
    this.fill = root.querySelector('.pc-fill')!
    this.time = root.querySelector('.pc-time')!
    this.left = root.querySelector('.pc-left')!
    root.tabIndex = -1
    this.bind()
    new ResizeObserver(() => {
      this.place()
      this.redraw()
    }).observe(root)
    this.place()
    this.restyle()
    if (!HOVER.matches)
      this.show()
  }

  private get started(): boolean {
    return !!this.video
  }

  private get paused(): boolean {
    return !this.video || this.video.paused
  }

  useGlass(glass: Glass): void {
    this.image.decode().then(() => {
      this.glass = glass
      const canvas = document.createElement('canvas')
      canvas.className = 'pc-glass'
      canvas.setAttribute('aria-hidden', 'true')
      this.controls.before(canvas)
      this.canvas = canvas
      this.root.classList.add('glass')
      this.redraw()
    }, () => {})
  }

  /** The card's colour (letterboxing) and anything else the theme decides. */
  restyle(): void {
    this.background = premultiplied(getComputedStyle(this.root).backgroundColor)
    this.redraw()
  }

  // MARK: Events

  private bind(): void {
    const { root, center, track } = this
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void =>
      el.addEventListener(type, fn)

    on(root, 'pointerenter', (e) => {
      if (e.pointerType !== 'mouse')
        return
      this.hovering = true
      this.show()
    })
    on(root, 'pointermove', (e) => {
      if (e.pointerType === 'mouse')
        this.show()
    })
    on(root, 'pointerleave', (e) => {
      if (e.pointerType !== 'mouse')
        return
      this.hovering = false
      if (!this.scrubbing)
        this.hide()
    })
    // A click on the video itself, not a control.
    on(root, 'click', (e) => {
      if ((e.target as HTMLElement).closest('.pc-btn, .pc-bar'))
        return
      // Mouse (or keyboard): play or pause, as a click on a video does. Touch: show or hide the controls.
      if (HOVER.matches || e.detail === 0)
        this.toggle()
      else if (this.target > 0)
        this.hide()
      else
        this.show()
    })
    on(root, 'keydown', e => this.key(e))
    on(root, 'focusin', () => this.show())
    on(root, 'focusout', (e) => {
      if (!root.contains(e.relatedTarget as Node | null) && !this.hovering)
        this.hide()
    })

    on(center, 'click', () => this.toggle())
    on(root.querySelector('.pc-back')!, 'click', () => this.skip(-SKIP_S))
    on(root.querySelector('.pc-forward')!, 'click', () => this.skip(SKIP_S))
    on(root.querySelector('.pc-mute')!, 'click', () => {
      if (this.video)
        this.video.muted = !this.video.muted
    })
    on(root.querySelector('.pc-full')!, 'click', () => this.fullscreen())

    on(track, 'pointerdown', (e) => {
      if (!this.video?.duration)
        return
      this.scrubbing = true
      track.setPointerCapture(e.pointerId)
      this.seekTo(e)
      this.show()
    })
    on(track, 'pointermove', (e) => {
      if (this.scrubbing)
        this.seekTo(e)
    })
    const release = (): void => {
      if (!this.scrubbing)
        return
      this.scrubbing = false
      if (HOVER.matches && !this.hovering)
        this.hide()
      else
        this.show()
    }
    on(track, 'pointerup', release)
    on(track, 'pointercancel', release)
    on(track, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        this.skip(e.key === 'ArrowLeft'
          ? -5
          : 5)
      }
    })
  }

  private key(e: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
      ' ': () => this.toggle(),
      'k': () => this.toggle(),
      'ArrowLeft': () => this.skip(-SKIP_S),
      'ArrowRight': () => this.skip(SKIP_S),
      'm': () => this.video && (this.video.muted = !this.video.muted),
      'f': () => this.fullscreen(),
    }
    const action = actions[e.key]
    // Space and Enter on a button press it already.
    if (!action || (e.key === ' ' && (e.target as HTMLElement).closest('button')))
      return
    e.preventDefault()
    action()
    this.show()
  }

  // MARK: Playback

  private toggle(): void {
    const video = this.ensureVideo()
    if (video.paused || video.ended)
      void video.play().catch(() => {})
    else
      video.pause()
  }

  private skip(by: number): void {
    const video = this.video
    if (!video?.duration)
      return
    video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + by))
    this.show()
  }

  private seekTo(e: PointerEvent): void {
    const video = this.video!
    const r = this.track.getBoundingClientRect()
    const at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    video.currentTime = at * video.duration
    this.tickTime()
  }

  /** Grows the card into the middle of the window over the dimmed page (see theater.ts). */
  private fullscreen(): void {
    this.theater.toggle()
  }

  private ensureVideo(): HTMLVideoElement {
    if (this.video)
      return this.video
    const video = document.createElement('video')
    video.className = 'pc-video'
    video.playsInline = true
    video.preload = 'auto'
    video.disablePictureInPicture = true
    // Its frames are read into WebGL for the glass: the media host must allow it (CORS).
    if (this.glass)
      video.crossOrigin = 'anonymous'
    const src = this.root.dataset.postVideo! + videoExtension()
    video.src = src
    video.addEventListener('error', () => {
      // No CORS from the host: play it anyway, with plain controls.
      if (video.crossOrigin === null)
        return
      video.removeAttribute('crossorigin')
      this.dropGlass()
      video.src = src
      void video.play().catch(() => {})
    }, { once: true })
    video.addEventListener('play', () => {
      if (playing && playing !== video)
        playing.pause()
      playing = video
      this.root.classList.add('playing')
      this.label()
      this.rest()
      this.run()
    })
    video.addEventListener('pause', () => {
      this.root.classList.remove('playing')
      this.label()
      clearTimeout(this.idleTimer)
      if (this.hovering || !HOVER.matches || this.root.contains(document.activeElement))
        this.show()
      this.redraw()
    })
    video.addEventListener('loadeddata', () => {
      this.root.classList.add('loaded')
      this.redraw()
    })
    video.addEventListener('seeked', () => this.redraw())
    video.addEventListener('timeupdate', () => this.tickTime())
    video.addEventListener('durationchange', () => this.tickTime())
    video.addEventListener('volumechange', () => {
      this.root.classList.toggle('muted', video.muted)
      this.root.querySelector('.pc-mute')!.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute')
    })
    this.image.after(video)
    this.video = video
    this.root.classList.add('started')
    this.place()
    return video
  }

  private label(): void {
    this.center.setAttribute('aria-label', this.paused ? 'Play' : 'Pause')
  }

  private tickTime(): void {
    const video = this.video
    if (!video)
      return
    const total = Number.isFinite(video.duration)
      ? video.duration
      : 0
    const now = video.currentTime
    this.time.textContent = clock(now)
    this.left.textContent = `-${clock(Math.max(0, total - now))}`
    this.fill.style.width = `${total
      ? (now / total) * 100
      : 0}%`
    this.track.setAttribute('aria-valuemax', String(Math.round(total)))
    this.track.setAttribute('aria-valuenow', String(Math.round(now)))
    this.track.setAttribute('aria-valuetext', `${clock(now)} of ${clock(total)}`)
  }

  // MARK: Showing and hiding

  private show(): void {
    this.target = 1
    this.rest()
    this.run()
  }

  private hide(): void {
    clearTimeout(this.idleTimer)
    this.target = 0
    this.run()
  }

  /** While playing, hide again once the pointer rests. */
  private rest(): void {
    clearTimeout(this.idleTimer)
    if (!this.paused && this.target > 0) {
      this.idleTimer = setTimeout(() => {
        if (!this.scrubbing && !this.paused)
          this.hide()
      }, IDLE_MS)
    }
  }

  private redraw(): void {
    this.dirty = true
    this.run()
  }

  /** Runs the frame loop until there's nothing left to animate or draw. */
  private run(): void {
    if (this.frame)
      return
    this.last = performance.now()
    this.frame = requestAnimationFrame(t => this.tick(t))
  }

  private tick(now: number): void {
    this.frame = 0
    const step = media.reducedMotion.matches
      ? 1
      : (now - this.last) / FADE_MS
    this.last = now
    const moving = this.shown !== this.target
    if (moving) {
      this.shown = this.target > this.shown
        ? Math.min(this.target, this.shown + step)
        : Math.max(this.target, this.shown - step)
    }
    const video = this.video
    const live = !!video && !video.paused
    if (live)
      this.tickTime()
    this.paint(moving || this.dirty, live)
    this.dirty = false
    if (this.shown !== this.target || (live && this.shown > 0))
      this.frame = requestAnimationFrame(t => this.tick(t))
  }

  /** `changed`: the controls moved or something asked for a redraw; `live`: a new video frame. */
  private paint(changed: boolean, live: boolean): void {
    const { shown, root } = this
    // On touch, before the video starts, the button shows over the poster as it is.
    const dimming = HOVER.matches || this.started
      ? shown
      : 0
    root.style.setProperty('--pc-shown', String(shown))
    root.style.setProperty('--pc-dim', String(dimming))
    root.classList.toggle('controls', shown > 0)

    const { canvas, glass, layout } = this
    if (!canvas || !glass || !layout || shown === 0 || (!changed && !live))
      return
    const video = this.video
    const source = video && video.readyState >= 2
      ? video
      : this.image
    const shapes = this.started
      ? Object.values(layout.rects)
      : [layout.rects.center]
    try {
      glass.scene({
        target: canvas,
        source,
        fresh: source === video,
        box: { width: root.clientWidth, height: root.clientHeight },
        background: this.background,
        dim: 1 - (1 - DIM) * dimming,
        strength: shown,
        tint: TINT,
        shapes,
      })
    }
    catch (error) {
      console.warn(error)
      this.dropGlass()
    }
  }

  /** Back to plain controls (no WebGL, or a video that can't be read). */
  private dropGlass(): void {
    this.canvas?.remove()
    this.canvas = undefined
    this.glass = undefined
    this.root.classList.remove('glass')
  }

  // MARK: Layout

  /** Places every control as the iOS player does, scaled to the card. */
  private place(): void {
    const w = this.root.clientWidth
    const h = this.root.clientHeight
    if (!w || !h)
      return
    const s = Math.min(1, Math.max(0.6, Math.min(w / 360, h / 210)))
    const m = 8 * s
    const circle = (key: string, d: number, cx: number, cy: number): GlassShape =>
      ({
        key,
        x: cx - d / 2,
        y: cy - d / 2,
        w: d,
        h: d,
        radius: d / 2,
      })
    const bar = 37 * s
    this.layout = {
      s,
      rects: {
        center: circle('center', 72 * s, w / 2, h / 2),
        back: circle('back', 52 * s, w / 2 - 82 * s, h / 2),
        forward: circle('forward', 52 * s, w / 2 + 82 * s, h / 2),
        full: circle('full', 38 * s, m + 19 * s, m + 19 * s),
        mute: circle('mute', 38 * s, w - m - 19 * s, m + 19 * s),
        bar: {
          key: 'bar',
          x: m,
          y: h - m - bar,
          w: w - 2 * m,
          h: bar,
          radius: bar / 2,
        },
      },
    }
    this.root.style.setProperty('--pc-s', String(s))
    for (const [name, r] of Object.entries(this.layout.rects)) {
      const el = this.root.querySelector<HTMLElement>(`.pc-${name}`)!
      Object.assign(el.style, {
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.w}px`,
        height: `${r.h}px`,
      })
    }
  }
}

function clock(seconds: number): string {
  const t = Math.floor(seconds)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

/** Any CSS colour as premultiplied RGBA 0…1, read back from a 1×1 canvas. */
function premultiplied(color: string): [number, number, number, number] {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  ctx.canvas.width = 1
  ctx.canvas.height = 1
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
  const k = a / 255 / 255
  return [r * k, g * k, b * k, a / 255]
}
