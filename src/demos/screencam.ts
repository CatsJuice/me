import type { EditorState } from '../vendor/screencam/editor'
import type { Theme, UI } from '../vendor/screencam/kit'
import type { Demo } from './types'
import { isDark } from '../core/theme'
import { setCameraPlaybackTime, setCameraPlaybackVisible, setCameraScrollControlled, startCameraPlayback } from '../vendor/screencam/camera'
import { COMP, createState, drawFlash, DURATION, EH, EW, followTimeline, screenRectIn, SHOT, TIMELINE_Y, timelineMaxOffset, TL_X1 } from '../vendor/screencam/editor'
import { EditorLayer } from '../vendor/screencam/editor-layer'
import { warmKeySprites } from '../vendor/screencam/keyboard'
import { Anim, HitRegistry, makeTheme, squircle } from '../vendor/screencam/kit'
import { MediaLibraryLayer } from '../vendor/screencam/media-library'
import { drawPanel, warmPanel } from '../vendor/screencam/panel-shadow'
import { Preview, warmCaptions } from '../vendor/screencam/preview'
import { FrameBlurGL } from '../vendor/screencam/preview-gl'
import { previewPlacement } from '../vendor/screencam/preview-layout'
import { ATTACHMENT, setAppTheme, warmRecordedApp } from '../vendor/screencam/recorded-app'
import { ScreenshotLayer } from '../vendor/screencam/screenshot-layer'
import { springEase, SPRINGS, springSettle, SpringValue } from '../vendor/screencam/spring'
import { CHAPTERS, tourTimeAt } from '../vendor/screencam/story-timing'
import { createBlurVeil } from './blur-veil'

/**
 * ScreenCam's home-page tour (thescreen.cam, src/components/experience/experience.tsx), played by
 * a clock instead of page scroll: the camera starts on the preview "video", pulls back to the
 * whole editor, then dives into each feature chapter while the recording scrubs along, and loops.
 * The scene modules are vendored unchanged; this is a trimmed copy of the page's render loop,
 * without its hit regions, chapter text, rail and pointer magnifier.
 */

interface Rect { x: number, y: number, w: number, h: number }
interface Key { p: number, rect: Rect, overview?: boolean }
interface Cam { wx: number, wy: number, sx: number, sy: number, z: number }

function pad(r: Rect, n: number): Rect {
  return {
    x: r.x - n,
    y: r.y - n,
    w: r.w + n * 2,
    h: r.h + n * 2,
  }
}
const clamp = (v: number, a = 0, b = 1): number => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

const SCREEN = screenRectIn(COMP, 0.36)
const onScreen = (x: number, y: number): { x: number, y: number } => ({ x: SCREEN.x + x * SCREEN.s, y: SCREEN.y + y * SCREEN.s })
function around(c: { x: number, y: number }, w: number, h: number): Rect {
  return {
    x: Math.max(COMP.x - 10, Math.min(COMP.x + COMP.w + 10 - w, c.x - w / 2)),
    y: Math.max(COMP.y - 10, Math.min(COMP.y + COMP.h + 10 - h, c.y - h / 2)),
    w,
    h,
  }
}

const R = {
  comp: pad(COMP, 10),
  full: {
    x: -24,
    y: -24,
    w: EW + 48,
    h: EH + 48,
  },
  zoom: pad(SCREEN, 8),
  zoom3d: around({ x: COMP.x + COMP.w * 0.56, y: COMP.y + COMP.h * 0.5 }, COMP.w * 0.62, COMP.h * 0.62),
  lens: around(onScreen(ATTACHMENT.x + ATTACHMENT.w / 2, ATTACHMENT.y + ATTACHMENT.h / 2), COMP.w * 0.46, COMP.h * 0.5),
  captions: {
    x: COMP.x + COMP.w * 0.2,
    y: COMP.y + COMP.h * 0.55,
    w: COMP.w * 0.6,
    h: COMP.h * 0.45 + 6,
  },
  keys: {
    x: COMP.x + COMP.w * 0.2,
    y: COMP.y + COMP.h * 0.3,
    w: COMP.w * 0.6,
    h: COMP.h * 0.7 + 6,
  },
  portrait: {
    x: COMP.x + COMP.w * 0.5 + 6,
    y: COMP.y + COMP.h * 0.5,
    w: COMP.w * 0.5,
    h: COMP.h * 0.5 + 6,
  },
  media: { x: -16, y: 20, w: 900, h: 558 },
  shot: pad(SHOT, 24),
  world: {
    x: -40,
    y: -40,
    w: SHOT.x + SHOT.w + 80,
    h: EH + 80,
  },
}

/** The page's scroll keyframes for the camera (same progress values). Repeated rects are holds. */
const KEYS: Key[] = [
  { p: 0, rect: R.comp },
  { p: 0.03, rect: R.comp },
  { p: 0.12, rect: R.full, overview: true },
  { p: 0.16, rect: R.full, overview: true },
  { p: 0.1825, rect: R.zoom },
  { p: 0.28, rect: R.zoom },
  { p: 0.3025, rect: R.zoom3d },
  { p: 0.385, rect: R.zoom3d },
  { p: 0.4075, rect: R.lens },
  { p: 0.475, rect: R.lens },
  { p: 0.4975, rect: R.captions },
  { p: 0.58, rect: R.captions },
  { p: 0.6, rect: R.keys },
  { p: 0.69, rect: R.keys },
  { p: 0.715, rect: R.portrait },
  { p: 0.78, rect: R.portrait },
  { p: 0.8, rect: R.comp },
  { p: 0.82, rect: R.media },
  { p: 0.865, rect: R.media },
  { p: 0.88, rect: R.comp },
  { p: 0.9025, rect: R.comp },
  { p: 0.936, rect: R.shot },
  { p: 0.985, rect: R.shot },
  { p: 0.99062, rect: R.world, overview: true },
  { p: 1, rect: R.world, overview: true },
]

/**
 * The autoplay clock: [from, to, seconds] spans of tour progress. Camera moves take about a second;
 * inside a chapter the recording plays at its own speed (tourTimeAt maps progress to its clock).
 */
const SPANS: [number, number, number][] = (() => {
  const spans: [number, number, number][] = [
    [0, 0.03, 2.2],
    [0.03, 0.12, 1.6],
    [0.12, 0.16, 1.4],
  ]
  let at = 0.16
  for (const ch of CHAPTERS) {
    if (ch.key === 'screenshot') {
      spans.push([at, 0.88, 1], [0.88, 0.985, 4.6])
      at = 0.985
      continue
    }
    spans.push([
      at,
      ch.scrub[0],
      ch.key === 'media'
        ? 1.6
        : 1.1,
    ])
    spans.push([
      ch.scrub[0],
      ch.scrub[1],
      Math.max(1.6, ch.time[1] - ch.time[0]),
    ])
    at = ch.scrub[1]
  }
  spans.push([at, 1, 1.2], [1, 1, 1.6])
  return spans
})()
const LOOP = SPANS.reduce((sum, s) => sum + s[2], 0)
/** Fade through the page colour where the loop wraps, in seconds. */
const FADE = 0.35

function progressAt(t: number): number {
  for (const [a, b, s] of SPANS) {
    if (t <= s) {
      return lerp(a, b, s > 0
        ? t / s
        : 1)
    }
    t -= s
  }
  return 1
}

const cameraEase = springEase(SPRINGS.camera)
/** The closest the camera gets (screen px per world unit). */
const MAX_ZOOM = 2
/** Room around the framing, CSS px. */
const INSET = 4

function fit(rect: Rect, W: number, H: number): Cam {
  const area = {
    x: INSET,
    y: INSET,
    w: W - INSET * 2,
    h: H - INSET * 2,
  }
  const z = Math.min(area.w / rect.w, area.h / rect.h, MAX_ZOOM)
  return {
    wx: rect.x + rect.w / 2,
    wy: rect.y + rect.h / 2,
    sx: area.x + area.w / 2,
    sy: area.y + area.h / 2,
    z,
  }
}

function cameraAt(p: number, W: number, H: number, libraryWidth: number): Cam {
  let i = 0
  while (i < KEYS.length - 2 && p > KEYS[i + 1]!.p) i += 1
  const a = KEYS[i]!
  const b = KEYS[i + 1]!
  const t = cameraEase(clamp((p - a.p) / Math.max(1e-6, b.p - a.p)))
  const placement = previewPlacement(libraryWidth, clamp((p - 0.035) / 0.085))
  const previewRects = [
    R.comp,
    R.zoom,
    R.zoom3d,
    R.lens,
    R.captions,
    R.keys,
    R.portrait,
  ]
  const frame = (rect: Rect): Rect => previewRects.includes(rect)
    ? {
        x: rect.x * placement.scale + placement.dx,
        y: rect.y * placement.scale + placement.dy,
        w: rect.w * placement.scale,
        h: rect.h * placement.scale,
      }
    : rect
  const ca = fit(frame(a.rect), W, H)
  const cb = fit(frame(b.rect), W, H)
  let z = Math.exp(lerp(Math.log(ca.z), Math.log(cb.z), t))
  // long pans dip out a little, like a real camera move
  const travel = Math.hypot(cb.wx - ca.wx, cb.wy - ca.wy) * Math.min(ca.z, cb.z) / W
  if (travel > 0.5)
    z *= 1 - Math.min(0.42, travel * 0.16) * Math.sin(Math.PI * t)
  return {
    wx: lerp(ca.wx, cb.wx, t),
    wy: lerp(ca.wy, cb.wy, t),
    sx: lerp(ca.sx, cb.sx, t),
    sy: lerp(ca.sy, cb.sy, t),
    z,
  }
}

const ACCENT = '#ff5a1f'

export function createScreenCamDemo(canvas: HTMLCanvasElement, captionText: string): Demo | null {
  const context = canvas.getContext('2d')
  if (!context)
    return null
  const ctx: CanvasRenderingContext2D = context
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  let theme: Theme = makeTheme(isDark(), ACCENT)
  setAppTheme(theme.dark)
  const hits = new HitRegistry()
  const ui: UI = {
    ctx,
    t: theme,
    hits,
    anim: new Anim(),
    hover: null,
    active: null,
  }
  const handlers = {
    scrollControlled: false,
    touch: () => {},
  }

  let blurGL: FrameBlurGL | null = null
  try {
    blurGL = new FrameBlurGL(true)
    blurGL.canvas.className = canvas.className
    blurGL.canvas.setAttribute('aria-hidden', 'true')
    blurGL.canvas.style.visibility = 'hidden'
    canvas.insertAdjacentElement('afterend', blurGL.canvas)
  }
  catch {
    blurGL = null
  }
  // Blurs the scene behind the card's icon and name (see blur-veil.ts for why not CSS).
  const veil = createBlurVeil(blurGL?.canvas ?? canvas, { cx: 70, cy: 24, rx: 175, ry: 58 })
  const preview = new Preview(blurGL?.context)
  const editorLayer = new EditorLayer()
  const screenshotLayer = new ScreenshotLayer()
  const mediaLibrary = new MediaLibraryLayer()
  warmRecordedApp()
  warmPanels()

  let state: EditorState = freshState()
  let libraryReveal = new SpringValue(0, SPRINGS.effect)
  const libraryClockRate = springSettle(SPRINGS.effect) / 0.25

  let W = 0
  let H = 0
  let dpr = 1
  let density = 1
  let clock = 0
  let chapter = -2
  let lastCam: Cam | null = null
  let processed = false
  let raf = 0
  let last = 0
  let stopCamera: (() => void) | null = null
  let warmed = false

  function freshState(): EditorState {
    const s = createState(theme.dark, captionText)
    s.time = 1.2
    s.playing = !reduceMotion
    return s
  }

  function warmPanels(): void {
    warmPanel(30, theme.window, theme.dark ? 'rgba(0,0,0,0.62)' : 'rgba(28,30,60,0.16)', 150, 60, COMP.w, COMP.h)
    warmPanel(30, theme.window, theme.dark ? 'rgba(0,0,0,0.35)' : 'rgba(28,30,60,0.08)', 28, 10, COMP.w, COMP.h)
    warmPanel(14, theme.window, theme.dark ? 'rgba(0,0,0,0.55)' : 'rgba(30,30,60,0.18)', 60, 24)
  }

  const sceneCameraAt = (p: number): Cam => cameraAt(p, W, H, state.mediaLibraryWidth * state.mediaLibraryReveal)

  function resize(): boolean {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height)
      return false
    if (rect.width === W && rect.height === H)
      return true
    W = rect.width
    H = rect.height
    dpr = Math.min(2, devicePixelRatio || 1)
    density = Math.max(...KEYS.map(k => Math.min(1.6, fit(k.rect, W, H).z))) * dpr
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    lastCam = null
    return true
  }

  /** Once per size: the page warms these before its first frame too. */
  function warm(): void {
    if (warmed)
      return
    warmed = true
    if (preview.canCompose)
      blurGL?.prepareEditor(editorLayer.prepare(ui, state, handlers, density))
    screenshotLayer.draw(ui, state, handlers, density, true)
    warmCaptions(state, Math.max(...[0.49, 0.58].map(p => sceneCameraAt(p).z * dpr)))
    warmKeySprites(COMP, Math.max(...[0.6, 0.685].map(p => sceneCameraAt(p).z * dpr)))
  }

  /** Which chapter the tour is in decides what the editor has selected (as the page's applyScroll). */
  function apply(p: number): void {
    const index = CHAPTERS.findIndex(c => p >= c.from && p < c.to)
    const next = p < CHAPTERS[0].from
      ? -1
      : index === -1
        ? CHAPTERS.length
        : index
    const controlled = index >= 0 && p >= CHAPTERS[0].scrub[0]
    handlers.scrollControlled = controlled
    state.playing = !controlled && !reduceMotion
    if (next !== chapter) {
      chapter = next
      const key = CHAPTERS[next]?.key
      if (key === 'zoom') {
        state.selection = { kind: 'zoom', index: 1 }
      }
      else if (key === 'zoom3d') {
        state.selection = { kind: 'zoom', index: 5 }
      }
      else if (key === 'lens') {
        state.selection = { kind: 'zoom', index: 6 }
      }
      else if (key === 'captions') {
        state.selection = { kind: 'captions' }
      }
      else if (key === 'keyboard' || key === 'camera') {
        state.selection = { kind: 'none' }
        state.tab = key === 'keyboard'
          ? 6
          : 5
        state.camera.show = true
        if (key === 'camera') {
          state.camera.remove = true
          state.camera.sticker = false
          state.camera.changedAt = -1e9
        }
      }
      else {
        if (key === 'media')
          state.mediaLibraryOpen = true
        state.selection = { kind: 'none' }
        state.tab = 0
      }
    }
    if (controlled)
      state.time = tourTimeAt(p)
    state.chrome = clamp((p - 0.035) / 0.085)
    state.flash = clamp(1 - Math.abs(p - 0.89875) / 0.009)
    state.shot = clamp((p - 0.904) / 0.025)
    state.annotate = clamp((p - 0.936) / 0.045)
  }

  function present(enabled: boolean): void {
    if (processed === enabled || !blurGL)
      return
    processed = enabled
    blurGL.canvas.style.visibility = enabled ? 'visible' : 'hidden'
    canvas.style.opacity = enabled ? '0' : '1'
  }

  function render(p: number): void {
    const cam = sceneCameraAt(p)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * (cam.sx - cam.wx * cam.z), dpr * (cam.sy - cam.wy * cam.z))
    hits.clear()
    hits.ctx = ctx
    const placement = previewPlacement(state.mediaLibraryWidth * state.mediaLibraryReveal, state.chrome)
    // the preview floats on a soft shadow before the editor assembles around it
    const lift = 1 - state.chrome
    const radius = lerp(30, 14, state.chrome)
    if (lift > 0) {
      ctx.save()
      ctx.globalAlpha = lift
      drawPanel(ctx, COMP.x, COMP.y, COMP.w, COMP.h, 30, theme.window, theme.dark ? 'rgba(0,0,0,0.62)' : 'rgba(28,30,60,0.16)', 150, 60)
      drawPanel(ctx, COMP.x, COMP.y, COMP.w, COMP.h, 30, theme.window, theme.dark ? 'rgba(0,0,0,0.35)' : 'rgba(28,30,60,0.08)', 28, 10)
      ctx.restore()
    }
    editorLayer.draw(ui, state, handlers, density, preview.canCompose)
    ctx.save()
    ctx.translate(placement.dx, placement.dy)
    ctx.scale(placement.scale, placement.scale)
    preview.draw(ctx, state, cam.z * dpr * placement.scale, radius, reduceMotion)
    ctx.save()
    squircle(ctx, COMP.x, COMP.y, COMP.w, COMP.h, radius)
    ctx.strokeStyle = theme.dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)'
    ctx.lineWidth = 1 / cam.z
    ctx.stroke()
    ctx.restore()
    drawFlash(ctx, state)
    ctx.restore()
    mediaLibrary.draw(ui, state, handlers)
    screenshotLayer.draw(ui, state, handlers, density)

    // final pass on the GPU: camera motion blur, composited with the preview and editor layers
    let useProcessed = false
    if (blurGL) {
      let A = 1
      let bx = 0
      let by = 0
      if (lastCam && !reduceMotion) {
        A = lastCam.z / cam.z
        bx = dpr * (lastCam.sx + (cam.wx - lastCam.wx) * lastCam.z - cam.sx * A)
        by = dpr * (lastCam.sy + (cam.wy - lastCam.wy) * lastCam.z - cam.sy * A)
      }
      const corner = (x: number, y: number): number => Math.hypot((A - 1) * x + bx, (A - 1) * y + by)
      const peak = Math.max(corner(0, 0), corner(canvas.width, 0), corner(0, canvas.height), corner(canvas.width, canvas.height))
      const amount = peak < canvas.width
        ? clamp((peak - 0.8) / 4)
        : 0
      A = 1 + (A - 1) * amount
      bx *= amount
      by *= amount
      if (amount > 0 || preview.gpuLayer) {
        let step = 40 * cam.z
        while (step < 14) step *= 2
        blurGL.render(canvas, A, bx, by, 64 * dpr, {
          mode: 1,
          start: 0,
          full: 0,
          radius: 64 * dpr,
          strength: 0,
          color: [0, 0, 0],
          tint: 0,
        }, preview.gpuLayer, editorLayer.gpuLayer, {
          step: step * dpr,
          x: (cam.sx - cam.wx * cam.z) % step * dpr,
          y: (cam.sy - cam.wy * cam.z) % step * dpr,
          dpr,
          dark: theme.dark,
        }, editorLayer.inspector.gpuLayer, preview.cursorLayer, state.chrome === 1
          ? {
              rect: [
                (cam.sx - cam.wx * cam.z) * dpr,
                (cam.sy + (TIMELINE_Y - cam.wy) * cam.z) * dpr,
                (cam.sx + (TL_X1 - cam.wx) * cam.z) * dpr,
                (cam.sy + (EH - 20 - cam.wy) * cam.z) * dpr,
              ],
              left: Math.min(1, state.timelineOffset / 12),
              right: Math.min(1, (timelineMaxOffset(state) - state.timelineOffset) / 12),
              band: 132 * cam.z * dpr,
              rightBand: 56 * cam.z * dpr,
              color: [0, 2, 4].map(i => Number.parseInt(theme.window.slice(i + 1, i + 3), 16) / 255) as [number, number, number],
              labels: editorLayer.timelineLabels,
            }
          : undefined)
        useProcessed = true
      }
    }
    present(useProcessed)
    veil?.draw(useProcessed && blurGL
      ? blurGL.canvas
      : canvas, dpr)
    lastCam = cam
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame)
    if (!resize())
      return
    warm()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    if (!reduceMotion)
      clock += dt
    if (clock >= LOOP) {
      clock -= LOOP
      state = freshState()
      libraryReveal = new SpringValue(0, SPRINGS.effect)
      chapter = -2
      lastCam = null
    }
    const p = progressAt(clock)
    apply(p)
    if (state.playing)
      state.time = (state.time + dt) % DURATION
    followTimeline(state, true)
    const libraryTarget = state.mediaLibraryOpen ? 1 : 0
    state.mediaLibraryReveal = reduceMotion
      ? libraryTarget
      : clamp(libraryReveal.update(libraryTarget, now * libraryClockRate))
    setCameraScrollControlled(handlers.scrollControlled)
    setCameraPlaybackVisible(state.camera.show && state.playing)
    setCameraPlaybackTime(state.time)
    // fade through the background where the tour wraps around
    const edge = Math.min(clock, LOOP - clock)
    const fade = reduceMotion
      ? 1
      : clamp(edge / FADE)
    // A filter only while it dips: even at full opacity one costs a pass over the stage every frame.
    const stage = canvas.parentElement!
    const filter = fade < 1
      ? `opacity(${fade})`
      : ''
    if (stage.style.filter !== filter)
      stage.style.filter = filter
    try {
      render(p)
    }
    catch (error) {
      console.error(error)
    }
  }

  return {
    play(restart) {
      if (restart) {
        clock = 0
        state = freshState()
        libraryReveal = new SpringValue(0, SPRINGS.effect)
        chapter = -2
        lastCam = null
      }
      stopCamera ??= startCameraPlayback()
      if (!raf) {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
    },
    pause() {
      cancelAnimationFrame(raf)
      raf = 0
      setCameraPlaybackVisible(false)
      stopCamera?.()
      stopCamera = null
    },
    prime() {
      if (raf || !resize())
        return
      warm()
      render(progressAt(clock))
    },
    syncTheme() {
      theme = makeTheme(isDark(), ACCENT)
      ui.t = theme
      setAppTheme(theme.dark)
      warmPanels()
      if (!raf && W)
        render(progressAt(clock))
    },
  }
}
