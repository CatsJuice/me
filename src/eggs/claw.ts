import type { Piece } from './stage'
import type { Egg } from './types'
import * as CANNON from 'cannon-es'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { locale } from '../core/i18n'
import { videoExtension } from '../core/video'
import { contactShadow, makeNeighbour } from './claw-arcade'
import { contacts, fingers, Grip, LOWER, pose, UPPER, wallLimit } from './claw-grip'
import { makeRoom } from './claw-room'

/**
 * A claw machine, in 3D. The cards on screen turn into boxes and tumble into the machine's glass
 * case, which fills the screen at first; then the camera pulls back out into the arcade. Steer the
 * claw with the arrow keys (or WASD) and press Space to drop it. Whatever it holds on to goes
 * down the chute and tumbles out of the prize door onto the prize tables beside the machine.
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
  exit: 1.16,
  /** A box's edge, as a share of its card's size (geometric mean of its sides), within `box`. */
  boxShare: 0.68,
  box: [0.12, 0.18] as const,
  /** Claw speeds, m/s. */
  move: 0.38,
  drop: 0.5,
  lift: 0.35,
  close: 0.5,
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
  /** Wide enough for the diagonal of a tumbling prize, with low glass walls. */
  chute: 0.31,
  chuteWall: 0.17,
}
const FLOOR = M.base
const TOP = M.base + M.h
const CHUTE_X = -M.w / 2 + M.chute / 2
const CHUTE_Z = M.d / 2 - M.chute / 2
const FRONT = M.d / 2 + M.post
const OUTER_W = M.w + M.post * 2
const OUTER_D = M.d + M.post * 2

/** Collision groups: the case's insides and the boxes. */
const G_CASE = 1
const G_BOX = 2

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
    light: 1.28,
    neon: 0.58,
    glare: 0.4,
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

const tints = new Map<string, RGB>()
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'

/**
 * The print on a box, from its card: the card's poster (still, never its video) or icon, and its
 * name, on the card's own background. Also a colour for the box's top and bottom.
 */
function printOf(piece: Piece, dark: boolean, img?: HTMLImageElement): HTMLCanvasElement {
  const el = piece.el
  const size = 256
  const [canvas, ctx] = canvas2d(384, size)
  const surface = el.querySelector<HTMLElement>('.toy, .app, .post') ?? el
  const bg = solid(getComputedStyle(surface).backgroundColor) ?? solid(getComputedStyle(el).backgroundColor) ?? (dark
    ? [40, 38, 46] as RGB
    : [252, 250, 247] as RGB)
  const ink = bg[0] + bg[1] + bg[2] > 382
    ? '#1d1c21'
    : '#f3f1ee'
  ctx.fillStyle = css(bg)
  ctx.fillRect(0, 0, size, size)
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
  ctx.translate(size, 0)
  endsOf(ctx, (img && tints.get(img.currentSrc)) ?? bg)
  return canvas
}

/** Sample new posters in one readback, reusing their colours across visits. */
function posters(pieces: Piece[]): (HTMLImageElement | undefined)[] {
  const images = pieces.map(p => Array.from(p.el.querySelectorAll('img')).find(i => i.complete && i.naturalWidth && i.getClientRects().length))
  const fresh = images.filter((i): i is HTMLImageElement => !!i && !tints.has(i.currentSrc))
  if (fresh.length) {
    const [, ctx] = canvas2d(fresh.length, 1)
    fresh.forEach((img, x) => ctx.drawImage(img, x, 0, 1, 1))
    try {
      const pixels = ctx.getImageData(0, 0, fresh.length, 1).data
      fresh.forEach((img, x) => tints.set(img.currentSrc, [pixels[x * 4]!, pixels[x * 4 + 1]!, pixels[x * 4 + 2]!]))
    }
    catch {}
  }
  return images
}

/** A box's top and bottom share the right-hand tile in its print. */
function endsOf(ctx: CanvasRenderingContext2D, tint: RGB): void {
  ctx.beginPath()
  ctx.rect(0, 0, 128, 128)
  ctx.clip()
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
  mesh: THREE.Object3D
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
  flight: { from: THREE.Vector3, to: THREE.Vector3, start: number, yaw: number, landed: boolean } | null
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
  touchHint: 'eggHintTouchClaw',
  async start(stage) {
    const { width: W, height: H } = stage
    const pieces = stage.pieces(['card'])
    let dark = stage.dark
    let pal = dark
      ? PALETTES.dark
      : PALETTES.light
    if (!pieces.length) {
      stage.end()
      return
    }
    const sfx = stage.sfx()
    sfx.coin()

    // The egg button stays above the machine (it puts the page back); the rest of the bar goes.
    const bar = document.querySelector<HTMLElement>('.bar')
    if (bar)
      stage.style(bar, { 'z-index': '75' })
    stage.hide('.bar-name, .bar-actions > :not(#egg, #sound)')

    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;touch-action:none;z-index:70;opacity:0;transition:opacity 0.35s ease;`
    document.body.append(canvas)

    const rich = stage.maxDpr === 2 && !stage.reduced
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: !rich, powerPreference: 'default' })
    }
    catch {
      canvas.remove()
      return stage.end()
    }
    const ratio = Math.min(devicePixelRatio || 1, stage.maxDpr, 1.5, Math.sqrt((rich ? 2900000 : 1750000) / (W * H)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(W, H, false)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true

    const scene = new THREE.Scene()
    const textures: THREE.Texture[] = []
    let freed = false
    const hdr = renderer.extensions.has('EXT_color_buffer_float')
    const composer = rich && hdr
      ? new EffectComposer(renderer)
      : null
    let env: THREE.WebGLCubeRenderTarget | null = null
    // Register before yielding. An early Escape or a shader failure also owns this cleanup.
    function free(): void {
      if (freed)
        return
      freed = true
      canvas.remove()
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (o instanceof THREE.InstancedMesh)
            o.dispose()
          o.geometry.dispose()
          for (const m of [o.material].flat())
            (m as THREE.Material).dispose()
        }
        if (o instanceof THREE.DirectionalLight)
          o.shadow.dispose()
      })
      for (const t of textures)
        t.dispose()
      env?.dispose()
      for (const pass of composer?.passes ?? [])
        pass.dispose()
      composer?.dispose()
      renderer.dispose()
    }
    stage.signal.addEventListener('abort', free, { once: true })
    await stage.wait(0)
    if (stage.ended)
      return
    if (hdr) {
      const pmrem = new THREE.PMREMGenerator(renderer)
      const room = new RoomEnvironment()
      try {
        env = pmrem.fromScene(room, 0, 0.1, 100, { size: 128 })
        scene.environment = env.texture
      }
      finally {
        room.dispose()
        pmrem.dispose()
      }
    }
    await stage.wait(0)
    if (stage.ended)
      return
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
    const fxaa = composer && new FXAAPass()
    const bloom = composer
      ? new UnrealBloomPass(new THREE.Vector2(W, H), 0.5, 0.2, 0.9)
      : null
    if (composer && bloom && fxaa) {
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(bloom)
      // The soft glow does not need the resolution of a printed prize.
      bloom.setSize(W * 0.75, H * 0.75)
      composer.addPass(new OutputPass())
      composer.addPass(fxaa)
    }
    const arcade = makeRoom(dark)
    scene.add(arcade.group)
    textures.push(...arcade.textures)
    const fog = new THREE.Fog(0, 5, 12)
    scene.fog = fog
    const tex = (c: HTMLCanvasElement): THREE.CanvasTexture => {
      const t = texture(c)
      textures.push(t)
      return t
    }

    // ———— Room and light ————
    const roomColor = new THREE.Color()
    scene.background = roomColor
    const carpetTex = tex(carpetCanvas(pal))
    carpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping
    carpetTex.repeat.set(14, 14)
    // Soft pools of colour from the three cabinets. The map spans eight metres of carpet.
    const [spill, ctx] = canvas2d(256, 256)
    ctx.translate(128, 128)
    ctx.scale(32, 32)
    ctx.globalCompositeOperation = 'lighter'
    for (const [x, z, color] of [
      [-1.82, -0.85, '#46ebff'],
      [1.82, -0.85, '#cc78ff'],
      [0, 0.42, '#ff5375'],
    ] as const) {
      const light = ctx.createRadialGradient(x, z, 0, x, z, 1.53)
      light.addColorStop(0, color)
      light.addColorStop(1, 'transparent')
      ctx.fillStyle = light
      ctx.fillRect(x - 1.53, z - 1.53, 3.06, 3.06)
    }
    const spillTex = tex(spill)
    spillTex.repeat.setScalar(30 / 8)
    spillTex.center.setScalar(0.5)
    const floorMat = new THREE.MeshStandardMaterial({
      map: carpetTex,
      roughness: 0.95,
      emissiveMap: spillTex,
      emissive: 0xFFFFFF,
    })
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), floorMat)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)
    const shadowMat = new THREE.MeshBasicMaterial({
      map: tex(contactShadow()),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      opacity: 0.51,
    })
    // Recess the side machines so the controls never block the play area at full yaw.
    const neighbours: ReturnType<typeof makeNeighbour>[] = []
    for (const side of [-1, 1]) {
      const cabinet = makeNeighbour(side < 0, dark)
      cabinet.group.position.set(side * 1.82, 0, -1.32)
      cabinet.group.rotation.y = -side * 0.14
      scene.add(cabinet.group)
      neighbours.push(cabinet)
      await stage.wait(0)
      if (stage.ended)
        return
    }
    const shadowGeo = new THREE.PlaneGeometry(1, 1)
    for (const machine of [null, ...neighbours]) {
      const contact = new THREE.Mesh(shadowGeo, shadowMat)
      contact.rotation.x = -Math.PI / 2
      if (machine) {
        contact.position.copy(machine.group.position)
        contact.rotation.z = machine.group.rotation.y
      }
      contact.position.y = 0.003
      contact.scale.set(machine ? 1.68 : 2.36, 1.64, 1)
      scene.add(contact)
    }

    const hemi = new THREE.HemisphereLight(0xFFFFFF, 0x886677, 1)
    scene.add(hemi)
    const sun = new THREE.DirectionalLight(0xFFF4E8, 2)
    sun.position.set(1.6, 4.2, 3.2)
    sun.castShadow = true
    const shadowSize = rich ? 1536 : 1024
    sun.shadow.mapSize.set(shadowSize, shadowSize)
    sun.shadow.camera.left = -2.5
    sun.shadow.camera.right = 3.1
    sun.shadow.camera.top = 3.6
    sun.shadow.camera.bottom = -1.2
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 9
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.01
    sun.shadow.radius = 5
    scene.add(sun)
    // The case's own light, under the head.
    // A spot pointing down, so it lights the prizes and not the ceiling it hangs from.
    const lamp = new THREE.SpotLight(0xFFF1E0, 1.5, 3, 1.15, 0.7, 1.4)
    lamp.position.set(0, TOP - 0.03, 0.05)
    lamp.target.position.set(0, FLOOR, 0.05)
    scene.add(lamp, lamp.target)

    // ———— The machine ————
    const bodyMat = new THREE.MeshPhysicalMaterial({ roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.26 })
    const trimMat = new THREE.MeshStandardMaterial({ roughness: 0.35 })
    const chrome = new THREE.MeshStandardMaterial({
      color: 0xE2E5EA,
      metalness: hdr ? 1 : 0.45,
      roughness: 0.18,
    })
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
    const glareMap = tex(glareCanvas())
    const glareMat = new THREE.MeshBasicMaterial({
      map: glareMap,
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
    for (const mat of [glareMat, glass])
      mat.forceSinglePass = true
    const backTex = tex(backCanvas(pal))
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
      const y0 = TOP + 0.04
      const y1 = TOP + M.head - 0.04
      const x0 = -OUTER_W / 2 + 0.04
      const x1 = OUTER_W / 2 - 0.04
      const bulbs = bulbMats.map(m => new THREE.InstancedMesh(bulbGeo, m, 16))
      const sockets = new THREE.InstancedMesh(socketGeo, chrome, 46)
      const matrix = new THREE.Matrix4()
      let i = 0
      const bulb = (x: number, y: number): void => {
        bulbs[i % 3]!.setMatrixAt(Math.floor(i / 3), matrix.makeTranslation(x, y, FRONT + 0.008))
        sockets.setMatrixAt(i++, matrix.makeRotationX(Math.PI / 2).setPosition(x, y, FRONT + 0.003))
      }
      for (let x = x0; x <= x1 + 1e-6; x += (x1 - x0) / 18) {
        bulb(x, y1)
        bulb(x, y0)
      }
      for (let y = y0 + (y1 - y0) / 5; y < y1 - 1e-6; y += (y1 - y0) / 5) {
        bulb(x0, y)
        bulb(x1, y)
      }
      bulbs.forEach((bulb, j) => bulb.count = Math.ceil((i - j) / 3))
      machine.add(...bulbs, sockets)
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

    // Cantilevered prize trays. The two non-slip pads on each side end exactly at SHELF.
    const SHELF = 0.8
    const tableW = 0.26
    const tableX = OUTER_W / 2 + 0.012 + tableW / 2
    {
      const batches = new Map<THREE.Material, THREE.BufferGeometry[]>()
      const part = (mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number): void => {
        const batch = batches.get(mat) ?? []
        batch.push(geo.translate(x, y, z))
        batches.set(mat, batch)
      }
      for (const sx of [-1, 1]) {
        const x = sx * tableX
        const wall = sx * OUTER_W / 2
        const light = neon(sx < 0
          ? '#3ee0ff'
          : '#ff4fa3')
        // A continuous diffuser sandwiched between the enamel rim and the painted apron.
        part(trimMat, new RoundedBoxGeometry(tableW + 0.03, 0.018, 0.53, 2, 0.008), x, SHELF - 0.014, 0.05)
        part(light, new RoundedBoxGeometry(tableW + 0.024, 0.012, 0.524, 1, 0.004), x, SHELF - 0.027, 0.05)
        part(bodyMat, new RoundedBoxGeometry(tableW + 0.03, 0.03, 0.53, 2, 0.012), x, SHELF - 0.045, 0.05)
        part(chrome, new RoundedBoxGeometry(tableW + 0.014, 0.009, 0.514, 1, 0.004), x, SHELF - 0.059, 0.05)
        for (const sz of [-1, 1]) {
          part(rubber, new RoundedBoxGeometry(tableW - 0.02, 0.008, 0.22, 1, 0.004), x, SHELF - 0.004, 0.05 + sz * 0.119)
          // Wall shoe, horizontal rail and diagonal brace with capped hinge pins.
          const z = 0.05 + sz * 0.233
          part(chrome, new RoundedBoxGeometry(0.024, 0.22, 0.06, 1, 0.006), wall + sx * 0.01, SHELF - 0.17, z)
          part(trimMat, new RoundedBoxGeometry(0.248, 0.03, 0.038, 1, 0.007), wall + sx * 0.136, SHELF - 0.077, z)
          const bottom = new THREE.Vector2(wall + sx * 0.026, SHELF - 0.24)
          const top = new THREE.Vector2(wall + sx * 0.217, SHELF - 0.09)
          const brace = new RoundedBoxGeometry(bottom.distanceTo(top), 0.031, 0.028, 1, 0.007)
          brace.rotateZ(Math.atan2(top.y - bottom.y, top.x - bottom.x))
          part(trimMat, brace, (top.x + bottom.x) / 2, (top.y + bottom.y) / 2, z)
          for (const joint of [bottom, top]) {
            const pivot = new THREE.CylinderGeometry(0.022, 0.022, 0.046, 14).rotateX(Math.PI / 2)
            const pin = new THREE.CylinderGeometry(0.01, 0.01, 0.052, 10).rotateX(Math.PI / 2)
            part(bodyMat, pivot.toNonIndexed(), joint.x, joint.y, z)
            part(chrome, pin.toNonIndexed(), joint.x, joint.y, z)
          }
        }
      }
      // Both sides share one draw per finish. add() keeps the merged meshes in machine's cleanup.
      for (const [mat, parts] of batches) {
        add(mergeGeometries(parts)!, mat, 0, 0, 0, mat === bodyMat || mat === trimMat)
        for (const geo of parts)
          geo.dispose()
      }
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

    // Bake only the fixed, opaque cabinet parts. The controls and the glass
    // keep their own transforms and sorting, and stay out of the shadow batches.
    for (const mat of [
      bodyMat,
      trimMat,
      chrome,
      darkMat,
      rubber,
      bedMat,
      mouthMat,
    ]) {
      for (const shadow of [false, true]) {
        const fixedParts = machine.children.filter((m): m is THREE.Mesh =>
          m instanceof THREE.Mesh && !(m instanceof THREE.InstancedMesh)
          && m.material === mat && m.castShadow === shadow)
        if (fixedParts.length < 2)
          continue
        const parts = fixedParts.map((m) => {
          m.updateMatrix()
          const g = m.geometry.index
            ? m.geometry.toNonIndexed()
            : m.geometry.clone()
          return g.applyMatrix4(m.matrix)
        })
        const merged = mergeGeometries(parts)
        if (merged) {
          for (const m of fixedParts) {
            machine.remove(m)
            m.geometry.dispose()
          }
          add(merged, mat, 0, 0, 0, shadow)
        }
        for (const g of parts)
          g.dispose()
      }
    }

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
    const U1 = UPPER
    const U2 = LOWER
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
      g.rotation.y = fingers[i]!.angle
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
    await stage.wait(0)
    if (stage.ended)
      return
    // One print atlas and one draw for the whole pile, including the shadow pass.
    // Preserve the 3:2 layout of each project's sleeve and lid.
    const columns = Math.ceil(Math.sqrt(pieces.length * 2 / 3))
    const rows = Math.ceil(pieces.length / columns)
    const limit = Math.min(renderer.capabilities.maxTextureSize, 4096)
    const cell = Math.min(128, Math.floor(limit / Math.max(columns * 3, rows * 2)))
    const [atlas, ink] = canvas2d(columns * cell * 3, rows * cell * 2)
    const print = tex(atlas)
    function printBoxes(): void {
      const images = posters(pieces)
      ink.clearRect(0, 0, atlas.width, atlas.height)
      pieces.forEach((piece, i) => {
        ink.drawImage(printOf(piece, dark, images[i]), i % columns * cell * 3, Math.floor(i / columns) * cell * 2, cell * 3, cell * 2)
      })
      print.needsUpdate = true
    }
    printBoxes()
    const boxGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.035)
    const uv = boxGeo.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) {
      const face = Math.floor(i * 6 / uv.count)
      const lid = face === 2 || face === 3
      const tile = lid ? 128 : 256
      uv.setXY(i, ((lid ? 256 : 0) + 3 + uv.getX(i) * (tile - 6)) / (384 * columns), 1 - (3 + (1 - uv.getY(i)) * (tile - 6)) / (256 * rows))
    }
    boxGeo.clearGroups()
    const tiles = new THREE.InstancedBufferAttribute(new Float32Array(pieces.length * 2), 2)
    for (let i = 0; i < pieces.length; i++)
      tiles.setXY(i, i % columns / columns, -Math.floor(i / columns) / rows)
    boxGeo.setAttribute('tileOffset', tiles)
    const cardboard = new THREE.MeshStandardMaterial({ map: print, roughness: 0.62 })
    cardboard.onBeforeCompile = (shader) => {
      shader.vertexShader = `attribute vec2 tileOffset;\n${shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv += tileOffset;')}`
    }
    const prizes = new THREE.InstancedMesh(boxGeo, cardboard, pieces.length)
    prizes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    prizes.castShadow = prizes.receiveShadow = true
    prizes.renderOrder = 10
    prizes.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3)
    scene.add(prizes)
    const hidden = new THREE.Matrix4().makeTranslation(0, -8, 0)
    const boxes: Box[] = pieces.map((piece, i) => {
      const mesh = new THREE.Object3D()
      const h = piece.home
      const from = new THREE.Vector3((h.x - W / 2) * perPx, FLOOR + M.h / 2 - (h.y - H / 2) * perPx, 0)
      const size = boxSizes[i]!
      // Mobile rows often have the same centre. Stagger them across the case
      // and keep the front-left chute clear while allowing prizes behind it.
      const stagger = aspect < 0.9
        ? (i * 3 % 5 - 2) * 0.14
        : 0
      let x = lim(from.x + stagger, -M.w / 2 + size * 0.6, M.w / 2 - size * 0.6)
      const z = rand(-M.d / 2 + size * 0.6, M.d / 2 - size * 0.6)
      if (x < -M.w / 2 + M.chute + size * 0.7 && z > M.d / 2 - M.chute - size * 0.7)
        x = -M.w / 2 + M.chute + size * 0.7 + Math.random() * 0.12
      const spawn = new THREE.Vector3(x, lim(from.y + 0.15, FLOOR + size, TOP - size), z)
      return {
        piece,
        size,
        mesh,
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

    const draw = (dt: number): void => {
      boxes.forEach(({ mesh }, i) => {
        mesh.updateMatrix()
        prizes.setMatrixAt(i, mesh.visible ? mesh.matrix : hidden)
      })
      prizes.instanceMatrix.needsUpdate = true
      arcade.view(camera.position)
      // Keep the cabinets clear when the camera backs away on a narrow screen.
      const distance = Math.max(0, camera.position.length() - 4)
      fog.near = 4.7 + distance
      fog.far = 12 + distance
      if (composer)
        composer.render(dt)
      else
        renderer.render(scene, camera)
    }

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
    let time = stage.reduced ? TUNE.pull[1] : 0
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
    let prizeAt = -Infinity
    let releasedAt = -Infinity
    const DOOR_DELAY = 0.38
    let target: { box: Box, stops: number[] } | null = null
    /** A box clicked in the case: the claw goes over it and drops by itself. Steering cancels it. */
    let aim: Box | null = null
    let hover: Box | null = null
    let zoomAt = -Infinity
    let held: { box: Box, grip: Grip } | null = null
    const keys = new Set<string>()
    const margin = 0.075 * clawK
    const horizontal = (b: CANNON.Body): number => Math.hypot(b.position.x - pos.x, b.position.z - pos.z)
    /** Land over the highest box beneath the hub, even if a lower one is a closer match. */
    function lowest(): number {
      let y = FLOOR + 0.018
      for (const box of boxes) {
        const b = box.body
        if (!b || box.won)
          continue
        if (horizontal(b) <= box.size * 0.59)
          y = Math.max(y, b.position.y + 0.01)
      }
      return Math.min(rest, y + 0.19 * clawK)
    }
    function pick(): typeof target {
      let best: typeof target = null
      let bestD = Infinity
      for (const box of boxes) {
        const b = box.body
        if (!b || box.won)
          continue
        const d = horizontal(b)
        if (d > box.size * 0.59 || d >= bestD || Math.abs(pos.y - 0.19 * clawK - b.position.y) > box.size * 0.45)
          continue
        const stops = contacts(b, box.size, pos, clawK, M.w, M.d)
        if (stops.some(Boolean)) {
          best = { box, stops }
          bestD = d
        }
      }
      return best
    }
    function letGo(): void {
      if (held)
        releasedAt = time
      held = null
      target = null
    }
    world.addEventListener('preStep', () => {
      if (held && !held.grip.hold(pos, held.box.size)) {
        letGo()
        open = 0.7
        sfx.clack(true)
      }
    })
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
      if (e.target instanceof Element && (e.target.closest('#sound') || (key === 'enter' && e.target.closest('#egg'))))
        return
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
    let pitch = 0.065
    let zoom = 1
    let manual = false
    let framing = 0
    let lastSteer = -Infinity
    let follow = 0
    let drag: { x: number, y: number, yaw: number, pitch: number, id: number } | null = null
    stage.style(document.body, { cursor: 'grab' })
    stage.on(window, 'pointerdown', (e) => {
      if (leaving || e.button !== 0 || !e.isPrimary || (e.target instanceof Element && e.target.closest('#egg, #sound')))
        return
      e.preventDefault()
      hover = null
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
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5)
        return
      manual = true
      yaw = lim(drag.yaw - (e.clientX - drag.x) * 0.004, -TUNE.yaw, TUNE.yaw)
      pitch = lim(drag.pitch + (e.clientY - drag.y) * 0.003, TUNE.pitch[0], TUNE.pitch[1])
    })
    const endDrag = (): void => {
      drag = null
      document.body.style.cursor = 'grab'
    }
    stage.on(window, 'pointercancel', endDrag)
    stage.on(window, 'blur', endDrag)
    stage.on(window, 'wheel', (e) => {
      manual = true
      zoomAt = time
      hover = null
      zoom = lim(zoom * (1 + e.deltaY * 0.0012), 0.55, 1.55)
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
    function show(box: Box | null, replay = false): void {
      if (leaving)
        return
      const src = box && videoOf(box)
      if (replay && src && box === showing) {
        film.currentTime = 0
        return
      }
      if (!box || !src || box === showing) {
        showing = null
        film.pause()
        return
      }
      showing = box
      filmMat.opacity = 0
      film.src = src
      film.play().catch(() => {
        if (box === showing && film.paused)
          showing = null
      })
      if (!replay)
        sfx.press()
    }
    film.addEventListener('playing', () => screen.visible = !!showing)
    stage.on(document, 'visibilitychange', () => {
      if (!showing || leaving)
        return
      if (document.hidden)
        film.pause()
      else
        film.play().catch(() => {})
    })

    const outline = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({
      color: 0xFFB52B,
      side: THREE.BackSide,
      toneMapped: false,
    }))
    outline.visible = false
    outline.renderOrder = 11
    scene.add(outline)
    const hits: THREE.Intersection[] = []
    stage.on(document, 'pointerleave', () => {
      hover = null
    })
    const ray = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    function boxAt(x: number, y: number): Box | null {
      ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      hits.length = 0
      const index = ray.intersectObject(prizes, false, hits)[0]?.instanceId
      return index === undefined
        ? null
        : boxes[index]!
    }
    stage.on(window, 'pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id)
        return
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5 && !(e.target instanceof Element && e.target.closest('#egg, #sound'))) {
        const box = boxAt(e.clientX, e.clientY)
        // One still in the case: go and get it (and play its video meanwhile).
        if (box && box.body && !box.won && !leaving)
          aim = box
        show(box)
      }
      endDrag()
    })
    stage.on(window, 'pointermove', (e) => {
      if (drag || e.pointerType !== 'mouse')
        return
      const box = boxAt(e.clientX, e.clientY)
      hover = box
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
      vel.multiplyScalar(Math.exp(-13 * dt))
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
          open = Math.max(0, 1 - timer / TUNE.close)
          if (timer >= TUNE.close) {
            if (target && !target.box.won) {
              const box = target.box
              // The pile might have settled further during closing.
              const stops = contacts(box.body!, box.size, pos, clawK, M.w, M.d)
              const touches = stops.filter(Boolean).length
              if (touches >= 2) {
                // The lifted box may support others, even on the opposite side.
                for (const other of boxes) {
                  if (!other.won)
                    other.body?.wakeUp()
                }
                target.stops = stops
                held = {
                  box,
                  grip: new Grip(box.body!, box.size, pos, touches),
                }
              }
              else {
                target = null
              }
            }
            state = 'up'
          }
          break
        case 'up':
          pos.y = Math.min(rest, pos.y + TUNE.lift * dt)
          if (pos.y >= rest) {
            state = held
              ? 'carry'
              : 'open'
            timer = 0
          }
          break
        case 'carry':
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
          if (timer > 0.2)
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
    // The wide shot shows the marquee and feet. When playing, move close enough
    // to see the pile even in portrait. Orbiting or zooming keeps that framing.
    const fullDist = FRONT + Math.max(1.35 / tanH, 0.86 / (tanH * aspect))
    const playDist = FRONT + Math.max(0.63 / tanH, 0.56 / (tanH * aspect))
    const prizeDist = FRONT + Math.max(0.9 / tanH, 0.88 / (tanH * aspect))
    const endAt = new THREE.Vector3()
    const endEye = new THREE.Vector3()
    const eye = new THREE.Vector3()
    const at = new THREE.Vector3()
    function view(dt: number): void {
      if (!manual && !stage.reduced) {
        const prizeAge = time - prizeAt
        if (keys.size)
          lastSteer = time
        const closer = !!(time - lastSteer < 1.25 || aim || (state !== 'intro' && state !== 'idle'))
        const approach = 1 - Math.exp(-dt * (closer ? 4 : 1.9))
        framing = lerp(framing, closer ? 1 : 0, approach)
        follow = smooth(0, DOOR_DELAY, prizeAge) * (1 - smooth(1.15, 1.95, prizeAge))
        pitch = lerp(0.065 + framing * 0.145, 0.055, follow)
      }
      // Make space for the nearer cabinet at an oblique angle, keeping the main playfield
      // centred when zoomed in or playing on a narrow portrait screen.
      const orbit = smooth(0.45, 1.25, Math.abs(yaw)) * (1 - framing) * smooth(0.6, 1, zoom)
      const pan = orbit * Math.sign(yaw) * 0.61 * smooth(0.72, 1.1, aspect)
      const d = Math.max(1.45, lerp(lerp(fullDist, playDist, framing), prizeDist, follow) * zoom * (1 + 0.105 * orbit))
      endAt.set(pan * Math.cos(yaw), lerp(1.21 + 0.075 * framing, 0.82, follow), -pan * Math.sin(yaw))
      endEye.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.max(0.12, endAt.y + Math.sin(pitch) * d), Math.cos(yaw) * Math.cos(pitch) * d)
      const k = ease(smooth(TUNE.pull[0], TUNE.pull[1], time))
      eye.lerpVectors(startEye, endEye, k)
      at.lerpVectors(startAt, endAt, k)
      camera.position.copy(eye)
      camera.lookAt(at)
      glareMap.repeat.set(0.82, 0.94)
      glareMap.offset.set(0.09 + Math.sin(yaw) * 0.08, 0.03 - pitch * 0.07)
    }

    function applyTheme(): void {
      pal = dark
        ? PALETTES.dark
        : PALETTES.light
      roomColor.set(pal.room)
      fog.color.copy(roomColor)
      bodyMat.color.set(pal.body)
      trimMat.color.set(pal.trim)
      hemi.intensity = pal.hemi
      sun.intensity = pal.sun
      lamp.intensity = pal.light
      floorMat.emissiveIntensity = dark ? 0.16 : 0.035
      glareMat.opacity = pal.glare * (1 - cover)
      paintBackdrop()
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material
        if (m && !Array.isArray(m) && m.userData.neon)
          (m as THREE.MeshBasicMaterial).color.copy(m.userData.neon).multiplyScalar(pal.neon)
      })
      renderer.toneMappingExposure = pal.exposure
      scene.environmentIntensity = pal.env
      if (bloom) {
        bloom.strength = pal.bloom[0]
        bloom.threshold = pal.bloom[1]
      }
    }
    applyTheme()
    stage.theme((now) => {
      dark = now
      applyTheme()
      arcade.setDark(dark)
      neighbours.forEach(cabinet => cabinet.setDark(dark))
      repaint(signTex, signCanvas(pal))
      repaint(backTex, backCanvas(pal))
      repaint(feltTex, feltCanvas(pal))
      repaint(carpetTex, carpetCanvas(pal))
      repaint(sideTex, sideCanvas(pal))
      repaint(bannerTex, bannerCanvas(pal))
      void stage.wait(0.35).then(() => {
        if (!stage.ended && !leaving && !freed) {
          printBoxes()
        }
      })
    })

    function setCover(v: number): void {
      cover = v
      backdropMat.opacity = v
      backdrop.visible = v > 0.001
      glareMat.opacity = pal.glare * (1 - v)
      glass.opacity = 0.05 * (1 - v)
      for (const cabinet of neighbours)
        cabinet.update(stage.reduced ? 0 : time, 1 - v)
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

    view(0)
    // Compile against the same target as the scene pass, so parallel compilation
    // warms up the correct output colour space. Leave the page visible until ready.
    if (composer)
      renderer.setRenderTarget(composer.readBuffer)
    await renderer.compileAsync(scene, camera)
    if (stage.ended)
      return
    renderer.setRenderTarget(null)
    // Wait for the first painted frame before fading in.
    let idle = false
    let stillFor = 0
    const resting = boxes.map(() => ({
      point: new CANNON.Vec3(),
      rotation: new CANNON.Quaternion(),
    }))
    let lastPhase = -1
    let slowFrames = 0
    let lowered = false
    stage.pacedFrame((frameDt) => {
      if (freed)
        return
      const dt = Math.min(frameDt, 1 / 20)
      if (leaving) {
        leave(dt)
        renderer.shadowMap.needsUpdate = cover < 1
        draw(dt)
        return
      }
      time += dt
      knocks = 0
      const falling = !physics || boxes.some(b => !b.won && b.body?.sleepState !== CANNON.Body.SLEEPING)
      idle = state === 'idle' && !keys.size && !aim && !held && !drag && !falling
        && vel.lengthSq() < 0.0001 && time - prizeAt > 2 && time > TUNE.pull[1]
      // Demand a sustained overrun before shedding effects, never a single shader warm-up.
      if (!lowered && time > TUNE.pull[1] && !idle) {
        slowFrames = frameDt > 0.026
          ? slowFrames + 1
          : Math.max(0, slowFrames - 2)
        if (slowFrames > 28) {
          lowered = true
          if (bloom)
            bloom.enabled = false
          if (fxaa)
            fxaa.enabled = false
          const small = Math.min(ratio, 1)
          renderer.setPixelRatio(small)
          composer?.setPixelRatio(small)
        }
      }
      if (time < 0.5 || !physics) {
        for (const box of boxes)
          box.piece.opacity = 1 - smooth(0.1, 0.4, time)
      }
      setCover(1 - smooth(TUNE.reveal[0], TUNE.reveal[1], time))
      view(dt)
      if (!physics && time >= TUNE.morph)
        fill()
      update(dt)
      renderer.shadowMap.needsUpdate = falling || !!held || time - prizeAt < 2
        || state !== 'idle' || !!aim || vel.lengthSq() > 0.0001

      if (physics) {
        if (falling || held) {
          world.step(1 / 120, dt, 8)
          // Compare poses over a whole contact window. Instantaneous angular
          // velocity spikes with tiny solver corrections, even in a settled pile.
          const settled = !held && boxes.every(({ body, size, won }, i) => {
            if (won)
              return true
            if (!body || body.position.y < FLOOR)
              return false
            const { point, rotation: q } = resting[i]!
            const r = body.quaternion
            const dot = r.x * q.x + r.y * q.y + r.z * q.z + r.w * q.w
            // Squared displacement at the corner of a cube rotated about its centre.
            const turn = 3 * size * size * Math.max(0, 1 - dot * dot)
            return body.position.distanceSquared(point) + turn < 0.014 ** 2
          })
          if (!settled) {
            boxes.forEach(({ body }, i) => {
              if (body) {
                resting[i]!.point.copy(body.position)
                resting[i]!.rotation.copy(body.quaternion)
              }
            })
            stillFor = 0
          }
          else {
            stillFor += dt
          }
          if (stillFor >= 0.32) {
            for (const box of boxes) {
              if (!box.won)
                box.body?.sleep()
            }
            stillFor = 0
          }
        }
        for (const box of boxes) {
          if (box.flight?.landed)
            continue
          const b = box.body!
          // Down the chute, then through the prize door onto the table.
          // The intro can end before the pile settles, especially with reduced motion.
          // Only a grip (or a box it dislodged) can score. Allow time for the fall.
          if (!box.won && !held && time - releasedAt > 1 && b.position.y < FLOOR - 0.1) {
            b.position.set(rand(0, M.w / 2 - box.size), TOP - box.size, rand(-0.2, 0.1))
            b.velocity.setZero()
            b.angularVelocity.setZero()
            b.wakeUp()
          }
          if (!box.won && b.position.y < FLOOR - 0.32) {
            if (held?.box === box)
              letGo()
            box.won = true
            world.removeBody(b)
            prizeAt = time
            sfx.prize()
            if (videoOf(box) && !aim)
              show(box, true)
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
              start: prizeAt + DOOR_DELAY,
              yaw: rand(-0.25, 0.25),
              landed: false,
            }
            won++
            repaint(counterTex, counterCanvas(won))
          }
          if (box.flight) {
            const f = box.flight
            const p = lim((time - f.start) / 0.78, 0, 1)
            box.mesh.visible = time > f.start
            const progress = smooth(0, 1, p)
            const turn = stage.reduced
              ? 0
              : 1 - progress
            box.mesh.position.lerpVectors(f.from, f.to, progress)
            if (!stage.reduced) {
              // Roll clear of the cabinet first, then arc around its corner.
              box.mesh.position.z = lerp(FRONT + 0.1, FRONT + 0.39, smooth(0, 0.38, p))
                + (f.to.z - FRONT - 0.39) * smooth(0.67, 1, p)
              box.mesh.position.y += Math.sin(Math.PI * p) * 0.32
            }
            box.mesh.rotation.set(turn * Math.PI * 2, f.yaw + turn * 1.2, 0)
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

      const selected = aim ?? (state === 'idle'
        ? hover
        : null)
      outline.visible = !!selected && !selected.won && !!selected.body
      if (selected && outline.visible) {
        outline.position.copy(selected.mesh.position)
        outline.quaternion.copy(selected.mesh.quaternion)
        outline.scale.copy(selected.mesh.scale).multiplyScalar(1.085)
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
      const sway = stage.reduced ? 0 : 0.20
      hub.rotation.z = lerp(hub.rotation.z, -vel.x * sway, 1 - Math.exp(-dt * 8))
      hub.rotation.x = lerp(hub.rotation.x, vel.y * sway, 1 - Math.exp(-dt * 8))
      for (const [i, p] of prongs.entries()) {
        const aperture = Math.max(open, target?.stops[i] ?? 0)
        const { spread, inward } = pose(Math.min(aperture, wallLimit(pos, clawK, M.w, M.d, i)))
        p.pivot.rotation.x = -spread
        p.elbow.rotation.x = inward
      }
      stick.rotation.z = -lim(vel.x / TUNE.move, -1, 1) * 0.45
      stick.rotation.x = lim(vel.y / TUNE.move, -1, 1) * 0.45
      button.position.y = state !== 'idle' && state !== 'intro'
        ? 0.036
        : 0.045
      ring.visible = stage.reduced || state !== 'idle' || Math.sin(time * 5) > -0.3
      // Share the flight clock. The flap opens ahead of the prize, holds, then rebounds.
      const age = time - prizeAt - DOOR_DELAY
      const kick = smooth(-0.18, -0.02, age) * (1 - smooth(0.12, 0.43, age))
      const rebound = age > 0.43 && age < 1 && !stage.reduced
        ? Math.exp(-8 * (age - 0.43)) * Math.sin(24 * (age - 0.43)) * 0.18
        : 0
      flap.rotation.x = -1.45 * kick - rebound
      const glow = age < 0.78
      doorLight.color.set(glow ? '#4dff9a' : '#1f4a33').multiplyScalar(glow ? 2.5 : 1)
      mouthMat.color.setRGB(1, 0.82, 0.25).multiplyScalar((1.1 + (stage.reduced
        ? 0
        : 0.35 * Math.sin(time * 3))) * pal.neon)
      const phase = stage.reduced
        ? 0
        : Math.floor(time * 6)
      if (phase !== lastPhase) {
        lastPhase = phase
        bulbMats.forEach((m, i) => m.emissiveIntensity = (i + phase) % 3 === 0
          ? 0.12
          : dark ? 1.6 : 3.2)
      }
      if (!stage.reduced) {
        for (const [i, st] of stars.entries())
          st.rotation.y = Math.sin(time * 1.3 + i) * 0.35
      }

      // The screen pops up while a video plays and folds away when it stops.
      screenUp += ((showing && screen.visible
        ? 1
        : 0) - screenUp) * Math.min(1, dt * 8)
      screen.scale.set(1, Math.max(0.001, screenUp), 1)
      filmMat.opacity = screenUp
      if (screenUp < 0.002 && !showing)
        screen.visible = false

      draw(dt)
      if (canvas.style.opacity !== '1')
        canvas.style.opacity = '1'
    }, () => {
      if (drag || keys.size || time - zoomAt <= 0.2)
        return 0
      return idle && !aim && !leaving
        ? 30
        : 60
    })

    return async (instant) => {
      film.pause()
      outline.visible = false
      sfx.run(0, 0)
      if (!instant && !stage.ended && !stage.reduced && !stage.skip.aborted) {
        for (const box of boxes)
          box.mesh.visible = true
        // The canvas's opacity follows the frames from here.
        canvas.style.transition = 'none'
        await new Promise<void>((resolve) => {
          let timeout: ReturnType<typeof setTimeout>
          const done = (): void => {
            clearTimeout(timeout)
            stage.skip.removeEventListener('abort', done)
            resolve()
          }
          timeout = setTimeout(done, TUNE.exit * 1000 + 1500)
          stage.skip.addEventListener('abort', done, { once: true })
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
        })
      }
      sfx.dispose()
      film.removeAttribute('src')
      film.load()
      free()
    }
  },
}

export default claw
