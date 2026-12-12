import type { Egg } from './types'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { HorizontalTiltShiftShader } from 'three/examples/jsm/shaders/HorizontalTiltShiftShader.js'
import { VerticalTiltShiftShader } from 'three/examples/jsm/shaders/VerticalTiltShiftShader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { snapshots } from './snapshot'

/**
 * A card city. The page is a town plan seen from straight above: each card is a plot, lying on it.
 * Then the view tips over into a model town: the plots rise into buildings (the fuller the card,
 * the taller) and each card stands up on its roof as a billboard, the gaps between them become streets with cars going both ways,
 * and the day goes, through a long orange dusk, into a night where windows light up one by one,
 * streetlamps come on and headlights sweep the roads. The section headings stay on the ground,
 * painted like street names.
 *
 * It starts as an exact copy of the page (snapshots of the cards, on the page's own background, at
 * the page's own scale, seen straight down), so the page turns into the town without a seam; the
 * way out runs it all backwards to that copy and hands the page back.
 */

const TUNE = {
  /** CSS px per world unit. */
  unit: 100,
  /** The view once tipped over, rad, and how much closer it gets. */
  pitch: -0.96,
  yaw: -0.3,
  zoom: 0.88,
  /** When the view starts tipping over and for how long, s. */
  tilt: [0.35, 2.6],
  /** When the buildings start rising, how long each takes, and the spread of their starts, s. */
  rise: [0.9, 1.3, 1.4],
  /** How much of its plot a building keeps, so the gaps open into streets. */
  shrink: 0.86,
  /** Day to night: from, to, s. */
  dusk: [3, 15],
  /** Tilt-shift blur, px. */
  blur: 2.55,
  /** How far the view leans toward the pointer, rad: across, up and down. */
  sway: [0.08, 0.05],
  /** Cars: px/s, and about one per this many px of street. */
  speed: [38, 72],
  spacing: 260,
  /** The way back, s. */
  exit: 1.1,
} as const

type RGB = [number, number, number]

/** How high a building stands before it rises (world units): just over its plinth and the shadows. */
const FLAT = 0.006
interface Rect { x: number, y: number, w: number, h: number }

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
function smooth(a: number, b: number, v: number): number {
  const k = clamp((v - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}
function easeInOut(k: number): number {
  return k < 0.5
    ? 4 * k * k * k
    : 1 - (-2 * k + 2) ** 3 / 2
}
function easeOutBack(k: number): number {
  const c = 1.4
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2
}
function mix(a: RGB, b: RGB, k: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ]
}

/** A steady random sequence from a seed, so the town is laid out the same way each time. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Parses a computed colour; null if it is mostly see-through. */
function solid(value: string): RGB | null {
  const m = value.match(/[\d.]+/g)
  if (!m || m.length < 3)
    return null
  if (m.length > 3 && Number(m[3]) < 0.5)
    return null
  return [
    Number(m[0]),
    Number(m[1]),
    Number(m[2]),
  ]
}

function srgb(c: THREE.Color, [r, g, b]: RGB): THREE.Color {
  return c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return [
    c,
    c.getContext('2d', { willReadFrequently: false })!,
  ]
}

function texture(canvas: HTMLCanvasElement, srgbColors = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas)
  if (srgbColors)
    t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** A rounded rectangle centred on the origin, world units. */
function plotShape(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -d / 2
  r = Math.min(r, w / 2, d / 2)
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + d - r)
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d)
  s.lineTo(x + r, y + d)
  s.quadraticCurveTo(x, y + d, x, y + d - r)
  s.lineTo(x, y + r)
  s.quadraticCurveTo(x, y, x + r, y)
  return s
}

/** A slab with this footprint, `h` tall, standing on y = 0. Groups: 0 the top and bottom, 1 the sides. */
function slab(w: number, d: number, r: number, h: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(plotShape(w, d, r), {
    depth: h,
    bevelEnabled: false,
    curveSegments: 5,
  })
  // extruded along +z; stand it up (the shape's +y is the page's up, world -z)
  g.rotateX(-Math.PI / 2)
  return g
}

// ———— Facades ————

/** Window grid of the facade texture: windows across and floors up, and their pitch in world units. */
const FACADE = {
  across: 8,
  floors: 8,
  pitch: 0.15,
  floor: 0.125,
}

/**
 * The facade, tiled over every wall: `look` is how it looks by day (glass a little darker than the
 * wall), `ranks` says where the windows are (green), when each comes on at night (red, 0 first)
 * and how warm its light is (blue).
 */
function facades(): { look: THREE.CanvasTexture, ranks: THREE.CanvasTexture } {
  const cw = 16
  const ch = 14
  const W = FACADE.across * cw
  const H = FACADE.floors * ch
  const [lc, look] = canvas2d(W, H)
  const [rc, ranks] = canvas2d(W, H)
  look.fillStyle = '#fff'
  look.fillRect(0, 0, W, H)
  ranks.fillStyle = '#000'
  ranks.fillRect(0, 0, W, H)
  const rand = rng(7)
  for (let fy = 0; fy < FACADE.floors; fy++) {
    // a ledge under each floor
    look.fillStyle = 'rgba(0, 0, 0, 0.07)'
    look.fillRect(0, fy * ch + ch - 2, W, 2)
    for (let fx = 0; fx < FACADE.across; fx++) {
      const x = fx * cw + 4
      const y = fy * ch + 3
      look.fillStyle = 'rgb(152, 162, 180)'
      look.fillRect(x, y, cw - 8, ch - 6)
      look.fillStyle = 'rgba(255, 255, 255, 0.25)'
      look.fillRect(x, y, cw - 8, 2)
      const rank = rand()
      const warm = rand() < 0.78
        ? 0
        : 255
      ranks.fillStyle = `rgb(${Math.floor(rank * 255)}, 255, ${warm})`
      ranks.fillRect(x, y, cw - 8, ch - 6)
    }
  }
  const l = texture(lc)
  const r = texture(rc, false)
  for (const t of [l, r]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(1 / (FACADE.across * FACADE.pitch), 1 / (FACADE.floors * FACADE.floor))
    t.generateMipmaps = false
    t.minFilter = THREE.LinearFilter
  }
  return { look: l, ranks: r }
}

/** A soft round glow, white in the middle. */
function glowTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(128, 128)
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255, 255, 255, 1)')
  g.addColorStop(0.35, 'rgba(255, 255, 255, 0.45)')
  g.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return texture(c)
}

/** A headlight beam on the road: bright at the car, fanning out and fading ahead. */
function beamTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas2d(128, 64)
  const g = ctx.createLinearGradient(0, 0, 128, 0)
  g.addColorStop(0, 'rgba(255, 255, 255, 0.9)')
  g.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(0, 26)
  ctx.lineTo(128, 0)
  ctx.lineTo(128, 64)
  ctx.lineTo(0, 38)
  ctx.closePath()
  ctx.filter = 'blur(4px)'
  ctx.fill()
  return texture(c)
}

// ———— Streets ————

interface Lane {
  /** Along x (true) or along y (false). */
  across: boolean
  /** Where it runs, CSS px: the fixed coordinate and the span along. */
  at: number
  from: number
  to: number
}

/**
 * The streets: lines through the gaps between the plots, at least `clear` px from any of them and
 * `min` px long. Along x first (with `rects` as given), then along y (transposed). A narrow gap
 * gets one street down its middle; a wide one gets a street along each side.
 */
function streets(rects: Rect[], bounds: Rect, clear: number, min: number, gutter: number): Lane[] {
  const found: (Lane & { width: number })[] = []
  for (const across of [true, false]) {
    // in the frame of this direction: u along the street, v across it
    const rs = rects.map(r => across
      ? {
          u0: r.x,
          u1: r.x + r.w,
          v0: r.y,
          v1: r.y + r.h,
        }
      : {
          u0: r.y,
          u1: r.y + r.h,
          v0: r.x,
          v1: r.x + r.w,
        })
    const [u0, u1, v0, v1] = across
      ? [
          bounds.x,
          bounds.x + bounds.w,
          bounds.y,
          bounds.y + bounds.h,
        ]
      : [
          bounds.y,
          bounds.y + bounds.h,
          bounds.x,
          bounds.x + bounds.w,
        ]
    interface Band { v0: number, v1: number, a: number, b: number, seen: boolean }
    let open: Band[] = []
    const done: Band[] = []
    const STEP = 2
    for (let v = v0; v <= v1; v += STEP) {
      const blocked = rs
        .filter(r => r.v0 - clear < v && r.v1 + clear > v)
        .map(r => [r.u0 - clear, r.u1 + clear] as [number, number])
        .sort((p, q) => p[0] - q[0])
      const free: [number, number][] = []
      let at = u0
      for (const [a, b] of blocked) {
        if (a > at) {
          free.push([
            at,
            Math.min(a, u1),
          ])
        }
        at = Math.max(at, b)
        if (at >= u1)
          break
      }
      if (at < u1)
        free.push([at, u1])
      for (const o of open)
        o.seen = false
      for (const [a, b] of free) {
        if (b - a < min)
          continue
        const m = open.find(o => !o.seen && Math.min(o.b, b) - Math.max(o.a, a) > 0.85 * Math.max(o.b - o.a, b - a))
        if (m) {
          // Two nearly matching gaps can still differ by the width of a small
          // building. Keep only the run every row of this band has in common.
          m.a = Math.max(m.a, a)
          m.b = Math.min(m.b, b)
          m.v1 = v
          m.seen = true
        }
        else {
          open.push({ v0: v, v1: v, a, b, seen: true })
        }
      }
      done.push(...open.filter(o => !o.seen))
      open = open.filter(o => o.seen)
    }
    done.push(...open)
    for (const band of done) {
      if (band.b - band.a < min)
        continue
      const width = band.v1 - band.v0
      const at = width > 46
        ? [band.v0 + 7, band.v1 - 7]
        : [(band.v0 + band.v1) / 2]
      for (const v of at) {
        // Continue into the suburbs, stopping at any clipped card behind the
        // header or just beyond the screen. Check the actual centre line.
        let from = band.a === u0
          ? -gutter
          : band.a
        let to = band.b === u1
          ? u1 + gutter
          : band.b
        for (const r of rs) {
          if (r.v0 - clear >= v || r.v1 + clear <= v)
            continue
          if (r.u1 + clear <= band.a)
            from = Math.max(from, r.u1 + clear)
          if (r.u0 - clear >= band.b)
            to = Math.min(to, r.u0 - clear)
        }
        found.push({
          across,
          at: v,
          from,
          to,
          width,
        })
      }
    }
  }
  // The real streets (the narrow gaps) first; then no street alongside another.
  found.sort((a, b) => a.width - b.width)
  const out: Lane[] = []
  for (const l of found) {
    const near = out.some(o => o.across === l.across && Math.abs(o.at - l.at) < 34
      && Math.min(o.to, l.to) - Math.max(o.from, l.from) > 0.3 * Math.min(o.to - o.from, l.to - l.from))
    if (!near)
      out.push(l)
  }
  return out
}

// ———— The egg ————

interface Building {
  mesh: THREE.Mesh
  /** The card, as a billboard on the roof: hinged at its lower edge, it lies flat on the roof at first. */
  board: THREE.Group
  face: THREE.MeshBasicMaterial
  frame: number
  /** The card's plot, world units: centre and size; and how big the board gets once it stands. */
  plot: { x: number, z: number, w: number, d: number }
  standing: number
  seed: { value: number }
  pulse: { value: number }
  height: number
  delay: number
  /** How far up it is, 0 flat to 1 (more while it overshoots). */
  up: number
  /** A click's bounce: its time, s, and strength. */
  kick: number
  kickAt: number
}

interface Car {
  lane: Lane
  dir: 1 | -1
  s: number
  speed: number
  cruise: number
  ahead?: Car
  stops: { s: number, phase: number }[]
  color: THREE.Color
}

const CAR_COLORS = [
  '#ece7dd',
  '#d9534f',
  '#f0ad4e',
  '#5bc0de',
  '#3a3f4b',
  '#9b8ec4',
  '#6fbf73',
  '#f6f1e6',
  '#e07b39',
  '#2f6f9f',
]

const city: Egg = {
  id: 'city',
  hint: 'eggHintCity',
  touchHint: 'eggHintTouchCity',
  async start(stage) {
    const { width: W, height: H } = stage
    let time = 0
    let warmed = false
    const tmp = new THREE.Color()
    const U = TUNE.unit
    const pieces = stage.pieces(['card', 'text'])
    const plots = pieces.filter(p => p.kind === 'card' || p.el.matches('.job'))
    const signs = pieces.filter(p => !plots.includes(p))
    const page: RGB = solid(getComputedStyle(document.body).backgroundColor)
      ?? (stage.dark
        ? [14, 14, 16]
        : [250, 249, 246])

    // ———— Snapshots: the roofs and the painted signs ————
    const pr = Math.min(stage.maxDpr, devicePixelRatio || 1)
    // (kept from the last egg that took them, when the card still looks the same)
    const shots = await snapshots(pieces, stage.signal)
    if (stage.ended)
      return
    const shotOf = new Map(pieces.map((p, i) => [p, shots[i]!]))

    // ———— Canvas, renderer, scene ————
    const bar = document.querySelector<HTMLElement>('.bar')
    if (bar)
      stage.style(bar, { 'z-index': '75' })
    stage.hide('.bar-name, .bar-actions > :not(#egg, #sound)')

    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;z-index:70;opacity:0;transition:opacity 0.22s ease-out;touch-action:none;`
    document.body.append(canvas)
    stage.signal.addEventListener('abort', () => canvas.remove(), { once: true })

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    }
    catch {
      return stage.end()
    }
    const low = stage.maxDpr === 1
    // Keep text sharp in the card textures, but don't allocate two full Retina HDR
    // buffers for the entire world on large displays.
    let ratio = Math.min(pr, 1.5, Math.sqrt(2.8e6 / (W * H)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(W, H, false)
    // no tone mapping: seen from above at first, it has to be the page, colour for colour
    renderer.toneMapping = THREE.NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap

    const scene = new THREE.Scene()
    const textures: THREE.Texture[] = []
    const keep = <T extends THREE.Texture>(t: T): T => {
      textures.push(t)
      return t
    }

    // The page is the ground: x to the right, z down the page, 1 unit = 100 px, y up.
    const mid = new THREE.Vector3(W / 2 / U, 0, H / 2 / U)
    // once tipped over, the view centres on the town (what of it is on screen)
    const centre = mid.clone()
    {
      let [x0, y0, x1, y1] = [W, H, 0, 0]
      for (const p of plots) {
        x0 = Math.min(x0, p.home.x - p.home.w / 2)
        x1 = Math.max(x1, p.home.x + p.home.w / 2)
        y0 = Math.min(y0, p.home.y - p.home.h / 2)
        y1 = Math.max(y1, p.home.y + p.home.h / 2)
      }
      if (x1 > x0)
        centre.set((Math.max(0, x0) + Math.min(W, x1)) / 2 / U, 0, (Math.max(0, y0) + Math.min(H, y1)) / 2 / U)
    }
    const camera = new THREE.OrthographicCamera(-W / 2 / U, W / 2 / U, H / 2 / U, -H / 2 / U, 0.1, 120)
    const euler = new THREE.Euler(0, 0, 0, 'YXZ')
    const back = new THREE.Vector3()
    const pivot = new THREE.Vector3()
    function aim(pitch: number, yaw: number, zoom: number, k = 0): void {
      camera.quaternion.setFromEuler(euler.set(pitch, yaw, 0))
      pivot.lerpVectors(mid, centre, k)
      camera.position.copy(pivot).add(back.set(0, 0, 50).applyQuaternion(camera.quaternion))
      camera.zoom = zoom
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
    }
    aim(-Math.PI / 2, 0, 1)

    // Half-float postprocessing targets aren't available on every WebGL2 device.
    const composer = !low && renderer.extensions.has('EXT_color_buffer_float')
      ? new EffectComposer(renderer)
      : null
    const bloom = composer
      ? new UnrealBloomPass(new THREE.Vector2(W, H), 0, 0.35, 0.92)
      : null
    const shift: ShaderPass[] = []
    if (composer && bloom) {
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(bloom)
      bloom.setSize(W * 0.8, H * 0.8)
      for (const shader of [HorizontalTiltShiftShader, VerticalTiltShiftShader]) {
        const pass = new ShaderPass(shader)
        pass.uniforms.r!.value = 0.5
        shift.push(pass)
        composer.addPass(pass)
      }
      composer.addPass(new OutputPass())
    }

    // ———— Light ————
    const sky = new THREE.HemisphereLight(0xFFFFFF, 0x808080, 1.6)
    scene.add(sky)
    const sun = new THREE.DirectionalLight(0xFFFFFF, 1.6)
    sun.castShadow = true
    const reach = Math.max(W, H) / U * 0.75 + 1
    sun.shadow.camera.left = sun.shadow.camera.bottom = -reach
    sun.shadow.camera.right = sun.shadow.camera.top = reach
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 80
    const shadowSize = stage.maxDpr < 2
      ? 1024
      : 2048
    sun.shadow.mapSize.set(shadowSize, shadowSize)
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.01
    sun.target.position.copy(mid)
    scene.add(sun, sun.target)

    // ———— Ground ————
    const groundMat = new THREE.MeshBasicMaterial({
      color: srgb(new THREE.Color(), page),
    })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), groundMat)
    ground.position.set(mid.x, 0, mid.z)
    scene.add(ground)
    // shadows fall on a see-through sheet over everything flat
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0 }))
    shade.position.set(mid.x, 0.0045, mid.z)
    shade.receiveShadow = true
    scene.add(shade)
    const shadeMat = shade.material

    // ———— Buildings ————
    const { look, ranks } = facades()
    keep(look)
    keep(ranks)
    const night = { value: 0 }
    const warm = {
      value: new THREE.Color(1.35, 0.88, 0.42),
    }
    const cool = {
      value: new THREE.Color(0.85, 0.95, 1.15),
    }
    // Shared box instances for the backs and legs of the signs, raised roof edges
    // and rooftop ventilation units. Only the printed faces need individual maps.
    const boxesPerRoof = 11
    const frames = new THREE.InstancedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ roughness: 0.64, metalness: 0.21 }),
      plots.length * boxesPerRoof,
    )
    frames.castShadow = true
    frames.receiveShadow = true
    frames.frustumCulled = false
    scene.add(frames)
    const plinths: THREE.BufferGeometry[] = []
    const plinthMat = new THREE.MeshBasicMaterial({
      color: srgb(new THREE.Color(), page),
    })
    const buildings: Building[] = []
    /** Walls with the facade on them, whose windows light up as night comes (`seed` shuffles which). */
    function windowed(color: THREE.Color, seed: { value: number }, pulse: { value: number }, height: number): THREE.MeshStandardMaterial {
      const wall = new THREE.MeshStandardMaterial({
        color,
        map: look,
        emissiveMap: ranks,
        emissive: 0xFFFFFF,
        roughness: 0.82,
        metalness: 0,
      })
      wall.onBeforeCompile = (shader) => {
        shader.uniforms.uPulse = pulse
        shader.uniforms.uHeight = { value: height }
        shader.uniforms.uNight = night
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uHeight;\nvarying float vFloor;\nvarying float vRoof;')
          .replace('#include <uv_vertex>', `
            #include <uv_vertex>
            vFloor = position.y / uHeight;
            vRoof = abs(normal.y);
            // Scale each block's facade by its real dimensions to keep floors aligned.
            #ifdef USE_INSTANCING
              vec2 size = vec2(abs(normal.x) > .5 ? instanceMatrix[2].z : instanceMatrix[0].x, instanceMatrix[1].y);
              vMapUv *= size;
              vEmissiveMapUv *= size;
            #endif
          `)
        shader.uniforms.uSeed = seed
        shader.uniforms.uWarm = warm
        shader.uniforms.uCool = cool
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vFloor;\nvarying float vRoof;\nuniform float uPulse;\nuniform float uNight;\nuniform float uSeed;\nuniform vec3 uWarm;\nuniform vec3 uCool;')
          .replace('#include <map_fragment>', `
            #include <map_fragment>
            // Cool roof membrane and a contact gradient at street level.
            if (vRoof > .5) {
              diffuseColor.rgb = mix(diffuse, vec3(.068,.077,.098), .61);
            } else {
              diffuseColor.rgb *= .74 + .26 * smoothstep(0., .22, vFloor);
            }
          `)
          .replace('#include <emissivemap_fragment>', `
            vec4 wr = texture2D( emissiveMap, vEmissiveMapUv );
            wr.g *= 1. - vRoof;
            float rank = fract( wr.r + uSeed );
            totalEmissiveRadiance = mix( uWarm, uCool, wr.b ) * wr.g * step( rank + 0.15, uNight * 0.72 );
            totalEmissiveRadiance += uWarm * wr.g * 1.65 * (1.0 - smoothstep(0.06, 0.27, abs(vFloor - uPulse)));
          `)
      }
      return wall
    }
    const footprints: Rect[] = []
    const far = Math.hypot(W, H) / 2
    // Read the whole row of swatches in one pass, avoiding a GPU readback for every roof.
    const [, swatches] = canvas2d(plots.length, 1)
    swatches.fillStyle = `rgb(${page.join(',')})`
    swatches.fillRect(0, 0, plots.length, 1)
    plots.forEach((p, i) => {
      const shot = shotOf.get(p)
      if (shot)
        swatches.drawImage(shot, i, 0, 1, 1)
    })
    const colors = swatches.getImageData(0, 0, swatches.canvas.width, 1).data
    for (const [i, p] of plots.entries()) {
      const el = p.el
      const surface = el.querySelector<HTMLElement>('.toy, .app, .post') ?? el
      const cs = getComputedStyle(surface)
      const base = solid(cs.backgroundColor) ?? solid(getComputedStyle(el).backgroundColor)
      const radius = (Number.parseFloat(cs.borderTopLeftRadius) || 4) / U
      const { w, h } = p.home
      // the roof: the card as it looks, on its own background (or the page's, where it has none)
      const shot = shotOf.get(p)
      const [rc, rctx] = canvas2d(w * pr, h * pr)
      rctx.fillStyle = `rgb(${(base ?? page).join(',')})`
      // (where the card has no background of its own, no rounded corners either: nothing to show through)
      rctx.beginPath()
      rctx.roundRect(0, 0, rc.width, rc.height, base
        ? radius * U * pr
        : 0)
      rctx.fill()
      if (shot)
        rctx.drawImage(shot, 0, 0, rc.width, rc.height)
      // what the walls are made of: the roof's own average colour, toned down
      const avg: RGB = [colors[i * 4]!, colors[i * 4 + 1]!, colors[i * 4 + 2]!]
      const wallColor = mix(mix(avg, [180, 178, 172], 0.45), [0, 0, 0], stage.dark
        ? 0.25
        : 0.08)
      // how tall: the more there is in the card, the taller
      const rand = rng(hash(el.textContent ?? ''))
      const text = (el.textContent ?? '').trim().length
      const tall = el.matches('.posts > li')
        ? 0.7 + Math.min(1.9, text / 110) + rand() * 0.3
        : el.matches('.app-item, .job')
          ? 0.22 + rand() * 0.3
          : 0.45 + rand() * 1.35
      const seed = {
        value: rand(),
      }
      const pulse = { value: -1 }
      const wall = windowed(srgb(new THREE.Color(), wallColor), seed, pulse, tall)
      const mesh = new THREE.Mesh(slab(w / U, h / U, radius, tall), wall)
      mesh.position.set(p.home.x / U, 0, p.home.y / U)
      mesh.scale.set(1, FLAT / tall, 1)
      mesh.castShadow = true
      mesh.receiveShadow = true
      scene.add(mesh)
      // The billboard: the card itself, upright, its lower edge on the hinge; laid down flat
      // (turned back about the hinge) it covers the plot exactly, as the card does on the page.
      const bw = w / U
      const bd = h / U
      const face = new THREE.MeshBasicMaterial({
        map: keep(texture(rc)),
        alphaTest: 0.5,
      })
      const board = new THREE.Group()
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(bw, bd).translate(0, bd / 2, 0), face)
      board.add(panel)
      scene.add(board)
      const frame = i * boxesPerRoof
      for (let j = 0; j < boxesPerRoof; j++) {
        const metal = j < 3
          ? 0x303542
          : j < 7
            ? 0xADAFAF
            : j < 9
              ? 0xD3D1C3
              : 0x555C63
        frames.setColorAt(frame + j, tmp.setHex(metal))
      }
      plinths.push(slab(bw, bd, radius, 0.003).translate(mesh.position.x, 0, mesh.position.z))
      const away = Math.hypot(p.home.x - W / 2, p.home.y - H / 2) / far
      buildings.push({
        mesh,
        board,
        face,
        frame,
        plot: {
          x: p.home.x / U,
          z: p.home.y / U,
          w: bw,
          d: bd,
        },
        standing: el.matches('.app-item, .job')
          ? 0.86
          : 0.8,
        seed,
        pulse,
        height: tall,
        delay: TUNE.rise[0] + away * TUNE.rise[2] * 0.7 + rand() * TUNE.rise[2] * 0.3,
        up: 0,
        kick: 0,
        kickAt: 0,
      })
      const s = TUNE.shrink
      footprints.push({
        x: p.home.x - w * s / 2,
        y: p.home.y - h * s / 2,
        w: w * s,
        h: h * s,
      })
    }

    if (plinths.length) {
      scene.add(new THREE.Mesh(mergeGeometries(plinths)!, plinthMat))
      for (const geo of plinths)
        geo.dispose()
    }

    // ———— Signs: the headings, painted on the ground ————
    const signMats: THREE.MeshBasicMaterial[] = []
    for (const p of signs) {
      const shot = shotOf.get(p)
      if (!shot)
        continue
      const mat = new THREE.MeshBasicMaterial({
        map: keep(texture(shot)),
        transparent: true,
        depthWrite: false,
      })
      signMats.push(mat)
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.home.w / U, p.home.h / U).rotateX(-Math.PI / 2), mat)
      m.position.set(p.home.x / U, 0.004, p.home.y / U)
      scene.add(m)
    }

    // ———— Streets, painted ————
    const top = bar
      ? bar.getBoundingClientRect().bottom
      : 0
    // Continue roads under the miniature suburbs, beyond the original viewport.
    const gutter = Math.min(400, Math.ceil(Math.max(W, H) * 0.28))
    const lanes = streets(footprints, {
      x: -30,
      y: top + 10,
      w: W + 30,
      h: H - top - 10,
    }, 10, 130, gutter)
    const [rc, roads] = canvas2d(W + gutter * 2, H + gutter * 2)
    roads.translate(gutter, gutter)
    roads.lineCap = 'round'
    function paint(width: number, color: string, inset = 0): void {
      roads.beginPath()
      roads.strokeStyle = color
      roads.lineWidth = width
      for (const l of lanes) {
        if (l.across) {
          roads.moveTo(l.from + inset, l.at)
          roads.lineTo(l.to - inset, l.at)
        }
        else {
          roads.moveTo(l.at, l.from + inset)
          roads.lineTo(l.at, l.to - inset)
        }
      }
      roads.stroke()
    }
    const asphalt = stage.dark ? '#363b48' : '#89919b'
    paint(20, stage.dark ? '#4b505a' : '#cad0d2')
    paint(18, asphalt)
    roads.setLineDash([5, 6])
    paint(1, '#ffe5ab', 7)
    // Break the centre line at intersections and put a crossing before each stop.
    for (const h of lanes) {
      if (!h.across)
        continue
      for (const v of lanes) {
        if (v.across || v.at < h.from || v.at > h.to || h.at < v.from || h.at > v.to)
          continue
        roads.fillStyle = asphalt
        roads.fillRect(v.at - 9, h.at - 9, 18, 18)
        roads.fillStyle = '#f6f1df'
        for (const sign of [-1, 1]) {
          const x = v.at + sign * 12
          const y = h.at + sign * 12
          for (let i = -7; i < 6; i += 2.5) {
            if (x > h.from + 3 && x < h.to - 3)
              roads.fillRect(x - 1.5, h.at + i, 3, 1.4)
            if (y > v.from + 3 && y < v.to - 3)
              roads.fillRect(v.at + i, y - 1.5, 1.4, 3)
          }
        }
      }
    }
    const roadMat = new THREE.MeshBasicMaterial({
      map: keep(texture(rc)),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    const road = new THREE.Mesh(new THREE.PlaneGeometry(rc.width / U, rc.height / U).rotateX(-Math.PI / 2), roadMat)
    road.position.set(mid.x, 0.002, mid.z)
    scene.add(road)

    // ———— Streetlamps ————
    const glow = keep(glowTexture())
    const lampSpots: THREE.Vector3[] = []
    const inside = (x: number, y: number, pad: number): boolean => footprints.some(r => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad)
    for (const l of lanes) {
      let side = 1
      for (let s = l.from + 40; s < l.to - 30; s += 115) {
        side = -side
        const x = l.across
          ? s
          : l.at + side * 12
        const y = l.across
          ? l.at + side * 12
          : s
        const onRoad = lanes.some(other => other.across !== l.across && Math.abs(other.at - s) < 11 && l.at >= other.from - 12 && l.at <= other.to + 12)
        if (!onRoad && !inside(x, y, 2) && !lampSpots.some(v => Math.hypot(v.x * U - x, v.z * U - y) < 50))
          lampSpots.push(new THREE.Vector3(x / U, 0, y / U))
      }
    }
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3A3E48, roughness: 0.6 })
    const headMat = new THREE.MeshBasicMaterial({ color: 0x000000 })
    const poolMat = new THREE.MeshBasicMaterial({
      map: glow,
      color: 0xFFC27A,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.006, 0.008, 0.16, 5).translate(0, 0.08, 0), poleMat, lampSpots.length)
    const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.018, 8, 6).translate(0, 0.165, 0), headMat, lampSpots.length)
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.34).rotateX(-Math.PI / 2).translate(0, 0.006, 0), poolMat, lampSpots.length)
    // A tap runs up the floors, then spills out onto the nearest street lights.
    const lampAt = new Float32Array(lampSpots.length).fill(-10)
    const white = new THREE.Color(1, 1, 1)
    for (let i = 0; i < lampSpots.length; i++) {
      heads.setColorAt(i, white)
      pools.setColorAt(i, white)
    }
    let lastPulse = -10
    function pulseLamps(): void {
      if (time > lastPulse + 1.75)
        return
      lampSpots.forEach((_, i) => {
        const phase = clamp((time - lampAt[i]!) / 0.85, 0, 1)
        const pulse = Math.sin(phase * Math.PI) ** 2
        heads.setColorAt(i, tmp.setRGB(1 + pulse * 6, 1 + pulse * 4, 1 + pulse))
        pools.setColorAt(i, tmp.setScalar(1 + pulse * 2.6))
      })
      if (heads.instanceColor && pools.instanceColor)
        heads.instanceColor.needsUpdate = pools.instanceColor.needsUpdate = true
    }
    const mtx = new THREE.Matrix4()
    // Lamps and trees come up out of the ground with the town, each in its own time.
    interface Prop { at: THREE.Vector3, turn: THREE.Quaternion, size: THREE.Vector3, lag: number }
    const props: { meshes: THREE.InstancedMesh[], items: Prop[] }[] = []
    const propS = new THREE.Vector3()
    let grown = -1
    function grow(k: number): void {
      if (Math.abs(k - grown) < 0.001)
        return
      grown = k
      for (const { meshes, items } of props) {
        items.forEach((it, i) => {
          const g = clamp(k * 1.6 - it.lag * 0.6, 0, 1)
          const e = g > 0
            ? easeOutBack(g)
            : 0
          mtx.compose(it.at, it.turn, propS.copy(it.size).multiplyScalar(Math.max(0.0001, e)))
          for (const m of meshes)
            m.setMatrixAt(i, mtx)
        })
        for (const m of meshes)
          m.instanceMatrix.needsUpdate = true
      }
    }
    {
      const rand = rng(17)
      props.push({
        meshes: [poles, heads, pools],
        items: lampSpots.map(v => ({
          at: v,
          turn: new THREE.Quaternion(),
          size: new THREE.Vector3(1, 1, 1),
          lag: rand(),
        })),
      })
    }
    const lamps = new THREE.Group()
    lamps.add(poles, heads, pools)
    poles.castShadow = true
    scene.add(lamps)

    // ———— The rest of town: the empty ground around the cards fills with ordinary blocks ————
    // Lower than the cards' buildings, so those still stand out; now and then a park instead
    // (trees only); and it goes on past the page's edges, which the tipped view shows.
    const offLane = (x: number, y: number, pad: number): boolean => lanes.every(l => l.across
      ? Math.abs(y - l.at) > pad || x < l.from - pad || x > l.to + pad
      : Math.abs(x - l.at) > pad || y < l.from - pad || y > l.to + pad)
    const onSign = (x: number, y: number, pad: number): boolean => signs.some(p => Math.abs(x - p.home.x) < p.home.w / 2 + pad && Math.abs(y - p.home.y) < p.home.h / 2 + pad)
    const onPlot = (x: number, y: number, pad: number): boolean => plots.some(p => Math.abs(x - p.home.x) < p.home.w / 2 + pad && Math.abs(y - p.home.y) < p.home.h / 2 + pad)
    const nearLamp = (x: number, y: number, r: number): boolean => lampSpots.some(v => Math.hypot(v.x * U - x, v.z * U - y) < r)
    const treeSpots: [number, number, number][] = []
    /** Blocks by colour and by when they come up (the further out, the later). */
    const BANDS = 3
    const SHADES: RGB[] = stage.dark
      ? [
          [92, 94, 102],
          [110, 100, 92],
          [84, 96, 108],
          [120, 116, 110],
        ]
      : [
          [196, 192, 184],
          [214, 200, 186],
          [182, 192, 200],
          [226, 222, 214],
        ]
    const bands: { matrix: THREE.Matrix4, color: THREE.Color }[][] = Array.from({ length: BANDS }, () => [])
    const paints = SHADES.map(shade => srgb(new THREE.Color(), shade))
    {
      const rand = rng(31)
      const STEP = 30
      const reachOut = Math.hypot(W, H) / 2 + 260
      for (let y = -320; y < H + 280; y += STEP) {
        for (let x = -300; x < W + 300; x += STEP) {
          // every fifth row and column left empty: the side streets between blocks
          if (Math.round((x + 300) / STEP) % 5 === 0 || Math.round((y + 320) / STEP) % 5 === 0)
            continue
          const cx = x + (rand() - 0.5) * 8
          const cy = y + (rand() - 0.5) * 8
          // parks come in whole patches
          const park = (hash(`${Math.floor(x / 140)},${Math.floor(y / 140)}`) % 100) < 20
          const bw = 15 + rand() * 11
          const bd = 15 + rand() * 11
          const r = Math.max(bw, bd) / 2
          const free = !onPlot(cx, cy, 8 + r) && !onSign(cx, cy, 4 + r) && offLane(cx, cy, 12 + r) && !nearLamp(cx, cy, 8 + r)
          const roll = rand()
          if (!park && free && roll < 0.7) {
            const tall = rand() < 0.1
              ? 0.45 + rand() * 0.45
              : 0.1 + rand() * 0.28
            const matrix = new THREE.Matrix4().makeScale(bw / U, tall, bd / U).setPosition(cx / U, 0, cy / U)
            const shade = Math.floor(rand() * SHADES.length)
            const away = Math.hypot(cx - W / 2, cy - H / 2) / reachOut
            const band = Math.min(BANDS - 1, Math.floor(away * BANDS))
            bands[band]!.push({ matrix, color: paints[shade]! })
          }
          else if ((park || roll > 0.9) && !onPlot(cx, cy, 10) && !onSign(cx, cy, 4) && offLane(cx, cy, 14) && !nearLamp(cx, cy, 12)) {
            // a tree or a few
            const n = park
              ? 2 + Math.floor(rand() * 2)
              : 1
            for (let i = 0; i < n; i++)
              treeSpots.push([(cx + (rand() - 0.5) * 22) / U, (cy + (rand() - 0.5) * 22) / U, 0.7 + rand() * 0.6])
          }
        }
      }
    }
    // One unit box and one batch per rising band, including each block's paint.
    const blocks: { mesh: THREE.InstancedMesh, band: number }[] = []
    const block = new THREE.BoxGeometry().translate(0, 0.5, 0)
    bands.forEach((items, band) => {
      if (!items.length)
        return
      const wall = windowed(white, { value: band * 0.27 }, { value: -1 }, 1)
      const mesh = new THREE.InstancedMesh(block, wall, items.length)
      items.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, color)
      })
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.visible = false
      scene.add(mesh)
      blocks.push({ mesh, band })
    })
    function raise(k: number): void {
      for (const { mesh, band } of blocks) {
        const g = clamp(k * 1.5 - band * 0.25, 0, 1)
        mesh.visible = g > 0.001
        mesh.scale.y = Math.max(0.001, g > 0
          ? easeOutBack(g)
          : 0)
      }
    }
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.9, flatShading: true })
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5A4636, roughness: 0.9 })
    const leaves = new THREE.InstancedMesh(new THREE.ConeGeometry(0.05, 0.13, 6).translate(0, 0.095, 0), leafMat, treeSpots.length)
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.01, 0.04, 5).translate(0, 0.02, 0), trunkMat, treeSpots.length)
    {
      const rand = rng(29)
      const items: Prop[] = treeSpots.map(([x, z, k], i) => {
        leaves.setColorAt(i, new THREE.Color().setHSL(0.3 + rand() * 0.08, 0.3 + rand() * 0.15, 0.26 + rand() * 0.1))
        return {
          at: new THREE.Vector3(x, 0, z),
          turn: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6),
          size: new THREE.Vector3(k, k * (0.8 + rand() * 0.5), k),
          lag: rand(),
        }
      })
      props.push({
        meshes: [leaves, trunks],
        items,
      })
    }
    leaves.castShadow = true
    lamps.add(leaves, trunks)

    // ———— Cars ————
    const cars: Car[] = []
    {
      const rand = rng(11)
      for (const l of lanes) {
        const n = Math.round((l.to - l.from) / TUNE.spacing * (0.5 + rand()))
        const junctions = lanes.filter(j => j.across !== l.across && j.at > l.from && j.at < l.to && l.at >= j.from && l.at <= j.to)
        const offset = rand()
        const line: Car[] = []
        for (let i = 0; i < n; i++) {
          const dir = rand() < 0.5
            ? 1
            : -1
          const cruise = TUNE.speed[0] + rand() * (TUNE.speed[1] - TUNE.speed[0])
          line.push({
            lane: l,
            dir,
            s: (i + offset) * (l.to - l.from) / n,
            speed: cruise,
            cruise,
            stops: junctions.map(j => ({
              s: (dir > 0
                ? j.at - l.from
                : l.to - j.at) - 19,
              // Both streets use the same clock. A short all-red interval clears the crossing.
              phase: ((l.at + j.at) * 0.047 + (l.across ? 0 : 4)) % 8,
            })).filter(stop => stop.s >= 0),
            color: new THREE.Color(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]!),
          })
        }
        for (const dir of [-1, 1]) {
          const lane = line.filter(c => c.dir === dir)
          if (lane.length > 1)
            lane.forEach((car, i) => { car.ahead = lane[(i + 1) % lane.length] })
        }
        cars.push(...line)
      }
    }
    // one car, built along +x on the origin; every part shares the car's matrix
    const box = (w: number, h: number, d: number, x: number, y: number, z = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z)
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 })
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1B2230, roughness: 0.2, metalness: 0.3 })
    const frontMat = new THREE.MeshBasicMaterial({ color: 0xFFF4DA })
    const rearMat = new THREE.MeshBasicMaterial({ color: 0xFF2A1A })
    const beamMat = new THREE.MeshBasicMaterial({
      map: keep(beamTexture()),
      color: 0xFFE6B0,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const N = cars.length
    const parts = [
      new THREE.InstancedMesh(box(0.13, 0.034, 0.064, 0, 0.022), bodyMat, N),
      new THREE.InstancedMesh(box(0.068, 0.026, 0.056, -0.008, 0.05), glassMat, N),
      new THREE.InstancedMesh(mergeGeometries([
        box(0.006, 0.01, 0.012, 0.066, 0.026, -0.021),
        box(0.006, 0.01, 0.012, 0.066, 0.026, 0.021),
      ])!, frontMat, N),
      new THREE.InstancedMesh(mergeGeometries([
        box(0.006, 0.009, 0.014, -0.066, 0.028, -0.02),
        box(0.006, 0.009, 0.014, -0.066, 0.028, 0.02),
      ])!, rearMat, N),
      new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.16).rotateX(-Math.PI / 2).translate(0.24, 0.007, 0), beamMat, N),
    ]
    cars.forEach((c, i) => parts[0]!.setColorAt(i, c.color))
    const brakes = parts[3]!
    cars.forEach((_, i) => brakes.setColorAt(i, white))
    // Keep the shadow atlas static once the town and its lighting have settled.
    for (const part of parts) {
      part.frustumCulled = false
      scene.add(part)
    }
    const carQ = new THREE.Quaternion()
    const carP = new THREE.Vector3()
    const carS = new THREE.Vector3()
    const yAxis = new THREE.Vector3(0, 1, 0)
    function drive(step: number, show: number): void {
      cars.forEach((c, i) => {
        const len = c.lane.to - c.lane.from
        let gap = len
        if (c.ahead)
          gap = Math.max(0, (c.ahead.s - c.s + len) % len - 20)
        for (const stop of c.stops) {
          if ((time + stop.phase) % 8 > 3.28)
            gap = Math.min(gap, (stop.s - c.s + len) % len)
        }
        const speed = Math.min(c.cruise, Math.sqrt(2 * 85 * gap))
        c.speed = Math.min(speed, c.speed + 46 * step)
        brakes.setColorAt(i, tmp.setScalar(c.speed < c.cruise * 0.94
          ? 3.5
          : 1))
        c.s = (c.s + Math.min(c.speed * step, gap)) % len
        const s = c.dir > 0
          ? c.lane.from + c.s
          : c.lane.to - c.s
        // keep to the right
        const off = 4.6 * c.dir
        let x: number
        let y: number
        let heading: number
        if (c.lane.across) {
          x = s
          y = c.lane.at + off
          heading = c.dir > 0
            ? 0
            : Math.PI
        }
        else {
          x = c.lane.at - off
          y = s
          heading = c.dir > 0
            ? -Math.PI / 2
            : Math.PI / 2
        }
        // in and out of sight at the ends of the street
        const k = show * smooth(0, 24, c.s) * smooth(0, 24, len - c.s)
        carP.set(x / U, 0, y / U)
        carQ.setFromAxisAngle(yAxis, heading)
        carS.setScalar(Math.max(0.0001, k))
        mtx.compose(carP, carQ, carS)
        for (const part of parts)
          part.setMatrixAt(i, mtx)
      })
      if (brakes.instanceColor)
        brakes.instanceColor.needsUpdate = true
      for (const part of parts)
        part.instanceMatrix.needsUpdate = true
    }

    let build = 0
    let leaving = false

    // ———— Day into night ————
    const DUSK_GROUND = mix(page, [214, 140, 96], 0.28)
    const NIGHT_GROUND: RGB = [17, 20, 31]
    const sunDay = new THREE.Vector3(-3, 12, -5)
    const sunDusk = new THREE.Vector3(-12, 3.2, -3)
    const moon = new THREE.Vector3(6, 10, -7)
    function light(n: number): void {
      night.value = n
      const dusk = Math.sin(Math.PI * clamp(n * 1.25, 0, 1))
      const g = n < 0.55
        ? mix(page, DUSK_GROUND, n / 0.55)
        : mix(DUSK_GROUND, NIGHT_GROUND, smooth(0.55, 1, n))
      srgb(groundMat.color, g)
      plinthMat.color.copy(srgb(tmp, mix(g, [150, 150, 150], 0.16 * smooth(0, 0.2, n) + 0.04 * build)))
      // the roofs and the signs dim into the night, but stay readable
      const dim = 1 - 0.5 * smooth(0.3, 1, n)
      const roofTint = srgb(tmp, mix([255, 255, 255], [255, 200, 170], dusk * 0.5))
      // the billboards are lit
      for (const b of buildings)
        b.face.color.copy(roofTint).multiplyScalar(1 - 0.12 * smooth(0.3, 1, n))
      for (const m of signMats)
        m.color.copy(roofTint).multiplyScalar(dim)
      roadMat.color.setScalar(1 - (stage.dark ? 0.68 : 0.94) * smooth(0.24, 1, n))
      // sun: high and white, then low and orange, then the moon, cold and dim
      if (n < 0.6)
        sun.position.lerpVectors(sunDay, sunDusk, smooth(0, 0.6, n))
      else
        sun.position.lerpVectors(sunDusk, moon, smooth(0.6, 0.85, n))
      sun.position.add(mid)
      sun.color.setRGB(1, 1 - 0.42 * dusk, 1 - 0.7 * dusk).lerp(tmp.setRGB(0.55, 0.65, 1), smooth(0.6, 0.9, n))
      sun.intensity = 1.7 * (1 - smooth(0.45, 0.85, n)) + 0.45 * smooth(0.7, 1, n)
      sky.color.setRGB(1, 0.95 - 0.2 * dusk, 0.9 - 0.3 * dusk).lerp(tmp.setRGB(0.32, 0.38, 0.62), smooth(0.5, 1, n))
      sky.groundColor.setRGB(0.5, 0.45, 0.42).lerp(tmp.setRGB(0.08, 0.09, 0.14), smooth(0.5, 1, n))
      sky.intensity = 1.7 - 1.1 * smooth(0.4, 1, n)
      const lit = smooth(0.55, 0.85, n)
      headMat.color.setRGB(1.5 * lit + 0.25, 1.15 * lit + 0.25, 0.6 * lit + 0.25)
      poolMat.opacity = 0.32 * lit
      frontMat.color.setRGB(0.9 + 1.8 * lit, 0.86 + 1.6 * lit, 0.75 + 1.2 * lit)
      rearMat.color.setRGB(0.7 + 2 * lit, 0.1 + 0.2 * lit, 0.06 + 0.1 * lit)
      beamMat.opacity = 0.42 * lit
      if (bloom) {
        bloom.strength = 0.34 * smooth(0.4, 1, n)
        bloom.enabled = bloom.strength > 0 || (!warmed && n > 0.32)
        if (bloom.enabled)
          warmed = true
      }
    }

    // ———— Pointer: lean toward it, focus where it is; click a building to bounce it ————
    const lean = { x: 0, y: 0, tx: 0, ty: 0 }
    // The tilt-shift's sharp band, as the screen's height from the bottom (0–1): it follows the
    // pointer, and stays where it was left.
    const focus = { at: 0.5, to: 0.5 }
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const meshes = buildings.flatMap(b => [b.mesh, ...b.board.children])
    function hit(e: PointerEvent): Building | undefined {
      ndc.set(e.clientX / W * 2 - 1, -(e.clientY / H) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const m = ray.intersectObjects(meshes, false)[0]?.object
      return buildings.find(b => b.mesh === m || b.board.children.includes(m as THREE.Object3D))
    }
    let hover: PointerEvent | null = null
    let touch: PointerEvent | null = null
    stage.on(window, 'pointermove', (e) => {
      if (touch?.pointerId === e.pointerId && Math.hypot(e.clientX - touch.clientX, e.clientY - touch.clientY) > 8)
        touch = null
      if (e.pointerType !== 'touch')
        hover = e
      if (stage.reduced || leaving)
        return
      lean.tx = clamp(e.clientX / W * 2 - 1, -1, 1)
      lean.ty = clamp(e.clientY / H * 2 - 1, -1, 1)
      focus.to = clamp(1 - e.clientY / H, 0, 1)
    }, { passive: true })
    function centreView(): void {
      hover = touch = null
      focus.to = 0.5
      lean.tx = 0
      lean.ty = 0
    }
    stage.on(document, 'pointerleave', centreView)
    stage.on(window, 'blur', centreView)
    stage.on(window, 'pointercancel', centreView)
    function tap(e: PointerEvent): void {
      if (leaving)
        return
      const b = hit(e)
      if (!b)
        return
      b.kick = stage.reduced ? 0 : 1
      lastPulse = b.kickAt = time
      lampSpots.forEach((lamp, i) => {
        const d = Math.hypot(lamp.x - b.plot.x, lamp.z - b.plot.z)
        if (d < 1.9)
          lampAt[i] = time + 0.25 + d * 0.24
      })
      // and every window in it changes its mind
      b.seed.value = Math.random()
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || leaving)
        return
      if (e.pointerType === 'touch')
        touch = e
      else
        tap(e)
    }, { signal: stage.signal })
    stage.on(window, 'pointerup', (e) => {
      if (e.pointerId === touch?.pointerId) {
        if (Math.hypot(e.clientX - touch.clientX, e.clientY - touch.clientY) <= 8)
          tap(e)
        touch = null
      }
      if (e.pointerType === 'touch' && e.isPrimary)
        centreView()
    })

    // ———— Running ————
    let exitAt = 0
    const from = {
      tilt: 0,
      night: 0,
      build: 0,
      ups: [] as number[],
    }
    let finish: (() => void) | null = null
    let pressure = 0
    let shadowAt = -1
    let shadowNight = -1

    const yawScale = Math.min(1, W / (H * 1.1))
    function view(tilt: number): void {
      const k = easeInOut(tilt)
      aim(
        -Math.PI / 2 + (Math.PI / 2 + TUNE.pitch) * k + lean.y * TUNE.sway[1] * k,
        (TUNE.yaw - lean.x * TUNE.sway[0]) * k * yawScale,
        1 + (TUNE.zoom - 1) * k,
        k,
      )
      const blur = TUNE.blur * k * Math.min(W / 720, 1)
      if (composer) {
        for (const pass of shift)
          pass.enabled = blur > 0.02
        shift[0]!.uniforms.h!.value = blur / W
        shift[1]!.uniforms.v!.value = blur / H
      }
      shadeMat.opacity = 0.32 * k
    }

    function framePart(i: number, x: number, y: number, z: number, w: number, h: number, d: number, parent?: THREE.Matrix4): void {
      mtx.makeScale(w, h, d).setPosition(x, y, z)
      if (parent)
        mtx.premultiply(parent)
      frames.setMatrixAt(i, mtx)
    }

    function place(b: Building, up: number): void {
      const k = clamp(up, 0, 1.3)
      const s = 1 - (1 - TUNE.shrink) * smooth(0, 0.35, k)
      const age = time - b.kickAt
      b.pulse.value = b.kickAt > 0 && age < 1
        ? age * 1.65 - 0.22
        : -1
      const bounce = b.kick > 0 && age < 1.5
        ? b.kick * Math.exp(-age * 5) * Math.sin(age * (25 - b.height * 3.5)) / (0.85 + b.height * 0.32)
        : 0
      const sy = Math.max(FLAT / b.height, k * (1 + bounce * 0.22))
      b.mesh.scale.set(s * (1 - bounce * 0.06), sy, s * (1 - bounce * 0.06))
      // The board stands up about its lower edge as the building rises, shrinking to its size and
      // moving back from the front of the roof onto legs.
      const stand = smooth(0.15, 0.9, k) + (k > 1
        ? (k - 1) * 0.5
        : 0)
      const roofY = sy * b.height
      const { x, z, d } = b.plot
      const size = 1 + (b.standing * TUNE.shrink - 1) * smooth(0, 1, stand)
      const lift = 0.05 * smooth(0.4, 1, stand)
      b.board.position.set(x, roofY + 0.002 + lift, z + d / 2 + (d * TUNE.shrink * 0.1 - d / 2) * smooth(0, 1, stand))
      // once up, leaning back a little and turned to the view, so it reads from up here
      const upright = smooth(0, 1, stand)
      b.board.rotation.set(-Math.PI / 2 * (1 - stand) - 0.22 * upright + bounce * 0.08, TUNE.yaw * yawScale * 0.8 * upright, 0, 'YXZ')
      b.board.scale.setScalar(size)
      b.board.updateMatrix()
      const { w } = b.plot
      const frame = b.frame
      const legs = Math.max(0.0001, lift / size)
      const hinge = b.board.matrix
      framePart(frame, 0, d / 2, -0.009, w * 0.98, d * 0.98, 0.014, hinge)
      framePart(frame + 1, -w * 0.3, -legs / 2, -0.009, 0.014, legs, 0.014, hinge)
      framePart(frame + 2, w * 0.3, -legs / 2, -0.009, 0.014, legs, 0.014, hinge)
      const rw = w * b.mesh.scale.x * 0.94
      const rd = d * b.mesh.scale.z * 0.94
      const rise = Math.max(0.0001, smooth(0.45, 1, stand))
      const h = 0.036 * rise
      for (let j = 0; j < 2; j++) {
        const side = j - 0.5
        framePart(frame + 3 + j, x + side * rw, roofY + h / 2, z, 0.021, h, rd)
        framePart(frame + 5 + j, x, roofY + h / 2, z + side * rd, rw, h, 0.021)
      }
      const r = Math.min(0.14, rw * 0.2, rd * 0.16) * rise
      const sign = b.height > 1
        ? -1
        : 1
      for (let j = 0; j < 2; j++) {
        const cx = x + sign * (0.33 * rw - j * r * 1.22)
        const cz = z + rd * 0.32
        framePart(frame + 7 + j, cx, roofY + r * 0.28, cz, r, r * 0.56, r)
        framePart(frame + 9 + j, cx, roofY + r * 0.58, cz, r * 0.67, r * 0.05, r * 0.67)
      }
    }

    let freed = false
    stage.untilRestored(free)
    if (composer)
      renderer.setRenderTarget(composer.readBuffer)
    await renderer.compileAsync(scene, camera)
    if (stage.ended)
      return
    renderer.setRenderTarget(null)

    // Fade the copy in over the page; once it's there, the page underneath goes.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      canvas.style.opacity = '1'
    }))
    let swapped = false
    setTimeout(() => {
      if (stage.ended || freed)
        return
      swapped = true
      for (const p of pieces)
        p.opacity = 0
    }, 250)

    stage.pacedFrame((dt) => {
      if (freed)
        return
      const step = Math.min(dt, 0.05)
      time += step
      const ease = 1 - Math.exp(-step * 3)
      lean.x += (lean.tx - lean.x) * ease
      lean.y += (lean.ty - lean.y) * ease
      focus.at += (focus.to - focus.at) * (1 - Math.exp(-step * 6))
      for (const pass of shift)
        pass.uniforms.r!.value = focus.at

      let tilt: number
      let n: number
      let show: number
      if (!leaving) {
        const t = swapped
          ? stage.reduced
            ? time + 4
            : time
          : 0
        tilt = smooth(TUNE.tilt[0], TUNE.tilt[0] + TUNE.tilt[1], t)
        n = smooth(TUNE.dusk[0], TUNE.dusk[1], t)
        build = smooth(TUNE.tilt[0] + 0.3, TUNE.tilt[0] + TUNE.tilt[1], t)
        for (const b of buildings) {
          const k = clamp((t - b.delay) / TUNE.rise[1], 0, 1)
          b.up = k > 0
            ? easeOutBack(k)
            : 0
        }
        show = smooth(TUNE.tilt[0] + TUNE.tilt[1] - 0.6, TUNE.tilt[0] + TUNE.tilt[1] + 1, t)
      }
      else {
        const k = clamp((time - exitAt) / TUNE.exit, 0, 1)
        const e = easeInOut(k)
        const sink = smooth(0, 0.75, k)
        tilt = from.tilt * (1 - e)
        n = from.night * (1 - smooth(0, 0.7, k))
        build = from.build * (1 - sink)
        buildings.forEach((b, i) => b.up = from.ups[i]! * (1 - sink))
        show = build
        if (k >= 1 && finish)
          finish()
      }
      if (ratio > 1 && time > 1 && !leaving) {
        pressure = Math.max(0, pressure + (dt > 0.04
          ? dt
          : -dt * 0.6))
        if (pressure > 1) {
          pressure = 0
          ratio = Math.max(1, ratio - 0.5)
          renderer.setPixelRatio(ratio)
          composer?.setPixelRatio(ratio)
          bloom?.setSize(W * 0.7, H * 0.7)
        }
      }
      view(tilt)
      if (time < 4 || leaving || n !== night.value)
        light(n)
      pulseLamps()
      // During dusk only the sun moves; reuse the shadow atlas between small angle changes.
      renderer.shadowMap.autoUpdate = false
      if (leaving || time < 4 || time - lastPulse < 1.6 || (shadowNight !== n && time - shadowAt >= 1 / 30)) {
        renderer.shadowMap.needsUpdate = true
        shadowAt = time
        shadowNight = n
      }
      roadMat.opacity = build
      lamps.visible = build > 0.001
      grow(smooth(0.45, 1, build))
      raise(smooth(0.2, 1, build))
      if (leaving || time < 4 || time - lastPulse < 1.75) {
        for (const b of buildings)
          place(b, b.up)
        frames.instanceMatrix.needsUpdate = true
      }
      drive(stage.reduced
        ? step * 0.35
        : step, show)
      if (composer)
        composer.render(step)
      else
        renderer.render(scene, camera)
      // Pointer events can arrive several times between renders. Pick against
      // the current camera and world matrices only once, after the draw.
      if (hover && !leaving) {
        canvas.style.cursor = hit(hover)
          ? 'pointer'
          : ''
        hover = null
      }
      // keep for the way back
      if (!leaving) {
        from.tilt = tilt
        from.night = n
        from.build = build
      }
    })

    function free(): void {
      if (freed)
        return
      freed = true
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (o instanceof THREE.InstancedMesh)
            o.dispose()
          o.geometry.dispose()
          for (const m of [o.material].flat())
            (m as THREE.Material).dispose()
        }
      })
      for (const t of textures)
        t.dispose()
      sun.shadow.dispose()
      for (const pass of composer?.passes ?? [])
        pass.dispose()
      composer?.dispose()
      renderer.dispose()
      canvas.remove()
    }

    return async (instant) => {
      if (instant || !swapped) {
        free()
        return
      }
      leaving = true
      from.ups = buildings.map(b => b.up)
      exitAt = time
      canvas.style.cursor = ''
      await new Promise<void>((resolve) => {
        const done = (): void => {
          finish = null
          stage.skip.removeEventListener('abort', done)
          resolve()
        }
        finish = done
        stage.skip.addEventListener('abort', done, { once: true })
      })
      for (const p of pieces)
        p.opacity = 1
      await stage.wait(0.04)
      canvas.style.opacity = '0'
      await stage.wait(0.24)
      free()
    }
  },
}

export default city
