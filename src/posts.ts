import type Lenis from 'lenis'
import type { Glass, GlassShape } from './glass'
import type { Theater } from './theater'
import { setLabel } from './core/i18n'
import { media } from './core/media'
import { videoExtension } from './core/video'
import { Press } from './press'
import { createTheater } from './theater'

export interface Posts {
  cover: (on: boolean, tile?: HTMLElement) => void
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
/** CSS px the glass canvas runs past the card on every side (matches .pc-glass in home.css). */
const BLEED = 1
/** The arrow keys and skip buttons move by this much, seconds. */
const SKIP_S = 10

const HOVER = matchMedia('(hover: hover)')

/** The video playing now: starting another pauses it. */
let playing: HTMLVideoElement | undefined
let covered = false
let pausedByEgg: HTMLVideoElement | undefined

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
  function resume(): void {
    if (!covered && !document.hidden && pausedByEgg && !pausedByEgg.closest('[inert]')) {
      if (playing === pausedByEgg && pausedByEgg.isConnected && !pausedByEgg.ended)
        void pausedByEgg.play().catch(() => {})
      pausedByEgg = undefined
    }
  }
  document.addEventListener('visibilitychange', resume)
  if (players.length) {
    // The renderer and its shaders load on their own, after the page is up.
    void import('./glass').then(({ Glass }) => {
      const glass = Glass.create()
      if (glass)
        players.forEach(p => p.useGlass(glass))
    })
  }
  return {
    cover(on, tile) {
      if (tile && (!playing || !tile.contains(playing)))
        return
      if (!tile)
        covered = on
      if (on && playing && !playing.paused) {
        pausedByEgg = playing
        playing.pause()
      }
      resume()
    },
    syncTheme: () => players.forEach(p => p.restyle()),
  }
}

interface Layout {
  /** Scale of every length against the iOS player's 360 pt layout. */
  s: number
  rects: Record<'center' | 'back' | 'forward' | 'full' | 'mute' | 'bar', GlassShape>
}

const ROUND_KEYS = [
  'center',
  'back',
  'forward',
  'full',
  'mute',
] as const
type RoundKey = typeof ROUND_KEYS[number]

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
  /** The box as laid out, fractional and untransformed (clientWidth rounds, a rect is transformed). */
  private size = { width: 0, height: 0 }
  private background: [number, number, number, number] = [0, 0, 0, 1]

  /** Controls shown, 0…1, and where it's heading. */
  private shown = 0
  private target = 0
  private hovering = false
  private scrubbing = false
  /** Was playing when a drag on the track began: plays again once it's let go. */
  private resume = false
  private idleTimer?: ReturnType<typeof setTimeout>
  private frame = 0
  private last = 0
  /** The scene must be drawn again though nothing moves. */
  private dirty = true

  private readonly theater: Theater
  /** The round buttons, each held down and let go with its own springs. */
  private readonly presses = new Map<RoundKey, Press>(ROUND_KEYS.map(key => [
    key,
    new Press(),
  ]))

  constructor(private readonly root: HTMLElement, lenis: Lenis | null) {
    this.theater = createTheater(root, {
      lenis,
      onChange: (open) => {
        root.classList.toggle('full', open)
        setLabel(root.querySelector('.pc-full')!, open
          ? 'exitFullScreen'
          : 'fullScreen')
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
    new ResizeObserver(([entry]) => {
      if (entry)
        this.size = { width: entry.contentRect.width, height: entry.contentRect.height }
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
    for (const key of ROUND_KEYS)
      this.bindPress(key)

    on(track, 'pointerdown', (e) => {
      if (!this.video?.duration)
        return
      this.scrubbing = true
      track.setPointerCapture(e.pointerId)
      // As on iOS: the video holds still under the finger and plays on from where it's let go.
      this.resume = !this.video.paused
      if (this.resume)
        this.video.pause()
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
      if (this.resume) {
        this.resume = false
        void this.video?.play().catch(() => {})
      }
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

  /** Held down, the button's glass swells, lights up and follows the finger (src/press.ts). */
  private bindPress(key: RoundKey): void {
    const button = this.root.querySelector<HTMLElement>(`.pc-${key}`)!
    const press = this.presses.get(key)!
    let cancelled = false
    const at = (e: PointerEvent): { x: number, y: number } => {
      // In box px, whatever transform the card is under (growing into the theater).
      const r = this.root.getBoundingClientRect()
      const kx = (this.size.width || r.width) / r.width
      const ky = (this.size.height || r.height) / r.height
      return { x: (e.clientX - r.left) * kx, y: (e.clientY - r.top) * ky }
    }
    const shape = (): GlassShape | undefined => this.layout?.rects[key]
    // The pointer held down, if any. Moves and the let-go are listened for on the window as well as
    // through capture: however the press ends (let go off the card, off the window, the capture
    // lost, the window left), it ends, and never stays held.
    let held: number | undefined
    let last = { x: 0, y: 0 }
    const move = (e: PointerEvent): void => {
      const rect = shape()
      if (e.pointerId !== held || !rect)
        return
      last = at(e)
      press.move(rect, last.x, last.y)
      this.run()
    }
    const release = (e: Event): void => {
      if (held === undefined)
        return
      if (e instanceof PointerEvent && e.type !== 'lostpointercapture' && e.pointerId !== held)
        return
      held = undefined
      removeEventListener('pointermove', move, true)
      removeEventListener('pointerup', release, true)
      removeEventListener('pointercancel', release, true)
      removeEventListener('blur', release)
      if (e instanceof PointerEvent && e.type === 'pointerup')
        last = at(e)
      const inside = press.up(shape(), last.x, last.y)
      cancelled = !inside || e.type !== 'pointerup'
      this.run()
    }
    button.addEventListener('pointerdown', (e) => {
      const rect = shape()
      if (e.button !== 0 || !rect || held !== undefined)
        return
      held = e.pointerId
      try {
        button.setPointerCapture(e.pointerId)
      }
      catch {}
      last = at(e)
      press.down(rect, last.x, last.y)
      cancelled = false
      addEventListener('pointermove', move, true)
      addEventListener('pointerup', release, true)
      addEventListener('pointercancel', release, true)
      addEventListener('blur', release)
      this.show()
      this.run()
    })
    button.addEventListener('lostpointercapture', release)
    // Dragged off and let go: no press, as on iOS.
    button.addEventListener('click', (e) => {
      if (cancelled) {
        cancelled = false
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }, { capture: true })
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
      if (covered || video.closest('[inert]')) {
        pausedByEgg = video
        video.pause()
        return
      }
      this.root.classList.add('playing')
      this.label()
      this.rest()
      this.run()
    })
    video.addEventListener('pause', () => {
      // Held for a drag on the track: still playing, as far as the controls go.
      if (this.resume) {
        this.redraw()
        return
      }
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
      setLabel(this.root.querySelector('.pc-mute')!, video.muted
        ? 'unmute'
        : 'mute')
    })
    this.image.after(video)
    this.video = video
    this.root.classList.add('started')
    this.place()
    return video
  }

  private label(): void {
    setLabel(this.center, this.paused
      ? 'play'
      : 'pause')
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
    const dt = Math.max(0, now - this.last) / 1000
    const step = media.reducedMotion.matches
      ? 1
      : (now - this.last) / FADE_MS
    this.last = now
    let pressing = false
    for (const press of this.presses.values()) {
      if (press.step(dt))
        pressing = true
    }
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
    this.paint(moving || this.dirty || pressing, live)
    // One more frame once the springs settle, to draw them at rest.
    this.dirty = pressing
    if (this.shown !== this.target || (live && this.shown > 0) || pressing)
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
    for (const [key, press] of this.presses)
      root.querySelector<HTMLElement>(`.pc-${key}`)!.style.setProperty('--press', press.transform || 'none')

    const { canvas, glass, layout } = this
    if (!canvas || !glass || !layout || shown === 0 || (!changed && !live))
      return
    const video = this.video
    const source = video && video.readyState >= 2
      ? video
      : this.image
    const rects = this.started
      ? Object.values(layout.rects)
      : [layout.rects.center]
    const shapes = rects.map(r => this.presses.get(r.key as RoundKey)?.apply(r) ?? r)
    try {
      glass.scene({
        target: canvas,
        source,
        fresh: source === video,
        box: this.size,
        bleed: BLEED,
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
    const w = this.size.width || this.root.clientWidth
    const h = this.size.height || this.root.clientHeight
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
