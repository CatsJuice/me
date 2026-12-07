import type { Piece } from './stage'
import type { Egg } from './types'
import { toCanvas } from 'html-to-image'
import { Sfx } from './sfx'

/**
 * A vacuum cleaner. The cursor becomes a stick vacuum's T-shaped floor head; a click switches it
 * on or off, or hold it down to run it while held. Sweep it over the page and everything goes up
 * the nozzle.
 *
 * Getting sucked in is the point, so it's done properly: when the head reaches an element, a
 * snapshot of it (taken ahead of time, through an SVG foreignObject) takes its place as a fine mesh
 * in WebGL, and the mesh funnels into the head's slot. Each vertex goes in on its own clock, the
 * nearest first, so the element stretches out towards the nozzle, narrows as it goes, and twists
 * with the air, all along whatever angle it comes in from. Switch it off mid-way and anything not
 * yet mostly in springs back out.
 */

const TUNE = {
  /** How far the air pulls, px from the slot, and how close (to the slot) an element must come to go in. */
  reach: 230,
  take: 16,
  /** The head: slot length and depth, px; the wand's length and lean (rad, to the right). */
  head: { w: 136, h: 34 },
  wand: { length: 560, lean: 0.32 },
  /** A press held longer than this runs it only while held, s. */
  hold: 0.22,
  /** Seconds to swallow an element, small to big; spring-back is quicker. */
  swallow: [0.5, 0.95] as const,
  /** Past this much of the way in there's no coming back. */
  commit: 0.55,
  /** Mesh resolution of a swallowed element. */
  grid: 28,
}

interface Gulp {
  piece: Piece
  tex: WebGLTexture
  /** Its box when it went (CSS px, top-left), and its centre. */
  rect: [number, number, number, number]
  /** 0 → 1: how far in. */
  p: number
  dur: number
  /** Nearest and furthest of its corners from the slot when it went, px. */
  span: [number, number]
  swirl: number
  committed: boolean
}

interface Mote {
  x: number
  y: number
  life: number
  size: number
}

const VERT = `#version 300 es
in vec2 aUV;
uniform vec2 uView;
uniform vec4 uRect;
uniform vec2 uMouth;
uniform vec2 uAxis;
uniform float uHalf;
uniform float uP;
uniform vec2 uSpan;
uniform float uSwirl;
uniform float uTime;
out vec2 vUV;
out float vT;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

void main() {
  vec2 P = uRect.xy + aUV * uRect.zw;
  vec2 d = P - uMouth;
  // Its own clock: the nearest part goes first, the far edge last, so it stretches.
  float n = clamp((length(d) - uSpan.x) / max(1.0, uSpan.y - uSpan.x), 0.0, 1.0);
  float lag = 1.35;
  float t = clamp(uP * (1.0 + lag) - n * lag, 0.0, 1.0);
  float e = t * t * (1.6 - 0.6 * t);
  // Where it goes in: a point along the slot, across from where it is.
  vec2 target = uMouth + uAxis * clamp(dot(d, uAxis) * 0.4, -uHalf, uHalf);
  vec2 rel = P - target;
  float r = length(rel);
  vec2 dir = r > 0.001 ? rel / r : vec2(0.0, 1.0);
  // In along the line to the slot, and squeezed across it faster: a funnel.
  vec2 side = vec2(-dir.y, dir.x);
  float along = dot(rel, dir);
  float across = dot(rel, side);
  vec2 q = dir * along * (1.0 - e) + side * across * pow(1.0 - e, 2.2);
  // The air twists it a little on the way.
  q = rot(uSwirl * e * (1.0 - 0.5 * n)) * q;
  // Flapping in the draught before it goes.
  q += dir * sin(uTime * 46.0 + n * 9.0) * 2.2 * uP * (1.0 - t);
  vec2 pos = target + q;
  vUV = aUV;
  vT = t;
  gl_Position = vec4(pos / uView * 2.0 - 1.0, 0.0, 1.0) * vec4(1.0, -1.0, 1.0, 1.0);
}`

const FRAG = `#version 300 es
precision mediump float;
in vec2 vUV;
in float vT;
uniform sampler2D uTex;
out vec4 color;
void main() {
  vec4 c = texture(uTex, vUV);
  // Into the dark of the nozzle.
  c.rgb *= 1.0 - 0.45 * smoothstep(0.55, 1.0, vT);
  c *= 1.0 - smoothstep(0.86, 1.0, vT);
  color = c;
}`

function compile(gl: WebGL2RenderingContext): WebGLProgram | null {
  const shader = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('[egg] vacuum', gl.getShaderInfoLog(s))
      return null
    }
    return s
  }
  const vs = shader(gl.VERTEX_SHADER, VERT)
  const fs = shader(gl.FRAGMENT_SHADER, FRAG)
  if (!vs || !fs)
    return null
  const prog = gl.createProgram()!
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('[egg] vacuum', gl.getProgramInfoLog(prog))
    return null
  }
  return prog
}

/** Distance from a point to a box. */
function toBox(x: number, y: number, r: [number, number, number, number]): number {
  const dx = Math.max(r[0] - x, 0, x - (r[0] + r[2]))
  const dy = Math.max(r[1] - y, 0, y - (r[1] + r[3]))
  return Math.hypot(dx, dy)
}

/** Distance between the slot (a segment) and a box, roughly: the nearest of a few points along it. */
function slotToBox(cx: number, cy: number, ax: number, ay: number, half: number, r: [number, number, number, number]): number {
  let best = Infinity
  for (let i = -4; i <= 4; i++) {
    const k = i / 4 * half
    best = Math.min(best, toBox(cx + ax * k, cy + ay * k, r))
  }
  return best
}

const vacuum: Egg = {
  id: 'vacuum',
  hint: 'eggHintVacuum',
  start(stage) {
    const { width: W, height: H } = stage
    const root = document.documentElement
    const sfx = new Sfx()
    const pieces = stage.pieces()

    // No cursor: the vacuum is the cursor. (The egg button keeps a normal one, to get out.)
    const css = document.createElement('style')
    css.textContent = `html.egg-vacuum, html.egg-vacuum * { cursor: none !important; } html.egg-vacuum #egg { cursor: pointer !important; }`
    document.head.append(css)
    root.classList.add('egg-vacuum')

    // ———— Snapshots ————
    const pr = Math.min(2, devicePixelRatio || 1)
    const shots = new Map<Piece, HTMLCanvasElement | null | 'pending'>()
    async function shoot(p: Piece): Promise<void> {
      if (shots.has(p) || stage.ended)
        return
      shots.set(p, 'pending')
      try {
        const el = p.el
        const canvas = await toCanvas(el, {
          pixelRatio: pr,
          skipFonts: true,
          cacheBust: false,
          width: el.offsetWidth,
          height: el.offsetHeight,
          // Videos are drawn as their posters (a cross-origin frame would taint the canvas).
          filter: n => !(n instanceof HTMLVideoElement),
          style: {
            transform: 'none',
            opacity: '1',
            margin: '0',
          },
        })
        shots.set(p, canvas.width && canvas.height
          ? canvas
          : null)
      }
      catch {
        shots.set(p, null)
      }
    }
    // Take them all in the background, nearest the cursor first, one at a time.
    let mx = W / 2
    let my = H / 2
    {
      const egg = document.querySelector('#egg')?.getBoundingClientRect()
      if (egg) {
        mx = egg.left + egg.width / 2
        my = egg.top + egg.height / 2
      }
    }
    void (async () => {
      const queue = [...pieces].sort((a, b) => Math.hypot(a.home.x - mx, a.home.y - my) - Math.hypot(b.home.x - mx, b.home.y - my))
      for (const p of queue) {
        if (stage.ended)
          return
        await shoot(p)
        await new Promise(r => setTimeout(r, 8))
      }
    })()
    stage.theme(() => {
      for (const [p, shot] of shots) {
        if (shot !== 'pending')
          shots.delete(p)
      }
    })

    // ———— GL: what's being swallowed ————
    const layer = stage.layerGL({ maxDpr: 2 })
    const gl = layer?.gl ?? null
    const prog = gl && compile(gl)
    const N = TUNE.grid
    let vao: WebGLVertexArrayObject | null = null
    let count = 0
    const u: Record<string, WebGLUniformLocation | null> = {}
    if (gl && prog) {
      const uv: number[] = []
      for (let j = 0; j <= N; j++) {
        for (let i = 0; i <= N; i++)
          uv.push(i / N, j / N)
      }
      const idx: number[] = []
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const a = j * (N + 1) + i
          idx.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1)
        }
      }
      count = idx.length
      vao = gl.createVertexArray()
      gl.bindVertexArray(vao)
      const vb = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, vb)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(prog, 'aUV')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      const ib = gl.createBuffer()
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW)
      gl.bindVertexArray(null)
      for (const name of [
        'uView',
        'uRect',
        'uMouth',
        'uAxis',
        'uHalf',
        'uP',
        'uSpan',
        'uSwirl',
        'uTime',
        'uTex',
      ])
        u[name] = gl.getUniformLocation(prog, name)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    }
    const gulps: Gulp[] = []
    const gone = new Set<Piece>()

    // ———— The vacuum, drawn over everything ————
    const { ctx } = stage.layer2d()
    const motes: Mote[] = []

    // ———— Controls ————
    let on = false
    let pressAt = -1
    let wasOn = false
    let time = 0
    const isEgg = (e: Event): boolean => e.target instanceof Element && !!e.target.closest('#egg')
    stage.on(window, 'pointermove', (e) => {
      mx = e.clientX
      my = e.clientY
    }, { passive: true })
    stage.on(window, 'pointerdown', (e) => {
      if (e.button !== 0 || isEgg(e))
        return
      e.preventDefault()
      mx = e.clientX
      my = e.clientY
      pressAt = time
      wasOn = on
      if (!on) {
        on = true
        sfx.flick(true)
      }
    }, { capture: true, passive: false })
    const release = (e: PointerEvent): void => {
      if (pressAt < 0)
        return
      const held = time - pressAt > TUNE.hold
      pressAt = -1
      // Held: it ran while held. Clicked: it toggles.
      const next = held
        ? false
        : !wasOn
      if (next !== on) {
        on = next
        sfx.flick(on)
      }
      void e
    }
    stage.on(window, 'pointerup', release)
    stage.on(window, 'pointercancel', release)
    stage.on(document, 'click', (e) => {
      if (!isEgg(e)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }, { capture: true })
    stage.on(window, 'blur', () => {
      if (pressAt >= 0) {
        pressAt = -1
        on = false
      }
    })

    // The head's pose: it follows the cursor with a little lag, swivels as it's pushed sideways.
    let hx = mx
    let hy = my
    let angle = 0
    let lean = TUNE.wand.lean
    let lastX = mx

    function swallow(p: Piece, shot: HTMLCanvasElement, ax: number, ay: number): void {
      if (!gl)
        return
      const tex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, shot)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      const w = p.home.w * p.scale
      const h = p.home.h * p.scale
      const rect: [number, number, number, number] = [
        p.home.x + p.x - w / 2,
        p.home.y + p.y - h / 2,
        w,
        h,
      ]
      const corners = [
        [rect[0], rect[1]],
        [rect[0] + w, rect[1]],
        [rect[0], rect[1] + h],
        [rect[0] + w, rect[1] + h],
      ].map(([x, y]) => Math.hypot(x! - hx, y! - hy))
      const size = Math.min(1, Math.sqrt(w * h) / 260)
      const cx = rect[0] + w / 2
      gulps.push({
        piece: p,
        tex,
        rect,
        p: 0,
        dur: TUNE.swallow[0] + (TUNE.swallow[1] - TUNE.swallow[0]) * size,
        span: [
          Math.min(slotToBox(hx, hy, ax, ay, TUNE.head.w / 2, rect), ...corners),
          Math.max(...corners),
        ],
        swirl: (cx < hx
          ? -1
          : 1) * (0.5 + Math.random() * 0.5),
        committed: false,
      })
      p.opacity = 0
      p.x = p.y = 0
      p.angle = 0
      p.scale = 1
      sfx.slurp(size)
    }

    stage.frame((dt) => {
      time += dt
      const k = Math.min(1, dt * 18)
      hx += (mx - hx) * k
      hy += (my - hy) * k
      const vx = (hx - lastX) / Math.max(dt, 1e-3)
      lastX = hx
      angle += (Math.max(-0.4, Math.min(0.4, -vx * 0.0007)) - angle) * Math.min(1, dt * 8)
      lean += (TUNE.wand.lean + Math.max(-0.25, Math.min(0.25, -vx * 0.0004)) - lean) * Math.min(1, dt * 6)
      const ax = Math.cos(angle)
      const ay = Math.sin(angle)
      const half = TUNE.head.w / 2

      // ———— The air ————
      const load = Math.min(1, gulps.filter(g => !g.committed || g.p < 0.95).length * 0.5)
      sfx.vacuum(on, load)
      if (on) {
        for (const p of pieces) {
          if (gone.has(p) || p.opacity === 0)
            continue
          const rect: [number, number, number, number] = [
            p.home.x + p.x - p.home.w / 2,
            p.home.y + p.y - p.home.h / 2,
            p.home.w,
            p.home.h,
          ]
          const d = slotToBox(hx, hy, ax, ay, half, rect)
          if (d > TUNE.reach) {
            // Out of the draught: settle back.
            p.x *= 0.85
            p.y *= 0.85
            p.angle *= 0.85
            continue
          }
          void shoot(p)
          const shot = shots.get(p)
          if (d < TUNE.take && shot && shot !== 'pending') {
            swallow(p, shot, ax, ay)
            gone.add(p)
            continue
          }
          // In the draught: leaning towards the slot, rattling, the closer the harder.
          const f = (1 - d / TUNE.reach) ** 2
          const dx = hx - p.home.x
          const dy = hy - p.home.y
          const len = Math.hypot(dx, dy) || 1
          const pull = f * Math.min(36, len * 0.25)
          p.x += (dx / len * pull - p.x) * Math.min(1, dt * 10)
          p.y += (dy / len * pull - p.y) * Math.min(1, dt * 10)
          p.angle = Math.sin(time * 40 + p.home.x) * 0.025 * f
          // No snapshot (it failed): it just goes, the plain way.
          if (d < TUNE.take && shot === null) {
            gone.add(p)
            p.opacity = 0
            sfx.slurp(0.3)
          }
        }
        // Dust, drawn in from all round.
        for (let i = 0; i < 3; i++) {
          const a = Math.random() * Math.PI * 2
          const r = 60 + Math.random() * TUNE.reach
          motes.push({
            x: hx + Math.cos(a) * r,
            y: hy + Math.sin(a) * r,
            life: 1,
            size: 0.5 + Math.random() * 0.9,
          })
        }
      }
      else {
        for (const p of pieces) {
          if (gone.has(p))
            continue
          p.x *= 0.85
          p.y *= 0.85
          p.angle *= 0.85
        }
      }

      // ———— Swallowing ————
      for (let i = gulps.length - 1; i >= 0; i--) {
        const g = gulps[i]!
        if (on || g.committed)
          g.p += dt / g.dur
        else
          g.p -= dt / (g.dur * 0.6)
        if (g.p > TUNE.commit && !g.committed)
          g.committed = true
        if (g.p <= 0) {
          // Switched off before it was in: back it springs.
          g.piece.opacity = 1
          gone.delete(g.piece)
          gl?.deleteTexture(g.tex)
          gulps.splice(i, 1)
        }
        else if (g.p >= 1) {
          sfx.rattle(Math.min(1, Math.sqrt(g.rect[2] * g.rect[3]) / 260))
          gl?.deleteTexture(g.tex)
          gulps.splice(i, 1)
        }
      }
      if (gl && prog && vao) {
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        if (gulps.length) {
          gl.useProgram(prog)
          gl.bindVertexArray(vao)
          gl.uniform2f(u.uView!, W, H)
          gl.uniform2f(u.uMouth!, hx, hy)
          gl.uniform2f(u.uAxis!, ax, ay)
          gl.uniform1f(u.uHalf!, half - 10)
          gl.uniform1f(u.uTime!, time)
          gl.uniform1i(u.uTex!, 0)
          gl.activeTexture(gl.TEXTURE0)
          for (const g of gulps) {
            gl.bindTexture(gl.TEXTURE_2D, g.tex)
            gl.uniform4f(u.uRect!, ...g.rect)
            gl.uniform1f(u.uP!, Math.max(0, Math.min(1, g.p)))
            gl.uniform2f(u.uSpan!, g.span[0], g.span[1])
            gl.uniform1f(u.uSwirl!, g.swirl)
            gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0)
          }
          gl.bindVertexArray(null)
        }
      }

      // ———— Drawing: dust, then the vacuum ————
      ctx.clearRect(0, 0, W, H)
      const ink = stage.dark
        ? '230, 226, 220'
        : '60, 58, 66'
      for (let i = motes.length - 1; i >= 0; i--) {
        const m = motes[i]!
        const dx = hx - m.x
        const dy = hy - m.y
        const d = Math.hypot(dx, dy) || 1
        // Faster the nearer, and swirling round a little.
        const v = (on
          ? 900
          : 120) * Math.min(3, 60 / d + 0.3)
        const sx = (dx / d + -dy / d * 0.35) * v * dt
        const sy = (dy / d + dx / d * 0.35) * v * dt
        m.life -= dt * (on
          ? 1.2
          : 3)
        if (m.life <= 0 || d < 10) {
          motes.splice(i, 1)
          continue
        }
        ctx.strokeStyle = `rgba(${ink}, ${(0.2 * Math.min(1, m.life * 2)).toFixed(3)})`
        ctx.lineWidth = m.size
        ctx.beginPath()
        ctx.moveTo(m.x, m.y)
        m.x += sx
        m.y += sy
        ctx.lineTo(m.x, m.y)
        ctx.stroke()
      }
      drawVacuum(ctx, hx, hy, angle, lean, on, time, stage.dark)
    })

    return () => {
      sfx.vacuum(false, 0)
      sfx.dispose()
      root.classList.remove('egg-vacuum')
      css.remove()
      if (gl) {
        for (const g of gulps)
          gl.deleteTexture(g.tex)
      }
    }
  },
}

/** Room round the sprites for shadows, px. */
const PAD = 26
/** The head's parts, px from its top edge: the front face's depth, the slot in it, the socket. */
const FACE = 13
const SLOT = { y: 4, h: 4.5, inset: 15 }
const SOCKET = { y: 23 }
/** The neck, px down its axis from the socket: where each part starts and ends. */
const NECK = { w: 30, h: 236, light: 64 }
const SCALE = 2

/**
 * A white stick vacuum's floor head, glossy, seen a little from the front and below: its front face
 * along the top (the intake slot in it, at (x, y): that's where things go in), its top face below
 * that with the socket, and the neck coming out of the socket and leaving downwards — swivel,
 * joint, wand, fading out. The parts are drawn once into sprites on one axis; only the pose, the
 * brush and the light change.
 */
function drawVacuum(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, lean: number, on: boolean, time: number, dark: boolean): void {
  const { w } = TUNE.head
  const head = headSprite(dark)
  const neck = neckSprite()
  // Running, it hums: a fine shiver.
  const jx = on
    ? Math.sin(time * 90) * 0.35
    : 0
  const jy = on
    ? Math.cos(time * 77) * 0.35
    : 0
  ctx.save()
  ctx.translate(x + jx, y + jy)
  ctx.rotate(angle)
  ctx.drawImage(head.canvas, -w / 2 - PAD, -PAD, head.w, head.h)
  // The brush roller turning behind the slot.
  if (on) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(-w / 2 + SLOT.inset, SLOT.y, w - SLOT.inset * 2, SLOT.h, SLOT.h / 2)
    ctx.clip()
    ctx.strokeStyle = 'rgba(170, 178, 190, 0.75)'
    ctx.lineWidth = 1.2
    const off = (time * 260) % 5
    for (let i = -w / 2 + SLOT.inset - 5 + off; i < w / 2 - SLOT.inset + 5; i += 5) {
      ctx.beginPath()
      ctx.moveTo(i, SLOT.y)
      ctx.lineTo(i + 3, SLOT.y + SLOT.h)
      ctx.stroke()
    }
    ctx.restore()
  }
  // The neck, swung about the socket.
  ctx.translate(0, SOCKET.y)
  ctx.rotate(-lean)
  ctx.drawImage(neck, -NECK.w / 2 - PAD, -PAD, NECK.w + PAD * 2, NECK.h + PAD * 2)
  // The status light on the joint.
  ctx.fillStyle = on
    ? '#62cfff'
    : '#c5cad1'
  if (on) {
    ctx.shadowColor = '#62cfff'
    ctx.shadowBlur = 9
  }
  ctx.beginPath()
  ctx.arc(0, NECK.light, 2.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0
  if (on) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
    ctx.beginPath()
    ctx.arc(-0.6, NECK.light - 0.7, 0.8, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** Shading across a cylinder lit from the upper left: `stops` from its left edge to its right. */
function across(g: CanvasRenderingContext2D, x0: number, x1: number, stops: [number, string][]): CanvasGradient {
  const grad = g.createLinearGradient(x0, 0, x1, 0)
  for (const [at, c] of stops)
    grad.addColorStop(at, c)
  return grad
}

const sprites: { head: Map<boolean, { canvas: HTMLCanvasElement, w: number, h: number }>, neck: HTMLCanvasElement | null } = {
  head: new Map(),
  neck: null,
}

function headSprite(dark: boolean): { canvas: HTMLCanvasElement, w: number, h: number } {
  const had = sprites.head.get(dark)
  if (had)
    return had
  const { w, h } = TUNE.head
  const cw = w + PAD * 2
  const ch = h + PAD * 2
  const c = document.createElement('canvas')
  c.width = cw * SCALE
  c.height = ch * SCALE
  const g = c.getContext('2d')!
  g.scale(SCALE, SCALE)
  g.translate(PAD, PAD)
  const r = h / 2 - 2

  // Shadow: a soft contact shadow, and a wider, fainter one further off.
  g.save()
  g.filter = 'blur(9px)'
  g.fillStyle = dark
    ? 'rgba(0, 0, 0, 0.5)'
    : 'rgba(40, 46, 60, 0.16)'
  g.beginPath()
  g.roundRect(6, 12, w - 6, h, r)
  g.fill()
  g.filter = 'blur(3px)'
  g.fillStyle = dark
    ? 'rgba(0, 0, 0, 0.45)'
    : 'rgba(40, 46, 60, 0.14)'
  g.beginPath()
  g.roundRect(3, 5, w - 4, h - 2, r)
  g.fill()
  g.restore()

  const body = new Path2D()
  body.roundRect(0, 0, w, h, r)
  g.save()
  g.clip(body)
  // The front face (towards the top): slightly greyer, turning into the top face below.
  let grad = g.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, '#e3e6ea')
  grad.addColorStop(FACE / h * 0.55, '#f4f5f7')
  grad.addColorStop(FACE / h, '#eceef1')
  grad.addColorStop(FACE / h + 0.03, '#ffffff')
  grad.addColorStop(0.68, '#f5f6f8')
  grad.addColorStop(1, '#d6dae0')
  g.fillStyle = grad
  g.fillRect(0, 0, w, h)
  // Rounded ends turning away from the light, the right one more.
  g.fillStyle = across(g, 0, w, [
    [0, 'rgba(110, 118, 132, 0.26)'],
    [0.07, 'rgba(110, 118, 132, 0.05)'],
    [0.13, 'rgba(110, 118, 132, 0)'],
    [0.86, 'rgba(110, 118, 132, 0)'],
    [0.94, 'rgba(110, 118, 132, 0.12)'],
    [1, 'rgba(110, 118, 132, 0.34)'],
  ])
  g.fillRect(0, 0, w, h)
  // The seam between front and top, a dark line with a lit edge under it.
  g.fillStyle = 'rgba(120, 128, 142, 0.38)'
  g.fillRect(r * 0.55, FACE - 0.5, w - r * 1.1, 1)
  g.fillStyle = 'rgba(255, 255, 255, 0.95)'
  g.fillRect(r * 0.55, FACE + 0.5, w - r * 1.1, 1)
  // The gloss along the top face.
  grad = g.createLinearGradient(0, FACE + 2, 0, FACE + 8)
  grad.addColorStop(0, 'rgba(255, 255, 255, 0)')
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 1)')
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)')
  g.fillStyle = grad
  g.globalAlpha = 0.9
  g.fillRect(r + 4, FACE + 2, w * 0.55, 6)
  g.globalAlpha = 1
  // Underside bounce light along the bottom edge.
  g.fillStyle = 'rgba(255, 255, 255, 0.35)'
  g.fillRect(r, h - 3, w - r * 2, 1)
  g.restore()

  // The intake slot in the front face: a dark groove, lit along its lower lip.
  const slot = new Path2D()
  slot.roundRect(SLOT.inset, SLOT.y, w - SLOT.inset * 2, SLOT.h, SLOT.h / 2)
  grad = g.createLinearGradient(0, SLOT.y, 0, SLOT.y + SLOT.h)
  grad.addColorStop(0, '#2f343c')
  grad.addColorStop(1, '#5d646f')
  g.fillStyle = grad
  g.fill(slot)
  g.strokeStyle = 'rgba(255, 255, 255, 0.8)'
  g.lineWidth = 0.8
  g.beginPath()
  g.moveTo(SLOT.inset + 2, SLOT.y + SLOT.h + 0.8)
  g.lineTo(w - SLOT.inset - 2, SLOT.y + SLOT.h + 0.8)
  g.stroke()
  // Little rubber bumpers at the front corners.
  g.fillStyle = '#c9ced5'
  for (const bx of [5, w - 9]) {
    g.beginPath()
    g.roundRect(bx, SLOT.y - 1, 4, SLOT.h + 2, 2)
    g.fill()
  }

  // The socket in the top face, where the neck plugs in: a recess, shadowed at its back.
  const sx = w / 2
  grad = g.createLinearGradient(0, SOCKET.y - 6, 0, SOCKET.y + 6)
  grad.addColorStop(0, '#8a919b')
  grad.addColorStop(1, '#c4c9d0')
  g.fillStyle = grad
  g.beginPath()
  g.ellipse(sx, SOCKET.y, 17, 6.5, 0, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  g.lineWidth = 1
  g.beginPath()
  g.ellipse(sx, SOCKET.y + 0.6, 17, 6.5, 0, 0.15 * Math.PI, 0.85 * Math.PI)
  g.stroke()

  // A hairline edge round it all, and a lit rim along the top.
  g.strokeStyle = 'rgba(80, 88, 104, 0.28)'
  g.lineWidth = 1
  g.beginPath()
  g.roundRect(0.5, 0.5, w - 1, h - 1, r)
  g.stroke()
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)'
  g.beginPath()
  g.moveTo(r, 1.2)
  g.lineTo(w - r, 1.2)
  g.stroke()

  const out = { canvas: c, w: cw, h: ch }
  sprites.head.set(dark, out)
  return out
}

function neckSprite(): HTMLCanvasElement {
  if (sprites.neck)
    return sprites.neck
  const cw = NECK.w + PAD * 2
  const ch = NECK.h + PAD * 2
  const c = document.createElement('canvas')
  c.width = cw * SCALE
  c.height = ch * SCALE
  const g = c.getContext('2d')!
  g.scale(SCALE, SCALE)
  g.translate(PAD + NECK.w / 2, PAD)
  const white: [number, string][] = [
    [0, '#bfc5cd'],
    [0.18, '#eef0f3'],
    [0.34, '#ffffff'],
    [0.6, '#f1f3f5'],
    [0.85, '#d3d8de'],
    [1, '#aab1ba'],
  ]
  const grey: [number, string][] = [
    [0, '#6d737d'],
    [0.3, '#c9ced5'],
    [0.45, '#e2e5e9'],
    [0.75, '#959ba5'],
    [1, '#626872'],
  ]

  // Shadow of the neck on the head and page, offset down.
  g.save()
  g.filter = 'blur(5px)'
  g.fillStyle = 'rgba(40, 46, 60, 0.18)'
  g.fillRect(-9, 12, 22, NECK.h - 60)
  g.restore()

  // The swivel: a short grey ribbed knuckle, standing in the socket.
  g.fillStyle = across(g, -10, 10, grey)
  g.beginPath()
  g.roundRect(-10, -3, 20, 24, 4)
  g.fill()
  for (let i = 0; i < 4; i++) {
    const yy = 2 + i * 4.2
    g.fillStyle = 'rgba(40, 44, 52, 0.35)'
    g.fillRect(-10, yy, 20, 1)
    g.fillStyle = 'rgba(255, 255, 255, 0.45)'
    g.fillRect(-10, yy + 1, 20, 0.8)
  }

  // The joint housing: a white tube, a little wider at the top, capped round.
  const top = 16
  const bottom = 90
  const housing = new Path2D()
  housing.moveTo(-14, top + 8)
  housing.quadraticCurveTo(-14, top, -6, top)
  housing.lineTo(6, top)
  housing.quadraticCurveTo(14, top, 14, top + 8)
  housing.lineTo(12, bottom)
  housing.lineTo(-12, bottom)
  housing.closePath()
  g.fillStyle = across(g, -14, 14, white)
  g.fill(housing)
  g.save()
  g.clip(housing)
  // Where the knuckle goes in, in shadow.
  let grad = g.createLinearGradient(0, top, 0, top + 10)
  grad.addColorStop(0, 'rgba(70, 78, 92, 0.3)')
  grad.addColorStop(1, 'rgba(70, 78, 92, 0)')
  g.fillStyle = grad
  g.fillRect(-14, top, 28, 10)
  g.restore()
  g.strokeStyle = 'rgba(80, 88, 104, 0.25)'
  g.lineWidth = 0.8
  g.stroke(housing)
  // The release button: a round key in a ring.
  g.fillStyle = 'rgba(120, 128, 142, 0.35)'
  g.beginPath()
  g.arc(-2, 38, 7, 0, Math.PI * 2)
  g.fill()
  grad = g.createRadialGradient(-4, 36, 0.5, -2, 38, 6)
  grad.addColorStop(0, '#ffffff')
  grad.addColorStop(1, '#dde1e6')
  g.fillStyle = grad
  g.beginPath()
  g.arc(-2, 38, 5.8, 0, Math.PI * 2)
  g.fill()
  // The vent beside it: a grey grille with slats.
  g.fillStyle = '#8f96a0'
  g.beginPath()
  g.roundRect(6, 27, 6, 20, 2)
  g.fill()
  for (let i = 0; i < 5; i++) {
    g.fillStyle = 'rgba(230, 233, 237, 0.9)'
    g.fillRect(6.8, 29.5 + i * 3.6, 4.4, 1.4)
  }
  // A ring round the status light (the light itself is drawn live).
  g.strokeStyle = 'rgba(120, 128, 142, 0.35)'
  g.lineWidth = 0.8
  g.beginPath()
  g.arc(0, NECK.light, 3.8, 0, Math.PI * 2)
  g.stroke()
  // The collar where the wand goes in.
  g.fillStyle = across(g, -12.5, 12.5, grey)
  g.fillRect(-12.5, bottom, 25, 4)
  g.fillStyle = 'rgba(255, 255, 255, 0.6)'
  g.fillRect(-12.5, bottom + 4, 25, 0.8)

  // The wand, white and round, fading away down its length.
  g.fillStyle = across(g, -8, 8, white)
  g.fillRect(-8, bottom + 4.8, 16, NECK.h - bottom - 4.8)
  g.globalCompositeOperation = 'destination-in'
  grad = g.createLinearGradient(0, 0, 0, NECK.h)
  grad.addColorStop(0, 'rgba(0, 0, 0, 1)')
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 1)')
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
  g.fillStyle = grad
  g.fillRect(-cw, -PAD, cw * 2, ch)
  sprites.neck = c
  return c
}

export default vacuum
