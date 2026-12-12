import type { Ctx, Point } from '../paint'
import type { Stage } from '../stage'
import type { Sticker } from './stock'
import { Program } from '../../gl/program'
import { sprite } from '../paint'
import FOIL from './foil.frag'
import { finishes, local } from './stock'

const VERT = `#version 300 es
uniform vec2 viewport, origin, extent;
uniform vec2 axis, n;
uniform float crease, radius, lift, squeeze;
out vec2 p;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) - .5;
  float pad = 12. + lift * 38.;
  p = corner * (extent + 2. * pad);
  if (radius > 0.) {
    // Bound the *projected* sheet in the crease frame. The back can travel
    // twice the sheet width, but its projected footprint never grows.
    vec2 halfBox = vec2(dot(abs(n),extent), dot(abs(n.yx),extent)) * .5;
    float lo = min(-halfBox.x, 2. * crease + 3.141593 * radius - halfBox.x);
    float hi = min(halfBox.x, crease + radius);
    pad += min(36., 2. * radius);
    p = n * mix(lo-pad,hi+pad,corner.x+.5)
      + vec2(-n.y,n.x) * (halfBox.y+pad) * corner.y * 2.;
  }
  vec2 pos = origin + mat2(axis, -axis.y, axis.x) * vec2(p.x*squeeze, p.y);
  gl_Position = vec4(pos / viewport * vec2(2.,-2.) + vec2(-1.,1.), 0.,1.);
}`

export interface Fold {
  s: Sticker
  n: Point
  edge: number
  depth: number
  radius?: number
  lift: number
  landing?: Point
}
export interface View extends Point {
  scale: number
  width: number
  height: number
}
interface Print {
  load: (pieces: Sticker[]) => void
  canvas: HTMLCanvasElement
  draw: (view: View, pieces: Sticker[], pointer: Point, fold?: Fold) => void
}

function bendRadius(f?: Fold): number {
  return f && f.depth > 0
    ? f.radius ?? Math.max(2, Math.min(f.depth * 0.24, 15))
    : 0
}

export async function printer(stage: Stage): Promise<Print> {
  const layer = stage.layerGL({ maxDpr: 2 })
  if (!layer)
    return canvasPrint(stage)

  const { gl, canvas } = layer
  const program = new Program(gl, VERT, FOIL, 'Sticker Forge')
  const maps = new Map<HTMLCanvasElement, WebGLTexture>()
  stage.signal.addEventListener('abort', () => {
    for (const map of maps.values())
      gl.deleteTexture(map)
    program.dispose()
  }, { once: true })
  canvas.addEventListener('webglcontextlost', () => stage.end(), { signal: stage.signal })
  await program.ready(stage.signal)
  stage.signal.throwIfAborted()
  program.use()
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  program.set('ink', 0)
  program.set('cut', 1)
  return {
    canvas,
    load(pieces) {
      // A turn has already captured the old leaf. Its textures can go now.
      for (const map of maps.values())
        gl.deleteTexture(map)
      maps.clear()
      for (const s of pieces) {
        for (const source of [s.ink, s.cut]) {
          const texture = gl.createTexture()
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
          gl.generateMipmap(gl.TEXTURE_2D)
          maps.set(source, texture)
        }
      }
    },
    draw(view, items, pointer, fold) {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      program.set('viewport', [view.width, view.height])
      for (const s of items) {
        if (s.opacity === 0)
          continue
        const f = fold?.s === s
          ? fold
          : undefined
        const lift = f?.lift ?? s.elevation ?? 0
        const size = view.scale * s.size
        const c = Math.cos(s.angle)
        const b = Math.sin(s.angle)
        const pos = local(pointer, s)
        const d = Math.hypot(pos.x, pos.y) + 125
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, maps.get(s.ink)!)
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, maps.get(s.cut)!)
        program.set('origin', [
          view.x + (s.x + (f?.landing?.x ?? 0)) * view.scale,
          view.y + (s.y + (f?.landing?.y ?? 0)) * view.scale,
        ])
        program.set('extent', [s.w, s.h])
        program.set('axis', [c * size, b * size])
        program.set('down', [0.32 * c + b, c - 0.32 * b])
        program.set('light', [pos.x / d + b * 0.4, pos.y / d + c * 0.15])
        program.set('finish', finishes.indexOf(s.finish))
        program.set('opacity', s.opacity ?? 1)
        program.set('squeeze', s.squeeze ?? 1)
        program.set('lift', lift)
        program.set('n', [f?.n.x ?? 1, f?.n.y ?? 0])
        program.set('crease', f
          ? f.edge - f.depth
          : 0)
        program.set('radius', bendRadius(f))
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    },
  }
}

function flat(ctx: Ctx, print: HTMLCanvasElement, s: Sticker, lift: number, px: number) {
  ctx.save()
  ctx.shadowColor = '#25170966'
  ctx.shadowBlur = (4 + 10 * lift) * px
  ctx.shadowOffsetX = (0.65 + 4 * lift) * px
  ctx.shadowOffsetY = (2 + 12 * lift) * px
  ctx.drawImage(print, 0, 0, s.w * 3, s.h * 3, -s.w / 2, -s.h / 2, s.w, s.h)
  ctx.restore()
}

// Canvas fallback. Rotate the print into the crease frame, then project each
// side of the cylinder into a reusable tile. Its origin follows the rolling lip,
// so even a completely flipped sticker still only needs one diagonal's width.
function makeRoll(pieces: Sticker[]) {
  const half = Math.ceil(Math.max(...pieces.map(s => Math.hypot(s.w, s.h))) / 2) + 2
  const width = half * 2
  const sheet = sprite(width, width, 2)
  const bent = sprite(width, width, 2)
  const group = sprite(width + 144, width + 144, 2)
  return (ctx: Ctx, print: HTMLCanvasElement, s: Sticker, r: number, f?: Fold) => {
    const layer = group.ctx
    layer.clearRect(0, 0, width + 144, width + 144)
    // Composite before fading, so the shadow doesn't show through the print.
    if (!f || r <= 0) {
      layer.save()
      layer.translate(half + 72, half + 72)
      layer.rotate(s.angle)
      flat(layer, print, s, f?.lift ?? s.elevation ?? 0, 2)
      layer.restore()
      ctx.rotate(-s.angle)
      ctx.drawImage(group.canvas, -half - 72, -half - 72, width + 144, width + 144)
      return
    }
    const { n, lift } = f
    const crease = f.edge - f.depth
    const angle = Math.atan2(n.y, n.x)
    const end = Math.min(half, crease + r)
    const left = end - width
    const src = sheet.ctx
    src.clearRect(0, 0, width, width)
    src.save()
    src.translate(half, half)
    src.rotate(-angle)
    src.drawImage(print, 0, 0, s.w * 3, s.h * 3, -s.w / 2, -s.h / 2, s.w, s.h)
    src.restore()
    const turn = s.angle + angle
    const c = Math.cos(turn)
    const b = Math.sin(turn)
    for (const back of [false, true]) {
      const dst = bent.ctx
      dst.clearRect(0, 0, width, width)
      dst.save()
      if (back) {
        // Restore the translucent rim before adding the adhesive.
        src.save()
        src.globalCompositeOperation = 'destination-over'
        src.translate(half, half)
        src.rotate(-angle)
        src.drawImage(s.cut, -s.w / 2, -s.h / 2, s.w, s.h)
        src.restore()
        dst.translate(width, 0)
        dst.scale(-1, 1)
      }
      const mirror = 2 * crease + Math.PI * r
      const flat = Math.max(0, Math.floor((crease - left) * 2) / 2)
      let x = 0
      let u = left
      // Flat part in one pass, then half-pixel strips for the curved part.
      while (x < width) {
        const next = x < flat
          ? flat
          : x + 0.5
        const d = next + left - crease
        const v = d < 0
          ? next + left
          : crease + r * Math.asin(Math.min(1, d / r))
        const from = back
          ? mirror - v
          : u
        if (from < half && from + v - u > -half) {
          dst.drawImage(sheet.canvas, (from + half) * 2, 0, (v - u) * 2, width * 2, back
            ? width - next
            : x, 0, next - x, width)
        }
        x = next
        u = v
      }
      dst.restore()
      dst.save()
      dst.globalCompositeOperation = 'source-atop'
      const roll = dst.createLinearGradient(crease - left, 0, crease - left + r, 0)
      roll.addColorStop(0, back ? '#f6efdded' : '#fff0')
      roll.addColorStop(0.55, back ? '#fffef7f7' : '#fff4')
      roll.addColorStop(1, back ? '#9b9083fa' : '#351c1270')
      dst.fillStyle = roll
      dst.fillRect(0, 0, width, width)
      dst.restore()
      const extra = back
        ? Math.min(r, 19) * 0.75
        : 0
      const offset = 2 * (2 + 12 * lift + extra)
      layer.save()
      layer.shadowColor = '#25170972'
      layer.shadowBlur = 2 * (4 + 10 * lift + extra)
      layer.shadowOffsetX = (0.32 * c + b) * offset
      layer.shadowOffsetY = (c - 0.32 * b) * offset
      layer.drawImage(bent.canvas, 72, 72, width, width)
      layer.restore()
    }
    ctx.rotate(angle)
    ctx.drawImage(group.canvas, left - 72, -half - 72, width + 144, width + 144)
  }
}

function canvasPrint(stage: Stage): Print {
  const { canvas, ctx } = stage.layer2d()
  let tile: ReturnType<typeof sprite>
  let pieces: Sticker[]
  let roll: ReturnType<typeof makeRoll> | undefined
  return {
    canvas,
    load(next) {
      pieces = next
      roll = undefined
      tile = sprite(Math.max(...next.map(s => s.w)), Math.max(...next.map(s => s.h)), 3)
    },
    draw(view, items, pointer, fold) {
      const face = tile.ctx
      const scale = canvas.width / view.width
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, view.width, view.height)
      ctx.translate(view.x, view.y)
      ctx.scale(view.scale, view.scale)
      for (const s of items) {
        if (s.opacity === 0)
          continue
        const { w, h, finish } = s
        const f = fold?.s === s
          ? fold
          : undefined
        const lift = f?.lift ?? s.elevation ?? 0
        const p = local(pointer, s)
        const shift = 0.55 * w * (p.x + p.y * 0.6) / (Math.hypot(p.x, p.y) + 130)
        face.clearRect(0, 0, tile.canvas.width, tile.canvas.height)
        face.save()
        face.globalAlpha = finish === 'clear'
          ? 0.31
          : 1
        face.drawImage(s.cut, 0, 0, w, h)
        face.globalAlpha = finish === 'clear'
          ? 0.79
          : 1
        face.drawImage(s.ink, 0, 0, w, h)
        face.globalCompositeOperation = 'source-atop'
        const shade = face.createLinearGradient(shift, 0, w + shift, h * 0.6)
        const colors = finish === 'metal'
          ? [
              '#271b3e44',
              '#fffa',
              '#17234655',
              '#fff9',
              '#17234644',
            ]
          : finish === 'holo'
            ? [
                '#f6e87788',
                '#6cf7ef77',
                '#c894ff66',
                '#ff86be77',
                '#fcff9288',
                '#3ce6e877',
              ]
            : [
                '#fff0',
                '#fff0',
                finish === 'clear'
                  ? '#fffa'
                  : '#fff4',
                '#fff0',
                '#fff0',
              ]
        colors.forEach((color, i) => shade.addColorStop(i / (colors.length - 1), color))
        face.fillStyle = shade
        face.fillRect(0, 0, w, h)
        face.restore()
        ctx.save()
        ctx.translate(s.x + (f?.landing?.x ?? 0), s.y + (f?.landing?.y ?? 0))
        ctx.rotate(s.angle)
        ctx.scale(s.size * (s.squeeze ?? 1), s.size)
        ctx.globalAlpha = s.opacity ?? 1
        const r = bendRadius(f)
        if (r > 0 || ctx.globalAlpha < 1) {
          roll ??= makeRoll(pieces)
          roll(ctx, tile.canvas, s, r, f)
        }
        else {
          flat(ctx, tile.canvas, s, lift, scale * view.scale * s.size)
        }
        ctx.restore()
      }
    },
  }
}
