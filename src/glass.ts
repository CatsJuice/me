import type { GlassSpec } from './vendor/hanmo/glass'
import { createContext } from './gl/context'
import { drawFullscreen, FULLSCREEN_VS, Program } from './vendor/hanmo/gl'
import { GlassRenderer } from './vendor/hanmo/glass'

type RGBA = [number, number, number, number]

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
}

export interface GlassScene {
  /** The 2D canvas laid exactly over the box; it's sized here. */
  target: HTMLCanvasElement
  /** What the glass sits on, drawn into the box with object-fit: contain. */
  source: HTMLImageElement | HTMLVideoElement
  /** The source changed since the last scene (a new video frame). */
  fresh: boolean
  /** The box, CSS px. */
  box: { width: number, height: number }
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
out vec4 outColor;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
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
    // Video frames are redrawn every frame: past 2x, or past a few million pixels (a card grown
    // to fill the window), the cost buys nothing visible.
    const D = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / Math.max(1, box.width * box.height)))
    renderer.density = D
    const W = Math.max(1, Math.round(box.width * D))
    const H = Math.max(1, Math.round(box.height * D))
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
        -ox / dw,
        -oy / dh,
      ])
      .f4('uBack', scene.background)
      .f1('uDim', scene.dim)
      .f1('uViewH', H)
      .tex('uSource', 0, this.texture(source, scene.fresh))
    drawFullscreen(gl)

    renderer.beginFrame()
    const whole = { x0: 0, y0: 0, x1: W, y1: H }
    const list = scene.strength > 0
      ? scene.shapes.map((s): { spec: GlassSpec, scissor: typeof whole } => ({
          spec: {
            key: s.key,
            x: s.x * D,
            y: s.y * D,
            w: s.w * D,
            h: s.h * D,
            radius: s.radius * D,
            style: 'regular',
            night: true,
            tint: scene.tint,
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
