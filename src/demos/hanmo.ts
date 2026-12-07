import type { Demo } from './types'
import { isDark } from '../core/theme'

/**
 * Hanmo's card is its inkstone (the app's porcelain one: Hanmo packages/render/src/inkstone.ts and
 * shaders/inkstone.ts, after apps/ios/Hanmo/Shaders/Inkstone.metal), stretched to the card and
 * tilted: the floor of the well slopes down from left to right and the ink lies in its low end,
 * the upper slope (the grinding floor) left dry, the ink deepening towards the right. Moving the pointer through it stirs it.
 *
 * The ripples follow the app's wave pass exactly (same update, damping and reflecting wall) but
 * run on the CPU, on a small grid; the shader lights the surface as the app's does: a soft lamp
 * and the sky mirrored in it, glints, and a meniscus whose waterline rides up the wall with the
 * waves. The ink is picked at random on each page load.
 */

/**
 * Traditional inks, as the colour a thin film of each shows over white porcelain. The shader turns
 * this into absorption, so a deeper layer is the same ink, darker and more saturated.
 */
const INKS: [number, number, number][] = [
  [0.46, 0.46, 0.48], // 松烟墨 pine-soot black
  [0.93, 0.5, 0.42], // 朱砂 cinnabar
  [0.5, 0.6, 0.78], // 靛青 indigo
  [0.55, 0.8, 0.7], // 石绿 malachite
  [0.9, 0.5, 0.62], // 胭脂 rouge
  [0.56, 0.6, 0.92], // 群青 ultramarine
  [0.88, 0.7, 0.5], // 赭石 ochre
  [0.74, 0.56, 0.84], // 青莲 lotus purple
]
const INK = INKS[Math.floor(Math.random() * INKS.length)]!
const PIGMENT = INK.map(c => -Math.log(c)) as [number, number, number]

/** CSS px per wave cell. */
const CELL = 2
/** Inset of the pool's edge from the card's, CSS px: lip, flat rim, then the wall down to the ink. */
const POOL = 15
const CORNER = 12
/** Where the level surface meets the sloping floor, as a fraction of the width: dry to its left. */
const SHORE = 0.16
/** Surface steps a second (the app's pass ran one per 60 Hz frame), and the most one frame may catch up. */
const RATE = 150
const MAX_STEPS = 8

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform sampler2D uH;
uniform vec2 uGrid;
uniform float uCell;
uniform vec3 uPigment;
uniform float uDark;
in vec2 vUv;
out vec4 outColor;

const float POOL = ${POOL.toFixed(1)};
const float CORNER = ${CORNER.toFixed(1)};
const float SHORE = ${SHORE.toFixed(2)};
const float HEAVE = 8.0;

float saturate(float x) { return clamp(x, 0.0, 1.0); }
float sdRound(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
/** Distance in from the card's edge (positive inside). */
float inset(vec2 p) { vec2 c = uRes * 0.5; return -sdRound(p - c, c - 0.5, CORNER); }

/** The surface height at a CSS px position, bilinear over the grid. */
float height(vec2 px) {
  vec2 g = px / uCell;
  vec2 i = floor(g), f = g - i;
  ivec2 m = ivec2(uGrid) - 1;
  ivec2 a = clamp(ivec2(i), ivec2(0), m);
  ivec2 b = clamp(ivec2(i) + 1, ivec2(0), m);
  return mix(mix(texelFetch(uH, a, 0).r, texelFetch(uH, ivec2(b.x, a.y), 0).r, f.x),
             mix(texelFetch(uH, ivec2(a.x, b.y), 0).r, texelFetch(uH, b, 0).r, f.x), f.y);
}

void main() {
  vec2 p = vUv * uRes;
  float d = inset(p);
  // Outward normal of the rim at this point, worked out rather than differenced: on the midlines,
  // where the nearest wall flips sides, a difference cancels to nothing and drew a dark line there.
  vec2 cc = uRes * 0.5;
  vec2 sg = vec2(p.x >= cc.x ? 1.0 : -1.0, p.y >= cc.y ? 1.0 : -1.0);
  vec2 qq = abs(p - cc) - (cc - 0.5) + CORNER;
  vec2 e = qq.x > 0.0 && qq.y > 0.0
    ? normalize(qq) * sg
    : (qq.x > qq.y ? vec2(sg.x, 0.0) : vec2(0.0, sg.y));
  vec3 L = normalize(vec3(-0.45, -0.6, 0.66));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));

  // Porcelain: a rounded outer lip, a flat rim, and the wall sloping down into the well.
  float lip = 1.0 - smoothstep(0.0, 4.5, d);
  float wall = smoothstep(7.0, 9.5, d) * (1.0 - smoothstep(POOL - 1.0, POOL + 7.0, d));
  vec3 n = normalize(vec3(e * lip * 1.2 - e * wall * 0.95, 1.0));
  float ndl = saturate(dot(n, L));
  vec3 porcelain = vec3(0.985, 0.98, 0.965) * (0.56 + 0.62 * ndl);
  porcelain += pow(saturate(dot(n, H)), 48.0) * 0.3 * (wall + lip);
  // a faint step where the flat rim turns down into the wall
  porcelain *= 1.0 - 0.06 * smoothstep(7.0, 8.0, d) * (1.0 - smoothstep(8.0, 10.0, d));
  porcelain *= mix(1.0, 0.86, uDark);

  // The waterline climbs the wall where the surface stands high and drops where it is low.
  float he = height(p - e * (d - POOL + 3.0)) * HEAVE;
  float rp = POOL - 2.2 * he / (1.0 + abs(he));

  // The floor slopes down from left to right; the level surface meets it at the shore, dry porcelain
  // (the grinding floor) above it. The ink thins to nothing towards the shore, so there is no
  // line there, only the colour fading out; the shore runs up the slope where the surface is high.
  float hs = height(vec2(SHORE * uRes.x + 6.0, clamp(p.y, POOL + 4.0, uRes.y - POOL - 4.0))) * HEAVE;
  float shore = SHORE * uRes.x - 6.0 * hs / (1.0 + abs(hs));
  float run = uRes.x - POOL - shore;
  float x = saturate((p.x - shore) / run);
  float depth = pow(x, 1.3) * smoothstep(rp - 1.5, rp + 16.0, d);
  // the surface shows (and mirrors) only where there is some depth of ink under it
  float liquid = smoothstep(rp - 0.5, rp + 1.0, d) * smoothstep(0.0, 0.3, x) * step(shore, p.x);
  vec3 col = porcelain * exp(-uPigment * depth * 6.5);

  // The surface: ripples bend what it mirrors. The lamp and sky are placed about the pool's
  // middle (half its height to 1), so their reflection lies on the ink.
  vec2 c = (p - vec2((shore + uRes.x - POOL) * 0.5, uRes.y * 0.5)) / (uRes.y * 0.5);
  float t = uCell;
  vec2 gh = vec2(height(p + vec2(t, 0.0)) - height(p - vec2(t, 0.0)), height(p + vec2(0.0, t)) - height(p - vec2(0.0, t)));
  vec3 ns = normalize(vec3(-gh * 2.2, 1.0));
  vec2 q = ns.xy * 2.4 + c * 0.55;
  vec2 ql = q - vec2(-0.15, -0.17);
  ql = vec2(ql.x * 0.82 + ql.y * 0.57, -ql.x * 0.57 + ql.y * 0.82) / vec2(0.2, 0.085);
  float dl = dot(ql, ql);
  float light = (1.0 - smoothstep(0.2, 1.9, dl)) * 0.16 + exp(-dl * 1.6) * 0.07 + exp(-dl * 0.25) * 0.05;
  vec2 qb = (q - vec2(0.2, 0.22)) / vec2(0.16, 0.07);
  float bounce = exp(-dot(qb, qb) * 1.2) * 0.035;
  float sky = 0.028 + 0.045 * saturate(0.5 - 0.5 * (c.y + ns.y * 3.0));
  float glint = pow(saturate(dot(ns, H)), 90.0) * 0.5;
  vec3 warm = vec3(1.0, 0.975, 0.93);
  col += liquid * (warm * (light + bounce) + sky + glint);
  float men = exp(-pow((d - rp) / 1.8, 2.0)) * smoothstep(0.0, 0.25, x);
  col += men * (0.02 + 0.05 * saturate(-dot(e, L.xy) * 1.4));

  float a = saturate(d + 0.5);
  outColor = vec4(col * a, a);
}`

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
  return shader
}

export function createHanmoDemo(canvas: HTMLCanvasElement): Demo | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false })
  if (!gl)
    return null
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? 'program')
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(program, 'aPos')
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)
  const u = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name)
  const uRes = u('uRes')
  const uGrid = u('uGrid')
  const uDark = u('uDark')
  gl.uniform1i(u('uH'), 0)
  gl.uniform1f(u('uCell'), CELL)
  gl.uniform3f(u('uPigment'), ...PIGMENT)
  gl.uniform1f(uDark, isDark()
    ? 1
    : 0)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

  let W = 0
  let H = 0
  let cols = 0
  let rows = 0
  /** Surface height now and a step ago. */
  let h = new Float32Array(0)
  let g = new Float32Array(0)
  let next = new Float32Array(0)
  /** 1 where the cell is ink, 0 under the rim. */
  let pool = new Uint8Array(0)
  /** How much of a wave a cell keeps each step: the app's 0.996, less on the shallows by the shore. */
  let keep = new Float32Array(0)
  let raf = 0
  let tip: { x: number, y: number, t: number } | null = null
  let speed = 0
  let inPool = false

  /** Distance in from the card's rounded edge (as the shader's `inset`). */
  function insetOf(x: number, y: number): number {
    const hx = W / 2
    const hy = H / 2
    const qx = Math.abs(x - hx) - hx + CORNER
    const qy = Math.abs(y - hy) - hy + CORNER
    return -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER)
  }

  function resize(): boolean {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height)
      return false
    if (rect.width === W && rect.height === H)
      return true
    W = rect.width
    H = rect.height
    const dpr = Math.min(2, devicePixelRatio || 1)
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
    gl!.viewport(0, 0, canvas.width, canvas.height)
    gl!.uniform2f(uRes, W, H)
    cols = Math.ceil(W / CELL) + 1
    rows = Math.ceil(H / CELL) + 1
    gl!.uniform2f(uGrid, cols, rows)
    h = new Float32Array(cols * rows)
    g = new Float32Array(cols * rows)
    next = new Float32Array(cols * rows)
    pool = new Uint8Array(cols * rows)
    keep = new Float32Array(cols * rows)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        pool[y * cols + x] = insetOf(x * CELL, y * CELL) > POOL - 2 && x * CELL > SHORE * W
          ? 1
          : 0
        // The shallows soak up ripples rather than throwing them back off the shore.
        const fromShore = (x * CELL - SHORE * W) / 28
        keep[y * cols + x] = 0.996 - 0.08 * Math.max(0, 1 - fromShore) ** 2
      }
    }
    return true
  }

  /**
   * The app's wave pass: h' = h + (h − h₀)·0.975 + 0.23·∇²h, then ×0.996. The wall reflects: a
   * neighbour under the rim repeats the cell itself, so a ripple arrives there at full height.
   */
  function step(push: number, px: number, py: number, radius: number): void {
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x
        if (!pool[i]) {
          next[i] = 0
          continue
        }
        const c = h[i]!
        const l = pool[i - 1]
          ? h[i - 1]!
          : c
        const r = pool[i + 1]
          ? h[i + 1]!
          : c
        const up = pool[i - cols]
          ? h[i - cols]!
          : c
        const dn = pool[i + cols]
          ? h[i + cols]!
          : c
        let v = c + (c - g[i]!) * 0.975 + 0.23 * (l + r + up + dn - 4 * c)
        if (push) {
          const dx = x * CELL - px
          const dy = y * CELL - py
          v += Math.exp(-(dx * dx + dy * dy) / (radius * radius)) * push
        }
        next[i] = v * keep[i]!
      }
    }
    const old = g
    g = h
    h = next
    next = old
  }

  /**
   * The surface steps on its own clock, RATE times a second whatever the display's frame rate, and
   * faster than a frame: one step a frame let waves crawl outward at a cell a step, so a ripple
   * dragged along by the brush raced while the free ones it left behind all but stood still, and
   * the stir seemed to stop dead when the pointer did.
   */
  let last = 0
  let owed = 0
  function frame(now: number): void {
    raf = requestAnimationFrame(frame)
    if (!resize())
      return
    const dt = last
      ? Math.min(0.1, (now - last) / 1000)
      : 1 / 60
    last = now
    owed = Math.min(owed + dt * RATE, MAX_STEPS)
    // Stirring, as the app's brush in the pool: the surface dips under it, more the faster it goes
    // (the app's push per 60 Hz step, shared out over the steps).
    const push = tip && inPool
      ? -0.066 * Math.min(speed, 2) * 60 / RATE
      : 0
    for (; owed >= 1; owed--)
      step(push, tip?.x ?? 0, tip?.y ?? 0, 9)
    speed *= 0.82 ** (dt * 60)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R32F, cols, rows, 0, gl!.RED, gl!.FLOAT, h)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  /**
   * Something small falling in at (x, y), CSS px in the card (the snow egg's flakes): a little dip
   * that the wave pass spreads into rings. Only on the ink, and only while the scene runs; the
   * event is cancelled to say it went in.
   */
  canvas.addEventListener('splash', (e) => {
    const { x, y, size } = (e as CustomEvent<{ x: number, y: number, size: number }>).detail
    if (!raf || !W || insetOf(x, y) <= POOL + 2 || x <= SHORE * W + 6)
      return
    e.preventDefault()
    const r = Math.max(2.5, size * 1.3)
    const amount = -0.12 * Math.min(1.6, size / 2.2)
    const reach = Math.ceil(r * 2.5 / CELL)
    const cx = Math.round(x / CELL)
    const cy = Math.round(y / CELL)
    for (let gy = Math.max(1, cy - reach); gy <= Math.min(rows - 2, cy + reach); gy++) {
      for (let gx = Math.max(1, cx - reach); gx <= Math.min(cols - 2, cx + reach); gx++) {
        const i = gy * cols + gx
        if (!pool[i])
          continue
        const dx = gx * CELL - x
        const dy = gy * CELL - y
        h[i] = h[i]! + amount * Math.exp(-(dx * dx + dy * dy) / (r * r))
      }
    }
  })

  const host: HTMLElement = canvas.closest('a') ?? canvas
  host.addEventListener('pointermove', (e) => {
    if (!raf || !W)
      return
    const rect = canvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const t = e.timeStamp / 1000
    const nowIn = insetOf(x, y) > POOL && x > SHORE * W
    if (tip) {
      // Speed in the app's units: bowl widths per second (the card's height standing for the bowl).
      const dt = Math.max(1 / 480, t - tip.t)
      speed += (Math.hypot(x - tip.x, y - tip.y) / H / dt - speed) * 0.4
      // Going into the ink dips it, as the brush going in does.
      if (nowIn && !inPool)
        step(-0.2, x, y, 9)
    }
    inPool = nowIn
    tip = { x, y, t }
  })
  host.addEventListener('pointerleave', () => {
    tip = null
    inPool = false
    speed = 0
  })

  return {
    play(restart) {
      if (restart) {
        h.fill(0)
        g.fill(0)
        tip = null
        speed = 0
      }
      if (!raf) {
        last = 0
        raf = requestAnimationFrame(frame)
      }
    },
    pause() {
      cancelAnimationFrame(raf)
      raf = 0
    },
    prime() {
      if (raf || !resize())
        return
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, cols, rows, 0, gl.RED, gl.FLOAT, h)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    syncTheme() {
      gl.uniform1f(uDark, isDark()
        ? 1
        : 0)
    },
  }
}
