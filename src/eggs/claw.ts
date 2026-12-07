import type { Piece } from './stage'
import type { Egg } from './types'
import * as CANNON from 'cannon-es'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { locale } from '../core/i18n'
import { videoExtension } from '../core/video'
import { Sfx } from './sfx'

/**
 * A claw machine, in 3D. The cards on screen turn into boxes and tumble into the machine's glass
 * case, which fills the screen at first; then the camera pulls back out into the arcade. Steer the
 * claw with the arrow keys (or WASD) and press Space to drop it. Whatever it holds on to goes
 * down the chute and tumbles out of the prize door onto the floor beside the machine.
 *
 * Units are metres: the case is a metre wide, its floor 86 cm off the ground.
 */

/** Everything worth tuning. Lengths in m, times in s. */
const TUNE = {
  fov: 50,
  /** How far the view can be turned by dragging: yaw either way, pitch down and up, rad. */
  yaw: Math.PI / 2,
  pitch: [-0.12, 0.32] as const,
  /** Cards turn into boxes over this long; the camera pulls back over `pull`. */
  morph: 0.8,
  pull: [0.5, 2.6] as const,
  /** The page, as a backdrop over the machine, dissolves over this span as the camera pulls back. */
  reveal: [0.45, 1.6] as const,
  /** The way out: the camera flies back and the boxes fold onto their cards, then the page returns. */
  exit: 1.7,
  /** A box's edge, as a share of its card's size (geometric mean of its sides), within `box`. */
  boxShare: 0.68,
  box: [0.12, 0.2] as const,
  /** Claw speeds, m/s. */
  move: 0.38,
  drop: 0.5,
  lift: 0.35,
  close: 0.5,
  /** Chance a grab holds when centred on a box (less off-centre), and that it slips on the way up. */
  grip: 0.9,
  slip: 0.05,
}

/** The machine. */
const M = {
  /** Inside of the glass case. */
  w: 1,
  d: 0.84,
  h: 1,
  /** Height of the case's floor (the cabinet below it). */
  base: 0.86,
  head: 0.34,
  post: 0.05,
  /** The chute: a square in the front-left corner, with low glass walls. */
  chute: 0.28,
  chuteWall: 0.17,
}
const FLOOR = M.base
const TOP = M.base + M.h
const CHUTE_X = -M.w / 2 + M.chute / 2
const CHUTE_Z = M.d / 2 - M.chute / 2
const FRONT = M.d / 2 + M.post
const OUTER_W = M.w + M.post * 2
const OUTER_D = M.d + M.post * 2

/** Collision groups: the case's insides, boxes, and the room (floor, the cabinet's outside). */
const G_CASE = 1
const G_BOX = 2
const G_ROOM = 4

interface Palette {
  dark: boolean
  room: number
  body: number
  trim: number
  back: [string, string]
  confetti: string[]
  bed: string
  carpet: string
  sign: string
  ink: string
  light: number
  /** How hard the neon glows. */
  neon: number
  /** How strongly the glass catches the light. */
  glare: number
  sun: number
  hemi: number
  env: number
  exposure: number
  bloom: [number, number]
}

const NEON = [
  '#ff4fa3',
  '#3ee0ff',
  '#ffd23f',
  '#8a5cff',
  '#4dff9a',
]

const PALETTES: Record<'light' | 'dark', Palette> = {
  light: {
    dark: false,
    room: 0xDCC9D2,
    body: 0xF0386B,
    trim: 0xFFF6F0,
    back: ['#8fdcff', '#3fa6ee'],
    confetti: [
      '#ffffff',
      '#ffe27a',
      '#ff7aa8',
      '#ffffff',
      '#c9f2ff',
    ],
    bed: '#2f7fc7',
    carpet: '#e9dff0',
    sign: '#ffe27a',
    ink: '#7d1f43',
    light: 1.2,
    neon: 1,
    glare: 1,
    sun: 3,
    hemi: 0.45,
    env: 0.28,
    exposure: 0.85,
    bloom: [0.35, 2.8],
  },
  dark: {
    dark: true,
    room: 0x120F18,
    body: 0xD8406A,
    trim: 0xF6CAD7,
    back: ['#2b2a63', '#15143a'],
    confetti: [
      '#ff5aa0',
      '#ffd23f',
      '#3ee0ff',
      '#9b6bff',
      '#ffffff',
    ],
    bed: '#1f2156',
    carpet: '#15101f',
    sign: '#ffd75e',
    ink: '#5b1030',
    light: 0.9,
    neon: 0.4,
    glare: 0.55,
    sun: 0.45,
    hemi: 0.22,
    env: 0.18,
    exposure: 1.05,
    bloom: [0.5, 2.2],
  },
}

type RGB = [number, number, number]

function css([r, g, b]: RGB, a = 1): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`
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

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const iw = img.naturalWidth
  const ih = img.naturalHeight
  const k = Math.max(w / iw, h / ih)
  const sw = w / k
  const sh = h / k
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h)
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max)
    return text
  let s = text
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max)
    s = s.slice(0, -1)
  return `${s.trimEnd()}…`
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [
    c,
    c.getContext('2d')!,
  ]
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot = 0): void {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = rot - Math.PI / 2 + i * Math.PI / 5
    const rr = i % 2
      ? r * 0.45
      : r
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
  }
  ctx.closePath()
}

const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'

/**
 * The print on a box, from its card: the card's poster (still, never its video) or icon, and its
 * name, on the card's own background. Also a colour for the box's top and bottom.
 */
function printOf(piece: Piece, dark: boolean): { canvas: HTMLCanvasElement, tint: RGB } {
  const el = piece.el
  const size = 256
  const [canvas, ctx] = canvas2d(size, size)
  const surface = el.querySelector<HTMLElement>('.toy, .app, .post') ?? el
  const bg = solid(getComputedStyle(surface).backgroundColor) ?? solid(getComputedStyle(el).backgroundColor) ?? (dark
    ? [40, 38, 46] as RGB
    : [252, 250, 247] as RGB)
  const ink = bg[0] + bg[1] + bg[2] > 382
    ? '#1d1c21'
    : '#f3f1ee'
  ctx.fillStyle = css(bg)
  ctx.fillRect(0, 0, size, size)
  const img = [
    ...el.querySelectorAll('img'),
  ].find(i => i.complete && i.naturalWidth > 0 && i.getClientRects().length > 0)
  const name = (el.querySelector('.toy-name, .app-name, .post-text')?.textContent ?? '').trim().replace(/\s+/g, ' ')
  const pad = size * 0.08
  ctx.fillStyle = ink
  ctx.textBaseline = 'middle'
  if (el.matches('.app-item')) {
    const s = size * 0.52
    if (img) {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect((size - s) / 2, size * 0.13, s, s, s * 0.24)
      ctx.clip()
      cover(ctx, img, (size - s) / 2, size * 0.13, s, s)
      ctx.restore()
    }
    ctx.font = `600 ${size * 0.12}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.fillText(fitText(ctx, name, size - pad * 2), size / 2, size * 0.82)
  }
  else {
    const ph = name
      ? size * 0.72
      : size - pad
    if (img) {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(pad, pad, size - pad * 2, ph - pad, size * 0.04)
      ctx.clip()
      cover(ctx, img, pad, pad, size - pad * 2, ph - pad)
      ctx.restore()
    }
    if (name) {
      ctx.font = `600 ${size * 0.105}px ${FONT}`
      ctx.fillStyle = ink
      ctx.textAlign = 'left'
      ctx.fillText(fitText(ctx, name, size - pad * 2), pad, (ph + size) / 2)
    }
  }
  // Printed-box touches: a thin frame, a corner badge.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)'
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, size - 4, size - 4)
  let tint: RGB = bg
  if (img) {
    try {
      const [, p] = canvas2d(1, 1)
      p.drawImage(img, 0, 0, 1, 1)
      const [r, g, b] = p.getImageData(0, 0, 1, 1).data
      tint = [r!, g!, b!]
    }
    catch {}
  }
  return { canvas, tint }
}

/** A box's top and bottom: its colour, with candy stripes and a star seal. */
function endsOf(tint: RGB): HTMLCanvasElement {
  const [c, ctx] = canvas2d(128, 128)
  ctx.fillStyle = css(tint)
  ctx.fillRect(0, 0, 128, 128)
  const light = tint[0] + tint[1] + tint[2] > 450
  ctx.fillStyle = light
    ? 'rgba(0, 0, 0, 0.07)'
    : 'rgba(255, 255, 255, 0.14)'
  for (let x = -128; x < 256; x += 24) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + 12, 0)
    ctx.lineTo(x + 140, 128)
    ctx.lineTo(x + 128, 128)
    ctx.fill()
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.beginPath()
  ctx.arc(64, 64, 20, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ff4f8b'
  star(ctx, 64, 64, 13)
  ctx.fill()
  // Tape across the lid.
  ctx.fillStyle = 'rgba(255, 245, 220, 0.5)'
  ctx.fillRect(0, 56, 128, 16)
  return c
}

function signCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(1024, 256)
  const g = ctx.createLinearGradient(0, 0, 0, 256)
  g.addColorStop(0, '#fff6c8')
  g.addColorStop(1, p.sign)
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.roundRect(12, 12, 1000, 232, 110)
  ctx.fill()
  ctx.lineWidth = 14
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.lineWidth = 4
  ctx.strokeStyle = 'rgba(125, 31, 67, 0.35)'
  ctx.beginPath()
  ctx.roundRect(40, 38, 944, 180, 90)
  ctx.stroke()
  for (const [x, r] of [
    [110, 34],
    [914, 34],
    [170, 18],
    [854, 18],
  ] as const) {
    ctx.fillStyle = '#ff5d8f'
    star(ctx, x, 128, r, 0.2)
    ctx.fill()
  }
  ctx.font = `900 150px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const text = locale() === 'zh'
    ? '抓 娃 娃'
    : 'CLAW'
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
  ctx.fillText(text, 512, 146)
  ctx.fillStyle = p.ink
  ctx.fillText(text, 512, 138)
  return c
}

function backCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(512, 512)
  const g = ctx.createLinearGradient(0, 0, 0, 512)
  g.addColorStop(0, p.back[0])
  g.addColorStop(1, p.back[1])
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 512, 512)
  // Confetti: stars, dots and squiggles, scattered the same way every time.
  let seed = 7
  const r = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 70; i++) {
    const x = r() * 512
    const y = r() * 512
    const col = p.confetti[Math.floor(r() * p.confetti.length)]!
    ctx.fillStyle = col
    ctx.strokeStyle = col
    ctx.globalAlpha = 0.55
    const kind = r()
    if (kind < 0.35) {
      star(ctx, x, y, 8 + r() * 10, r() * 6)
      ctx.fill()
    }
    else if (kind < 0.7) {
      ctx.beginPath()
      ctx.arc(x, y, 3 + r() * 6, 0, Math.PI * 2)
      ctx.fill()
    }
    else {
      ctx.lineWidth = 4
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.bezierCurveTo(x + 10, y - 12, x + 20, y + 12, x + 30, y)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  return c
}

/** Felt on the case's floor: its colour, with a soft weave of noise. */
function feltCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(256, 256)
  ctx.fillStyle = p.bed
  ctx.fillRect(0, 0, 256, 256)
  const img = ctx.getImageData(0, 0, 256, 256)
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 22
    img.data[i] = img.data[i]! + n
    img.data[i + 1] = img.data[i + 1]! + n
    img.data[i + 2] = img.data[i + 2]! + n
  }
  ctx.putImageData(img, 0, 0)
  return c
}

/** Arcade carpet: neon shapes on a dark (or pastel) ground. */
function carpetCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(512, 512)
  ctx.fillStyle = p.carpet
  ctx.fillRect(0, 0, 512, 512)
  let seed = 3
  const r = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
  ctx.lineWidth = 7
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let i = 0; i < 46; i++) {
    const x = r() * 512
    const y = r() * 512
    const col = NEON[Math.floor(r() * NEON.length)]!
    ctx.globalAlpha = p.dark
      ? 0.85
      : 0.45
    ctx.strokeStyle = col
    ctx.fillStyle = col
    const kind = r()
    const s = 14 + r() * 22
    const a = r() * Math.PI * 2
    if (kind < 0.25) {
      ctx.beginPath()
      for (let k = 0; k < 3; k++)
        ctx.lineTo(x + Math.cos(a + k * 2.094) * s, y + Math.sin(a + k * 2.094) * s)
      ctx.closePath()
      ctx.stroke()
    }
    else if (kind < 0.5) {
      ctx.beginPath()
      ctx.arc(x, y, s * 0.6, 0, Math.PI * 2)
      ctx.stroke()
    }
    else if (kind < 0.75) {
      ctx.beginPath()
      ctx.moveTo(x - s, y)
      for (let k = 0; k < 4; k++) {
        ctx.lineTo(x - s + (k + 1) * s / 2, y + (k % 2
          ? -1
          : 1) * s * 0.4)
      }
      ctx.stroke()
    }
    else {
      star(ctx, x, y, s * 0.6, a)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
  return c
}

/**
 * What makes a pane read as glass without fogging it: a couple of soft diagonal reflections and a
 * faint bright edge, on an otherwise clear sheet.
 */
function glareCanvas(): HTMLCanvasElement {
  const [c, ctx] = canvas2d(256, 256)
  ctx.save()
  ctx.translate(128, 128)
  ctx.rotate(-0.6)
  for (const [x, w, a] of [
    [-70, 46, 0.2],
    [-12, 14, 0.14],
    [64, 26, 0.08],
  ] as const) {
    const g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0)
    g.addColorStop(0, 'rgba(255, 255, 255, 0)')
    g.addColorStop(0.5, `rgba(255, 255, 255, ${a})`)
    g.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = g
    ctx.fillRect(x - w / 2, -220, w, 440)
  }
  ctx.restore()
  // The edge, a touch green like real glass.
  ctx.strokeStyle = 'rgba(220, 255, 245, 0.3)'
  ctx.lineWidth = 3
  ctx.strokeRect(1.5, 1.5, 253, 253)
  return c
}

/** Decals for the cabinet's sides: candy stripes, big stars and the name. */
function sideCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(512, 512)
  ctx.clearRect(0, 0, 512, 512)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(28, 28, 456, 456, 48)
  ctx.clip()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.fillRect(0, 0, 512, 512)
  ctx.fillStyle = '#ff7aa6'
  for (let x = -512; x < 1024; x += 64) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + 32, 0)
    ctx.lineTo(x + 544, 512)
    ctx.lineTo(x + 512, 512)
    ctx.fill()
  }
  ctx.restore()
  ctx.lineWidth = 12
  ctx.strokeStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(28, 28, 456, 456, 48)
  ctx.stroke()
  ctx.fillStyle = p.sign
  ctx.strokeStyle = p.ink
  ctx.lineWidth = 8
  star(ctx, 256, 230, 150, 0.1)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = p.ink
  ctx.font = `900 74px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(locale() === 'zh'
    ? '抓抓乐'
    : 'GRAB!', 256, 244)
  for (const [x, y, s] of [
    [90, 420, 30],
    [420, 90, 26],
    [430, 410, 20],
    [80, 90, 16],
  ] as const) {
    ctx.fillStyle = '#ffffff'
    star(ctx, x, y, s, 0.3)
    ctx.fill()
  }
  return c
}

/** A banner across the cabinet's front. */
function bannerCanvas(p: Palette): HTMLCanvasElement {
  const [c, ctx] = canvas2d(1024, 128)
  ctx.fillStyle = p.ink
  ctx.beginPath()
  ctx.roundRect(4, 4, 1016, 120, 60)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `800 60px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(locale() === 'zh'
    ? '★ 抓一个项目回家 ★'
    : '★ GRAB A PROJECT ★', 512, 68)
  return c
}

/** The control panel's printed top: which keys do what. */
function panelCanvas(): HTMLCanvasElement {
  const [c, ctx] = canvas2d(1024, 160)
  ctx.fillStyle = '#1c1720'
  ctx.fillRect(0, 0, 1024, 160)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
  ctx.lineWidth = 3
  ctx.strokeRect(10, 10, 1004, 140)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 26px ${FONT}`
  // Under the joystick (at about 62% across) and the button (about 79%).
  ctx.fillText('← ↑ ↓ →  /  WASD', 636, 132)
  ctx.fillText('SPACE', 820, 132)
  ctx.fillStyle = '#ffd23f'
  ctx.font = `800 24px ${FONT}`
  ctx.fillText(locale() === 'zh'
    ? '下爪'
    : 'GRAB', 820, 26)
  ctx.fillText(locale() === 'zh'
    ? '移动'
    : 'MOVE', 636, 26)
  return c
}

/** The prize counter: red seven-segment-ish digits. */
function counterCanvas(n: number): HTMLCanvasElement {
  const [c, ctx] = canvas2d(256, 96)
  ctx.fillStyle = '#120608'
  ctx.beginPath()
  ctx.roundRect(0, 0, 256, 96, 12)
  ctx.fill()
  ctx.font = `700 20px ui-monospace, Menlo, monospace`
  ctx.fillStyle = '#ff8a7a'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText('PRIZE', 16, 30)
  ctx.font = `700 58px ui-monospace, Menlo, monospace`
  ctx.textAlign = 'right'
  ctx.fillStyle = 'rgba(255, 60, 50, 0.15)'
  ctx.fillText('88', 240, 56)
  ctx.fillStyle = '#ff3b30'
  ctx.shadowColor = '#ff3b30'
  ctx.shadowBlur = 14
  ctx.fillText(String(n).padStart(2, '0'), 240, 56)
  return c
}

/** A canvas texture, in sRGB. */
function texture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** Repaints a texture from a new canvas. */
function repaint(t: THREE.CanvasTexture, canvas: HTMLCanvasElement): void {
  t.image = canvas
  t.needsUpdate = true
}

/** A glowing tube, for bloom. */
function neon(color: string, k = 4): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(k),
    toneMapped: false,
  })
  // Its full glow, which the theme scales.
  m.userData.neon = m.color.clone()
  return m
}

interface Box {
  piece: Piece
  size: number
  mesh: THREE.Mesh
  print: THREE.CanvasTexture
  ends: THREE.CanvasTexture
  body: CANNON.Body | null
  /** Where the card was, on the plane the boxes start from, and its size there. */
  from: THREE.Vector3
  fromW: number
  fromH: number
  /** Where it goes in the case. */
  spawn: THREE.Vector3
  won: boolean
  /** When it last made a sound. */
  knocked: number
  /** Once won: its way from the prize door to its place on a pile beside the machine. */
  flight: { from: THREE.Vector3, to: THREE.Vector3, t: number, yaw: number, landed: boolean } | null
}

function ease(t: number): number {
  return t < 0.5
    ? 4 * t * t * t
    : 1 - (-2 * t + 2) ** 3 / 2
}
function smooth(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return k * k * (3 - 2 * k)
}
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
const rand = (a: number, b: number): number => a + Math.random() * (b - a)
const lim = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

const claw: Egg = {
  id: 'claw',
  hint: 'eggHintClaw',
  start(stage) {
    const { width: W, height: H } = stage
    const pieces = stage.pieces(['card'])
    let dark = stage.dark
    let pal = dark
      ? PALETTES.dark
      : PALETTES.light
    const sfx = new Sfx()
    sfx.coin()

    // The egg button stays above the machine (it puts the page back); the rest of the bar goes.
    const bar = document.querySelector<HTMLElement>('.bar')
    if (bar)
      stage.style(bar, { 'z-index': '75' })
    stage.hide('.bar-name, .bar-actions > :not(#egg, #sound)')

    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none;z-index:70;opacity:0;transition:opacity 0.35s ease;`
    document.body.append(canvas)
    requestAnimationFrame(() => requestAnimationFrame(() => canvas.style.opacity = '1'))

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    }
    catch (error) {
      canvas.remove()
      sfx.dispose()
      throw error
    }
    const ratio = Math.min(devicePixelRatio || 1, 1.75)
    renderer.setPixelRatio(ratio)
    renderer.setSize(W, H, false)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    const camera = new THREE.PerspectiveCamera(TUNE.fov, W / H, 0.02, 40)
    scene.add(camera)

    // The page itself, as a sheet over the machine: drawn after the rest of the scene but before
    // the boxes (which sort later), so at first only the boxes show, right where the cards were.
    // It dissolves as the camera pulls back, and comes back on the way out.
    const backdropMat = new THREE.MeshBasicMaterial({
      transparent: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    })
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), backdropMat)
    backdrop.position.z = -0.5
    backdrop.scale.set(4 * 0.5 * Math.tan(THREE.MathUtils.degToRad(TUNE.fov / 2)) * W / H, 4 * 0.5 * Math.tan(THREE.MathUtils.degToRad(TUNE.fov / 2)), 1)
    backdrop.renderOrder = 5
    backdrop.frustumCulled = false
    camera.add(backdrop)
    const paintBackdrop = (): void => {
      const rgb = solid(getComputedStyle(document.body).backgroundColor)
        ?? solid(getComputedStyle(document.documentElement).backgroundColor)
        ?? (dark
          ? [17, 17, 19] as RGB
          : [250, 250, 249] as RGB)
      backdropMat.color.setStyle(css(rgb))
    }
    paintBackdrop()
    /** How much of the page still covers the machine, 0–1. */
    let cover = 1
    /** Set when the page is being put back: where everything was when it started. */
    let leaving: {
      t: number
      eye: THREE.Vector3
      at: THREE.Vector3
      from: { pos: THREE.Vector3, quat: THREE.Quaternion, scale: THREE.Vector3, delay: number }[]
      done: () => void
      finished: boolean
    } | null = null

    // Glow for the bulbs and neon, after the scene; tone mapping last.
    const composer = new EffectComposer(renderer)
    composer.setPixelRatio(ratio)
    composer.setSize(W, H)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.5, 0.2, 0.9)
    composer.addPass(bloom)
    composer.addPass(new OutputPass())

    const textures: THREE.Texture[] = []
    const tex = (c: HTMLCanvasElement): THREE.CanvasTexture => {
      const t = texture(c)
      textures.push(t)
      return t
    }

    // ———— Room and light ————
    const roomColor = new THREE.Color()
    scene.background = roomColor
    scene.fog = new THREE.Fog(roomColor, 6, 14)
    const carpetTex = tex(carpetCanvas(pal))
    carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping
    carpetTex.repeat.set(14, 14)
    const floorMat = new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 0.95 })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), floorMat)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)
    const wallMat = new THREE.MeshStandardMaterial({ roughness: 0.95 })
    const roomWall = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), wallMat)
    roomWall.position.set(0, 6, -1.6)
    roomWall.receiveShadow = true
    scene.add(roomWall)
    // Skirting board, and a neon line along the wall.
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(30, 0.12, 0.03), new THREE.MeshStandardMaterial({ color: 0x2A2230, roughness: 0.5 }))
    skirt.position.set(0, 0.06, -1.585)
    scene.add(skirt)
    const wallNeon = new THREE.Mesh(new THREE.BoxGeometry(30, 0.012, 0.012), neon('#ff4fa3', 1.6))
    wallNeon.position.set(0, 2.4, -1.58)
    scene.add(wallNeon)
    const wallNeon2 = new THREE.Mesh(new THREE.BoxGeometry(30, 0.012, 0.012), neon('#3ee0ff', 1.6))
    wallNeon2.position.set(0, 2.33, -1.58)
    scene.add(wallNeon2)

    const hemi = new THREE.HemisphereLight(0xFFFFFF, 0x886677, 1)
    scene.add(hemi)
    const sun = new THREE.DirectionalLight(0xFFF4E8, 2)
    sun.position.set(1.6, 4.2, 3.2)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -2
    sun.shadow.camera.right = 2
    sun.shadow.camera.top = 2.6
    sun.shadow.camera.bottom = -1.2
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 9
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.01
    sun.shadow.radius = 4
    scene.add(sun)
    // The case's own light, under the head.
    // A spot pointing down, so it lights the prizes and not the ceiling it hangs from.
    const lamp = new THREE.SpotLight(0xFFF1E0, 1.5, 3, 1.15, 0.7, 1.4)
    lamp.position.set(0, TOP - 0.03, 0.05)
    lamp.target.position.set(0, FLOOR, 0.05)
    scene.add(lamp, lamp.target)

    // ———— The machine ————
    const bodyMat = new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 })
    const trimMat = new THREE.MeshStandardMaterial({ roughness: 0.35 })
    const chrome = new THREE.MeshStandardMaterial({ color: 0xE2E5EA, metalness: 1, roughness: 0.18 })
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1A1418, roughness: 0.55 })
    const rubber = new THREE.MeshStandardMaterial({ color: 0x18161A, roughness: 0.9 })
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xFFFFFF,
      metalness: 0,
      roughness: 0.03,
      transparent: true,
      opacity: 0.05,
      envMapIntensity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const machine = new THREE.Group()
    scene.add(machine)
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = true, parent: THREE.Object3D = machine): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat)
      m.position.set(x, y, z)
      m.castShadow = shadow
      m.receiveShadow = true
      parent.add(m)
      return m
    }
    // Cabinet below: body, a chrome kick plate, trim where the case sits.
    add(new RoundedBoxGeometry(OUTER_W, M.base - 0.04, OUTER_D, 4, 0.03), bodyMat, 0, (M.base - 0.04) / 2 + 0.04, 0)
    add(new THREE.BoxGeometry(OUTER_W - 0.04, 0.04, OUTER_D - 0.04), darkMat, 0, 0.02, 0)
    add(new THREE.BoxGeometry(OUTER_W - 0.02, 0.07, 0.01), chrome, 0, 0.085, OUTER_D / 2 + 0.002)
    add(new THREE.BoxGeometry(OUTER_W + 0.004, 0.025, OUTER_D + 0.004), trimMat, 0, M.base - 0.016, 0)
    // Head above, posts at the corners with chrome edges.
    const head = add(new RoundedBoxGeometry(OUTER_W, M.head, OUTER_D, 4, 0.05), bodyMat, 0, TOP + M.head / 2, 0)
    head.castShadow = false
    add(new THREE.BoxGeometry(OUTER_W + 0.004, 0.025, OUTER_D + 0.004), trimMat, 0, TOP + 0.012, 0)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = sx * (M.w + M.post) / 2
        const z = sz * (M.d + M.post) / 2
        add(new THREE.BoxGeometry(M.post, M.h, M.post), bodyMat, x, FLOOR + M.h / 2, z)
        add(new THREE.BoxGeometry(0.008, M.h, 0.008), chrome, x - sx * M.post / 2, FLOOR + M.h / 2, z + sz * M.post / 2, false)
      }
      // Neon down the front posts.
      add(new THREE.BoxGeometry(0.008, M.h - 0.04, 0.008), neon(sx < 0
        ? '#3ee0ff'
        : '#ff4fa3'), sx * (M.w / 2 + 0.004), FLOOR + M.h / 2, FRONT + 0.004, false)
    }
    // Neon under the head, along the front.
    add(new THREE.BoxGeometry(OUTER_W - 0.06, 0.008, 0.008), neon('#ffd23f', 2), 0, TOP - 0.006, FRONT + 0.004, false)
    // Glass on three sides; a printed panel at the back.
    const front = add(new THREE.PlaneGeometry(M.w, M.h), glass, 0, FLOOR + M.h / 2, M.d / 2, false)
    front.renderOrder = 2
    for (const sx of [-1, 1]) {
      const side = add(new THREE.PlaneGeometry(M.d, M.h), glass, sx * M.w / 2, FLOOR + M.h / 2, 0, false)
      side.rotation.y = Math.PI / 2
      side.renderOrder = 2
    }
    const glareMat = new THREE.MeshBasicMaterial({
      map: tex(glareCanvas()),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    add(new THREE.PlaneGeometry(M.w, M.h), glareMat, 0, FLOOR + M.h / 2, M.d / 2 + 0.001, false).renderOrder = 3
    for (const sx of [-1, 1]) {
      const sheen = add(new THREE.PlaneGeometry(M.d, M.h), glareMat, sx * (M.w / 2 + 0.001), FLOOR + M.h / 2, 0, false)
      sheen.rotation.y = Math.PI / 2
      sheen.renderOrder = 3
    }
    const backTex = tex(backCanvas(pal))
    backTex.wrapS = backTex.wrapT = THREE.RepeatWrapping
    backTex.repeat.set(2, 2)
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.8 })
    add(new THREE.PlaneGeometry(M.w, M.h), backMat, 0, FLOOR + M.h / 2, -M.d / 2 + 0.001)
    // A light panel under the head, and a strip light along its front.
    add(new THREE.PlaneGeometry(M.w, M.d), new THREE.MeshStandardMaterial({
      color: 0xD8D4D0,
      emissive: 0xFFF6EC,
      emissiveIntensity: 0.06,
      roughness: 0.9,
    }), 0, TOP - 0.002, 0, false).rotation.x = Math.PI / 2
    add(new THREE.BoxGeometry(M.w - 0.06, 0.012, 0.02), neon('#fff6e6', 0.6), 0, TOP - 0.01, M.d / 2 - 0.03, false)
    // The case's floor, felt, with the chute's hole in the front-left corner, and its dark shaft.
    const feltTex = tex(feltCanvas(pal))
    feltTex.wrapS = feltTex.wrapT = THREE.RepeatWrapping
    feltTex.repeat.set(3, 3)
    const bedMat = new THREE.MeshStandardMaterial({ map: feltTex, roughness: 1 })
    add(new THREE.BoxGeometry(M.w - M.chute, 0.02, M.d), bedMat, M.chute / 2, FLOOR - 0.008, 0)
    add(new THREE.BoxGeometry(M.chute, 0.02, M.d - M.chute), bedMat, CHUTE_X, FLOOR - 0.008, -M.chute / 2)
    add(new THREE.BoxGeometry(M.chute - 0.01, 0.3, M.chute - 0.01), darkMat, CHUTE_X, FLOOR - 0.149, CHUTE_Z, false)
    const chuteGlass = new THREE.MeshPhysicalMaterial({
      color: 0xFFFFFF,
      roughness: 0.05,
      transparent: true,
      opacity: 0.2,
      envMapIntensity: 2,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const cw1 = add(new THREE.PlaneGeometry(M.chute, M.chuteWall), chuteGlass, -M.w / 2 + M.chute, FLOOR + M.chuteWall / 2, CHUTE_Z, false)
    cw1.rotation.y = Math.PI / 2
    cw1.renderOrder = 1
    const cw2 = add(new THREE.PlaneGeometry(M.chute, M.chuteWall), chuteGlass, CHUTE_X, FLOOR + M.chuteWall / 2, M.d / 2 - M.chute, false)
    cw2.renderOrder = 1
    for (const [x, z, w, d] of [
      [
        -M.w / 2 + M.chute,
        CHUTE_Z,
        0.008,
        M.chute,
      ],
      [
        CHUTE_X,
        M.d / 2 - M.chute,
        M.chute,
        0.008,
      ],
    ] as const)
      add(new THREE.BoxGeometry(w + 0.004, 0.008, d + 0.004), chrome, x, FLOOR + M.chuteWall, z, false)
    // The chute's mouth is ringed with light.
    const mouthMat = neon('#ffd23f', 2)
    {
      const c = M.chute - 0.012
      for (const [dx, dz, w, d] of [
        [0, -c / 2, c, 0.006],
        [0, c / 2, c, 0.006],
        [-c / 2, 0, 0.006, c],
        [c / 2, 0, 0.006, c],
      ] as const)
        add(new THREE.BoxGeometry(w, 0.004, d), mouthMat, CHUTE_X + dx, FLOOR + 0.002, CHUTE_Z + dz, false)
    }

    // Head: the sign, bulbs around it that chase, and stars on top.
    const signTex = tex(signCanvas(pal))
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0xFFFFFF,
      emissiveMap: signTex,
      emissiveIntensity: 0.4,
      roughness: 0.4,
      transparent: true,
      alphaTest: 0.5,
    })
    add(new THREE.PlaneGeometry(M.w * 0.66, M.w * 0.66 / 4), signMat, 0, TOP + M.head / 2, FRONT + 0.003, false)
    const bulbMats = [0, 1, 2].map(() => new THREE.MeshStandardMaterial({
      color: 0xFFE6A0,
      emissive: 0xFFC94A,
      emissiveIntensity: 2,
      roughness: 0.3,
    }))
    const bulbGeo = new THREE.SphereGeometry(0.012, 12, 8)
    const socketGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.008, 12)
    {
      let i = 0
      const y0 = TOP + 0.04
      const y1 = TOP + M.head - 0.04
      const x0 = -OUTER_W / 2 + 0.04
      const x1 = OUTER_W / 2 - 0.04
      const bulb = (x: number, y: number): void => {
        add(bulbGeo, bulbMats[i++ % 3]!, x, y, FRONT + 0.008, false)
        add(socketGeo, chrome, x, y, FRONT + 0.003, false).rotation.x = Math.PI / 2
      }
      for (let x = x0; x <= x1 + 1e-6; x += (x1 - x0) / 18) {
        bulb(x, y1)
        bulb(x, y0)
      }
      for (let y = y0 + (y1 - y0) / 5; y < y1 - 1e-6; y += (y1 - y0) / 5) {
        bulb(x0, y)
        bulb(x1, y)
      }
    }
    const starShape = new THREE.Shape()
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5
      const r = i % 2
        ? 0.045
        : 0.1
      if (i === 0)
        starShape.moveTo(Math.cos(a) * r, -Math.sin(a) * r)
      else
        starShape.lineTo(Math.cos(a) * r, -Math.sin(a) * r)
    }
    const starGeo = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.03,
      bevelEnabled: true,
      bevelSize: 0.008,
      bevelThickness: 0.008,
      bevelSegments: 3,
    })
    starGeo.center()
    const starMat = new THREE.MeshStandardMaterial({
      color: 0xFFD23F,
      emissive: 0xFFB300,
      emissiveIntensity: 1.2,
      roughness: 0.3,
      metalness: 0.2,
    })
    const stars: THREE.Mesh[] = []
    for (const [x, s] of [
      [0, 1.3],
      [-0.32, 0.75],
      [0.32, 0.75],
    ] as const) {
      const st = add(starGeo, starMat, x, TOP + M.head + 0.1 * s, 0.1, true)
      st.scale.setScalar(s)
      stars.push(st)
      add(new THREE.CylinderGeometry(0.006, 0.006, 0.05 * s), chrome, x, TOP + M.head + 0.01, 0.1, false)
    }
    // Decals on the cabinet's sides and a banner across its front.
    const sideTex = tex(sideCanvas(pal))
    const sideMat = new THREE.MeshStandardMaterial({
      map: sideTex,
      transparent: true,
      alphaTest: 0.1,
      roughness: 0.4,
    })
    for (const sx of [-1, 1]) {
      const d = add(new THREE.PlaneGeometry(0.62, 0.62), sideMat, sx * (OUTER_W / 2 + 0.001), 0.46, 0, false)
      d.rotation.y = sx * Math.PI / 2
      const h = add(new THREE.PlaneGeometry(0.5, 0.5 * 0.25), new THREE.MeshStandardMaterial({
        map: signTex,
        transparent: true,
        alphaTest: 0.5,
        roughness: 0.4,
      }), sx * (OUTER_W / 2 + 0.001), TOP + M.head / 2, 0, false)
      h.rotation.y = sx * Math.PI / 2
    }
    const bannerTex = tex(bannerCanvas(pal))
    add(new THREE.PlaneGeometry(0.8, 0.1), new THREE.MeshStandardMaterial({
      map: bannerTex,
      transparent: true,
      alphaTest: 0.5,
      roughness: 0.4,
    }), 0.05, 0.69, OUTER_D / 2 + 0.002, false)

    // Control panel, sloping out from the front: printed top, counter, joystick, button.
    const panel = new THREE.Group()
    panel.position.set(0, M.base - 0.06, FRONT + 0.09)
    panel.rotation.x = 0.28
    machine.add(panel)
    const slab = add(new RoundedBoxGeometry(OUTER_W, 0.05, 0.2, 3, 0.015), bodyMat, 0, 0, 0, true, panel)
    slab.castShadow = true
    const panelTex = tex(panelCanvas())
    add(new THREE.BoxGeometry(OUTER_W - 0.06, 0.004, 0.16), [
      darkMat,
      darkMat,
      new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.5 }),
      darkMat,
      darkMat,
      darkMat,
    ] as unknown as THREE.Material, 0, 0.026, 0, false, panel)
    add(new THREE.BoxGeometry(OUTER_W - 0.02, 0.01, 0.01), chrome, 0, 0.022, 0.1, false, panel)
    let won = 0
    const counterTex = tex(counterCanvas(0))
    const counter = add(new THREE.PlaneGeometry(0.16, 0.06), new THREE.MeshStandardMaterial({
      map: counterTex,
      emissive: 0xFFFFFF,
      emissiveMap: counterTex,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    }), -0.22, 0.03, 0, false, panel)
    counter.rotation.x = -Math.PI / 2
    const stick = new THREE.Group()
    stick.position.set(0.12, 0.028, 0)
    panel.add(stick)
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.006, 24), chrome, 0, 0, 0, false, stick)
    add(new THREE.ConeGeometry(0.022, 0.03, 20, 1, true), rubber, 0, 0.016, 0, false, stick)
    const rod = add(new THREE.CylinderGeometry(0.006, 0.006, 0.08), chrome, 0, 0.04, 0, true, stick)
    rod.castShadow = true
    add(new THREE.SphereGeometry(0.022, 24, 16), new THREE.MeshPhysicalMaterial({ color: 0xE8203C, roughness: 0.18, clearcoat: 1 }), 0, 0.085, 0, true, stick)
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.01, 32), trimMat, 0.3, 0.03, 0, false, panel)
    const ring = add(new THREE.TorusGeometry(0.033, 0.004, 8, 32), neon('#ffd23f', 2), 0.3, 0.036, 0, false, panel)
    ring.rotation.x = Math.PI / 2
    const button = add(new THREE.CylinderGeometry(0.027, 0.029, 0.022, 32), new THREE.MeshPhysicalMaterial({
      color: 0xFFC400,
      roughness: 0.22,
      clearcoat: 1,
      emissive: 0xFF9900,
      emissiveIntensity: 0.3,
    }), 0.3, 0.045, 0, true, panel)

    // Coin door: a dark plate, two lit slots, a return cup.
    {
      const x = 0.27
      const y = 0.4
      add(new RoundedBoxGeometry(0.2, 0.26, 0.02, 3, 0.008), darkMat, x, y, OUTER_D / 2 + 0.006)
      for (const dx of [-0.045, 0.045]) {
        add(new THREE.BoxGeometry(0.05, 0.07, 0.012), chrome, x + dx, y + 0.05, OUTER_D / 2 + 0.018, false)
        add(new THREE.BoxGeometry(0.006, 0.03, 0.004), neon('#ff3b30', 2.2), x + dx, y + 0.055, OUTER_D / 2 + 0.025, false)
      }
      add(new THREE.BoxGeometry(0.09, 0.05, 0.03), chrome, x, y - 0.07, OUTER_D / 2 + 0.02, false)
      add(new THREE.BoxGeometry(0.07, 0.03, 0.01), rubber, x, y - 0.07, OUTER_D / 2 + 0.036, false)
    }
    // Prize door, under the chute: a frame, the dark opening, a flap that swings out, a light above.
    add(new RoundedBoxGeometry(0.27, 0.25, 0.024, 3, 0.01), trimMat, CHUTE_X, 0.34, OUTER_D / 2 + 0.004)
    add(new THREE.BoxGeometry(0.22, 0.2, 0.02), darkMat, CHUTE_X, 0.34, OUTER_D / 2 + 0.01)
    const flapMat = new THREE.MeshPhysicalMaterial({
      color: 0x2A1E26,
      roughness: 0.12,
      transparent: true,
      opacity: 0.8,
      clearcoat: 1,
    })
    const flap = add(new THREE.BoxGeometry(0.2, 0.17, 0.006), flapMat, CHUTE_X, 0.42, OUTER_D / 2 + 0.024, false)
    flap.geometry.translate(0, -0.085, 0)
    add(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 8), chrome, CHUTE_X, 0.42, OUTER_D / 2 + 0.024, false).rotation.z = Math.PI / 2
    const doorLight = neon('#4dff9a', 0.4)
    add(new THREE.BoxGeometry(0.2, 0.012, 0.012), doorLight, CHUTE_X, 0.485, OUTER_D / 2 + 0.02, false)
    // Feet.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1])
        add(new THREE.CylinderGeometry(0.03, 0.035, 0.04, 16), rubber, sx * (OUTER_W / 2 - 0.06), 0.02, sz * (OUTER_D / 2 - 0.06))
    }

    // Prize tables either side of the machine, at the height of the control panel.
    const SHELF = 0.8
    const tableW = 0.26
    const tableX = OUTER_W / 2 + 0.012 + tableW / 2
    for (const sx of [-1, 1]) {
      add(new RoundedBoxGeometry(tableW, SHELF - 0.03, 0.5, 3, 0.02), bodyMat, sx * tableX, (SHELF - 0.03) / 2, 0.05)
      add(new RoundedBoxGeometry(tableW + 0.03, 0.03, 0.53, 3, 0.01), trimMat, sx * tableX, SHELF - 0.015, 0.05)
      add(new THREE.BoxGeometry(tableW + 0.02, 0.008, 0.008), neon(sx < 0
        ? '#3ee0ff'
        : '#ff4fa3'), sx * tableX, SHELF - 0.034, 0.32, false)
    }
    /** How high each pile's two columns are, left (-1) and right (1). */
    const piles = new Map<number, [number, number]>([
      [
        -1,
        [0, 0],
      ],
      [
        1,
        [0, 0],
      ],
    ])

    // Gantry: rails along the sides, a bridge across, the carriage with its motor, the cable.
    const railY = TOP - 0.035
    for (const sx of [-1, 1])
      add(new THREE.BoxGeometry(0.02, 0.02, M.d), chrome, sx * (M.w / 2 - 0.015), railY, 0, false)
    const bridge = new THREE.Group()
    machine.add(bridge)
    add(new THREE.BoxGeometry(M.w - 0.03, 0.018, 0.03), chrome, 0, railY - 0.012, 0, true, bridge)
    for (const sx of [-1, 1])
      add(new THREE.BoxGeometry(0.04, 0.03, 0.05), darkMat, sx * (M.w / 2 - 0.03), railY - 0.005, 0, false, bridge)
    const carriage = new THREE.Group()
    machine.add(carriage)
    add(new RoundedBoxGeometry(0.1, 0.04, 0.075, 3, 0.01), bodyMat, 0, 0, 0, true, carriage)
    const motor = add(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 20), darkMat, 0, 0.03, -0.012, false, carriage)
    motor.rotation.z = Math.PI / 2
    const drum = add(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 20), chrome, 0, -0.024, 0.012, false, carriage)
    drum.rotation.z = Math.PI / 2
    const gear = add(new THREE.CylinderGeometry(0.02, 0.02, 0.006, 10), chrome, 0.032, 0.03, -0.012, false, carriage)
    gear.rotation.z = Math.PI / 2
    const cable = add(new THREE.CylinderGeometry(0.0025, 0.0025, 1, 8), new THREE.MeshStandardMaterial({ color: 0x2C2C30, roughness: 0.5 }), 0, 0, 0)

    // The plane the cards are on at first, seen from the starting camera: across the middle of
    // the case, filling the screen as far as it can.
    const tanH = Math.tan(THREE.MathUtils.degToRad(TUNE.fov / 2))
    const aspect = W / H
    const dist = Math.min(M.h * 0.96 / (2 * tanH), M.w * 0.98 / (2 * tanH * aspect))
    const startEye = new THREE.Vector3(0, FLOOR + M.h / 2, dist)
    const startAt = new THREE.Vector3(0, FLOOR + M.h / 2, 0)
    const perPx = (2 * dist * tanH) / H
    const boxSizes = pieces.map(p => lim(Math.sqrt(p.home.w * p.home.h) * perPx * TUNE.boxShare, TUNE.box[0], TUNE.box[1]))
    const mid = boxSizes.length
      ? [...boxSizes].sort((a, b) => a - b)[Math.floor(boxSizes.length / 2)]!
      : 0.15

    // The claw: a hub on a coiled spring, three hinged prongs with rubber tips, scaled to the boxes.
    const clawK = mid / 0.13
    const U1 = 0.09
    const U2 = 0.085
    const SPRING = 0.05
    const hub = new THREE.Group()
    hub.scale.setScalar(clawK)
    machine.add(hub)
    add(new THREE.CylinderGeometry(0.04, 0.048, 0.06, 28), bodyMat, 0, 0, 0, true, hub)
    add(new THREE.TorusGeometry(0.046, 0.005, 8, 32), chrome, 0, -0.026, 0, false, hub).rotation.x = Math.PI / 2
    add(new THREE.TorusGeometry(0.041, 0.004, 8, 32), chrome, 0, 0.028, 0, false, hub).rotation.x = Math.PI / 2
    add(new THREE.SphereGeometry(0.014, 12, 8), neon('#ff4fa3', 1.8), 0, 0, 0.044, false, hub)
    {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 120; i++) {
        const a = i / 120 * Math.PI * 2 * 7
        pts.push(new THREE.Vector3(Math.cos(a) * 0.011, 0.03 + i / 120 * SPRING, Math.sin(a) * 0.011))
      }
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, 0.002, 6), chrome, 0, 0, 0, false, hub)
    }
    const prongs: { pivot: THREE.Group, elbow: THREE.Group }[] = []
    const armGeo = new THREE.BoxGeometry(0.014, 1, 0.012)
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group()
      g.rotation.y = i * Math.PI * 2 / 3 + Math.PI / 3
      hub.add(g)
      const pivot = new THREE.Group()
      pivot.position.set(0, -0.025, 0.036)
      g.add(pivot)
      add(new THREE.CylinderGeometry(0.007, 0.007, 0.024, 10), chrome, 0, 0, 0, false, pivot).rotation.z = Math.PI / 2
      const upper = add(armGeo, chrome, 0, -U1 / 2, 0, true, pivot)
      upper.scale.y = U1
      const elbow = new THREE.Group()
      elbow.position.y = -U1
      pivot.add(elbow)
      add(new THREE.SphereGeometry(0.01, 12, 8), chrome, 0, 0, 0, false, elbow)
      const lower = add(armGeo, chrome, 0, -U2 / 2, 0, true, elbow)
      lower.scale.y = U2
      const hook = add(armGeo, chrome, 0, -U2 + 0.004, -0.01, true, elbow)
      hook.scale.y = 0.03
      hook.rotation.x = 1.1
      const tip = add(new RoundedBoxGeometry(0.02, 0.022, 0.018, 2, 0.005), rubber, 0, -U2 - 0.004, -0.022, false, elbow)
      tip.rotation.x = 1.1
      prongs.push({ pivot, elbow })
    }
    const pose = (open: number): { spread: number, inward: number } => ({
      spread: lerp(0.22, 0.9, open),
      inward: lerp(0.62, 0.05, open),
    })
    /** How far below the hub's centre the prong tips reach. */
    const reach = (open: number): number => {
      const { spread, inward } = pose(open)
      return (0.025 + Math.cos(spread) * U1 + Math.cos(spread - inward) * U2 + 0.012) * clawK
    }

    // ———— Boxes ————
    const boxGeo = new THREE.BoxGeometry(1, 1, 1)
    const boxes: Box[] = pieces.map((piece, i) => {
      const { canvas: print, tint } = printOf(piece, dark)
      const printTex = tex(print)
      const endsTex = tex(endsOf(tint))
      const side = new THREE.MeshStandardMaterial({ map: printTex, roughness: 0.5 })
      const ends = new THREE.MeshStandardMaterial({ map: endsTex, roughness: 0.55 })
      const mesh = new THREE.Mesh(boxGeo, [side, side, ends, ends, side, side])
      mesh.castShadow = mesh.receiveShadow = true
      mesh.renderOrder = 10
      scene.add(mesh)
      const h = piece.home
      const from = new THREE.Vector3((h.x - W / 2) * perPx, FLOOR + M.h / 2 - (h.y - H / 2) * perPx, 0)
      const size = boxSizes[i]!
      // In the case, clear of the chute, at a random depth so they don't line up.
      let x = lim(from.x, -M.w / 2 + size * 0.6, M.w / 2 - size * 0.6)
      const z = rand(-M.d / 2 + size * 0.6, M.d / 2 - size * 0.6)
      if (x < -M.w / 2 + M.chute + size * 0.7)
        x = -M.w / 2 + M.chute + size * 0.7 + Math.random() * 0.12
      const spawn = new THREE.Vector3(x, lim(from.y + 0.15, FLOOR + size, TOP - size), z)
      return {
        piece,
        size,
        mesh,
        print: printTex,
        ends: endsTex,
        body: null,
        from,
        fromW: h.w * perPx,
        fromH: h.h * perPx,
        spawn,
        won: false,
        knocked: 0,
        flight: null,
      }
    })

    // ———— Physics ————
    const world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -9.82, 0),
      allowSleep: true,
    })
    world.broadphase = new CANNON.SAPBroadphase(world)
    ;(world.solver as CANNON.GSSolver).iterations = 12
    world.defaultContactMaterial.friction = 0.45
    world.defaultContactMaterial.restitution = 0.06
    const fixed = (hx: number, hy: number, hz: number, x: number, y: number, z: number, group: number): void => {
      world.addBody(new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
        position: new CANNON.Vec3(x, y, z),
        collisionFilterGroup: group,
        collisionFilterMask: G_BOX,
      }))
    }
    const T = 0.1 // wall thickness, half
    // Inside the case: its floor (open over the chute), glass walls, ceiling, and the chute's walls.
    fixed((M.w - M.chute) / 2, T, M.d / 2, M.chute / 2, FLOOR - T, 0, G_CASE)
    fixed(M.chute / 2, T, (M.d - M.chute) / 2, CHUTE_X, FLOOR - T, -M.chute / 2, G_CASE)
    fixed(T, 2, M.d, -M.w / 2 - T, FLOOR + 1, 0, G_CASE)
    fixed(T, 2, M.d, M.w / 2 + T, FLOOR + 1, 0, G_CASE)
    fixed(M.w, 2, T, 0, FLOOR + 1, -M.d / 2 - T, G_CASE)
    fixed(M.w, 2, T, 0, FLOOR + 1, M.d / 2 + T, G_CASE)
    fixed(M.w, T, M.d, 0, TOP + T, 0, G_CASE)
    fixed(0.004, M.chuteWall / 2, M.chute / 2, -M.w / 2 + M.chute, FLOOR + M.chuteWall / 2, CHUTE_Z, G_CASE)
    fixed(M.chute / 2, M.chuteWall / 2, 0.004, CHUTE_X, FLOOR + M.chuteWall / 2, M.d / 2 - M.chute, G_CASE)
    // Outside: the room's floor and the cabinet, for prizes to land on and bump into.
    fixed(15, T, 15, 0, -T, 0, G_ROOM)
    fixed(OUTER_W / 2, (TOP + M.head) / 2, OUTER_D / 2, 0, (TOP + M.head) / 2, 0, G_ROOM)
    fixed(OUTER_W / 2, 0.04, 0.12, 0, M.base - 0.05, FRONT + 0.09, G_ROOM)

    let time = 0
    let knocks = 0
    let physics = false
    function fill(): void {
      physics = true
      for (const box of boxes) {
        const half = box.size / 2
        const body = new CANNON.Body({
          mass: 0.12,
          shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
          position: new CANNON.Vec3(box.spawn.x, box.spawn.y, box.spawn.z),
          collisionFilterGroup: G_BOX,
          collisionFilterMask: G_CASE | G_BOX,
          sleepSpeedLimit: 0.04,
          sleepTimeLimit: 0.6,
          linearDamping: 0.05,
          angularDamping: 0.12,
        })
        body.quaternion.setFromEuler(rand(-0.15, 0.15), rand(-0.4, 0.4), rand(-0.15, 0.15))
        body.angularVelocity.set(rand(-2, 2), rand(-2, 2), rand(-2, 2))
        // A knock for every hard landing (not too many at once).
        body.addEventListener('collide', (e: { contact: CANNON.ContactEquation }) => {
          const v = Math.abs(e.contact.getImpactVelocityAlongNormal())
          if (v < 0.35 || time - box.knocked < 0.09 || knocks > 5)
            return
          box.knocked = time
          knocks++
          sfx.thud(v / 3)
        })
        box.body = body
        world.addBody(body)
      }
    }

    // ———— The claw's game ————
    type State = 'intro' | 'idle' | 'down' | 'close' | 'up' | 'carry' | 'open'
    let state: State = 'intro'
    const railLow = railY - 0.055
    const top = 0.03 + SPRING // the spring's top, above the hub's centre (unscaled)
    const rest = railLow - (top + 0.03) * clawK // hub height at rest
    const pos = new THREE.Vector3(0.18, rest, -0.05) // the hub
    const vel = new THREE.Vector2()
    let open = 1
    let timer = 0
    let tried = false
    let flapKick = 0
    let target: { box: Box, hold: boolean } | null = null
    /** A box clicked in the case: the claw goes over it and drops by itself. Steering cancels it. */
    let aim: Box | null = null
    let held: { box: Box, offset: CANNON.Vec3, slip: number } | null = null
    const keys = new Set<string>()
    const margin = 0.06 * clawK

    const horizontal = (b: CANNON.Body): number => Math.hypot(b.position.x - pos.x, b.position.z - pos.z)
    /** How low the hub can go here: tips to the floor, or part way down the box below. */
    function lowest(): number {
      let y = FLOOR + 0.01
      for (const box of boxes) {
        const b = box.body
        if (!b || box.won || held?.box === box)
          continue
        if (horizontal(b) < box.size * 0.55 + 0.03 * clawK)
          y = Math.max(y, b.aabb.upperBound.y - box.size * 0.4)
      }
      return y + reach(1)
    }
    function pick(): typeof target {
      const tips = pos.y - reach(0.4)
      let best: Box | null = null
      let bestD = Infinity
      for (const box of boxes) {
        const b = box.body
        if (!b || box.won)
          continue
        const d = horizontal(b)
        if (d > box.size * 0.6 || tips > b.aabb.upperBound.y + 0.01 || tips < b.aabb.lowerBound.y - 0.02)
          continue
        if (d < bestD) {
          best = box
          bestD = d
        }
      }
      if (!best)
        return null
      return {
        box: best,
        hold: Math.random() < TUNE.grip * (1 - 0.6 * bestD / (best.size * 0.6)),
      }
    }
    function letGo(): void {
      if (!held)
        return
      const b = held.box.body!
      b.type = CANNON.Body.DYNAMIC
      b.velocity.set(vel.x, 0, vel.y)
      b.wakeUp()
      held = null
    }
    function drop(): void {
      if (state !== 'idle')
        return
      state = 'down'
      tried = true
      sfx.press()
    }

    // Keys steer and drop; a click (or tap) drops too.
    const STEER = new Set([
      'arrowleft',
      'arrowright',
      'arrowup',
      'arrowdown',
      'a',
      'd',
      'w',
      's',
    ])
    stage.on(window, 'keydown', (e) => {
      const key = e.key.toLowerCase()
      if (key === ' ' || key === 'enter') {
        e.preventDefault()
        aim = null
        if (!e.repeat)
          drop()
      }
      else if (key === 'm' && !e.repeat) {
        sfx.toggle()
      }
      else if (STEER.has(key)) {
        e.preventDefault()
        keys.add(key)
        aim = null
      }
    })
    stage.on(window, 'keyup', e => keys.delete(e.key.toLowerCase()))
    stage.on(window, 'blur', () => keys.clear())
    // Dragging turns the view a little; the wheel moves it in and out a little.
    let yaw = 0
    let pitch = 0
    let zoom = 1
    let drag: { x: number, y: number, yaw: number, pitch: number, id: number } | null = null
    stage.style(document.body, { cursor: 'grab' })
    stage.on(window, 'pointerdown', (e) => {
      if (e.button !== 0 || (e.target instanceof Element && e.target.closest('#egg, #sound')))
        return
      e.preventDefault()
      drag = {
        x: e.clientX,
        y: e.clientY,
        yaw,
        pitch,
        id: e.pointerId,
      }
      document.body.style.cursor = 'grabbing'
    }, { capture: true, passive: false })
    stage.on(window, 'pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id)
        return
      yaw = lim(drag.yaw - (e.clientX - drag.x) * 0.004, -TUNE.yaw, TUNE.yaw)
      pitch = lim(drag.pitch + (e.clientY - drag.y) * 0.003, TUNE.pitch[0], TUNE.pitch[1])
    })
    const endDrag = (): void => {
      drag = null
      document.body.style.cursor = 'grab'
    }
    stage.on(window, 'pointerup', endDrag)
    stage.on(window, 'pointercancel', endDrag)
    stage.on(window, 'wheel', (e) => {
      zoom = lim(zoom * (1 + e.deltaY * 0.0012), 0.8, 1.4)
    })

    // ———— The screen on the back panel ————
    // Clicking a box whose card has a video plays it on a screen that pops up on the back panel.
    // At most this big; it takes the video's own shape (projects are 4:3, posts anything).
    const SCREEN = { w: 0.88, h: 0.6, y: FLOOR + 0.66 }
    const screen = new THREE.Group()
    screen.position.set(0, SCREEN.y, -M.d / 2 + 0.006)
    screen.visible = false
    machine.add(screen)
    const bezel = add(new THREE.BoxGeometry(1, 1, 0.01), darkMat, 0, 0, 0, false, screen)
    const film = document.createElement('video')
    film.muted = true
    film.loop = true
    film.playsInline = true
    film.crossOrigin = 'anonymous'
    const filmTex = new THREE.VideoTexture(film)
    filmTex.colorSpace = THREE.SRGBColorSpace
    textures.push(filmTex)
    const filmMat = new THREE.MeshBasicMaterial({
      map: filmTex,
      toneMapped: false,
      transparent: true,
      opacity: 0,
    })
    const picture = add(new THREE.PlaneGeometry(1, 1), filmMat, 0, 0, 0.0055, false, screen)
    film.addEventListener('loadedmetadata', () => {
      const a = film.videoWidth / Math.max(1, film.videoHeight) || 4 / 3
      const w = Math.min(SCREEN.w, SCREEN.h * a)
      const h = w / a
      picture.scale.set(w, h, 1)
      bezel.scale.set(w + 0.03, h + 0.03, 1)
      // Keep a tall video's bottom edge where a wide one's would be, clear of the pile.
      screen.position.y = SCREEN.y - SCREEN.h / 2 + h / 2
    })
    let showing: Box | null = null
    /** 0 hidden → 1 up. */
    let screenUp = 0

    /** The card's video for the current theme, or null. */
    function videoOf(box: Box): string | null {
      // A post: one video for both themes.
      const post = box.piece.el.closest<HTMLElement>('[data-post-video]') ?? box.piece.el.querySelector<HTMLElement>('[data-post-video]')
      if (post) {
        const base = post.dataset.postVideo!
        return `${base}${videoExtension()}${base.startsWith('http')
          ? '?gl'
          : ''}`
      }
      const el = box.piece.el.querySelector<HTMLElement>('[data-video-light]') ?? (box.piece.el.matches('[data-video-light]')
        ? box.piece.el
        : null)
      if (!el)
        return null
      const base = dark
        ? el.dataset.videoDark ?? el.dataset.videoLight!
        : el.dataset.videoLight!
      // Its own cache key: the page's previews fetched the same file without CORS, and WebGL needs it.
      return `${base}${videoExtension()}${base.startsWith('http')
        ? '?gl'
        : ''}`
    }
    function show(box: Box | null): void {
      if (leaving)
        return
      const src = box && videoOf(box)
      if (!box || !src || box === showing) {
        showing = null
        film.pause()
        return
      }
      showing = box
      filmMat.opacity = 0
      film.src = src
      film.play().catch(() => {})
      sfx.press()
    }
    film.addEventListener('playing', () => screen.visible = true)

    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    function boxAt(x: number, y: number): Box | null {
      ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects(boxes.map(b => b.mesh), false)[0]
      return boxes.find(b => b.mesh === hit?.object) ?? null
    }
    let press: { x: number, y: number } | null = null
    stage.on(window, 'pointerdown', (e) => {
      press = { x: e.clientX, y: e.clientY }
    })
    stage.on(window, 'pointerup', (e) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5 && !(e.target instanceof Element && e.target.closest('#egg, #sound'))) {
        const box = boxAt(e.clientX, e.clientY)
        // One still in the case: go and get it (and play its video meanwhile).
        if (box && box.body && !box.won && !leaving)
          aim = box
        show(box)
      }
      press = null
    })
    stage.on(window, 'pointermove', (e) => {
      if (drag || e.pointerType !== 'mouse')
        return
      const box = boxAt(e.clientX, e.clientY)
      document.body.style.cursor = box && (videoOf(box) || (box.body && !box.won))
        ? 'pointer'
        : 'grab'
    })

    function moveTo(x: number, z: number, speed: number, dt: number): boolean {
      const dx = x - pos.x
      const dz = z - pos.z
      const d = Math.hypot(dx, dz)
      const k = d > 1e-6
        ? Math.min(d, speed * dt) / d
        : 0
      pos.x += dx * k
      pos.z += dz * k
      vel.set(dx * k / Math.max(dt, 1e-3), dz * k / Math.max(dt, 1e-3))
      return d < 0.002
    }
    function steer(dt: number): void {
      const has = (...names: string[]): number => names.some(n => keys.has(n))
        ? 1
        : 0
      const kx = has('arrowright', 'd') - has('arrowleft', 'a')
      const kz = has('arrowdown', 's') - has('arrowup', 'w')
      if (!kx && !kz)
        return
      const n = Math.hypot(kx, kz)
      moveTo(
        lim(pos.x + kx / n, -M.w / 2 + margin, M.w / 2 - margin),
        lim(pos.z + kz / n, -M.d / 2 + margin, M.d / 2 - margin),
        TUNE.move,
        dt,
      )
    }

    function update(dt: number): void {
      vel.multiplyScalar(0.8)
      const was = pos.y
      switch (state) {
        case 'intro':
          if (time > TUNE.pull[1] - 0.5)
            state = 'idle'
          break
        case 'idle':
          if (keys.size) {
            aim = null
            steer(dt)
          }
          else if (aim) {
            const b = aim.body
            if (!b || aim.won) {
              aim = null
              break
            }
            // Follow it (it may still be settling), then drop once over it.
            const x = lim(b.position.x, -M.w / 2 + margin, M.w / 2 - margin)
            const z = lim(b.position.z, -M.d / 2 + margin, M.d / 2 - margin)
            if (moveTo(x, z, TUNE.move, dt)) {
              aim = null
              drop()
            }
          }
          break
        case 'down': {
          const low = lowest()
          pos.y = Math.max(low, pos.y - TUNE.drop * dt)
          if (pos.y <= low + 1e-4) {
            state = 'close'
            timer = 0
            target = pick()
            sfx.clack()
          }
          break
        }
        case 'close':
          timer += dt
          open = Math.max(target?.hold
            ? 0.45
            : 0, 1 - timer / TUNE.close)
          if (timer >= TUNE.close) {
            if (target?.hold) {
              const b = target.box.body!
              b.type = CANNON.Body.KINEMATIC
              b.velocity.setZero()
              b.angularVelocity.setZero()
              b.wakeUp()
              held = {
                box: target.box,
                offset: new CANNON.Vec3(b.position.x - pos.x, b.position.y - pos.y, b.position.z - pos.z),
                slip: Math.random() < TUNE.slip
                  ? time + rand(0.3, 1.2)
                  : Infinity,
              }
            }
            target = null
            state = 'up'
          }
          break
        case 'up':
          pos.y = Math.min(rest, pos.y + TUNE.lift * dt)
          if (held && time > held.slip) {
            letGo()
            open = 0.7
          }
          if (pos.y >= rest) {
            state = held
              ? 'carry'
              : 'open'
            timer = 0
          }
          break
        case 'carry':
          if (held && time > held.slip)
            letGo()
          if (moveTo(CHUTE_X, CHUTE_Z, TUNE.move * 0.8, dt)) {
            state = 'open'
            timer = 0
          }
          break
        case 'open':
          if (timer === 0) {
            sfx.clack(true)
            // Came back with nothing.
            if (!held && tried)
              setTimeout(() => !stage.ended && sfx.miss(), 250)
          }
          timer += dt
          open = Math.min(1, open + dt / 0.35)
          if (timer > 0.06)
            letGo()
          if (timer >= 0.8) {
            state = 'idle'
            tried = false
          }
          break
      }
      const winch = dt > 0
        ? (pos.y - was) / dt / TUNE.lift
        : 0
      sfx.run(Math.min(1, vel.length() / TUNE.move), winch)
    }

    // ———— Camera and theme ————
    // Face on, close to the glass: from just under the head down to the control panel's buttons,
    // the prize tables either side as far as the screen is wide.
    const viewLow = SHELF - 0.14
    const viewHigh = TOP + 0.04
    // The view orbits the machine's middle, so turning it 90° lines up with a side.
    const endAt = new THREE.Vector3(0, (viewLow + viewHigh) / 2, 0)
    const endDist = M.d / 2 + Math.max((viewHigh - viewLow) / (2 * tanH), (OUTER_W + 2 * (0.012 + tableW) + 0.04) / (2 * tanH * aspect))
    const endEye = new THREE.Vector3()
    const eye = new THREE.Vector3()
    const at = new THREE.Vector3()

    function applyTheme(): void {
      pal = dark
        ? PALETTES.dark
        : PALETTES.light
      roomColor.set(pal.room)
      wallMat.color.set(pal.room).offsetHSL(0, 0, dark
        ? 0.03
        : -0.02)
      bodyMat.color.set(pal.body)
      trimMat.color.set(pal.trim)
      hemi.intensity = pal.hemi
      sun.intensity = pal.sun
      lamp.intensity = pal.light
      glareMat.opacity = pal.glare * (1 - cover)
      paintBackdrop()
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material
        if (m && !Array.isArray(m) && m.userData.neon)
          (m as THREE.MeshBasicMaterial).color.copy(m.userData.neon).multiplyScalar(pal.neon)
      })
      renderer.toneMappingExposure = pal.exposure
      scene.environmentIntensity = pal.env
      bloom.strength = pal.bloom[0]
      bloom.threshold = pal.bloom[1]
      repaint(signTex, signCanvas(pal))
      repaint(backTex, backCanvas(pal))
      repaint(feltTex, feltCanvas(pal))
      repaint(carpetTex, carpetCanvas(pal))
      repaint(sideTex, sideCanvas(pal))
      repaint(bannerTex, bannerCanvas(pal))
    }
    applyTheme()
    stage.theme((now) => {
      dark = now
      applyTheme()
      // Posters swap with the theme; give them a moment to load.
      setTimeout(() => {
        for (const box of boxes) {
          const { canvas: print, tint } = printOf(box.piece, dark)
          repaint(box.print, print)
          repaint(box.ends, endsOf(tint))
        }
      }, 350)
    })

    function setCover(v: number): void {
      cover = v
      backdropMat.opacity = v
      backdrop.visible = v > 0.001
      glareMat.opacity = pal.glare * (1 - v)
      glass.opacity = 0.05 * (1 - v)
    }

    const flat = new THREE.Quaternion()
    const flatScale = new THREE.Vector3()
    function leave(dt: number): void {
      const l = leaving!
      l.t += dt
      const u = l.t / TUNE.exit
      // The intro played backwards, overlapped: the camera glides in while the machine dissolves
      // into the page, the boxes hop out (a few at a time) and fold flat onto their cards, and
      // as the last ones land the cards cross-fade back in under them.
      const c = ease(smooth(0, 0.7, u))
      eye.lerpVectors(l.eye, startEye, c)
      at.lerpVectors(l.at, startAt, c)
      camera.position.copy(eye)
      camera.lookAt(at)
      boxes.forEach((box, i) => {
        const f = l.from[i]!
        const k = smooth(0.06 + f.delay, 0.72 + f.delay, u)
        const m = 1 - (1 - k) ** 3
        box.mesh.position.lerpVectors(f.pos, box.from, m)
        box.mesh.position.y += Math.sin(Math.PI * Math.min(1, k * 1.15)) * 0.09
        box.mesh.quaternion.slerpQuaternions(f.quat, flat, ease(k))
        box.mesh.scale.lerpVectors(f.scale, flatScale.set(box.fromW, box.fromH, 0.002), ease(k))
      })
      setCover(smooth(0.04, 0.55, u))
      screenUp *= Math.max(0, 1 - dt * 10)
      screen.scale.y = Math.max(0.001, screenUp)
      filmMat.opacity = screenUp
      const back = smooth(0.74, 1, u)
      for (const box of boxes)
        box.piece.opacity = back
      canvas.style.opacity = String(1 - back)
      if (u >= 1 && !l.finished) {
        l.finished = true
        l.done()
      }
    }

    stage.frame((frameDt) => {
      const dt = Math.min(frameDt, 1 / 20)
      if (leaving) {
        leave(dt)
        composer.render(dt)
        return
      }
      time += dt
      knocks = 0
      for (const box of boxes)
        box.piece.opacity = 1 - smooth(0.1, 0.4, time)
      setCover(1 - smooth(TUNE.reveal[0], TUNE.reveal[1], time))

      const k = ease(smooth(TUNE.pull[0], TUNE.pull[1], time))
      const d = endDist * zoom
      endEye.set(endAt.x + Math.sin(yaw) * Math.cos(pitch) * d, endAt.y + Math.sin(pitch) * d, endAt.z + Math.cos(yaw) * Math.cos(pitch) * d)
      eye.lerpVectors(startEye, endEye, k)
      at.lerpVectors(startAt, endAt, k)
      camera.position.copy(eye)
      camera.lookAt(at)

      if (!physics && time >= TUNE.morph)
        fill()
      update(dt)

      if (physics) {
        if (held) {
          const b = held.box.body!
          b.position.set(pos.x + held.offset.x, pos.y + held.offset.y, pos.z + held.offset.z)
          b.velocity.set(vel.x, 0, vel.y)
        }
        world.step(1 / 120, dt, 8)
        for (const box of boxes) {
          const b = box.body!
          // Down the chute: out of the prize door, onto the floor.
          // Fell in while the boxes were still settling: that one doesn't count, back it goes.
          if (!box.won && state === 'intro' && b.position.y < FLOOR - 0.1) {
            b.position.set(rand(0, M.w / 2 - box.size), TOP - box.size, rand(-0.2, 0.1))
            b.velocity.setZero()
          }
          if (!box.won && b.position.y < FLOOR - 0.32) {
            if (held?.box === box)
              letGo()
            box.won = true
            world.removeBody(b)
            flapKick = 1
            sfx.prize()
            // Onto the pile on one side or the other, on its lower column.
            const side = won % 2
              ? 1
              : -1
            const pile = piles.get(side)!
            const col = pile[0] <= pile[1]
              ? 0
              : 1
            const to = new THREE.Vector3(
              side * tableX + rand(-0.008, 0.008),
              SHELF + pile[col] + box.size / 2,
              0.05 + (col - 0.5) * mid * 1.1 + rand(-0.01, 0.01),
            )
            pile[col] += box.size
            box.flight = {
              from: new THREE.Vector3(CHUTE_X, 0.34, FRONT + 0.1),
              to,
              t: -0.45,
              yaw: rand(-0.25, 0.25),
              landed: false,
            }
            won++
            repaint(counterTex, counterCanvas(won))
          }
          if (box.flight) {
            const f = box.flight
            f.t += dt / 0.65
            const p = Math.max(0, Math.min(1, f.t))
            box.mesh.visible = f.t > 0
            box.mesh.position.lerpVectors(f.from, f.to, 1 - (1 - p) ** 2)
            box.mesh.position.y += Math.sin(Math.PI * p) * 0.45
            box.mesh.rotation.set((1 - p) * Math.PI * 3, f.yaw + (1 - p) * 2, 0)
            if (p >= 1 && !f.landed) {
              f.landed = true
              sfx.land()
            }
            continue
          }
          box.mesh.position.set(b.position.x, b.position.y, b.position.z)
          box.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w)
          box.mesh.scale.setScalar(box.size)
        }
      }
      else {
        // Turning from card to box: flat on the screen to a cube in the case.
        const m = ease(Math.min(1, time / TUNE.morph))
        for (const box of boxes) {
          box.mesh.position.lerpVectors(box.from, box.spawn, m)
          box.mesh.scale.set(lerp(box.fromW, box.size, m), lerp(box.fromH, box.size, m), lerp(0.002, box.size, m))
        }
      }

      // The claw and everything it hangs from.
      bridge.position.z = pos.z
      carriage.position.set(pos.x, railY - 0.035, pos.z)
      gear.rotation.x += vel.length() * dt * 40
      drum.rotation.x = -pos.y * 60
      const cableTop = railY - 0.06
      const len = Math.max(0.001, cableTop - (pos.y + top * clawK))
      cable.scale.y = len
      cable.position.set(pos.x, cableTop - len / 2, pos.z)
      hub.position.copy(pos)
      // A little swing as it moves.
      hub.rotation.z = lerp(hub.rotation.z, -vel.x * 0.25, 0.1)
      hub.rotation.x = lerp(hub.rotation.x, vel.y * 0.25, 0.1)
      const { spread, inward } = pose(open)
      for (const p of prongs) {
        p.pivot.rotation.x = -spread
        p.elbow.rotation.x = inward
      }
      stick.rotation.z = -lim(vel.x / TUNE.move, -1, 1) * 0.45
      stick.rotation.x = lim(vel.y / TUNE.move, -1, 1) * 0.45
      button.position.y = state !== 'idle' && state !== 'intro'
        ? 0.036
        : 0.045
      // The button's ring breathes while it's waiting for you.
      ring.visible = state === 'idle'
        ? Math.sin(time * 5) > -0.3
        : true
      flapKick *= 0.9
      flap.rotation.x = -flapKick * 0.9
      mouthMat.color.setRGB(1, 0.82, 0.25).multiplyScalar((1.1 + 0.5 * Math.sin(time * 3)) * pal.neon)
      doorLight.color.set(flapKick > 0.05
        ? '#4dff9a'
        : '#1f4a33').multiplyScalar(flapKick > 0.05
        ? 2.5
        : 1)
      for (const [i, st] of stars.entries())
        st.rotation.y = Math.sin(time * 1.3 + i) * 0.35
      const phase = Math.floor(time * 7)
      bulbMats.forEach((m, i) => m.emissiveIntensity = (i + phase) % 3 === 0
        ? 0.1
        : (dark
            ? 2
            : 5))

      // The screen pops up while a video plays and folds away when it stops.
      screenUp += ((showing && screen.visible
        ? 1
        : 0) - screenUp) * Math.min(1, dt * 8)
      screen.scale.set(1, Math.max(0.001, screenUp), 1)
      filmMat.opacity = screenUp
      if (screenUp < 0.002 && !showing)
        screen.visible = false

      composer.render(dt)
    })

    return async (instant) => {
      film.pause()
      sfx.run(0, 0)
      if (!instant && !stage.ended) {
        // The canvas's opacity follows the frames from here.
        canvas.style.transition = 'none'
        await new Promise<void>((done) => {
          leaving = {
            t: 0,
            eye: eye.clone(),
            at: at.clone(),
            from: boxes.map(b => ({
              pos: b.mesh.position.clone(),
              quat: b.mesh.quaternion.clone(),
              scale: b.mesh.scale.clone(),
              delay: Math.random() * 0.14,
            })),
            done,
            finished: false,
          }
          // In case frames stop (a hidden tab): don't hold the page hostage.
          setTimeout(done, TUNE.exit * 1000 + 1500)
        })
      }
      sfx.dispose()
      film.removeAttribute('src')
      film.load()
      canvas.style.opacity = '0'
      setTimeout(() => {
        scene.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose()
            for (const m of [o.material].flat())
              (m as THREE.Material).dispose()
          }
        })
        for (const t of textures)
          t.dispose()
        env.dispose()
        pmrem.dispose()
        composer.dispose()
        renderer.dispose()
        canvas.remove()
      }, 450)
    }
  },
}

export default claw
