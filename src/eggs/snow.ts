import type { Town } from './snow-town'
import type { Piece, Stage } from './stage'
import type { Cleanup, Egg } from './types'
import { forceTheme } from '../core/theme'
import musicUrl from './assets/snow-music.m4a?url'

/**
 * Snow, after Hanmo's 特效：雪 (packages/render/src/snow.ts there). Flakes fall down the page and
 * settle on the upper edges of whatever is on it, the letters, the icons, the cards and the lines
 * between rows, and along the bottom of the screen, piling up into drifts that lap a little way
 * over the edge they sit on.
 *
 * The page is divided into a fine grid, a few cells to the depth of the deepest drift. `ink` says
 * which cells something is drawn on (the page's own shapes, painted once into a small canvas),
 * `snow` how deep the snow lies on each cell that is the top of something, and `mask` is the
 * picture of all that snow, which a shader smooths, roughens, lights and shadows. Most of the snow
 * comes from fine snow nobody sees fall, so the drifts grow evenly; the flakes you see settle too.
 *
 * The cursor brushes snow off, a click knocks a thing's snow off, and on the way out it all comes
 * down at once.
 */

const TUNE = {
  /** The deepest a drift lies, px. */
  depth: 15,
  /** Cells to the depth of the deepest drift: finer shows the snow on letters better. */
  cells: 10,
  /** Flakes in the air, per px² of screen. */
  flakes: 1 / 4800,
  /** Seconds until it's snowing properly. */
  ramp: 2.5,
  /** Fine snow settling, per column per second. */
  dust: 0.3,
  /** The cursor's reach, px. */
  brush: 16,
}

/** A cell with this much drawn over it holds snow up. */
const SOLID = 90
const MAX_SPECKS = 2400
const MAX_CLUMPS = 1800

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

interface Flake {
  x: number
  y: number
  radius: number
  fall: number
  phase: number
  swing: number
  reach: number
  alpha: number
  seed: number
  near: number
  /** Pushed about by the cursor. */
  vx: number
  vy: number
  /** Over something or snow it could not settle on: it falls on past. */
  passing: boolean
  /** Over Hanmo's inkstone, where it comes down on the ink (NaN until it's over it, ∞ if it misses). */
  sink: number
}

/** Snow knocked off, on its way down off the screen. */
interface Clump {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  /** Seconds before it lets go. */
  wait: number
  seed: number
}

const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo)

/** The snow lying on the page: the grid, what is drawn under it, and its mask. */
class SnowGrid {
  readonly cols: number
  readonly rows: number
  /** Page px to a cell. */
  readonly cell: number
  /** The deepest the snow lies, in cells. */
  readonly depth: number
  readonly ink: Uint8Array
  readonly snow: Float32Array
  readonly mask: Uint8Array
  readonly ledges: number[][]
  readonly patches: Float32Array
  hasSnow = false
  /** Cells of the mask drawn again and not yet sent to the GPU. */
  dirty: Box[] = []
  private shedding: { x: number, y: number, first: number, sum: number, top: number } | null = null
  /** Lumps that have come off, for the layer to let fall. */
  fallen: Clump[] = []

  constructor(cols: number, rows: number, cell: number, depthPx: number, ink: Uint8Array) {
    this.cols = cols
    this.rows = rows
    this.cell = cell
    this.depth = depthPx / cell
    this.ink = ink
    this.snow = new Float32Array(cols * rows)
    this.mask = new Uint8Array(cols * rows)

    // Ink is fixed for the lifetime of a scene. Index the ledges once for fine snow
    // and tile the strip a drift can occupy, including filtering and shadow margins.
    const tile = 16
    const width = Math.ceil(cols / tile)
    const height = Math.ceil(rows / tile)
    const occupied = new Uint8Array(width * height)
    this.ledges = Array.from({ length: cols }, () => [])
    for (let y = 0; y < rows; y++) {
      const y0 = Math.max(0, Math.floor((y - this.depth * 1.2 - 5) / tile))
      const y1 = Math.min(height - 1, Math.floor((y + 0.3 * this.depth + 5) / tile))
      for (let x = 0; x < cols; x++) {
        if (!this.isLedge(x, y))
          continue
        this.ledges[x]!.push(y)
        const x0 = Math.max(0, Math.floor((x - 3) / tile))
        const x1 = Math.min(width - 1, Math.floor((x + 3) / tile))
        for (let j = y0; j <= y1; j++)
          occupied.fill(1, j * width + x0, j * width + x1 + 1)
      }
    }
    // Adjacent tiles form a single quad. Overlaps would double-blend thin snow.
    const patches: number[] = []
    for (let y = 0; y < height; y++) {
      let x = 0
      while (x < width) {
        if (!occupied[y * width + x]) {
          x++
          continue
        }
        const from = x
        while (x < width && occupied[y * width + x])
          x++
        patches.push(from * tile, y * tile, (x - from) * tile, tile)
      }
    }
    this.patches = new Float32Array(patches)
  }

  isLedge(x: number, y: number): boolean {
    const { ink, cols } = this
    return ink[y * cols + x]! >= SOLID && (y === 0 || ink[(y - 1) * cols + x]! < SOLID)
  }

  /** The top of something in column `x`, at `y` or within `reach` cells of it; -1 if there is none. */
  private ledge(y: number, x: number, reach: number): number {
    const { cols, rows } = this
    if (x < 0 || x >= cols)
      return -1
    if (y >= 0 && y < rows && this.isLedge(x, y))
      return y
    for (let d = 1; d <= reach; d++) {
      if (y - d >= 0 && y - d < rows && this.isLedge(x, y - d))
        return y - d
      if (y + d >= 0 && y + d < rows && this.isLedge(x, y + d))
        return y + d
    }
    return -1
  }

  private lattice(i: number, j: number): number {
    let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) >>> 0
    n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0
    return ((n ^ (n >>> 16)) & 0xFFFF) / 65535
  }

  /** A slow wave over the page, 0…1: drifts are deeper in some places than in others. */
  private swell(x: number, y: number): number {
    const k = 1 / (this.depth * 1.7)
    const fx = x * k
    const fy = y * k
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    let tx = fx - ix
    let ty = fy - iy
    tx = tx * tx * (3 - 2 * tx)
    ty = ty * ty * (3 - 2 * ty)
    const a = this.lattice(ix, iy)
    const b = this.lattice(ix + 1, iy)
    const c = this.lattice(ix, iy + 1)
    const d = this.lattice(ix + 1, iy + 1)
    const top = a + (b - a) * tx
    return top + (c + (d - c) * tx - top) * ty
  }

  /** How many cells of ink lie in a row through (x, y), counted no further than `far`. */
  private across(x: number, y: number, far: number): number {
    const { ink, cols, rows } = this
    if (y >= rows)
      return far
    const row = y * cols
    let n = 1
    let l = x - 1
    let r = x + 1
    while (n < far && l >= 0 && ink[row + l]! >= SOLID) {
      n += 1
      l -= 1
    }
    while (n < far && r < cols && ink[row + r]! >= SOLID) {
      n += 1
      r += 1
    }
    return n
  }

  /**
   * How thick the thing is under the ledge at (x, y), in cells: the lesser of how far it runs
   * down from there and how far across, half way down.
   */
  private girth(x: number, y: number): number {
    const { ink, cols, rows } = this
    const far = Math.floor(this.depth / 0.68) + 2
    let down = 1
    while (down < far && y + down < rows && ink[(y + down) * cols + x]! >= SOLID)
      down += 1
    // Deep enough: it is as thick as it is wide.
    if (down >= far)
      return Math.min(far, this.across(x, y + (far >> 1), far))
    return Math.min(down, this.across(x, y + (down >> 1), far))
  }

  /**
   * How deep the snow can lie on the ledge at (x, y), in cells: the full depth on a level top,
   * less the steeper the edge runs and towards the end of a thing.
   */
  private room(x: number, y: number): number {
    const steep = (dx: number): number => {
      const other = this.ledge(y, x + dx, 7)
      return other < 0
        ? 3
        : Math.abs(other - y) / 2
    }
    const flat = Math.min(1, 1 - (0.26 * (steep(-2) + steep(2))) / 2)
    // Nothing stays on an edge that is all but upright.
    if (flat < 0.3)
      return 0
    // A thin stroke carries a thin drift: about two thirds of its own width, so that heavy snow
    // does not bury fine lettering.
    return Math.min(this.depth * flat * (0.66 + 0.5 * this.swell(x, y)), Math.max(1.3, 0.68 * this.girth(x, y)))
  }

  /**
   * Lays `amount` cells of snow on the ledge at (x, y) and, thinning out, on the ledges beside
   * it. False when the ledge is full.
   */
  settle(x: number, y: number, amount: number, spread: number): boolean {
    const { cols, snow } = this
    const most = this.room(x, y)
    if (!(most > 0) || snow[y * cols + x]! >= most * 0.97)
      return false
    let lowest = y
    let highest = y
    for (const side of [-1, 1]) {
      let at = y
      for (let step = side === -1
        ? 0
        : 1; step <= spread; step++) {
        const xx = x + side * step
        const yy = this.ledge(at, xx, 2)
        if (yy < 0)
          break
        at = yy
        const t = step / (spread + 1)
        const j = yy * cols + xx
        const full = this.room(xx, yy)
        if (snow[j]! < full)
          snow[j] = Math.min(full, snow[j]! + amount * (0.5 + 0.5 * Math.cos(t * Math.PI)))
        lowest = Math.max(lowest, yy)
        highest = Math.min(highest, yy)
      }
    }
    this.hasSnow = true
    this.repaint(x - spread - 2, highest - Math.floor(this.depth) - 3, x + spread + 3, lowest + 5)
    return true
  }

  /** Draws the snow inside the box (cells) into the mask again. */
  repaint(bx0: number, by0: number, bx1: number, by1: number): void {
    const { cols, rows, snow, mask, depth } = this
    const x0 = Math.max(0, bx0)
    const y0 = Math.max(0, by0)
    const x1 = Math.min(cols, bx1)
    const y1 = Math.min(rows, by1)
    if (x1 <= x0 || y1 <= y0)
      return
    const lap = 0.3 * depth
    // Ledges outside the box whose snow reaches into it.
    const from = Math.max(0, y0 - Math.floor(lap) - 3)
    const to = Math.min(rows, y1 + Math.floor(depth * 1.2) + 4)
    for (let x = x0; x < x1; x++) {
      for (let y = y0; y < y1; y++)
        mask[y * cols + x] = 0
      for (let y = from; y < to; y++) {
        const h = snow[y * cols + x]!
        if (!(h > 0))
          continue
        // From the top of the drift down to a little way over the edge. Both run with their
        // neighbours': an edge climbs a cell at a time, the snow on it does not.
        let top = (y - h) * 2
        let base = y * 2
        let weight = 2
        let left = y
        let right = y
        for (let d = 1; d <= 2; d++) {
          const k = d === 1
            ? 1.5
            : 0.75
          let yy = this.ledge(left, x - d, 2)
          if (yy >= 0 && snow[yy * cols + x - d]! > 0) {
            left = yy
            top += (yy - snow[yy * cols + x - d]!) * k
            base += yy * k
            weight += k
          }
          yy = this.ledge(right, x + d, 2)
          if (yy >= 0 && snow[yy * cols + x + d]! > 0) {
            right = yy
            top += (yy - snow[yy * cols + x + d]!) * k
            base += yy * k
            weight += k
          }
        }
        top /= weight
        const bottom = Math.max(base / weight, y) + Math.min(0.3 * h + 0.2, lap)
        const a = Math.max(y0, Math.floor(top))
        const b = Math.min(y1, Math.ceil(bottom))
        for (let c = a; c < b; c++) {
          const covered = Math.min(bottom, c + 1) - Math.max(top, c)
          const value = Math.max(0, Math.min(255, Math.floor(covered * 255)))
          if (value > mask[c * cols + x]!)
            mask[c * cols + x] = value
        }
      }
    }
    this.dirty.push({ x0, y0, x1, y1 })
  }

  /**
   * Knocks off the snow on the ledges in the box (cells) whose drift `hit` says to, into lumps
   * that fall. True if any came off.
   */
  knock(box: Box, hit: (x: number, y: number, h: number) => boolean = () => true): boolean {
    const { cols, snow, depth } = this
    const x0 = Math.max(0, box.x0)
    const x1 = Math.min(cols, box.x1)
    const y0 = Math.max(0, box.y0)
    const y1 = Math.min(this.rows, box.y1)
    let any = false
    for (let x = x0; x < x1; x++) {
      for (let y = y0; y < y1; y++) {
        const i = y * cols + x
        const h = snow[i]!
        if (!(h > 0) || !hit(x, y, h))
          continue
        snow[i] = 0
        any = true
        this.shed(x, y, h)
      }
    }
    this.dropShed()
    if (any)
      this.repaint(x0 - 2, y0 - Math.floor(depth * 1.2) - 3, x1 + 2, y1 + Math.floor(0.3 * depth) + 3)
    return any
  }

  /** The snow on (x, y) goes into a lump with its neighbours' and falls. */
  private shed(x: number, y: number, height: number): void {
    const s = this.shedding
    if (s && x - s.x <= 1 && Math.abs(y - s.y) <= 3 && x - s.first < 3) {
      this.shedding = {
        x,
        y,
        first: s.first,
        sum: s.sum + height,
        top: Math.min(s.top, y - height),
      }
    }
    else {
      this.dropShed()
      this.shedding = {
        x,
        y,
        first: x,
        sum: height,
        top: y - height,
      }
    }
  }

  private dropShed(): void {
    const s = this.shedding
    if (!s)
      return
    this.shedding = null
    const radius = Math.max(1.1, Math.min(this.depth * 0.9, Math.sqrt(s.sum / Math.PI) * 1.5))
    this.fallen.push({
      x: ((s.first + s.x) / 2 + 0.5) * this.cell,
      y: ((s.top + s.y) / 2) * this.cell,
      vx: rand(-25, 25),
      vy: 0,
      radius: radius * this.cell * rand(0.8, 1.1),
      wait: rand(0, 0.18),
      seed: Math.random(),
    })
  }
}

// ———— Shaders ————

const NOISE = /* glsl */ `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
float saturate(float x) { return clamp(x, 0.0, 1.0); }
`

/** Warm light on the snow: the town's lamp and the tram's headlight, in target px (y down). */
const LIGHT = /* glsl */ `
uniform vec4 uLights[2];   // x, y, radius, strength
const vec3 WARM = vec3(1.0, 0.76, 0.46);
float glow(vec2 p) {
  float g = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 d = (p - uLights[i].xy) / max(uLights[i].z, 1.0);
    g += uLights[i].w * exp(-dot(d, d));
  }
  return g;
}
`

const CAP_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPatch;
layout(location = 2) in vec2 aCorner;
uniform vec4 uView;
uniform vec4 uGrid;
uniform vec4 uRect;
void main() {
  vec2 p = (aPatch.xy + aPatch.zw * aCorner) * (uRect.zw / uGrid.xy) + uRect.xy;
  gl_Position = vec4((2.0 * p / uView.xy - 1.0) * vec2(1., -1.), 0., 1.);
}`

/** The snow lying on things: smoothed, ragged at the rim, lit from the top left, with a shadow. */
const CAP_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
${NOISE}
${LIGHT}
uniform sampler2D uMask;
uniform vec4 uRect;   // the grid in target px (y down): origin, size
uniform vec4 uView;   // target size, opacity, dark
uniform vec4 uGrid;   // grid size, 0, 0
out vec4 outColor;
void main() {
  vec2 fp = vec2(gl_FragCoord.x, uView.y - gl_FragCoord.y);
  vec2 uv = (fp - uRect.xy) / uRect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { outColor = vec4(0.0); return; }
  vec2 d = 1.0 / uGrid.xy;
  float m00 = texture(uMask, uv + vec2(-d.x, -d.y)).r;
  float m10 = texture(uMask, uv + vec2(d.x, -d.y)).r;
  float m01 = texture(uMask, uv + vec2(-d.x, d.y)).r;
  float m11 = texture(uMask, uv + vec2(d.x, d.y)).r;
  // The shadow falls down and to the right, a little way off.
  vec2 off = vec2(0.9, 1.5) * d;
  float ms = 0.5 * (texture(uMask, uv - off).r + texture(uMask, uv - off * 0.55).r);
  float m = 0.25 * (m00 + m10 + m01 + m11);
  if (m <= 0.001 && ms <= 0.001) { outColor = vec4(0.0); return; }

  vec2 g = uv * uGrid.xy;
  // A ragged edge: packed snow does not end in a clean line.
  float edge = m + 0.11 * (vnoise(g * 0.8) - 0.5) + 0.05 * (vnoise(g * 2.6) - 0.5);
  float w = max(fwidth(edge) * 0.8, 0.02);
  float a = smoothstep(0.5 - w, 0.5 + w, edge);

  vec2 slope = vec2(m10 + m11 - m00 - m01, m01 + m11 - m00 - m10);
  vec3 n = normalize(vec3(-slope, 0.55));
  float lit = saturate(dot(n, normalize(vec3(-0.45, -0.65, 0.62))));
  // Blue-grey where it turns away from the light, white where it faces it.
  vec3 shade = mix(vec3(0.76, 0.82, 0.92), vec3(0.62, 0.69, 0.82), uView.w);
  vec3 col = mix(shade, vec3(1.0), smoothstep(0.18, 0.66, lit));
  // Deep in the drift it is a touch brighter than at its thin rim.
  col *= 0.94 + 0.06 * smoothstep(0.5, 1.0, m);
  // Coarser wind scallops and crystalline highlights break up otherwise flat drifts.
  float crystal = hash21(floor(fp));
  col *= .94 + .04 * vnoise(g * vec2(.34,.82)) + .04 * crystal;
  col += .14 * smoothstep(.96, 1., crystal) * lit;
  col *= mix(1.0, 0.9, uView.w);
  // golden under the lamp
  float lg = saturate(glow(fp));
  col = mix(col, col * WARM * 1.12, lg);

  float shadow = mix(0.34, 0.55, uView.w) * smoothstep(0.25, 0.85, ms) * (1.0 - a);
  outColor = vec4(col * a, a + shadow) * uView.z;
}`

/** A flake in the air, or a lump of snow knocked off. */
const SPECK_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aA;   // x, y, radius (page px), opacity
layout(location = 1) in vec4 aB;   // softness, seed, yaw, crystalline fraction
layout(location = 2) in vec2 aCorner;
uniform vec4 uView;   // target size, opacity, device px per page px
out vec2 vQ;
out vec2 vPos;
flat out float vAlpha;
flat out float vSoft;
flat out float vSeed;
flat out float vCrystal;
void main() {
  vec2 corner = aCorner * 2.0 - 1.0;
  float k = uView.w;
  // Never thinner than the screen can show.
  float r = max(aA.z * k, 0.9) + 1.0;
  vec2 p = aA.xy * k + corner * r;
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
  float c = cos(aB.z), s = sin(aB.z);
  vQ = mat2(c, s, -s, c) * corner * r / (r - 1.0);
  vCrystal = aB.w;
  vPos = p;
  vAlpha = aA.w * uView.z;
  vSoft = aB.x;
  vSeed = aB.y;
}`

const SPECK_FS = /* glsl */ `#version 300 es
precision highp float;
${LIGHT}
in vec2 vQ;
in vec2 vPos;
flat in float vAlpha;
flat in float vSoft;
flat in float vSeed;
flat in float vCrystal;
out vec4 outColor;
void main() {
  // Not quite round.
  float ang = atan(vQ.y, vQ.x);
  float len = length(vQ) * (1.0 + 0.12 * sin(ang * 3.0 + vSeed * 6.283) * (1.0 - vSoft));
  float a = (1.0 - smoothstep(1.0 - vSoft, 1.0, len)) * vAlpha;
  // A few close, sharp flakes slowly tumble past the lens. Fold six identical
  // branches into one sector. Keep smaller and defocused flakes soft.
  if (vCrystal > 0.) {
    float r = length(vQ);
    float sector = mod(ang + .523599, 1.047198) - .523599;
    vec2 q = r * vec2(cos(sector), abs(sin(sector)));
    float rib = length(q - vec2(clamp(q.x, 0., .84), 0.));
    vec2 tip = q - vec2(.36, 0.);
    vec2 axis = vec2(.61, .79);
    float branch = length(tip - axis * clamp(dot(tip, axis), 0., .29));
    float flake = 1. - smoothstep(.024, .15, min(branch, rib));
    a = mix(a, flake * vAlpha, vCrystal);
  }
  // Shaded underneath, so that it shows against a white page too.
  vec3 col = mix(vec3(1.0), vec3(0.76, 0.83, 0.94), clamp(vQ.y * 0.55 + vQ.x * 0.25 + 0.2, 0.0, 1.0));
  // Flakes going through the lamplight catch it.
  float lg = glow(vPos);
  col = mix(col, WARM * 1.15, clamp(lg, 0.0, 1.0) * 0.8);
  a = min(1.0, a * (1.0 + 0.9 * lg));
  outColor = vec4(col * a, a);
}`

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(p, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(p)
  return p
}

function checkProgram(gl: WebGL2RenderingContext, p: WebGLProgram): void {
  if (gl.getProgramParameter(p, gl.LINK_STATUS))
    return
  const logs = gl.getAttachedShaders(p)?.map(s => gl.getShaderInfoLog(s)) ?? []
  throw new Error([
    ...logs,
    gl.getProgramInfoLog(p),
  ].filter(Boolean).join('\n') || 'Snow shader link failed')
}

// ———— The egg ————

const snow: Egg = {
  id: 'snow',
  hint: 'eggHintSnow',
  touchHint: 'eggHintTouchSnow',
  async start(stage: Stage): Promise<Cleanup | void> {
    const W = stage.width
    const H = stage.height
    const layer = stage.layerGL({
      maxDpr: Math.min(1.5, stage.maxDpr),
    })
    if (!layer) {
      stage.end()
      return
    }
    // White on white doesn't show: it snows at night, and the page's own theme comes back after.
    forceTheme('dark')
    stage.signal.addEventListener('abort', () => forceTheme(null), { once: true })
    const sfx = stage.sfx()
    // A little Christmas guitar under the wind (Pixabay, andriig), fading in once it's loaded.
    sfx.music(musicUrl, 0.28)
    // A tram stop in a little town at the foot of the left column, under the snow layer so the
    // flakes fall in front. It's a 3D scene (three.js and a model): only once the snow is falling
    // does it start to load, so the snow never waits on it, and it fades in when it's ready.
    let town: Town | null = null
    let townGone = false
    stage.signal.addEventListener('abort', () => {
      townGone = true
      town?.leave(true)
    }, { once: true })
    function loadTown(): void {
      if (townGone || stage.ended || W < 901)
        return
      const col = document.querySelector<HTMLElement>('.index-side')?.getBoundingClientRect()
      if (!col || col.width < 260)
        return
      const width = Math.round(col.right + 24)
      // The orthographic view is about 0.76 times as high as it is wide.
      // Leave the exact fit check to the camera, but never download it for a short column.
      if (H - col.bottom - 8 < width * 0.56)
        return
      void import('./snow-town').then(({ makeTown }) => {
        if (!townGone && !stage.ended)
          town = makeTown(stage, width, col.bottom, layer!.canvas)
      }).catch(() => {})
    }
    const { gl, dpr } = layer
    // Let the driver work on both shaders while the page's text and icons are collected.
    const capP = program(gl, CAP_VS, CAP_FS)
    const speckP = program(gl, SPECK_VS, SPECK_FS)
    stage.signal.addEventListener('abort', () => {
      gl.deleteProgram(capP)
      gl.deleteProgram(speckP)
    }, { once: true })
    const pieces = stage.pieces()

    // ———— The grid, from what's on the page ————

    const cell = TUNE.depth / TUNE.cells
    const cols = Math.ceil(W / cell)
    // A floor under the bottom of the screen for a drift to lie on.
    const floor = Math.ceil(H / cell)
    const rows = floor + Math.ceil(TUNE.depth / cell) + 4
    const ink = await paintInk(pieces, cols, rows, cell)
    if (stage.ended)
      return
    for (let i = floor * cols; i < rows * cols; i++)
      ink[i] = 255
    const grid = new SnowGrid(cols, rows, cell, TUNE.depth, ink)

    // ———— GL ————

    checkProgram(gl, capP)
    checkProgram(gl, speckP)
    const capVAO = gl.createVertexArray()!
    const capBuffer = gl.createBuffer()!
    const speckVAO = gl.createVertexArray()!
    const speckBuffer = gl.createBuffer()!
    const cornerBuffer = gl.createBuffer()!
    const specks = new Float32Array(MAX_SPECKS * 8)
    gl.bindVertexArray(speckVAO)
    gl.bindBuffer(gl.ARRAY_BUFFER, speckBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, specks.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    for (const vao of [speckVAO, capVAO]) {
      gl.bindVertexArray(vao)
      gl.enableVertexAttribArray(2)
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, capBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, grid.patches, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(0, 1)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)

    const maskTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, maskTex)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, cols, rows)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    grid.dirty = [
      { x0: 0, y0: 0, x1: cols, y1: rows },
    ]

    const uni = (p: WebGLProgram, name: string): WebGLUniformLocation | null => gl.getUniformLocation(p, name)
    const capU = {
      mask: uni(capP, 'uMask'),
      rect: uni(capP, 'uRect'),
      view: uni(capP, 'uView'),
      grid: uni(capP, 'uGrid'),
      lights: uni(capP, 'uLights'),
    }
    const speckU = {
      view: uni(speckP, 'uView'),
      lights: uni(speckP, 'uLights'),
    }
    /** The town's lights in target px, or none. */
    const lit = new Float32Array([0, 0, 1, 0, 0, 0, 1, 0])
    function lights(): Float32Array {
      if (town) {
        for (let i = 0; i < 8; i += 4) {
          lit[i] = town.lights[i]! * dpr
          lit[i + 1] = town.lights[i + 1]! * dpr
          lit[i + 2] = town.lights[i + 2]! * dpr
          lit[i + 3] = town.lights[i + 3]!
        }
      }
      return lit
    }

    /** Sends the cells of the mask that were drawn again to the GPU. */
    function flush(): void {
      if (!grid.dirty.length)
        return
      let boxes = grid.dirty
      grid.dirty = []
      if (boxes.length > 24) {
        const all = { ...boxes[0]! }
        for (const b of boxes) {
          all.x0 = Math.min(all.x0, b.x0)
          all.y0 = Math.min(all.y0, b.y0)
          all.x1 = Math.max(all.x1, b.x1)
          all.y1 = Math.max(all.y1, b.y1)
        }
        boxes = [all]
      }
      gl.bindTexture(gl.TEXTURE_2D, maskTex)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, cols)
      for (const b of boxes) {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, b.x0)
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, b.y0)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0, gl.RED, gl.UNSIGNED_BYTE, grid.mask)
      }
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0)
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0)
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    }

    // ———— What's in the air ————

    const short = Math.min(W, H)
    const inkstone = document.querySelector<HTMLCanvasElement>('.app-item[data-demo="hanmo"] .app-canvas')
    const flakes: Flake[] = []
    let clumps: Clump[] = []
    let dust = 0
    let time = 0
    /** Columns from the left edge with no floor under them (the town's), once it's there. */
    let underTown = 0
    let on = true
    let opacity = 0
    const calm = stage.reduced
    const limit = stage.maxDpr === 1
      ? 420
      : 1050
    const wantedMax = Math.min(limit, W * H * TUNE.flakes * (calm ? 0.5 : 1))

    function newFlake(seeding = false): Flake {
      // Small distant crystals stay sharp, occasional flakes close to the lens go soft.
      const near = Math.random() ** 1.6
      const radius = 1.15 + 1.9 * near + 2.8 * near ** 6
      return {
        x: rand(-0.06 * short, W + 0.06 * short),
        y: seeding
          ? rand(0, H)
          : -radius - rand(0, 0.05 * H),
        radius,
        fall: short * (0.08 + 0.12 * near + 0.03 * Math.random()) * (calm ? 0.55 : 1),
        phase: rand(0, 2 * Math.PI),
        swing: rand(0.6, 1.8),
        reach: short * rand(0.006, 0.03) * (0.45 + near),
        alpha: 0.46 + 0.48 * near - 0.35 * near ** 6,
        near,
        seed: Math.random(),
        vx: 0,
        vy: 0,
        passing: seeding,
        sink: Number.NaN,
      }
    }

    function takeFallen(vx = 0, vy = 0, wait = true): void {
      if (!grid.fallen.length)
        return
      for (const c of grid.fallen) {
        c.vx += vx
        c.vy += vy
        if (!wait)
          c.wait = 0
      }
      clumps.push(...grid.fallen.slice(0, Math.max(0, MAX_CLUMPS - clumps.length)))
      grid.fallen = []
    }

    // ———— Pointer ————

    const ptr = {
      x: -999,
      y: -999,
      vx: 0,
      vy: 0,
      t: 0,
      in: false,
    }
    let lastPuff = 0

    /** Brushes off the snow whose drift the cursor passes through. */
    function brush(x: number, y: number): boolean {
      const R = TUNE.brush / cell
      const cx = x / cell
      const cy = y / cell
      const lap = 0.3 * grid.depth
      return grid.knock({
        x0: Math.floor(cx - R),
        y0: Math.floor(cy - R - lap),
        x1: Math.ceil(cx + R) + 1,
        y1: Math.ceil(cy + R + grid.depth) + 1,
      }, (gx, gy, h) => {
        const dx = gx + 0.5 - cx
        if (Math.abs(dx) >= R)
          return false
        const dz = Math.sqrt(R * R - dx * dx)
        return gy - h <= cy + dz && gy + lap >= cy - dz
      })
    }

    stage.on(window, 'pointermove', (e) => {
      if (!e.isPrimary)
        return
      const now = e.timeStamp / 1000
      if (ptr.in) {
        const dt = Math.max(1 / 240, now - ptr.t)
        const k = Math.min(1, dt * 30)
        ptr.vx += ((e.clientX - ptr.x) / dt - ptr.vx) * k
        ptr.vy += ((e.clientY - ptr.y) / dt - ptr.vy) * k
        if (on) {
          const steps = Math.ceil(Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y) / (TUNE.brush / 2)) + 1
          let any = false
          for (let s = 1; s <= steps; s++) {
            const bx = ptr.x + (e.clientX - ptr.x) * s / steps
            const by = ptr.y + (e.clientY - ptr.y) * s / steps
            any = brush(bx, by) || any
            // and off the tram's roof
            for (const c of town?.sweep(bx, by, TUNE.brush) ?? []) {
              grid.fallen.push({
                ...c,
                vx: rand(-25, 25),
                vy: 0,
                wait: 0,
                seed: Math.random(),
              })
              any = true
            }
          }
          if (any) {
            const n = grid.fallen.length
            takeFallen(ptr.vx * 0.45, Math.min(0, ptr.vy * 0.3) - rand(60, 150), false)
            if (time - lastPuff > 0.09) {
              lastPuff = time
              sfx.puff(Math.min(0.6, n / 30))
            }
          }
        }
      }
      ptr.x = e.clientX
      ptr.y = e.clientY
      ptr.t = now
      ptr.in = true
    })
    function resetBrush(): void {
      ptr.x = ptr.y = -999
      ptr.in = false
      ptr.vx = ptr.vy = 0
    }
    stage.on(document, 'pointerleave', resetBrush)
    stage.on(window, 'pointercancel', resetBrush)
    stage.on(window, 'blur', resetBrush)
    stage.on(window, 'pointerup', (e) => {
      if (e.pointerType === 'touch' && e.isPrimary)
        resetBrush()
    })

    /** A thing knocked, bobbing back: px down, and how fast. */
    const bobs = new Map<Piece, { y: number, v: number }>()

    stage.on(window, 'pointerdown', (e) => {
      if (!on || !e.isPrimary || e.button !== 0)
        return
      if (e.pointerType === 'touch') {
        resetBrush()
        ptr.x = e.clientX
        ptr.y = e.clientY
        ptr.t = e.timeStamp / 1000
        ptr.in = true
      }
      const piece = stage.pieceOf(e.target)
      if (!piece)
        return
      const { x, y, w, h } = piece.home
      const any = grid.knock({
        x0: Math.floor((x - w / 2) / cell) - 1,
        y0: Math.floor((y - h / 2) / cell) - 2,
        x1: Math.ceil((x + w / 2) / cell) + 1,
        y1: Math.ceil((y + h / 2) / cell) + 1,
      })
      const n = grid.fallen.length
      for (const c of grid.fallen)
        c.vy = -rand(40, 160)
      takeFallen()
      if (!calm) {
        const bob = bobs.get(piece) ?? { y: 0, v: 0 }
        bob.v -= 140
        bobs.set(piece, bob)
      }
      sfx.puff(any
        ? Math.min(1, 0.3 + n / 80)
        : 0.15)
    })

    // ———— Frame ————

    // The snow's first frames, then the town (the snow fades in over 0.4s).
    void stage.wait(0.4).then(loadTown)
    let windLevel = 0
    stage.pacedFrame((dt) => {
      const step = Math.min(dt, 0.05)
      time += step
      opacity = Math.max(0, Math.min(1, opacity + step / (on
        ? 0.4
        : 0.5) * (on
        ? 1
        : -1)))
      const level = on && !sfx.muted
        ? Math.min(1, time / TUNE.ramp) * 0.5
        : 0
      if (level !== windLevel) {
        windLevel = level
        sfx.wind(level)
      }

      if (on) {
        const wanted = Math.floor(wantedMax * Math.min(1, time / TUNE.ramp))
        while (flakes.length < wanted)
          flakes.push(newFlake(flakes.length < wantedMax * 0.65))
        // The fine snow nobody sees falling: it finds a ledge straight down from somewhere on
        // the page, so something under open space gathers more than something under another.
        // Past the bottom it comes round to the top again.
        dust += step * cols * TUNE.dust * Math.min(1, time / TUNE.ramp)
        while (dust >= 1) {
          dust -= 1
          const x = Math.floor(Math.random() * cols)
          const y = Math.floor(Math.random() * rows)
          const ledges = grid.ledges[x]!
          let start = 0
          while (start < ledges.length && ledges[start]! < y)
            start++
          for (let n = 0; n < ledges.length; n++) {
            const at = ledges[(start + n) % ledges.length]!
            // The floor alone can disappear, when the tram scene finishes loading.
            if (grid.isLedge(x, at) && grid.settle(x, at, grid.depth * 0.075, 3))
              break
          }
        }
      }

      // Under the town the snow doesn't pile up along the bottom of the screen: the street goes on
      // below it, and the flakes fall on past (or onto the tram's roof).
      if (town?.ready && !underTown) {
        underTown = Math.min(cols, Math.ceil(town.area.right / cell))
        for (let y = floor; y < rows; y++)
          grid.ink.fill(0, y * cols, y * cols + underTown)
        grid.knock({
          x0: 0,
          y0: floor - Math.ceil(grid.depth) - 3,
          x1: underTown,
          y1: rows,
        })
        grid.fallen = []
      }

      ptr.vx *= 1 - Math.min(1, step * 4)
      ptr.vy *= 1 - Math.min(1, step * 4)
      const wind = short * 0.018 * Math.sin(time * 0.23)
      const gust = calm
        ? 0
        : short * 0.09 * Math.sin(time * 0.84) * (0.5 + 0.5 * Math.sin(time * 1.7))
      // Hanmo's inkstone, while its card is open: flakes over it come down on the ink somewhere and
      // ripple it (the demo says whether that spot is ink; over the dry floor or the rim they fly on).
      const well = inkstone?.closest('.app-item.open')
        ? inkstone.getBoundingClientRect()
        : null
      let i = 0
      while (i < flakes.length) {
        const f = flakes[i]!
        f.phase += f.swing * step
        // The cursor stirs the ones near it.
        const dx = f.x - ptr.x
        const dy = f.y - ptr.y
        const d2 = dx * dx + dy * dy
        if (d2 < 90 * 90) {
          const k = (1 - Math.sqrt(d2) / 90) ** 2 * Math.min(1, step * 8)
          f.vx += (ptr.vx * 0.6 - f.vx) * k
          f.vy += (ptr.vy * 0.6 - f.vy) * k
        }
        f.vx *= 1 - Math.min(1, step * 2)
        f.vy *= 1 - Math.min(1, step * 2)
        const drift = wind + gust * f.near * (0.7 + 0.3 * Math.sin(f.y / short * 4 - time * 2))
        f.x += ((calm ? 0.35 : 1) * (drift + f.reach * Math.sin(f.phase)) + f.vx) * step
        f.y += (f.fall + f.vy) * step
        let gone = f.y - f.radius > H
        // The open inkstone is a hollow seen from above, not a thing in front: flakes don't pile
        // on its near edge, they come down on the ink (or the dry floor and the rim, and fly on).
        const overWell = !!well && f.x > well.left && f.x < well.right && f.y > well.top - 16 && f.y < well.bottom
        if (overWell && on) {
          if (Number.isNaN(f.sink)) {
            f.sink = Math.random() < 0.9
              ? rand(well.top, well.bottom)
              : Infinity
          }
          if (f.y >= f.sink) {
            f.sink = Infinity
            gone = !inkstone!.dispatchEvent(new CustomEvent('splash', {
              cancelable: true,
              detail: { x: f.x - well.left, y: f.y - well.top, size: f.radius },
            }))
          }
        }
        else {
          f.sink = Number.NaN
        }
        const astray = f.x < -0.2 * short || f.x > W + 0.2 * short || f.y < -0.5 * H
        if (!gone && on && town?.ready && !f.passing && town.catch(f.x, f.y, f.radius))
          gone = true
        if (!gone && on && !overWell) {
          const cx = Math.floor(f.x / cell)
          const cy = Math.floor(f.y / cell)
          if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
            const c = cy * cols + cx
            const onInk = grid.ink[c]! >= SOLID
            if (onInk || grid.mask[c]! > 128) {
              if (!f.passing) {
                // Up to the top of the thing it fell into, or down through the snow to the
                // thing that holds it.
                let y = cy
                let tries = Math.floor(grid.depth) + 4
                if (onInk) {
                  while (y > 0 && grid.ink[(y - 1) * cols + cx]! >= SOLID && tries > 0) {
                    y -= 1
                    tries -= 1
                  }
                }
                else {
                  while (y < rows - 1 && grid.ink[y * cols + cx]! < SOLID && tries > 0) {
                    y += 1
                    tries -= 1
                  }
                }
                if (grid.isLedge(cx, y) && grid.settle(cx, y, grid.depth * 0.12, Math.max(2, Math.floor((f.radius / cell) * 1.6 + 0.5))))
                  gone = true
                else
                  f.passing = true
              }
            }
            else {
              f.passing = false
            }
          }
        }
        if (gone || astray) {
          if (on) {
            const fresh = newFlake()
            if (astray && !gone)
              fresh.y = rand(0, H)
            flakes[i] = fresh
            i += 1
          }
          else {
            flakes.splice(i, 1)
          }
        }
        else {
          i += 1
        }
      }

      if (clumps.length) {
        const gravity = 2.6 * short
        clumps = clumps.filter((c) => {
          if (c.wait > 0) {
            c.wait -= step
            return true
          }
          c.vy += gravity * step
          c.x += c.vx * step
          c.y += c.vy * step
          return c.y - c.radius <= H
        })
      }

      for (const [piece, bob] of bobs) {
        bob.v += (-bob.y * 380 - bob.v * 16) * step
        bob.y += bob.v * step
        piece.y = bob.y
        if (Math.abs(bob.y) < 0.05 && Math.abs(bob.v) < 1) {
          piece.y = 0
          bobs.delete(piece)
        }
      }

      flush()
      draw()
    }, () => calm ? 30 : 60)

    function draw(): void {
      const cw = gl.drawingBufferWidth
      const ch = gl.drawingBufferHeight
      gl.viewport(0, 0, cw, ch)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (opacity <= 0)
        return
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const dark = stage.dark
        ? 1
        : 0
      if (on && grid.hasSnow) {
        gl.bindVertexArray(capVAO)
        gl.useProgram(capP)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, maskTex)
        gl.uniform1i(capU.mask, 0)
        gl.uniform4f(capU.rect, 0, 0, cols * cell * dpr, rows * cell * dpr)
        gl.uniform4f(capU.view, cw, ch, opacity, dark)
        gl.uniform4f(capU.grid, cols, rows, 0, 0)
        gl.uniform4fv(capU.lights, lights())
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, grid.patches.length / 4)
      }
      const count = Math.min(MAX_SPECKS, flakes.length + clumps.length)
      if (count) {
        let n = 0
        const put = (x: number, y: number, r: number, a: number, soft: number, seed: number, spin = 0, crystal = 0): void => {
          const o = n * 8
          specks[o] = x
          specks[o + 1] = y
          specks[o + 2] = r
          specks[o + 3] = a
          specks[o + 4] = soft
          specks[o + 5] = seed
          specks[o + 6] = spin
          specks[o + 7] = crystal
          n += 1
        }
        for (const c of clumps) {
          if (n >= count)
            break
          put(c.x, c.y, c.radius, 1, 0.3, c.seed)
        }
        for (const f of flakes) {
          if (n >= count)
            break
          const crystal = !calm && f.radius > 3.25 && f.seed > 0.5
          if (crystal)
            put(f.x, f.y, f.radius * 1.32, f.alpha, 0.75, f.seed, f.phase * (f.seed - 0.75) * 2.8, 0.84)
          else
            put(f.x, f.y, f.radius, f.alpha, 0.42 + 0.56 * f.near, f.seed)
        }
        gl.bindVertexArray(speckVAO)
        gl.bindBuffer(gl.ARRAY_BUFFER, speckBuffer)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, specks, 0, n * 8)
        gl.useProgram(speckP)
        gl.uniform4f(speckU.view, cw, ch, opacity, dpr)
        gl.uniform4fv(speckU.lights, lights())
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n)
        gl.bindBuffer(gl.ARRAY_BUFFER, null)
      }
      gl.bindVertexArray(null)
      gl.disable(gl.BLEND)
    }

    return async (instant) => {
      townGone = true
      on = false
      if (!instant && !stage.ended && !stage.skip.aborted && !calm) {
        // It all comes down at once, then the flakes melt away.
        grid.knock({ x0: 0, y0: 0, x1: cols, y1: rows })
        takeFallen()
        sfx.puff(1)
        town?.leave(false)
        await stage.wait(opacity * 0.5)
      }
      town?.leave(true)
      town = null
      layer.canvas.style.opacity = '0'
      sfx.wind(0)
      sfx.dispose()
      gl.deleteTexture(maskTex)
      gl.deleteBuffer(speckBuffer)
      gl.deleteBuffer(cornerBuffer)
      gl.deleteVertexArray(speckVAO)
      gl.deleteBuffer(capBuffer)
      gl.deleteVertexArray(capVAO)
    }
  },
}

export default snow

// ———— What's on the page, as ink ————

/**
 * Paints the shapes of the pieces, as they show, into a grid of `cols` by `rows` cells of `cell`
 * page px: their letters, icons, pictures and boxes, and the rules between rows. A cell's value is
 * how much of it is covered, 0…255.
 */
async function paintInk(pieces: Piece[], cols: number, rows: number, cell: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = cols
  canvas.height = rows
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.scale(1 / cell, 1 / cell)
  ctx.fillStyle = '#fff'
  const icons: Promise<void>[] = []

  for (const piece of pieces) {
    for (const el of [
      piece.el,
      ...piece.el.querySelectorAll<HTMLElement>('*'),
    ]) {
      if (el instanceof SVGElement && !(el instanceof SVGSVGElement))
        continue
      if (!shows(el))
        continue
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1)
        continue
      if (el instanceof SVGSVGElement) {
        icons.push(icon(ctx, el, r))
        continue
      }
      const media = el instanceof HTMLImageElement || el instanceof HTMLVideoElement
      if (media || alpha(cs.backgroundColor) > 0.3 || cs.backgroundImage !== 'none') {
        ctx.beginPath()
        ctx.roundRect(r.left, r.top, r.width, r.height, radiusOf(el, cs, r))
        ctx.fill()
      }
      if (Number.parseFloat(cs.borderTopWidth) > 0 && alpha(cs.borderTopColor) > 0.15)
        ctx.fillRect(r.left, r.top, r.width, Math.max(1, Number.parseFloat(cs.borderTopWidth)))
      if (Number.parseFloat(cs.borderBottomWidth) > 0 && alpha(cs.borderBottomColor) > 0.15) {
        const bw = Math.max(1, Number.parseFloat(cs.borderBottomWidth))
        ctx.fillRect(r.left, r.bottom - bw, r.width, bw)
      }
    }
    text(ctx, piece.el)
  }
  await Promise.all(icons)

  const data = ctx.getImageData(0, 0, cols, rows).data
  const ink = new Uint8Array(cols * rows)
  for (let i = 0; i < ink.length; i++)
    ink[i] = data[i * 4 + 3]!
  return ink
}

/** The letters, a word at a time, in the font they show in. */
function text(ctx: CanvasRenderingContext2D, root: HTMLElement): void {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement
    const content = node.textContent ?? ''
    if (!parent || !content.trim() || parent.closest('svg'))
      continue
    if (!shows(parent))
      continue
    const cs = getComputedStyle(parent)
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    ctx.letterSpacing = cs.letterSpacing === 'normal'
      ? '0px'
      : cs.letterSpacing
    ctx.textBaseline = 'alphabetic'
    const m = ctx.measureText('Hg')
    const ascent = m.fontBoundingBoxAscent
    const descent = m.fontBoundingBoxDescent
    for (const word of content.matchAll(/\S+/g)) {
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      const r = range.getBoundingClientRect()
      if (r.width < 1)
        continue
      const shown = cs.textTransform === 'uppercase'
        ? word[0].toUpperCase()
        : cs.textTransform === 'lowercase'
          ? word[0].toLowerCase()
          : word[0]
      ctx.fillText(shown, r.left, r.top + (r.height - ascent - descent) / 2 + ascent)
    }
  }
}

/** An inline SVG icon, drawn as its own shape. */
function icon(ctx: CanvasRenderingContext2D, svg: SVGSVGElement, r: DOMRect): Promise<void> {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('width', String(r.width))
  copy.setAttribute('height', String(r.height))
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.style.color = '#fff'
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  return img.decode().then(() => {
    ctx.drawImage(img, r.left, r.top, r.width, r.height)
  }, () => {
    ctx.fillRect(r.left, r.top, r.width, r.height)
  })
}

/** How round a box's top corners show: its own, or those of a clipping box it sits flush in. */
function radiusOf(el: Element, cs: CSSStyleDeclaration, r: DOMRect): number {
  let radius = Number.parseFloat(cs.borderTopLeftRadius) || 0
  let up = el.parentElement
  for (let n = 0; n < 3 && up && !radius; n++, up = up.parentElement) {
    const ucs = getComputedStyle(up)
    const ur = up.getBoundingClientRect()
    if (ucs.overflow !== 'visible' && Math.abs(ur.top - r.top) < 1.5)
      radius = Number.parseFloat(ucs.borderTopLeftRadius) || 0
  }
  return Math.min(radius, r.width / 2, r.height / 2)
}

/** Whether an element shows at all: not hidden, nor faded out by itself or anything it is in. */
function shows(el: Element): boolean {
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return false
  let opacity = 1
  for (let up: Element | null = el; up && opacity >= 0.1; up = up.parentElement)
    opacity *= Number(getComputedStyle(up).opacity)
  return opacity >= 0.1
}

/** A CSS colour's alpha. */
function alpha(color: string): number {
  if (!color || color === 'transparent')
    return 0
  const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/)
  if (slash) {
    return Number(slash[1]) / (slash[2]
      ? 100
      : 1)
  }
  const parts = color.match(/rgba?\(([^)]+)\)/)?.[1]?.split(',')
  return parts && parts.length === 4
    ? Number(parts[3])
    : 1
}
