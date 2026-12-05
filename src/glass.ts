import type { GlassSpec } from './vendor/hanmo/glass'
import { createContext } from './gl/context'
import { drawFullscreen, FULLSCREEN_VS, Program } from './vendor/hanmo/gl'
import { GlassRenderer } from './vendor/hanmo/glass'

type RGBA = [number, number, number, number]

/** What a held button's tint brightens to (the dark glass turns a light grey). */
const LIFT: RGBA = [0.42, 0.42, 0.42, 0.32]

function lift(tint: RGBA, amount: number): RGBA {
  return tint.map((v, i) => v + (LIFT[i]! - v) * amount) as RGBA
}

/** How far the light leans towards the finger, as a share of the glass's smaller side. */
const LIGHT_LEAN = 0.18

/**
 * A held button's light: it covers the whole glass, rim and all, brightest a little towards the
 * finger, and never spills past the glass. Added over the glass, so it still shows through.
 */
function glow(ctx: CanvasRenderingContext2D, s: GlassShape, b: number, D: number, amount: number): void {
  const x = (s.x + b) * D
  const y = (s.y + b) * D
  const w = s.w * D
  const h = s.h * D
  if (w <= 0 || h <= 0)
    return
  const cx = x + w / 2
  const cy = y + h / 2
  // Towards the finger, but only so far from the middle.
  const dx = (s.press!.x + b) * D - cx
  const dy = (s.press!.y + b) * D - cy
  const d = Math.hypot(dx, dy)
  const lean = Math.min(w, h) * LIGHT_LEAN
  const k = d > lean
    ? lean / d
    : 1
  const fx = cx + dx * k
  const fy = cy + dy * k
  // Reaches the far side of the glass still lit: every bit of it is covered.
  const reach = Math.max(w, h)
  const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, reach)
  g.addColorStop(0, `rgba(255,255,255,${0.2 * amount})`)
  g.addColorStop(1, `rgba(255,255,255,${0.1 * amount})`)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(s.radius * D, w / 2, h / 2))
  ctx.clip()
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = g
  ctx.fillRect(x, y, w, h)
  ctx.restore()
}

/** The soft shadow round each glass (CSS px), as iOS casts one under its glass buttons. */
const SHADOW = { alpha: 1, blur: 40, y: 8 }

/**
 * The shadow the glass casts, outside it only (the glass is not darkened). Hanmo casts next to none
 * for a control this small, and over a light picture its lit top and bottom melt into what's round
 * it; the shadow keeps the outline.
 */
function shade(ctx: CanvasRenderingContext2D, s: GlassShape, b: number, D: number, amount: number): void {
  const x = (s.x + b) * D
  const y = (s.y + b) * D
  const w = s.w * D
  const h = s.h * D
  const r = Math.min(s.radius * D, w / 2, h / 2)
  // Drawn far off the canvas, so only its shadow lands here.
  const away = ctx.canvas.width + w + 1000
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.roundRect(x, y, w, h, r)
  ctx.clip('evenodd')
  ctx.shadowColor = `rgba(0,0,0,${SHADOW.alpha * amount})`
  ctx.shadowBlur = SHADOW.blur * D
  ctx.shadowOffsetX = away
  ctx.shadowOffsetY = SHADOW.y * D
  ctx.beginPath()
  ctx.roundRect(x - away, y, w, h, r)
  ctx.fillStyle = '#000'
  ctx.fill()
  ctx.restore()
}

/** Most device pixels a scene draws (and copies) per frame. */
const MAX_PIXELS = 3.2e6

/** A control's glass: a rounded rectangle in CSS px from the box's top-left. */
export interface GlassShape {
  key: string
  x: number
  y: number
  w: number
  h: number
  radius: number
  /** Held down: how far (0…1) and where the finger is, CSS px from the box's top-left. */
  press?: { amount: number, x: number, y: number }
}

export interface GlassScene {
  /** The 2D canvas laid exactly over the box; it's sized here. */
  target: HTMLCanvasElement
  /** What the glass sits on, drawn into the box with object-fit: contain. */
  source: HTMLImageElement | HTMLVideoElement
  /** The source changed since the last scene (a new video frame). */
  fresh: boolean
  /** The box, CSS px (fractional: as laid out, not rounded). */
  box: { width: number, height: number }
  /**
   * CSS px the canvas runs past the box on every side (CSS places it so). The box is drawn
   * unscaled inside, so the canvas lines up with what lies under it to the device pixel, and its
   * rounded size can never leave a sliver of the box uncovered at the edges.
   */
  bleed?: number
  /** What shows round the source (letterboxing), premultiplied RGBA 0…1. */
  background: RGBA
  /** Light left in the source under the controls (1 = none dimmed). */
  dim: number
  /** How much of the glass there is, for controls fading in and out. */
  strength: number
  /** Colour mixed into the glass (rgb, amount). */
  tint: RGBA
  shapes: GlassShape[]
}

/** The page under the glass: the source, placed as object-fit: contain lays it out. Device px, y down. */
const SOURCE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform vec4 uMap;      // source uv = p * uMap.xy + uMap.zw
uniform vec4 uBack;
uniform float uDim;
uniform float uViewH;
uniform vec4 uBox;      // the box in the canvas, device px: x0, y0, x1, y1
out vec4 outColor;
void main() {
  // The bleed past the box repeats the box's edge, not the background: the glass's blur reads
  // past the canvas as more of its edge, and a dark ring there would darken every glass near it.
  vec2 p = clamp(vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y), uBox.xy + 0.5, uBox.zw - 0.5);
  vec2 uv = p * uMap.xy + uMap.zw;
  outColor = any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) ? uBack : texture(uSource, uv);
  outColor.rgb *= uDim;
}`

/**
 * The video controls' glass: Hanmo's regular liquid glass (its own GlassRenderer, unchanged, in
 * src/vendor/hanmo), drawn dark over the dimmed video as the iOS player draws its controls.
 *
 * One WebGL2 context serves every card. A scene is the whole box: the source (poster or the
 * current video frame) is drawn into the framebuffer first, since the renderer reads what lies
 * under each glass from there, then every control's glass; the result is copied onto the card's
 * own 2D canvas.
 */
export class Glass {
  private readonly textures = new WeakMap<HTMLImageElement | HTMLVideoElement, WebGLTexture>()

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly renderer: GlassRenderer,
    private readonly program: Program,
  ) {}

  static create(): Glass | null {
    const gl = createContext(document.createElement('canvas'))
    if (!gl)
      return null
    try {
      return new Glass(gl, new GlassRenderer(gl), new Program(gl, FULLSCREEN_VS, SOURCE_FS))
    }
    catch (error) {
      console.warn(error)
      return null
    }
  }

  /** Throws if the source can't be read (a cross-origin video without CORS). */
  scene(scene: GlassScene): void {
    const { gl, renderer } = this
    const { target, source, box } = scene
    const b = scene.bleed ?? 0
    // Video frames are redrawn every frame: past 2x, or past a few million pixels (a card grown
    // to fill the window), the cost buys nothing visible.
    const D = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / Math.max(1, box.width * box.height)))
    renderer.density = D
    const W = Math.max(1, Math.round((box.width + 2 * b) * D))
    const H = Math.max(1, Math.round((box.height + 2 * b) * D))
    if (gl.canvas.width !== W || gl.canvas.height !== H) {
      gl.canvas.width = W
      gl.canvas.height = H
    }
    if (target.width !== W || target.height !== H) {
      target.width = W
      target.height = H
    }

    const [sw, sh] = source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight]
    const scale = Math.min(box.width / sw, box.height / sh)
    const dw = sw * scale
    const dh = sh * scale
    const ox = (box.width - dw) / 2
    const oy = (box.height - dh) / 2

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, W, H)
    gl.disable(gl.BLEND)
    gl.disable(gl.SCISSOR_TEST)
    this.program.use()
      .f4('uMap', [
        1 / (D * dw),
        1 / (D * dh),
        -(ox + b) / dw,
        -(oy + b) / dh,
      ])
      .f4('uBack', scene.background)
      .f1('uDim', scene.dim)
      .f1('uViewH', H)
      .f4('uBox', [b * D, b * D, W - b * D, H - b * D])
      .tex('uSource', 0, this.texture(source, scene.fresh))
    drawFullscreen(gl)

    renderer.beginFrame()
    const whole = { x0: 0, y0: 0, x1: W, y1: H }
    const list = scene.strength > 0
      ? scene.shapes.map((s): { spec: GlassSpec, scissor: typeof whole } => ({
          spec: {
            key: s.key,
            x: (s.x + b) * D,
            y: (s.y + b) * D,
            w: s.w * D,
            h: s.h * D,
            radius: s.radius * D,
            style: 'regular',
            night: true,
            tint: s.press
              ? lift(scene.tint, s.press.amount)
              : scene.tint,
            strength: scene.strength,
          },
          scissor: whole,
        }))
      : []
    renderer.prepare(list, W, H)
    for (const { spec } of list)
      renderer.draw(spec, W, H, whole, true)
    renderer.prune(new Set(list.map(l => l.spec.key)))

    // Same task as the draw, so the drawing buffer is still there to copy.
    const ctx = target.getContext('2d')!
    ctx.clearRect(0, 0, W, H)
    ctx.drawImage(gl.canvas as HTMLCanvasElement, 0, 0)
    if (scene.strength > 0) {
      for (const s of scene.shapes) {
        shade(ctx, s, b, D, scene.strength)
        if (s.press)
          glow(ctx, s, b, D, s.press.amount * scene.strength)
      }
    }
  }

  private texture(source: HTMLImageElement | HTMLVideoElement, fresh: boolean): WebGLTexture {
    const { gl } = this
    let texture = this.textures.get(source)
    if (texture && !fresh)
      return texture
    if (!texture) {
      texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.textures.set(source, texture)
    }
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    return texture
  }
}
