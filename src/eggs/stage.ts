import type { Tick } from '../core/loop'
import { addTick } from '../core/loop'
import { springAt } from '../core/spring'
import { isDark } from '../core/theme'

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
  /** Whether the page is in its dark theme right now (it can change while an egg runs). */
  get dark(): boolean {
    return isDark()
  }

  /** Aborted when the egg ends: pass it to async work, or check `ended`. */
  readonly signal: AbortSignal

  private readonly abort = new AbortController()
  private readonly lent = new Map<HTMLElement, Piece>()
  /** Each restyled element's inline values from before the egg, per property. */
  private readonly originals = new Map<HTMLElement, Map<string, string>>()
  private readonly layers: HTMLElement[] = []
  private readonly faded: HTMLElement[] = []
  private eggTicks: (() => void)[] = []
  private readonly own: (() => void)[] = []
  private trauma = 0
  private shakeX = 0
  private shakeY = 0

  constructor(private readonly finish: () => void) {
    this.signal = this.abort.signal
    this.own.push(addTick(() => this.paint(), 10))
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
    const out: Piece[] = []
    for (const kind of kinds) {
      for (const el of document.querySelectorAll<HTMLElement>(KINDS[kind])) {
        const had = this.lent.get(el)
        if (had) {
          out.push(had)
          continue
        }
        if (el.offsetParent === null)
          continue
        const fit = el.matches(FIT)
        if (fit)
          this.style(el, { width: 'fit-content' })
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1 || (onScreen && (r.bottom < 0 || r.top > this.height || r.right < 0 || r.left > this.width))) {
          if (fit)
            this.unstyle(el)
          continue
        }
        this.style(el, {
          'position': getComputedStyle(el).position === 'static'
            ? 'relative'
            : el.style.position,
          'transition': 'none',
          'will-change': 'transform',
          // Set every frame; listed so their values come back.
          'transform': el.style.transform,
          'opacity': el.style.opacity,
          'z-index': el.style.zIndex,
        })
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
  hide(target: string | Iterable<HTMLElement>, ms = 300): void {
    const els = typeof target === 'string'
      ? document.querySelectorAll<HTMLElement>(target)
      : target
    for (const el of els) {
      if (this.lent.has(el))
        continue
      this.style(el, { transition: `opacity ${ms}ms ease`, opacity: '0' })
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
    return gl
      ? { canvas, gl, dpr }
      : null
  }

  /** Runs every frame until the egg ends. `dt` and `time` in seconds. */
  frame(fn: (dt: number, time: number) => void, order = 0): void {
    const tick: Tick = (time, dt) => fn(dt / 1000, time / 1000)
    this.eggTicks.push(addTick(tick, order))
  }

  /** An event listener, removed when the egg ends. */
  on<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void
  on<K extends keyof DocumentEventMap>(target: Document, type: K, fn: (e: DocumentEventMap[K]) => void, options?: AddEventListenerOptions): void
  on(target: EventTarget, type: string, fn: (e: any) => void, options: AddEventListenerOptions = {}): void {
    target.addEventListener(type, fn, { ...options, signal: this.signal })
  }

  /** Shakes the whole stage; `amount` in px, it dies away over about half a second. */
  shake(amount: number): void {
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
    return new Promise((resolve) => {
      const id = setTimeout(resolve, seconds * 1000)
      this.signal.addEventListener('abort', () => {
        clearTimeout(id)
        resolve()
      }, { once: true })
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
    for (const el of this.layers) {
      el.style.transition = 'opacity 400ms ease'
      el.style.opacity = '0'
    }
    for (const el of this.faded)
      el.style.opacity = this.originals.get(el)?.get('opacity') ?? ''
    if (!instant)
      await this.goHome()
    for (const off of this.own)
      off()
    for (const el of this.layers)
      el.remove()
    for (const el of this.originals.keys())
      this.unstyle(el)
    this.lent.clear()
  }

  private unstyle(el: HTMLElement): void {
    for (const [prop, value] of this.originals.get(el) ?? [])
      el.style.setProperty(prop, value)
    this.originals.delete(el)
  }

  private goHome(): Promise<void> {
    const pieces = [
      ...this.lent.values(),
    ]
    if (!pieces.length)
      return new Promise(resolve => setTimeout(resolve, 400))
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
    const delays = from.map(f => 0.18 * (1 - Math.hypot(f.x, f.y) / far))
    const spring = { response: 0.55, damping: 0.82 }
    return new Promise((resolve) => {
      let t = 0
      const off = addTick((_, dt) => {
        t += dt / 1000
        let settled = true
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
          p.opacity = f.opacity + (1 - f.opacity) * Math.min(1, local * 4)
          if (local < spring.response * 2.2)
            settled = false
        })
        if (settled) {
          off()
          resolve()
        }
      }, 0)
    })
  }

  private paint(): void {
    if (this.trauma > 0.05) {
      this.shakeX = (Math.random() * 2 - 1) * this.trauma
      this.shakeY = (Math.random() * 2 - 1) * this.trauma
      this.trauma *= 0.88
    }
    else {
      this.trauma = 0
      this.shakeX = this.shakeY = 0
    }
    for (const p of this.lent.values()) {
      const was = this.originals.get(p.el)
      const x = p.x + this.shakeX
      const y = p.y + this.shakeY
      // After the element's own transform (masonry-flow places items with one), so the piece
      // turns about its own centre.
      p.el.style.transform = `${was?.get('transform') ?? ''} translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${p.angle.toFixed(4)}rad)${tilt(p)} scale(${p.scale.toFixed(4)})`
      p.el.style.opacity = p.opacity >= 1
        ? (was?.get('opacity') ?? '')
        : p.opacity.toFixed(3)
      p.el.style.zIndex = String(p.z)
    }
    const shake = this.shakeX || this.shakeY
      ? `${this.shakeX.toFixed(2)}px ${this.shakeY.toFixed(2)}px`
      : ''
    for (const el of this.layers)
      el.style.translate = shake
  }

  private canvas({ place = 'front', maxDpr = 2, fade = 0 }: LayerOptions): { canvas: HTMLCanvasElement, dpr: number } {
    const dpr = Math.min(devicePixelRatio || 1, maxDpr)
    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.width = Math.round(this.width * dpr)
    canvas.height = Math.round(this.height * dpr)
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${this.width}px;height:${this.height}px;pointer-events:none;z-index:${place === 'back'
      ? -1
      : 70};`
    if (fade) {
      canvas.style.opacity = '0'
      canvas.style.transition = `opacity ${fade}ms ease`
      requestAnimationFrame(() => requestAnimationFrame(() => canvas.style.opacity = '1'))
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
