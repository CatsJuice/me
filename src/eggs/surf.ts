import type { Ground, Person } from './life'
import type { Light } from './paint'
import type { Dress } from './raft'
import type { Piece } from './stage'
import type { Egg } from './types'
import { springAt } from '../core/spring'
import { Program } from '../gl/program'
import { drawBeach, drawCrab, drawFlames, drawGull, drawUmbrella, duneToe, random, shakeUmbrella } from './beach'
import { arrive, drawBall, drawPerson, greet, kick, moveBall, movePeople, personAt, Prints } from './life'
import { nightfall, nightMask } from './paint'
import { dress, raftSize } from './raft'
import WASH from './surf-wash.frag'
import FRAG from './surf-water.frag'

/** Everything worth tuning, in one place. Distances in CSS px, times in seconds. */
const TUNE = {
  /** Where the water's edge rests, as a share of the screen's height. */
  shore: 0.4,
  /** Waves in flight at once, and seconds for each to come in from the far edge and wash back. */
  waves: 3,
  period: 10.5,
  /** Share of a wave's life spent coming in; the rest is running up the sand and back. */
  travel: 0.74,
  /** Where waves start, as a share of the water's height from the shore. */
  reach: 0.7,
  /** How far up the sand a wave runs. */
  runup: 54,
  /** Board tilt per unit of water slope, and the most it tilts (rad). */
  tilt: 7,
  maxTilt: 0.42,
  /** How hard a wave carries boards along, and the pull back to each board's spot. */
  carry: 1.2,
  anchor: 0.7,
  damping: 1.4,
  /** Share of the water the boards may cover (they shrink to fit). */
  fill: 0.36,
  /** Chance each wave washes up a crab (or two), and the most crabs about at once. */
  crabs: 0.6,
  maxCrabs: 6,
  /** Longest side of a board on the water, px. */
  maxBoard: 170,
  /** Room round each raft's edge (the lashings stick out a little), px. */
  rim: 2,
  /** Width of one log on screen, px. */
  pole: 15,
}

// The local mask batches shadows, foam and disturbances in a single draw.
const MAX_BOARDS = 64
const MAX_RIPPLES = 32

/** Seconds before a wave reaches the sand that its sound starts: it swells, then breaks 0.9s out. */
const WAVE_LEAD = 3.2

function smooth(x: number): number {
  const k = Math.min(1, Math.max(0, x))
  return k * k * (3 - 2 * k)
}
const fract = (x: number): number => x - Math.floor(x)

/** The same wave fronts drive the rafts, people, ball and water shader. */
class Sea {
  readonly far: number
  readonly reach: number
  readonly columns: number
  readonly profile: Float32Array

  constructor(readonly W: number, readonly H: number) {
    this.far = (H - H * TUNE.shore) * TUNE.reach
    // A smaller swash leaves dry ground for the props on short landscape screens.
    this.reach = Math.min(TUNE.runup, H * 0.085)
    this.columns = Math.min(2048, Math.ceil(W / 3) + 1)
    this.profile = new Float32Array(this.columns * (TUNE.waves + 1) * 4)
  }

  /** Sets arrive at slightly different intervals, without reversing the current. */
  private clock(t: number): number {
    return t + 0.46 * Math.sin(t * 0.69) + 0.22 * Math.sin(t * 1.21 + 1.7)
  }

  private phase(i: number, x: number, t: number): number {
    const heading = 1.45 * Math.cos(i * 1.62)
    const lag = heading * ((x - this.W * 0.5) / Math.max(this.W, 920))
      + 0.24 * Math.sin(x * 0.009 + i * 2.1) + 0.11 * Math.sin(x * 0.024 - i * 1.6)
      + 0.044 * Math.sin(x * 0.057 + i * 1.4)
    return (this.clock(t) - lag) / TUNE.period + i / TUNE.waves
  }

  base(x: number): number {
    return this.H * TUNE.shore + 26 * Math.sin(x * 0.0023 + 0.7) + 12 * Math.sin(x * 0.0061 + 1.3) + 6 * Math.sin(x * 0.017 + 0.4)
  }

  /** Wave `i`: how far it has come (0 → 1 on arrival), how far out its crest is, how hard it breaks. */
  front(i: number, x: number, t: number): { k: number, d: number, brk: number, amp: number } {
    const ph = this.phase(i, x, t)
    const cyc = Math.floor(ph)
    const k = fract(ph) / TUNE.travel
    const bend = 16 * Math.sin(x * 0.0045 + i * 2.1 + cyc * 1.7) + 9 * Math.sin(x * 0.012 + cyc * 0.9 + i)
    const d = (this.far + bend) * (1 - k)
    const bank = 0.5 + 0.265 * Math.sin(x * 0.008 + cyc * 1.8 + i)
      + 0.16 * Math.sin(x * 0.021 - cyc + i * 2.7) + 0.075 * Math.sin(x * 0.043 + cyc * 2.4)
    const brk = smooth((k - (0.67 - 0.21 * bank)) / 0.23) * (0.38 + 0.75 * bank)
    const amp = (0.5 + 0.5 * k) * smooth(k / 0.1) * (1 - smooth((k - 0.93) / 0.07))
    return { k, d, brk, amp }
  }

  /**
   * The first row holds the resting edge, run-up and its signed velocity.
   * Subsequent rows hold crest position, height, breaking strength and slope every ~3 px.
   */
  sample(t: number, dt: number): void {
    const { columns, profile } = this
    const dx = this.W / (columns - 1)
    for (let j = 0; j < columns; j++) {
      const x = j * dx
      const at = j * 4
      const base = this.base(x)
      const run = this.runup(x, t)
      const speed = profile[at] && dt > 0
        ? (run - profile[at + 1]!) / dt
        : 0
      for (let i = 0; i < TUNE.waves; i++) {
        const f = this.front(i, x, t)
        const a = (f.k - 1) * TUNE.travel / (1 - TUNE.travel)
        const idx = at + (i + 1) * columns * 4
        profile[idx] = base + (a < 0
          ? f.d
          : -run)
        profile[idx + 1] = f.amp
        profile[idx + 2] = f.brk * (1 - smooth(a / 0.54))
        // Avoid a slope spike when the crest wraps to the far side of the sea.
        const slope = j
          ? clamp((profile[idx]! - profile[idx - 4]!) / dx, -1, 1)
          : 0
        profile[idx + 3] = slope
        if (j === 1)
          profile[idx - 1] = slope
      }
      profile[at] = base
      profile[at + 1] = run
      profile[at + 2] = clamp(speed, -120, 120)
    }
  }

  /** Sound is timed to the middle of the incoming wave. */
  arrivals(from: number, to: number): number[] {
    const out: number[] = []
    for (let i = 0; i < TUNE.waves; i++) {
      const a = this.phase(i, this.W / 2, from) - TUNE.travel
      const b = this.phase(i, this.W / 2, to) - TUNE.travel
      if (Math.floor(a) !== Math.floor(b))
        out.push(i)
    }
    return out
  }

  /** How far up the sand the water is, px above the resting shoreline. */
  runup(x: number, t: number): number {
    let r = 0
    for (let i = 0; i < TUNE.waves; i++) {
      const ph = this.phase(i, x, t)
      const f = fract(ph)
      if (f < TUNE.travel)
        continue
      const u = (f - TUNE.travel) / (1 - TUNE.travel)
      const up = u < 0.31
        ? Math.sin((u / 0.31) * Math.PI / 2)
        : 1 - smooth((u - 0.31) / 0.69)
      const offset = i * 1.3 + Math.floor(ph) * 2
      const reach = 0.74 + 0.135 * Math.sin(x * 0.007 + offset)
        + 0.089 * Math.sin(x * 0.025 - offset) + 0.033 * Math.sin(x * 0.062 + offset)
      r = Math.max(r, this.reach * up * reach)
    }
    return r
  }

  /** Water height at a point (crests ~1). */
  height(x: number, y: number, t: number): number {
    const s = y - this.base(x)
    let h = 0
    for (let i = 0; i < TUNE.waves; i++) {
      const f = this.front(i, x, t)
      if (f.k > 1)
        continue
      const z = s - f.d
      h += f.amp * (z < 0
        ? Math.exp(-(z * z) / (22 * 22))
        : Math.exp(-(z * z) / (60 * 60)))
    }
    return h
  }
}

const VERT = /* glsl */ `#version 300 es
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

// One quad per raft or local ripple. Rotation and the shadow offset are constant across a quad.
const LOCAL_VERT = /* glsl */ `#version 300 es
layout(location=0) in vec4 aRect;
layout(location=1) in vec4 aStyle;
uniform vec2 uSize;
out vec2 vLocal;
flat out vec2 vHalf, vOffset;
flat out vec3 vStyle;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float c = cos(aStyle.x), s = sin(aStyle.x);
  mat2 turn = mat2(c, s, -s, c);
  float lift = aStyle.w;
  vec2 off = vec2(8., 12.) * (1. + max(lift, 0.) * .8);
  vOffset = off * turn;
  vHalf = aRect.zw;
  vStyle = aStyle.yzw;
  vec2 pad = aStyle.y < 0. ? vec2(0.) : abs(vOffset) + 18. + max(lift, 0.) * 10.;
  vLocal = corner * (vHalf + pad);
  vec2 pos = aRect.xy + turn * vLocal;
  gl_Position = vec4((pos / uSize * 2. - 1.) * vec2(1., -1.), 0., 1.);
}
`

const LOCAL_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
flat in vec2 vHalf, vOffset;
flat in vec3 vStyle;
out vec4 o;
float box(vec2 p, float r) {
  vec2 q = abs(p) - vHalf + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
void main() {
  float r = vStyle.x, strength = vStyle.y, lift = vStyle.z;
  // Negative corner radius denotes a ripple, its magnitude being the wave front radius.
  if (r < 0.) {
    float d = length(vLocal) + r + .86 * sin(vLocal.x * .13) * sin(vLocal.y * .17);
    float h = sin(d * .49) * exp(-.014 * d * d) * .86 * strength;
    o = vec4(0., 0., max(h, 0.), max(-h, 0.));
    return;
  }
  float shade = 1. - smoothstep(-12., 18. + max(lift, 0.) * 10., box(vLocal - vOffset, r));
  float sd = box(vLocal, r);
  float ring = lift < 0. ? 0. : exp(-max(sd, 0.) / 3.) * step(0., sd);
  o = vec4(shade * strength, ring, 0., 0.);
}
`

interface Ripple {
  x: number
  y: number
  age: number
  power: number
}

interface Shaders {
  water: Program
  local: Program
  wash: Program
}

/** Render local wakes and advance the foam history before shading the full view. */
function waterMaps(gl: WebGL2RenderingContext, sea: Sea, { water, local, wash }: Shaders, dpr: number) {
  const { W, H } = sea
  const vao = gl.createVertexArray()
  const data = new Float32Array((MAX_BOARDS + MAX_RIPPLES) * 8)
  const buffer = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.bindVertexArray(null)
  local.use()
  local.set('uSize', [W, H])

  function texture(index: number, filter: number): WebGLTexture {
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + index)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    return tex
  }
  const profile = texture(0, gl.NEAREST)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, sea.columns, TUNE.waves + 1)
  const noise = texture(1, gl.LINEAR)
  const rnd = random(20261212)
  const grain = new Uint8Array(256 * 256 * 4)
  for (let i = 0; i < grain.length; i++)
    grain[i] = rnd() * 256
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, grain)

  function target(unit: number, w: number, h: number) {
    const map = texture(unit, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h)
    const fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0)
    return { map, fbo }
  }

  const width = Math.ceil(W * Math.min(dpr, 1))
  const height = Math.ceil(H * Math.min(dpr, 1))
  const mask = target(2, width, height)
  // Keep history in a fixed strip, independent of adaptive changes to the final resolution.
  const top = Math.max(0, H * TUNE.shore - sea.reach - 65)
  const span = Math.min(H, H * TUNE.shore + sea.far * 0.72 + 90) - top
  const scale = Math.min(0.65, dpr * 0.68, Math.sqrt(280000 / (W * span)))
  const sw = Math.ceil(W * scale)
  const sh = Math.ceil(span * scale)
  let previous = target(3, sw, sh)
  let next = target(3, sw, sh)
  const quad = gl.createVertexArray()
  for (const shader of [water, wash]) {
    shader.use()
    shader.set('uProfile', 0)
    shader.set('uNoise', 1)
    shader.set('uLocal', 2)
    shader.set('uWash', 3)
    shader.set('uStrip', [top, W, span])
    shader.set('uSpeed', sea.far / (TUNE.travel * TUNE.period))
    shader.set('uHeight', H)
  }
  water.use()
  water.set('uShore', H * TUNE.shore)
  water.set('uReach', sea.reach)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.activeTexture(gl.TEXTURE0)

  const ripples: Ripple[] = []
  return {
    disturb(x: number, y: number, power: number): void {
      if (ripples.length >= MAX_RIPPLES)
        ripples.shift()
      ripples.push({ x, y, power, age: 0 })
    },
    render(boards: Board[], held: Board | undefined, time: number, dt: number): void {
      sea.sample(time, dt)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sea.columns, TUNE.waves + 1, gl.RGBA, gl.FLOAT, sea.profile)
      let n = 0
      for (const b of boards) {
        if (b.delay > 0)
          continue
        const p = b.piece
        const k = p.scale / b.scale
        data[n++] = p.home.x + p.x
        data[n++] = p.home.y + p.y
        data[n++] = b.hw * k
        data[n++] = b.hh * k
        data[n++] = p.angle
        data[n++] = 10 * p.scale
        data[n++] = held === b
          ? 0.54
          : 1
        data[n++] = (b.beached || held === b)
          ? -1
          : b.lift
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i]!
        r.age += dt
        if (r.age > 1.3) {
          ripples.splice(i, 1)
          continue
        }
        const radius = 4 + (38 + 42 * r.power) * r.age
        data[n++] = r.x
        data[n++] = r.y
        data[n++] = radius + 16
        data[n++] = radius + 16
        data[n++] = 0
        data[n++] = -radius
        data[n++] = r.power * (1 - smooth(r.age / 1.3))
        data[n++] = 0
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, mask.fbo)
      gl.viewport(0, 0, width, height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (n) {
        local.use()
        gl.bindVertexArray(vao)
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, n)
        gl.enable(gl.BLEND)
        gl.blendEquation(gl.MAX)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n / 8)
        gl.disable(gl.BLEND)
      }

      wash.use()
      gl.bindVertexArray(quad)
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, previous.map)
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo)
      gl.viewport(0, 0, sw, sh)
      wash.set('uTime', time)
      wash.set('uDt', dt)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.bindTexture(gl.TEXTURE_2D, next.map)
      gl.activeTexture(gl.TEXTURE0)
      const swap = previous
      previous = next
      next = swap
    },
    dispose(): void {
      gl.deleteBuffer(buffer)
      gl.deleteVertexArray(vao)
      gl.deleteVertexArray(quad)
      for (const { fbo, map } of [mask, previous, next]) {
        gl.deleteFramebuffer(fbo)
        gl.deleteTexture(map)
      }
      gl.deleteTexture(noise)
      gl.deleteTexture(profile)
    },
  }
}

interface Board {
  piece: Piece
  /** Centre, viewport px, and velocity, px/s. */
  x: number
  y: number
  vx: number
  vy: number
  /** Where it drifts back to. */
  ax: number
  ay: number
  scale: number
  /** Its turn on the water (rad) and how fast that changes. */
  turn: number
  spin: number
  /** Half size as drawn (wood rim included), px. */
  hw: number
  hh: number
  /** Radius of a circle containing the rotated board. */
  radius: number
  /** Seconds until it starts its trip out to the water, and time since it did. */
  delay: number
  age: number
  /** Smoothed water height under it, for its lift. */
  lift: number
  beached: boolean
  /** Put on the sand by hand: it stays there. Washed up by a wave, it slides back in. */
  dropped: boolean
  /** Its raft look. */
  dress: Dress | null
}

/**
 * Surf: seen from above, the page turns into a beach, sand above and sea below. Waves roll in,
 * break into foam, run up the sand and wash back; every card floats out as a wooden board that
 * rides and tilts on the swell and gets carried by the breakers. Grab a board to move or throw it;
 * drop it on the sand and it stays beached.
 */
const surf: Egg = {
  id: 'surf',
  hint: 'eggHintSurf',
  touchHint: 'eggHintTouchSurf',
  async start(stage) {
    const { width: W, height: H, reduced } = stage
    // Cap water separately from the crisp DOM cards and the 2D foreground.
    const layer = stage.layerGL({
      place: 'back',
      fade: 700,
      maxDpr: Math.min(stage.maxDpr, 1.25, Math.sqrt(1.45e6 / (W * H))),
    })
    if (!layer) {
      stage.end()
      return
    }
    const { gl, canvas } = layer
    let dpr = layer.dpr
    let pressure = 0
    // Submit all three programs together. Keep the original page interactive while compiling.
    const shaders = {
      water: new Program(gl, VERT, FRAG, 'surf: water'),
      local: new Program(gl, LOCAL_VERT, LOCAL_FRAG, 'surf: wakes'),
      wash: new Program(gl, VERT, WASH, 'surf: foam'),
    }
    const programs = Object.values(shaders)
    stage.untilRestored(() => programs.forEach(shader => shader.dispose()))
    try {
      await Promise.all(programs.map(shader => shader.ready(stage.signal)))
    }
    catch (error) {
      if (stage.ended)
        return
      throw error
    }
    if (stage.ended)
      return
    const { water } = shaders
    const vao = gl.createVertexArray()
    const sea = new Sea(W, H)
    const maps = waterMaps(gl, sea, shaders, dpr)
    // The sound of it: the sea always, each wave breaking, gulls, splashes; crickets at night.
    const sfx = stage.sfx()
    sfx.seaBed(1)
    /** -1 (left edge) to 1, for where on screen a sound comes from. */
    const panAt = (x: number): number => (x / W) * 2 - 1
    let nextCry = 4 + Math.random() * 6
    let nextChirp = 1 + Math.random() * 2
    let lastPlop = -1

    // Footprints in the sand; the beach's things, drawn once; then a layer for all that moves.
    // No fade-in: its opacity is how faint the prints are (fainter at night).
    const beachHeight = Math.min(H, Math.ceil(H * TUNE.shore + 94))
    const printLayer = stage.layer2d({
      place: 'back',
      height: beachHeight,
      maxDpr: Math.min(1.25, stage.maxDpr),
    })
    const props = stage.layer2d({
      place: 'back',
      height: beachHeight,
      fade: 900,
      maxDpr: stage.maxDpr,
    })
    const sandBottom = Math.min(...Array.from({ length: 24 }, (_, i) => sea.base((i / 23) * W))) - sea.reach - 16
    const dune = Math.max(Math.min(58, H * 0.125), H * 0.085)
    water.set('uDune', dune)
    const seed = Math.floor(Math.random() * 1e9)
    const beachArea = {
      width: W,
      height: H,
      dune,
      top: dune + 14,
      bottom: sandBottom,
      wrack: (x: number) => sea.base(x) - sea.reach - 8,
      shore: (x: number) => sea.base(x),
    }
    let night = stage.dark
    let beach = drawBeach(props.ctx, printLayer.ctx, beachArea, random(seed), night, props.dpr)
    let lights: Light[] = []
    let mask: HTMLCanvasElement | null = null
    const uLight = new Float32Array(8 * 4)
    const prints = new Prints(printLayer.ctx, W, beachHeight)
    /** Everything that differs between day and night, beyond what's drawn live each frame. */
    function light(): void {
      lights = [...beach.lights]
      if (beach.fire) {
        lights.unshift({
          x: beach.fire.x,
          y: beach.fire.y,
          r: 70,
          power: 1,
        })
      }
      mask = night
        ? nightMask(W, H, lights)
        : null
      if (mask)
        nightfall(props.ctx, W, H, mask)
      uLight.fill(0)
      lights.slice(0, 8).forEach((l, i) => uLight.set([l.x, l.y, l.r, l.power], i * 4))
      // By moonlight the prints are only faint dents.
      printLayer.canvas.style.opacity = night
        ? '0.4'
        : ''
    }
    light()
    let time = 0
    const ground: Ground = {
      W,
      H,
      top: x => duneToe(x, dune) + 6,
      shore: x => sea.base(x),
      edge: x => sea.base(x) - sea.runup(x, time),
      swash: x => -(sea.runup(x, time) - sea.runup(x, time - 0.05)) / 0.05,
      disturb: maps.disturb,
    }
    const people: Person[] = []
    const crowd = (): number => night
      ? 1
      : Math.max(2, Math.min(5, Math.round(W / 420)))
    const personSize = Math.max(18, Math.min(28, (sandBottom - dune) * 0.19))
    for (let i = 0; i < Math.ceil(crowd() / 2); i++)
      people.push(arrive(beach, ground, personSize, true))
    let nextArrival = 2 + Math.random() * 3
    const critters = stage.layer2d({
      place: 'back',
      height: Math.min(H, beachHeight + 140),
      maxDpr: stage.maxDpr,
    })
    // Over the boards: the water lapping at their edges and the foam clinging round them.
    const lap = stage.layer2d({
      place: 'front',
      fade: 600,
      maxDpr: Math.min(1.25, stage.maxDpr),
    })
    // Over everything, boards included: the gulls in the air.
    const sky = stage.layer2d({
      place: 'front',
      maxDpr: Math.min(1.25, stage.maxDpr),
    })
    let skyDirty = false
    const crabs: Crab[] = []
    const gulls: Gull[] = []
    for (let i = 0, n = 2 + Math.round(W / 700); i < n; i++) {
      const at = beach.spot(18)
      if (at)
        gulls.push(standing(at.x, at.y))
    }
    let nextFlyover = 3 + Math.random() * 6
    const pointer = { x: -1e4, y: -1e4 }
    const icons: Board[] = []
    // A hand over anything that does something when clicked.
    const hitsBall = (x: number, y: number): boolean => {
      const b = beach.ball
      return !!b && Math.hypot(b.x - x, b.y - y) < Math.max(22, b.r * 1.8 + b.z * 0.1)
    }
    let cursor = ''
    stage.on(window, 'pointermove', (e) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
      const x = e.clientX
      const y = e.clientY
      const over = hitsBall(x, y)
        || !!personAt(people, x, y)
        || beach.umbrellas.some(u => Math.hypot(u.x - x, u.y - y) < u.r)
      const next = icons.some(b => b.age > 0 && hits(b, x, y))
        ? 'grab'
        : over ? 'pointer' : ''
      if (next !== cursor) {
        cursor = next
        stage.style(document.documentElement, { cursor })
      }
    })

    stage.hide('.label, .job')
    const cards = stage.pieces(['card'])
    const pieces = cards.slice(0, MAX_BOARDS)
    // Too many to float: the rest sit this one out rather than stay on the page.
    for (const extra of cards.slice(MAX_BOARDS))
      extra.opacity = 0
    // Shrink the boards so they fit on the water with room to drift.
    const seaTop = H * TUNE.shore + 50
    const seaArea = W * (H - seaTop)
    const sizes = pieces.map(raftSize)
    const area = sizes.reduce((sum, p) => sum + (p.w + TUNE.rim * 2) * (p.h + TUNE.rim * 2), 0)
    const scale = Math.min(0.85, Math.max(0.38, Math.sqrt(TUNE.fill * seaArea / Math.max(area, 1))))
    const spots = scatter(pieces.length, 30, seaTop + 30, W - 30, H - 20)
    const boards: Board[] = pieces.map((piece, i) => {
      // Big cards (the posts) shrink more, so no board dwarfs the rest.
      const { w, h, icon } = sizes[i]!
      const own = Math.min(icon
        ? Math.max(0.5, scale)
        : scale, TUNE.maxBoard / (Math.max(w, h) + TUNE.rim * 2))
      const hw = (w / 2 + TUNE.rim) * own
      const hh = (h / 2 + TUNE.rim) * own
      const spot = spots[i]!
      return {
        piece,
        x: piece.home.x,
        y: piece.home.y,
        vx: 0,
        vy: 0,
        ax: clamp(spot.x, hw + 8, W - hw - 8),
        ay: clamp(spot.y, seaTop + hh * 0.6, H - hh * 0.4),
        scale: own,
        turn: reduced
          ? 0
          : (Math.random() - 0.5) * 0.6,
        spin: 0,
        hw,
        hh,
        radius: Math.hypot(hw, hh),
        delay: reduced
          ? 0
          : 0.15 + i * 0.05 + Math.random() * 0.1,
        dress: null,
        age: 0,
        lift: 0,
        beached: false,
        dropped: false,
      }
    })

    // Each card turns into a raft as it sets off.
    for (const [i, b] of boards.entries()) {
      if (sizes[i]!.icon)
        icons.push(b)
      b.dress = dress(stage, b.piece, b.scale, night, b.delay, TUNE.pole)
      if (reduced) {
        b.age = 1.8
        b.x = b.ax
        b.y = b.ay
      }
    }

    // The theme switched while the beach is out: redraw it in the new light, everything kept where
    // it is (same seed, same layout), the ball and umbrellas mid-motion carried over.
    stage.theme((dark) => {
      night = dark
      const old = beach
      props.ctx.clearRect(0, 0, W, H)
      beach = drawBeach(props.ctx, null, beachArea, random(seed), night, props.dpr)
      if (old.ball && beach.ball)
        Object.assign(beach.ball, old.ball)
      beach.umbrellas.forEach((u, i) => {
        const was = old.umbrellas[i]
        if (was)
          Object.assign(u, { t: was.t, amp: was.amp, dir: was.dir })
      })
      light()
      for (const b of boards)
        b.dress?.restyle(night)
      // Fewer about at night: the extra ones head off along the shore.
      for (const p of people.slice(crowd())) {
        p.goals = [
          {
            kind: 'stroll',
            dir: p.x < W / 2
              ? -1
              : 1,
          },
        ]
      }
    })

    // Grabbing. Start a wake behind the trailing edge, at a bounded rate even on fast pointers.
    let lastWake = -1
    function disturbRaft(b: Board, vx: number, vy: number, power: number): void {
      const angle = Math.atan2(vy, vx) - b.turn
      const dx = Math.cos(angle) * b.hw
      const dy = Math.sin(angle) * b.hh
      const x = b.x - dx * Math.cos(b.turn) + dy * Math.sin(b.turn)
      const y = b.y - dx * Math.sin(b.turn) - dy * Math.cos(b.turn)
      if (y >= ground.edge(x) - 3)
        maps.disturb(x, y, power)
    }
    let held: { board: Board, dx: number, dy: number, id: number, vx: number, vy: number, lx: number, ly: number, lt: number } | null = null
    stage.on(window, 'pointerdown', (e) => {
      if (e.button !== 0 || held || (e.target instanceof Element && e.target.closest('.bar')))
        return
      let board: Board | undefined
      for (const b of boards) {
        if (b.age > 0 && (!board || b.piece.z >= board.piece.z) && hits(b, e.clientX, e.clientY))
          board = b
      }
      if (!board) {
        // Things on the beach: the ball bounces away, people wave, umbrellas rock.
        const x = e.clientX
        const y = e.clientY
        const ball = beach.ball
        if (ball && hitsBall(x, y)) {
          kick(ball, x, y, 320 + Math.random() * 140, 280 + Math.random() * 140)
          sfx.bonk(1)
          return
        }
        const person = personAt(people, x, y)
        if (person) {
          greet(person, x, y)
          return
        }
        const u = beach.umbrellas.find(u => Math.hypot(u.x - x, u.y - y) < u.r)
        if (u) {
          shakeUmbrella(u, 1, Math.atan2(u.y - y, u.x - x))
          sfx.flap()
        }
        else if (y > ground.edge(x)) {
          maps.disturb(x, y, 0.72)
          sfx.plop(0.38)
        }
        return
      }
      e.preventDefault()
      // lifted dripping out of the water
      if (!board.beached)
        sfx.splash(0.25)
      board.age = Math.max(board.age, 10)
      held = {
        board,
        dx: board.x - e.clientX,
        dy: board.y - e.clientY,
        id: e.pointerId,
        vx: 0,
        vy: 0,
        lx: e.clientX,
        ly: e.clientY,
        lt: e.timeStamp,
      }
      for (const b of boards)
        b.piece.z = Math.max(1, b.piece.z - 1)
      board.piece.z = boards.length + 2
    }, { capture: true, passive: false })
    stage.on(window, 'pointermove', (e) => {
      if (!held || e.pointerId !== held.id)
        return
      const dt = Math.max(1, e.timeStamp - held.lt) / 1000
      held.vx = held.vx * 0.5 + ((e.clientX - held.lx) / dt) * 0.5
      held.vy = held.vy * 0.5 + ((e.clientY - held.ly) / dt) * 0.5
      held.lx = e.clientX
      held.ly = e.clientY
      held.lt = e.timeStamp
      held.board.x = e.clientX + held.dx
      held.board.y = e.clientY + held.dy
      const speed = Math.hypot(held.vx, held.vy)
      if (!reduced && speed > 85 && time - lastWake > 0.085) {
        lastWake = time
        disturbRaft(held.board, held.vx, held.vy, Math.min(0.48, speed / 1200))
      }
    })
    const release = (e?: PointerEvent): void => {
      if (!held || (e && e.pointerId !== held.id))
        return
      const b = held.board
      const momentum = e?.type === 'pointerup'
        ? 1 - smooth((e.timeStamp - held.lt - 20) / 110)
        : 0
      const limit = reduced ? 360 : 2400
      b.vx = clamp(held.vx * momentum, -limit, limit)
      b.vy = clamp(held.vy * momentum, -limit, limit)
      b.spin = reduced
        ? 0
        : (Math.random() - 0.5) * Math.min(3, Math.hypot(b.vx, b.vy) / 400)
      // It settles where it was thrown to.
      b.ax = clamp(b.x + b.vx * 0.3, b.hw, W - b.hw)
      b.ay = clamp(b.y + b.vy * 0.3, b.hh, H - b.hh * 0.4)
      b.dropped = b.ay < sea.base(b.ax) - 4
      if (!b.dropped)
        b.ay = Math.max(b.ay, seaTop)
      // thrown back in, or onto the sand
      const power = Math.min(1, 0.3 + Math.hypot(b.vx, b.vy) / 1600)
      if (b.dropped) {
        sfx.sand(power)
      }
      else {
        sfx.splash(power)
        disturbRaft(b, b.vx, b.vy, power)
      }
      held = null
    }
    stage.on(window, 'pointerup', release)
    stage.on(window, 'pointercancel', release)
    stage.on(window, 'blur', () => release())

    const enter = { response: 1, damping: 0.85 }
    const crestSpeed = sea.far / (TUNE.travel * TUNE.period)
    const tiltLimit = Math.min(TUNE.maxTilt, W / 1200)

    function advance(step: number): void {
      const before = time
      time += step

      for (const b of boards) {
        const p = b.piece
        if (b.delay > 0) {
          b.delay -= step
          // set down on the water, one after another (not every one of dozens)
          if (b.delay <= 0 && time - lastPlop > 0.07) {
            lastPlop = time
            sfx.plop(Math.min(1, b.hw / 80))
          }
          continue
        }
        b.age += step
        const isHeld = held?.board === b
        // Floating out from its place on the page.
        if (b.age < 1.8 && !isHeld) {
          const k = springAt(enter, b.age)
          b.x = p.home.x + (b.ax - p.home.x) * k
          b.y = p.home.y + (b.ay - p.home.y) * k
          p.scale = 1 + (b.scale - 1) * Math.min(1, k)
          p.angle = b.turn * k
          p.x = b.x - p.home.x
          p.y = b.y - p.home.y
          continue
        }
        const water = sea.base(b.x) - sea.runup(b.x, time)
        b.beached = !isHeld && b.y < water - 4
        if (!isHeld) {
          if (b.beached && b.dropped) {
            // Left on the sand: it slides to a stop where it lies.
            b.vx *= Math.exp(-7 * step)
            b.vy *= Math.exp(-7 * step)
            b.spin *= Math.exp(-7 * step)
            b.ax = b.x
            b.ay = b.y
          }
          else if (b.beached) {
            // Washed up: the sand holds it back, the backwash drags it home.
            b.vx *= Math.exp(-4 * step)
            b.vy += (Math.max(0, b.ay - b.y) * 0.8 - b.vy) * Math.min(1, 2 * step)
            b.spin *= Math.exp(-4 * step)
          }
          else {
            // Each crest passing under it carries it shoreward, the breakers most of all.
            const s = b.y - sea.base(b.x)
            for (let i = 0; i < TUNE.waves; i++) {
              const f = sea.front(i, b.x, time)
              if (f.k > 1)
                continue
              const z = s - f.d
              const under = f.amp * Math.exp(-(z * z) / (Math.max(b.hh, 30) ** 2))
              const pull = under * TUNE.carry * (0.35 + f.brk * 1.6) * (reduced ? 0.12 : 1)
              b.vy += (-crestSpeed * (0.5 + f.brk) - b.vy) * Math.min(1, pull * step * 3)
              if (!reduced)
                b.spin += (Math.random() - 0.5) * pull * f.brk * step * 6
            }
            // The backwash drags it out again.
            if (s < 20)
              b.vy += 80 * step
            b.vx += (b.ax - b.x) * TUNE.anchor * step
            b.vy += (b.ay - b.y) * TUNE.anchor * step
            b.vx *= Math.exp(-TUNE.damping * step)
            b.vy *= Math.exp(-TUNE.damping * step)
            b.spin *= Math.exp(-1.5 * step)
          }
          b.x += b.vx * step
          b.y += b.vy * step
          b.turn += b.spin * step
          if (b.x < b.hw || b.x > W - b.hw) {
            b.x = clamp(b.x, b.hw, W - b.hw)
            b.vx *= -0.4
          }
          if (b.y < b.hh || b.y > H - b.hh * 0.3) {
            b.y = clamp(b.y, b.hh, H - b.hh * 0.3)
            b.vy *= -0.4
          }
        }
        // Riding the swell: lifted on the crests, tilted to the water's slope (in 3D), bobbing.
        const afloat = b.beached || isHeld
          ? 0
          : reduced ? 0.12 : 1
        const h = afloat && sea.height(b.x, b.y, time) * afloat
        const gx = afloat && (sea.height(b.x + 20, b.y, time) - sea.height(b.x - 20, b.y, time)) / 40
        const gy = afloat && (sea.height(b.x, b.y + 20, time) - sea.height(b.x, b.y - 20, time)) / 40
        const bob = Math.sin(time * 1.7 + b.ax * 0.05) * 0.04 * afloat
        b.lift += (h - b.lift) * Math.min(1, step * 6)
        // World tilt into the board's own (turned) frame.
        const c = Math.cos(b.turn)
        const sn = Math.sin(b.turn)
        const lx = (gx * c + gy * sn) * afloat
        const ly = (-gx * sn + gy * c) * afloat
        p.tiltX = clamp(ly * TUNE.tilt + bob, -tiltLimit, tiltLimit)
        p.tiltY = clamp(-lx * TUNE.tilt + bob * 0.6, -tiltLimit, tiltLimit)
        p.angle = b.turn
        p.scale = b.scale * (1 + b.lift * 0.06 + (isHeld ? 0.06 : 0))
      }

      separate(boards, held?.board)
      for (const b of boards) {
        if (b.age < 1.8)
          continue
        b.piece.x = b.x - b.piece.home.x
        b.piece.y = b.y - b.piece.home.y - b.lift * 4
      }

      // Each wave heard as it comes: swelling, breaking just before it reaches the sand.
      for (const _ of sea.arrivals(before + WAVE_LEAD, time + WAVE_LEAD))
        sfx.wave(WAVE_LEAD - 0.9, 0.7 + Math.random() * 0.3, (Math.random() - 0.5) * 0.8)

      // Crabs: washed up by some waves, they scuttle sideways back to the sea.
      for (const _ of sea.arrivals(before, time)) {
        if (Math.random() > TUNE.crabs)
          continue
        for (let n = Math.random() < 0.3
          ? 2
          : 1; n > 0 && crabs.length < TUNE.maxCrabs; n--) {
          const x = 40 + Math.random() * (W - 80)
          crabs.push({
            x,
            y: sea.base(x) + 12,
            heading: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 9,
            state: 'tumble',
            t: 0,
            step: 0,
            size: 16 + Math.random() * 10,
            fade: 0,
            wet: 1,
            wander: Math.random() * 10,
          })
          sfx.click()
        }
      }
      moveCrabs(crabs, sea, time, step, pointer)
      nextFlyover -= step
      if (nextFlyover < 0) {
        nextFlyover = 8 + Math.random() * 10
        const g = flyover(W, H, beach.spot)
        gulls.push(g)
        sfx.gull(2 + Math.floor(Math.random() * 2), panAt(g.x) * 0.8)
      }
      const was = gulls.map(g => g.state)
      moveGulls(gulls, step, pointer, W, H)
      // Startled off the sand: wings, and maybe a squawk.
      const startled = gulls.find((g, i) => was[i] === 'stand' && g.state === 'fly')
      if (startled) {
        sfx.flutter()
        if (Math.random() < 0.6)
          sfx.gull(1, panAt(startled.x), 1.1)
      }
      // And now and then one of them calls anyway.
      nextCry -= step
      if (nextCry < 0) {
        nextCry = 6 + Math.random() * 9
        const g = gulls[Math.floor(Math.random() * gulls.length)]
        if (g)
          sfx.gull(1 + Math.floor(Math.random() * 3), panAt(g.x), 0.9 + Math.random() * 0.2)
      }
      // Night: crickets in the dunes, and the fire crackling.
      if (night) {
        nextChirp -= step
        if (nextChirp < 0) {
          nextChirp = 0.6 + Math.random() * 1.8
          sfx.chirp((Math.random() - 0.5) * 1.6)
        }
        if (beach.fire && Math.random() < step * 6)
          sfx.crackle()
      }
      // People come and go; their prints, and the water washing them out.
      nextArrival -= step
      if (nextArrival < 0) {
        nextArrival = 4 + Math.random() * 7
        if (people.length < crowd())
          people.push(arrive(beach, ground, personSize))
      }
      movePeople(people, step, time, ground, beach, prints, beach.avoid)
      if (beach.ball) {
        const fall = beach.ball.vz
        moveBall(beach.ball, step, ground, beach.solids, beach.umbrellas)
        // a bounce: it was coming down hard and now it's going up
        if (fall < -90 && beach.ball.vz > 0)
          sfx.bonk(Math.min(1, -fall / 500) * 0.7)
      }
    }

    stage.frame((dt) => {
      // Water and objects keep a single clock. Only the physics needs smaller steps at low FPS.
      const steps = Math.max(1, Math.ceil(dt * 30))
      for (let i = 0; i < steps; i++)
        advance(dt / steps)
      prints.frame(dt, ground.edge, ground.shore)

      // Low to high: crabs, people, the ball, umbrellas over them, gulls on the sand over all; the
      // gulls in the air go over the boards too, on a layer of their own.
      const cx = critters.ctx
      cx.clearRect(0, 0, W, H)
      for (const c of crabs) {
        cx.save()
        cx.globalAlpha = c.fade
        cx.translate(c.x, c.y)
        cx.rotate(c.heading + Math.PI / 2)
        drawCrab(cx, c.size, c.step, c.wet)
        cx.restore()
      }
      for (const p of [...people].sort((a, b) => a.lift - b.lift))
        drawPerson(cx, p, ground, time, night)
      if (beach.ball && beach.ball.z < 30)
        drawBall(cx, beach.ball, night)
      for (const u of beach.umbrellas)
        drawUmbrella(cx, u, dt)
      if (beach.ball && beach.ball.z >= 30)
        drawBall(cx, beach.ball, night)
      const sx = sky.ctx
      if (skyDirty)
        sx.clearRect(0, 0, W, H)
      skyDirty = false
      for (const g of gulls) {
        // Up off the sand it's above the boards.
        const ctx = g.height > 2 || g.flying > 0.5
          ? sx
          : cx
        if (ctx === sx)
          skyDirty = true
        ctx.save()
        ctx.translate(g.x, g.y - g.height * 0.15)
        ctx.rotate(g.heading + Math.PI / 2)
        // Higher is nearer: a little bigger.
        drawGull(ctx, g.size * (1 + g.height * 0.0015), g.flap, g.flying, g.height)
        ctx.restore()
      }
      if (mask) {
        // Only the beach needs it: below the sand there's nothing on these layers but passing gulls.
        nightfall(cx, W, H, mask, beachHeight)
        if (skyDirty)
          nightfall(sx, W, H, mask)
        beach.glow(cx, time)
      }
      if (beach.fire && night)
        uLight[3] = drawFlames(cx, beach.fire.x, beach.fire.y, beach.fire.r, time)

      drawLapping(lap.ctx, boards, held?.board, time, W, H, night)

      // React only to sustained stalls, with hysteresis before raising the resolution again.
      if (time > 2) {
        pressure = clamp(pressure + (dt > 0.038
          ? dt
          : dt < 0.021
            ? -dt
            : 0), -4, 1.5)
        if (pressure >= 1.5 || pressure <= -4) {
          const target = Math.min(layer.dpr, Math.max(0.65, dpr + (pressure > 0
            ? -0.2
            : 0.1)))
          if (Math.abs(dpr - target) > 0.01) {
            dpr = target
            canvas.width = Math.round(W * dpr)
            canvas.height = Math.round(H * dpr)
          }
          pressure = 0
        }
      }
      maps.render(boards, held?.board, time, dt)

      gl.viewport(0, 0, canvas.width, canvas.height)
      water.use()
      water.set('uDpr', dpr)
      water.set('uTime', time)
      water.set('uNight', night ? 1 : 0)
      if (night)
        water.set('uLight', uLight)
      water.set('uLights', night
        ? Math.min(8, lights.length)
        : 0)
      gl.bindVertexArray(vao)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    })

    return (instant) => {
      maps.dispose()
      // Back into cards on the way home.
      for (const b of boards)
        b.dress?.undress(instant)
      gl.deleteVertexArray(vao)
    }
  },
}

export default surf

interface Crab {
  x: number
  y: number
  /** Which way its claws face (rad). It walks sideways, at right angles to this. */
  heading: number
  spin: number
  state: 'tumble' | 'rest' | 'walk'
  /** Time in this state, s. */
  t: number
  /** Leg cycle (rad). */
  step: number
  size: number
  fade: number
  /** How fresh from the water: shines, then dries. */
  wet: number
  wander: number
}

function moveCrabs(crabs: Crab[], sea: Sea, time: number, dt: number, pointer: { x: number, y: number }): void {
  for (const c of crabs) {
    c.t += dt
    c.wet = Math.max(0, c.wet - dt * 0.15)
    const water = sea.base(c.x) - sea.runup(c.x, time)
    if (c.state === 'tumble') {
      // Rolled up the beach in the wash, spinning, until the water stops climbing.
      c.fade = Math.min(1, c.fade + dt * 3)
      c.heading += c.spin * dt
      c.spin *= Math.exp(-2 * dt)
      const rising = c.y > water - 6
      if (rising)
        c.y += (water - 4 - c.y) * Math.min(1, dt * 8)
      if (c.t > 0.5 && (!rising || c.t > 1.6)) {
        c.state = 'rest'
        c.t = 0
      }
      continue
    }
    if (c.state === 'rest') {
      // A moment to get its bearings; claws twitch.
      c.step += dt * 3
      if (c.t > 0.6 + (c.wander % 1) * 1.2) {
        c.state = 'walk'
        c.t = 0
        // Turn side-on to the sea, whichever side is nearer.
        c.heading = Math.cos(c.heading) > 0
          ? 0
          : Math.PI
      }
      continue
    }
    // Sideways, down to the water, in fits and starts, wandering a little; away from the pointer.
    let vx = Math.sin(time * 0.7 + c.wander) * 0.35
    let vy = 1
    const px = c.x - pointer.x
    const py = c.y - pointer.y
    const near = Math.hypot(px, py)
    let speed = 46 * (0.6 + 0.4 * Math.max(0, Math.sin(time * 2.3 + c.wander * 3)))
    if (near > 0 && near < 110) {
      vx += (px / near) * 2.5
      vy += (py / near) * 1.5
      speed = 150
    }
    const len = Math.hypot(vx, vy) || 1
    c.x += (vx / len) * speed * dt
    c.y += (vy / len) * speed * dt
    // Body square to the way it goes, claws ahead of its side.
    const target = Math.atan2(vy, vx) + (Math.cos(c.heading) > 0
      ? -Math.PI / 2
      : Math.PI / 2)
    c.heading += Math.atan2(Math.sin(target - c.heading), Math.cos(target - c.heading)) * Math.min(1, dt * 6)
    c.step += speed * dt * 0.35
    // Into the sea, and gone.
    if (c.y > water + 8)
      c.fade -= dt * 1.4
  }
  for (let i = crabs.length - 1; i >= 0; i--) {
    if (crabs[i]!.state === 'walk' && crabs[i]!.fade <= 0)
      crabs.splice(i, 1)
  }
}

/**
 * Each floating board sits in the water: its edges are lapped over, more on the side it tips
 * down to, and a fringe of bubbles clings round it, jostling.
 */
function drawLapping(ctx: CanvasRenderingContext2D, boards: Board[], held: Board | undefined, t: number, W: number, H: number, night: boolean): void {
  ctx.clearRect(0, 0, W, H)
  const water = night
    ? [22, 44, 76]
    : [38, 132, 140]
  const foam = night
    ? 'rgba(190, 200, 230, '
    : 'rgba(255, 255, 255, '
  for (const b of boards) {
    if (b.delay > 0 || b.age < 1.8 || b.beached || b === held)
      continue
    const p = b.piece
    const k = p.scale / b.scale
    const w = b.hw * k
    const h = b.hh * k
    const r = Math.min(10 * p.scale + 4, w, h)
    ctx.save()
    ctx.translate(p.home.x + p.x, p.home.y + p.y)
    ctx.rotate(p.angle)
    // How deep each edge sits: tipping an edge away from the eye pushes it under.
    const sink = (v: number): number => 2.5 + Math.max(0, v) * 34
    const edges: [number, number, number, number, number][] = [
      [
        0,
        -h,
        0,
        1,
        sink(p.tiltX),
      ],
      [
        0,
        h,
        0,
        -1,
        sink(-p.tiltX),
      ],
      [
        w,
        0,
        -1,
        0,
        sink(p.tiltY),
      ],
      [
        -w,
        0,
        1,
        0,
        sink(-p.tiltY),
      ],
    ]
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(-w, -h, w * 2, h * 2, r)
    ctx.clip()
    for (const [ex, ey, nx, ny, depth] of edges) {
      const g = ctx.createLinearGradient(ex, ey, ex + nx * depth, ey + ny * depth)
      g.addColorStop(0, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0.62)`)
      g.addColorStop(0.6, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0.25)`)
      g.addColorStop(1, `rgba(${water[0]}, ${water[1]}, ${water[2]}, 0)`)
      ctx.fillStyle = g
      ctx.fillRect(-w, -h, w * 2, h * 2)
    }
    ctx.restore()
    // A thin bright line where the water meets the wood.
    ctx.strokeStyle = `${foam}0.55)`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(-w, -h, w * 2, h * 2, r)
    ctx.stroke()
    // Bubbles round the rim.
    const around = (w + h) * 4
    const count = Math.floor(around / 7)
    ctx.fillStyle = `${foam}0.41)`
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      const seed = Math.sin(i * 12.9898 + b.ax * 0.1) * 43758.5453
      const rnd = seed - Math.floor(seed)
      const [x, y, nx, ny] = rim(((i + rnd) / count) * around, w, h)
      // In clumps with gaps between, drifting in and out with the water.
      const clump = Math.sin(i * 0.7 + b.ax * 0.03 + t * 0.4) * 0.5 + 0.5
      if (clump < 0.45)
        continue
      const out = 1 + (Math.sin(t * (1.5 + rnd * 2) + i) * 0.5 + 0.5) * 3 * rnd
      const size = 0.5 + rnd * 1.1
      ctx.moveTo(x + nx * out + size, y + ny * out)
      ctx.arc(x + nx * out, y + ny * out, size, 0, Math.PI * 2)
    }
    ctx.fill()
    ctx.restore()
  }
}

/** The point `u` px round a box's edge (clockwise from its top-left), and the way out from it. */
function rim(u: number, w: number, h: number): [number, number, number, number] {
  if (u < w * 2)
    return [-w + u, -h, 0, -1]
  u -= w * 2
  if (u < h * 2)
    return [w, -h + u, 1, 0]
  u -= h * 2
  if (u < w * 2)
    return [w - u, h, 0, 1]
  u -= w * 2
  return [-w, h - u, -1, 0]
}

interface Gull {
  x: number
  y: number
  /** Which way it faces (rad). */
  heading: number
  vx: number
  vy: number
  /** Above the sand, px. */
  height: number
  /** 0 standing → 1 flying, eased between. */
  flying: number
  flap: number
  size: number
  state: 'stand' | 'fly' | 'land'
  /** Seconds until it next does something on the ground. */
  idle: number
  land: { x: number, y: number } | null
}

function standing(x: number, y: number): Gull {
  return {
    x,
    y,
    heading: Math.random() * Math.PI * 2,
    vx: 0,
    vy: 0,
    height: 0,
    flying: 0,
    flap: 0,
    size: 26 + Math.random() * 6,
    state: 'stand',
    idle: Math.random() * 3,
    land: null,
  }
}

/** A gull crossing high overhead; now and then it comes down on the sand. */
function flyover(W: number, H: number, spot: (r: number) => { x: number, y: number } | null): Gull {
  const fromLeft = Math.random() < 0.5
  const y = H * (0.1 + Math.random() * 0.6)
  const g: Gull = {
    ...standing(fromLeft
      ? -40
      : W + 40, y),
    state: 'fly',
    height: 140 + Math.random() * 80,
    flying: 1,
  }
  const speed = 120 + Math.random() * 60
  g.vx = fromLeft
    ? speed
    : -speed
  g.vy = (Math.random() - 0.5) * 40
  g.heading = Math.atan2(g.vy, g.vx)
  if (Math.random() < 0.35) {
    const at = spot(18)
    if (at) {
      g.state = 'land'
      g.land = at
    }
  }
  return g
}

function moveGulls(gulls: Gull[], dt: number, pointer: { x: number, y: number }, W: number, H: number): void {
  for (const g of gulls) {
    if (g.state === 'stand') {
      g.flying = Math.max(0, g.flying - dt * 3)
      g.height = Math.max(0, g.height - dt * 120)
      g.idle -= dt
      // Now and then a few steps, or a turn.
      if (g.idle < 0) {
        g.idle = 1.5 + Math.random() * 4
        g.heading += (Math.random() - 0.5) * 1.6
        g.vx = Math.cos(g.heading) * 14
        g.vy = Math.sin(g.heading) * 14
      }
      g.vx *= Math.exp(-2.5 * dt)
      g.vy *= Math.exp(-2.5 * dt)
      g.x += g.vx * dt
      g.y += g.vy * dt
      g.flap += Math.hypot(g.vx, g.vy) * dt * 0.5
      // Startled: off it goes, away from the pointer.
      if (Math.hypot(g.x - pointer.x, g.y - pointer.y) < 120) {
        g.state = 'fly'
        const a = Math.atan2(g.y - pointer.y, g.x - pointer.x) + (Math.random() - 0.5) * 0.6
        g.vx = Math.cos(a) * 170
        g.vy = Math.sin(a) * 170
      }
      continue
    }
    g.flying = Math.min(1, g.flying + dt * 4)
    g.flap += dt * (g.height < 60
      ? 22
      : 11)
    if (g.state === 'land' && g.land) {
      // Glide down onto its spot.
      const dx = g.land.x - g.x
      const dy = g.land.y - g.y
      const d = Math.hypot(dx, dy)
      if (d < 140) {
        g.vx += (dx / Math.max(d, 1) * 90 - g.vx) * Math.min(1, dt * 2)
        g.vy += (dy / Math.max(d, 1) * 90 - g.vy) * Math.min(1, dt * 2)
        g.height = Math.max(0, g.height - dt * Math.max(60, g.height * 1.6))
      }
      else {
        g.vx += (dx / d * 150 - g.vx) * Math.min(1, dt)
        g.vy += (dy / d * 150 - g.vy) * Math.min(1, dt)
      }
      if (d < 6 && g.height < 2) {
        Object.assign(g, standing(g.x, g.y), { heading: g.heading, size: g.size })
        continue
      }
    }
    else {
      g.height = Math.min(220, g.height + dt * 70)
    }
    g.x += g.vx * dt
    g.y += g.vy * dt
    const want = Math.atan2(g.vy, g.vx)
    g.heading += Math.atan2(Math.sin(want - g.heading), Math.cos(want - g.heading)) * Math.min(1, dt * 5)
  }
  for (let i = gulls.length - 1; i >= 0; i--) {
    const g = gulls[i]!
    if (g.state === 'fly' && (g.x < -80 || g.x > W + 80 || g.y < -80 || g.y > H + 80))
      gulls.splice(i, 1)
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi
    ? (lo + hi) / 2
    : Math.min(hi, Math.max(lo, v))
}

/** Whether a point falls on a board, turned and scaled as drawn. */
function hits(b: Board, x: number, y: number): boolean {
  const p = b.piece
  const c = Math.cos(-p.angle)
  const s = Math.sin(-p.angle)
  const dx = x - (p.home.x + p.x)
  const dy = y - (p.home.y + p.y)
  const k = p.scale / b.scale
  return Math.abs(dx * c - dy * s) <= b.hw * k && Math.abs(dx * s + dy * c) <= b.hh * k
}

/** Reject distant pairs by radius, then use the four edge normals of the two oriented rectangles. */
function separate(boards: Board[], held: Board | undefined): void {
  for (let i = 0; i < boards.length; i++) {
    const a = boards[i]!
    if (a.delay > 0 || a.age < 1.8)
      continue
    const ca = Math.cos(a.turn)
    const sa = Math.sin(a.turn)
    const ka = a.piece.scale / a.scale
    for (let j = i + 1; j < boards.length; j++) {
      const b = boards[j]!
      if (b.delay > 0 || b.age < 1.8)
        continue
      const dx = a.x - b.x
      const dy = a.y - b.y
      const kb = b.piece.scale / b.scale
      if (dx * dx + dy * dy >= (a.radius * ka + b.radius * kb) ** 2)
        continue
      const cb = Math.cos(b.turn)
      const sb = Math.sin(b.turn)
      let overlap = Infinity
      let nx = 0
      let ny = 0
      for (let axis = 0; axis < 4; axis++) {
        const c = axis < 2
          ? ca
          : cb
        const s = axis < 2
          ? sa
          : sb
        const x = axis % 2
          ? -s
          : c
        const y = axis % 2
          ? c
          : s
        const ra = ka * (a.hw * Math.abs(ca * x + sa * y) + a.hh * Math.abs(ca * y - sa * x))
        const rb = kb * (b.hw * Math.abs(cb * x + sb * y) + b.hh * Math.abs(cb * y - sb * x))
        const distance = dx * x + dy * y
        const depth = ra + rb - Math.abs(distance)
        if (depth < overlap) {
          overlap = depth
          if (depth <= 0)
            break
          const sign = distance < 0
            ? -1
            : 1
          nx = x * sign
          ny = y * sign
        }
      }
      if (overlap <= 0)
        continue
      const wa = a === held
        ? 0
        : b === held
          ? 1
          : 0.5
      const wb = 1 - wa
      const correction = overlap * 0.65
      a.x += nx * correction * wa
      a.y += ny * correction * wa
      b.x -= nx * correction * wb
      b.y -= ny * correction * wb
      // Only cancel the closing speed. Tangential drift is free to slide along the other raft.
      const speed = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny
      if (speed < 0) {
        a.vx -= nx * speed * wa
        a.vy -= ny * speed * wa
        b.vx += nx * speed * wb
        b.vy += ny * speed * wb
      }
    }
  }
}

/** `n` spots spread over a box: a jittered grid, cells taken in random order. */
function scatter(n: number, x0: number, y0: number, x1: number, y1: number): { x: number, y: number }[] {
  const w = x1 - x0
  const h = y1 - y0
  const cols = Math.max(1, Math.round(Math.sqrt(n * w / Math.max(h, 1))))
  const rows = Math.max(1, Math.ceil(n / cols))
  const cells = Array.from({ length: cols * rows }, (_, i) => i).sort(() => Math.random() - 0.5)
  return cells.slice(0, n).map((i) => {
    const cx = i % cols
    const cy = Math.floor(i / cols)
    return {
      x: x0 + (cx + 0.5 + (Math.random() - 0.5) * 0.5) * (w / cols),
      y: y0 + (cy + 0.5 + (Math.random() - 0.5) * 0.5) * (h / rows),
    }
  })
}
