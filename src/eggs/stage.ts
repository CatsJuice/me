import type { Tick } from '../core/loop'
import { addTick } from '../core/loop'
import { media } from '../core/media'
import { detectTier } from '../core/quality'
import { springAt, springDuration } from '../core/spring'
import { isDark } from '../core/theme'
import { Sfx } from './sfx'

export type PieceKind = 'card' | 'text' | 'chrome'

/** What counts as each kind of piece. The egg button and the sound switch are never lent out. */
const KINDS: Record<PieceKind, string> = {
  card: '.toys > li, .posts > li, .app-item',
  text: '.label, .job',
  chrome: '.bar-name, .bar-actions > :not(#egg, #sound)',
}

/** Text whose box spans its column: shrunk to the text while lent out, so it moves as a word. */
const FIT = '.label, .bar-name'

/**
 * One of the page's elements, lent to an egg. The egg moves it by writing `x`, `y` (offset of its
 * centre from home, CSS px), `angle` (rad), `scale` and `opacity`; the stage paints those once a
 * frame as a transform on top of the element's own, so the element keeps its place in the layout
 * (and its video keeps playing).
 */
export interface Piece {
  el: HTMLElement
  kind: PieceKind
  /** The resting box, viewport px: centre and size. */
  home: { x: number, y: number, w: number, h: number }
  x: number
  y: number
  angle: number
  /** Tilt out of the screen, rad: about the piece's horizontal axis (top away) and vertical axis (right away). */
  tiltX: number
  tiltY: number
  scale: number
  opacity: number
  /** Stacking, above the page's own content; higher draws on top. */
  z: number
}

export interface Layer2D {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  /** Device pixels per CSS px; the context is already scaled, so draw in CSS px. */
  dpr: number
}

export interface LayerGL {
  canvas: HTMLCanvasElement
  gl: WebGL2RenderingContext
  dpr: number
}

export interface LayerOptions {
  /** Canvas extent from the left of the viewport, in CSS px. */
  width?: number
  /** Canvas extent from the top of the viewport, in CSS px. */
  height?: number
  /** 'back' sits behind the page's content (over its background), 'front' over everything. */
  place?: 'back' | 'front'
  /** Device pixel ratio cap; full-screen shaders want less. */
  maxDpr?: number
  /** Fade-in, ms. */
  fade?: number
}

/**
 * Everything an egg plays with. The stage lends out the page's elements as pieces, hands out
 * canvases, frame callbacks and listeners, restyles elements on request, and takes all of it
 * back when the egg ends, easing every piece home first.
 */
export class Stage {
  readonly width = window.innerWidth
  readonly height = window.innerHeight
  readonly maxDpr = detectTier().maxDpr
  readonly reduced = media.reducedMotion.matches
  private readonly fastForward = new AbortController()
  readonly skip = this.fastForward.signal
  /** Whether the page is in its dark theme right now (it can change while an egg runs). */
  get dark(): boolean {
    return isDark()
  }

  /** Aborted when the egg ends: pass it to async work, or check `ended`. */
  readonly signal: AbortSignal

  private readonly abort = new AbortController()
  private readonly lent = new Map<HTMLElement, Piece>()
  private readonly painted = new WeakMap<Piece, Piece>()
  private readonly concealed = new Set<HTMLElement>()
  private readonly disabled = new Set<HTMLElement>()
  /** Each restyled element's inline values from before the egg, per property. */
  private readonly originals = new Map<HTMLElement, Map<string, string>>()
  private readonly layers: HTMLElement[] = []
  private readonly faded: HTMLElement[] = []
  private eggTicks: (() => void)[] = []
  private readonly own: (() => void)[] = []
  private trauma = 0
  private shakeX = 0
  private shakeY = 0

  constructor(private readonly finish: () => void, private readonly cover: (on: boolean, tile?: HTMLElement) => void) {
    this.signal = this.abort.signal
    this.own.push(addTick((_, dt) => this.paint(dt), 10))
  }

  /** The user asked to skip the rest of the exit, including the return spring. */
  skipExit(): void {
    this.fastForward.abort()
  }

  /** Register disposal before any async scene preparation can be cancelled. */
  sfx(): Sfx {
    const sound = new Sfx()
    this.signal.addEventListener('abort', () => sound.dispose(), { once: true })
    return sound
  }

  disable(el: HTMLElement): void {
    if (!el.inert) {
      el.inert = true
      this.disabled.add(el)
    }
  }

  get ended(): boolean {
    return this.signal.aborted
  }

  /** Ends the egg from inside it (as the egg button or Esc would). */
  end(): void {
    this.finish()
  }

  /**
   * The page's elements of these kinds, lent out as pieces. By default only those on screen
   * (the page doesn't scroll while an egg plays). Asking twice gives the same pieces.
   */
  pieces(kinds: PieceKind[] = ['card', 'text', 'chrome'], { onScreen = true } = {}): Piece[] {
    // Measure in batches. Interleaving each tile's styles with the next one's
    // offsetParent/getBoundingClientRect forces a new style pass per tile.
    const items = kinds.flatMap(kind => Array.from(document.querySelectorAll<HTMLElement>(KINDS[kind]), el => ({ kind, el })))
    const visible = items.filter(({ el }) => this.lent.has(el) || el.offsetParent !== null)
    for (const { el } of visible) {
      if (!this.lent.has(el) && el.matches(FIT))
        this.style(el, { width: 'fit-content' })
    }

    const out: Piece[] = []
    const restore: HTMLElement[] = []
    const fresh: { el: HTMLElement, position: string }[] = []
    for (const { kind, el } of visible) {
      const had = this.lent.get(el)
      if (had) {
        out.push(had)
        continue
      }
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || (onScreen && (r.bottom < 0 || r.top > this.height || r.right < 0 || r.left > this.width))) {
        if (el.matches(FIT))
          restore.push(el)
        continue
      }
      const position = getComputedStyle(el).position === 'static'
        ? 'relative'
        : el.style.position
      fresh.push({ el, position })
      const piece: Piece = {
        el,
        kind,
        home: {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          w: r.width,
          h: r.height,
        },
        x: 0,
        y: 0,
        angle: 0,
        tiltX: 0,
        tiltY: 0,
        scale: 1,
        opacity: 1,
        z: 1,
      }
      this.lent.set(el, piece)
      out.push(piece)
    }
    for (const el of restore)
      this.unstyle(el)
    for (const { el, position } of fresh) {
      this.style(el, {
        'position': position,
        'transition': 'none',
        'will-change': 'transform',
        'transform': el.style.transform,
        'opacity': el.style.opacity,
        'z-index': el.style.zIndex,
      })
    }
    return out
  }

  /** The piece an element belongs to, if it is lent out. */
  pieceOf(target: EventTarget | null): Piece | undefined {
    let el = target instanceof Element
      ? target
      : null
    while (el) {
      const piece = this.lent.get(el as HTMLElement)
      if (piece)
        return piece
      el = el.parentElement
    }
    return undefined
  }

  /** Sets inline styles (CSS property names) that go back to what they were when the egg ends. */
  style(el: HTMLElement, styles: Record<string, string>): void {
    let had = this.originals.get(el)
    if (!had)
      this.originals.set(el, had = new Map())
    for (const [prop, value] of Object.entries(styles)) {
      if (!had.has(prop))
        had.set(prop, el.style.getPropertyValue(prop))
      el.style.setProperty(prop, value)
    }
  }

  /** Fades elements out until the egg ends. */
  hide(target: string | Iterable<HTMLElement>, ms = 200): void {
    const els = typeof target === 'string'
      ? document.querySelectorAll<HTMLElement>(target)
      : target
    for (const el of els) {
      if (this.lent.has(el))
        continue
      this.disable(el)
      this.style(el, { transition: `opacity ${ms}ms ease-out`, opacity: '0' })
      this.faded.push(el)
    }
  }

  /** A 2D canvas covering the viewport, drawn in CSS px. */
  layer2d(options: LayerOptions = {}): Layer2D {
    const { canvas, dpr } = this.canvas(options)
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    return { canvas, ctx, dpr }
  }

  /** A WebGL2 canvas covering the viewport, or null without WebGL2. */
  layerGL(options: LayerOptions = {}): LayerGL | null {
    const { canvas, dpr } = this.canvas({ maxDpr: 1.5, ...options })
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
    })
    if (!gl) {
      canvas.remove()
      this.layers.pop()
      return null
    }
    return { canvas, gl, dpr }
  }

  /** Keep the page's input lock until the last card has returned, including its exit animation. */
  untilRestored(release: () => void): void {
    this.own.push(release)
  }

  /** Runs every frame until the egg ends. `dt` and `time` in seconds. */
  frame(fn: (dt: number, time: number) => void, order = 0): void {
    const tick: Tick = (time, dt) => fn(dt / 1000, time / 1000)
    this.eggTicks.push(addTick(tick, order))
  }

  /**
   * Limit expensive scene work to 60 Hz, without slowing the simulation.
   * Carry fractional frames on e.g. 90 or 144 Hz panels. Return 0 from
   * rate() to follow the pointer at the display's own cadence.
   */
  pacedFrame(fn: (dt: number) => void, rate?: () => number): void {
    let pending = 0
    let remainder = 0
    this.frame((dt) => {
      pending += dt
      remainder += dt
      const fps = rate?.() ?? 60
      const step = fps
        ? 1 / fps
        : 0
      if (remainder + 0.0005 < step)
        return
      remainder = step
        ? Math.min(step, remainder - step)
        : 0
      fn(pending)
      pending = 0
    })
  }

  /** An event listener, removed when the egg ends. */
  on<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void
  on<K extends keyof DocumentEventMap>(target: Document, type: K, fn: (e: DocumentEventMap[K]) => void, options?: AddEventListenerOptions): void
  on(target: EventTarget, type: string, fn: (e: any) => void, options: AddEventListenerOptions = {}): void {
    target.addEventListener(type, fn, { ...options, signal: this.signal })
  }

  /** Shakes the whole stage; `amount` in px, it dies away over about half a second. */
  shake(amount: number): void {
    if (!this.reduced)
      this.trauma = Math.max(this.trauma, amount)
  }

  /**
   * Calls `fn` whenever the page switches between light and dark while the egg runs (the toggle
   * or the system), with whether it is dark now.
   */
  theme(fn: (dark: boolean) => void): void {
    let was = isDark()
    const check = (): void => {
      const now = isDark()
      if (now !== was) {
        was = now
        fn(now)
      }
    }
    const watch = new MutationObserver(check)
    watch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', check, { signal: this.signal })
    this.signal.addEventListener('abort', () => watch.disconnect(), { once: true })
  }

  /** Waits, in seconds; resolves early (and harmlessly) if the egg ends. */
  wait(seconds: number): Promise<void> {
    if (this.ended || this.skip.aborted)
      return Promise.resolve()
    return new Promise((resolve) => {
      let id: ReturnType<typeof setTimeout>
      const done = (): void => {
        clearTimeout(id)
        this.signal.removeEventListener('abort', done)
        this.skip.removeEventListener('abort', done)
        resolve()
      }
      id = setTimeout(done, seconds * 1000)
      this.signal.addEventListener('abort', done)
      this.skip.addEventListener('abort', done)
    })
  }

  /**
   * Takes everything back: egg frames stop, pieces ease home, layers fade, styles return.
   * `instant` skips the easing (the page is about to lay itself out again anyway).
   */
  async dispose(instant = false): Promise<void> {
    this.abort.abort()
    for (const off of this.eggTicks)
      off()
    this.eggTicks = []
    this.trauma = 0
    const fade = this.layers.some(el => el.style.opacity !== '0') || this.faded.length > 0
    for (const el of this.layers) {
      el.style.transition = 'opacity 200ms ease-out'
      el.style.opacity = '0'
    }
    for (const el of this.faded)
      el.style.opacity = this.originals.get(el)?.get('opacity') ?? ''
    if (!instant && !this.reduced && !this.skip.aborted && !document.hidden)
      await this.goHome(fade)
    for (const el of this.layers)
      el.remove()
    for (const el of this.originals.keys())
      this.unstyle(el)
    for (const el of this.concealed) {
      el.inert = false
      this.cover(false, el)
    }
    this.concealed.clear()
    for (const el of this.disabled)
      el.inert = false
    this.disabled.clear()
    for (const off of this.own)
      off()
    this.lent.clear()
  }

  private unstyle(el: HTMLElement): void {
    for (const [prop, value] of this.originals.get(el) ?? [])
      el.style.setProperty(prop, value)
    this.originals.delete(el)
  }

  private goHome(fade: boolean): Promise<void> {
    const pieces = [
      ...this.lent.values(),
    ].filter(p => Math.abs(p.x) + Math.abs(p.y) > 0.05 || Math.abs(p.angle) + Math.abs(p.tiltX) + Math.abs(p.tiltY) > 0.0001 || p.scale !== 1 || p.opacity !== 1)
    if (!pieces.length && !fade)
      return Promise.resolve()
    const from = pieces.map(p => ({
      x: p.x,
      y: p.y,
      angle: wrapAngle(p.angle),
      tiltX: p.tiltX,
      tiltY: p.tiltY,
      scale: p.scale,
      opacity: p.opacity,
    }))
    // The ones furthest away set off first, so they all land at about the same time.
    const far = Math.max(1, ...from.map(f => Math.hypot(f.x, f.y)))
    const delays = from.map(f => 0.065 * (1 - Math.hypot(f.x, f.y) / far))
    const spring = { response: 0.36, damping: 0.88 }
    const duration = springDuration(spring)
    return new Promise((resolve) => {
      let t = 0
      let off: () => void
      const done = (): void => {
        off()
        this.skip.removeEventListener('abort', done)
        resolve()
      }
      off = addTick((_, dt) => {
        t += dt / 1000
        let settled = !fade || t >= 0.2
        pieces.forEach((p, i) => {
          const local = Math.max(0, t - delays[i]!)
          const k = springAt(spring, local)
          const f = from[i]!
          p.x = f.x * (1 - k)
          p.y = f.y * (1 - k)
          p.angle = f.angle * (1 - k)
          p.tiltX = f.tiltX * (1 - k)
          p.tiltY = f.tiltY * (1 - k)
          p.scale = f.scale + (1 - f.scale) * k
          p.opacity = f.opacity + (1 - f.opacity) * Math.min(1, local * 5)
          const moving = f.x || f.y || f.angle || f.tiltX || f.tiltY || f.scale !== 1
          if (local < (moving ? duration : 0.2))
            settled = false
        })
        if (settled)
          done()
      }, 0)
      this.skip.addEventListener('abort', done, { once: true })
    })
  }

  private paint(dt: number): void {
    const shaking = this.trauma > 0.05 || this.shakeX || this.shakeY
    if (this.trauma > 0.05) {
      this.shakeX = (Math.random() * 2 - 1) * this.trauma
      this.shakeY = (Math.random() * 2 - 1) * this.trauma
      this.trauma *= 0.88 ** (dt * 0.06)
    }
    else {
      this.trauma = 0
      this.shakeX = this.shakeY = 0
    }
    for (const p of this.lent.values()) {
      const x = p.x + this.shakeX
      const y = p.y + this.shakeY
      const prev = this.painted.get(p)
      if (prev?.opacity !== p.opacity) {
        // A swallowed tile can disappear by itself, without a full-screen scene.
        if (p.opacity === 0 && !p.el.closest('[inert]')) {
          p.el.inert = true
          this.concealed.add(p.el)
          this.cover(true, p.el)
        }
        else if (p.opacity > 0 && this.concealed.delete(p.el)) {
          p.el.inert = false
          this.cover(false, p.el)
        }
        p.el.style.opacity = p.opacity >= 1
          ? (this.originals.get(p.el)?.get('opacity') ?? '')
          : p.opacity.toFixed(3)
      }
      if (prev?.z !== p.z)
        p.el.style.zIndex = String(p.z)
      if (prev) {
        prev.opacity = p.opacity
        prev.z = p.z
        if (prev.x === x && prev.y === y && prev.angle === p.angle && prev.tiltX === p.tiltX && prev.tiltY === p.tiltY && prev.scale === p.scale)
          continue
        prev.x = x
        prev.y = y
        prev.angle = p.angle
        prev.tiltX = p.tiltX
        prev.tiltY = p.tiltY
        prev.scale = p.scale
      }
      else {
        this.painted.set(p, { ...p, x, y })
      }
      const was = this.originals.get(p.el)
      // After the element's own transform (masonry-flow places items with one), so the piece
      // turns about its own centre.
      p.el.style.transform = `${was?.get('transform') ?? ''} translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${p.angle.toFixed(4)}rad)${tilt(p)} scale(${p.scale.toFixed(4)})`
    }
    if (!shaking)
      return
    const shake = this.shakeX || this.shakeY
      ? `${this.shakeX.toFixed(2)}px ${this.shakeY.toFixed(2)}px`
      : ''
    for (const el of this.layers)
      el.style.translate = shake
  }

  private canvas({ place = 'front', maxDpr = 2, fade = 0, width = this.width, height = this.height }: LayerOptions): { canvas: HTMLCanvasElement, dpr: number } {
    const dpr = Math.min(devicePixelRatio || 1, this.maxDpr, maxDpr)
    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;pointer-events:none;z-index:${place === 'back'
      ? -1
      : 70};`
    if (fade) {
      canvas.style.opacity = '0'
      canvas.style.transition = `opacity ${this.reduced ? 160 : fade}ms ease-out`
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!this.ended)
          canvas.style.opacity = '1'
      }))
    }
    canvas.setAttribute('aria-hidden', 'true')
    document.body.append(canvas)
    this.layers.push(canvas)
    return { canvas, dpr }
  }
}

/** Out-of-screen tilt, in perspective; nothing for a flat piece. */
function tilt(p: Piece): string {
  if (!p.tiltX && !p.tiltY)
    return ''
  return ` perspective(${Math.round(Math.max(p.home.w, p.home.h) * 4)}px) rotateX(${p.tiltX.toFixed(4)}rad) rotateY(${p.tiltY.toFixed(4)}rad)`
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a))
}
