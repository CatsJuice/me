import type { MessageKey } from '../data/i18n'
import type { Piece } from './stage'
import type { Egg } from './types'
import * as THREE from 'three'
import { t } from '../core/i18n'
import { snapshots } from './snapshot'

/**
 * A card show. The page's cards fly together into a deck of playing cards (each keeps its own
 * picture, framed on a card face with a rank and a suit), and the deck does its flourishes, one after
 * another, round and round: the riffle, the fan, the spring, the waterfall, a ribbon spread turned
 * over and back, the Sybil cut, and a tornado. A click goes straight on to the next; the deck leans
 * toward the pointer.
 *
 * Like the card city it starts and ends as an exact copy of the page: each card is first its own
 * snapshot, where it is on the page, and turns into a playing card on the way to the deck (and
 * back into itself on the way home).
 */

const TUNE = {
  /** A playing card, CSS px, and its corner radius. */
  card: [128, 179],
  radius: 10,
  /** Field of view, deg: the page itself sits at z = 0, filling the screen. */
  fov: 40,
  /** Each card's step in a squared deck, px: across, down, up toward the eye. */
  stack: [0.08, 0, 0.74],
  /** Where the deck sits, px from the middle of the screen (up). */
  deckY: -10,
} as const

const RANKS = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
]
const SUITS = ['♠', '♥', '♣', '♦']
const FONT = 'ui-serif, "New York", Georgia, "Times New Roman", serif'

type Ease = (k: number) => number
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
function smooth(a: number, b: number, v: number): number {
  const k = clamp((v - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}
const easeInOut: Ease = k => k < 0.5
  ? 4 * k * k * k
  : 1 - (-2 * k + 2) ** 3 / 2
const easeOut: Ease = k => 1 - (1 - k) ** 3
const easeIn: Ease = k => k * k * k
const rand = (a: number, b: number): number => a + Math.random() * (b - a)

/** Where a card is: centre (px from the screen's middle, y up, z toward the eye), tilt, flip (π: face down), spin, and how far it has turned from the page's card into a playing card (0–1). */
interface Pose { x: number, y: number, z: number, rx: number, ry: number, rz: number, m: number, s: number }

interface Tween {
  card: Card
  from: Pose | null
  /** Where to; what isn't given stays as it is when the tween sets off. */
  want: Partial<Pose>
  to: Pose | null
  delay: number
  dur: number
  t: number
  ease: Ease
  /** How high it lifts on the way, px toward the eye. */
  arc: number
  /** The part of the way over which it turns into (or back out of) a playing card. */
  morph: [number, number]
  start?: () => void
  done: () => void
  over?: boolean
}

interface Card {
  depth: number
  lift: number
  piece: Piece
  group: THREE.Group
  front: THREE.MeshBasicMaterial
  back: THREE.MeshBasicMaterial
  pic: THREE.Mesh
  picMat: THREE.MeshBasicMaterial
  face: THREE.Mesh
  rear: THREE.Mesh
  /** The page's card, in this world: centre and size. */
  home: { x: number, y: number, w: number, h: number }
  /** The picture's size on the playing card. */
  inset: { w: number, h: number }
  pose: Pose
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return [
    c,
    c.getContext('2d')!,
  ]
}

function texture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

/** A rounded rectangle on the origin, its UVs 0–1 across it. */
function cardGeometry(w: number, h: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -h / 2
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + h - r)
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h)
  s.quadraticCurveTo(x, y + h, x, y + h - r)
  s.lineTo(x, y + r)
  s.quadraticCurveTo(x, y, x + r, y)
  const g = new THREE.ShapeGeometry(s, 6)
  const uv = g.attributes.uv as THREE.BufferAttribute
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5)
  return g
}

/** A small bevel keeps the sheets legible where they overlap. */
function paper(ctx: CanvasRenderingContext2D): void {
  const [w, h] = TUNE.card
  const stock = ctx.createLinearGradient(0, 0, w, h)
  stock.addColorStop(0, '#FFFDF6')
  stock.addColorStop(0.55, '#FBF8F1')
  stock.addColorStop(1, '#F0E8DA')
  ctx.fillStyle = stock
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, TUNE.radius)
  ctx.fill()
  ctx.strokeStyle = 'rgba(73, 50, 31, 0.26)'
  ctx.lineWidth = 0.8
  ctx.stroke()
}

/**
 * The back of every card: little round avatars tiled on pink, every other one upside down (so the
 * back is the same either way up), in a red rule, with a plaque in the middle: CATSJUICE, oooo.so.
 */
function backFace(avatar: HTMLImageElement | null): HTMLCanvasElement {
  const [w, h] = TUNE.card
  const k = 3
  const [c, ctx] = canvas2d(w * k, h * k)
  ctx.scale(k, k)
  const cx = w / 2
  const cy = h / 2
  const red = '#D9475F'
  paper(ctx)

  const m = 6
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(m, m, w - m * 2, h - m * 2, 5)
  ctx.clip()
  ctx.fillStyle = '#F3C6CB'
  ctx.fillRect(0, 0, w, h)
  // the tiles: a half-drop grid
  const r = 9.5
  const gx = 24
  const gy = 21
  for (let j = -1; j * gy < h + gy; j++) {
    for (let i = -1; i * gx < w + gx; i++) {
      ctx.save()
      ctx.translate(i * gx + (j % 2
        ? gx / 2
        : 0) + 4, j * gy + 6)
      if ((i + j) % 2)
        ctx.rotate(Math.PI)
      ctx.fillStyle = '#FBE3E5'
      ctx.beginPath()
      ctx.arc(0, 0, r + 1.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.clip()
      ctx.fillStyle = '#F7D9D6'
      ctx.fillRect(-r, -r, r * 2, r * 2)
      if (avatar) {
        // the face sits a little high in the picture
        const s = r * 2.15
        ctx.drawImage(avatar, -s / 2, -s * 0.47, s, s)
      }
      ctx.restore()
    }
  }
  ctx.restore()

  ctx.strokeStyle = red
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(m + 3, m + 3, w - m * 2 - 6, h - m * 2 - 6, 3)
  ctx.stroke()

  ctx.strokeStyle = '#AB792E'
  ctx.lineWidth = 0.62
  ctx.beginPath()
  ctx.roundRect(m - 1.4, m - 1.4, w - m * 2 + 2.8, h - m * 2 + 2.8, 6)
  ctx.stroke()
  // the plaque
  ctx.strokeStyle = red
  ctx.lineWidth = 1
  ctx.fillStyle = '#FBF8F1'
  ctx.beginPath()
  ctx.roundRect(cx - 34, cy - 13, 68, 26, 13)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#B42645'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 9px ${FONT}`
  ctx.fillText('CATSJUICE', cx, cy - 3)
  ctx.font = `italic 6px ${FONT}`
  ctx.fillText('oooo.so', cx, cy + 6)
  return c
}

/** The avatar, for the backs of the cards; null if it doesn't come. */
function loadAvatar(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = '/imgs/catsjuice-avatar.jpg'
  })
}

/** A card's face: cream, its rank and suit in two corners, a frame where its picture goes. */
function frontFace(rank: string, suit: string, inset: { w: number, h: number }, k: number): HTMLCanvasElement {
  const [w, h] = TUNE.card
  const [c, ctx] = canvas2d(w * k, h * k)
  ctx.scale(k, k)
  paper(ctx)
  const red = suit === '♥' || suit === '♦'
  ctx.fillStyle = red
    ? '#C0263A'
    : '#1F1D24'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const corner = (): void => {
    ctx.font = `700 15px ${FONT}`
    ctx.fillText(rank, 11, 13)
    ctx.font = `13px ${FONT}`
    ctx.fillText(suit, 11, 27)
  }
  corner()
  ctx.save()
  ctx.translate(w, h)
  ctx.rotate(Math.PI)
  corner()
  ctx.restore()
  // the picture's frame, and a gold rule round it
  ctx.strokeStyle = red
    ? 'rgba(192, 38, 58, 0.55)'
    : 'rgba(31, 29, 36, 0.45)'
  ctx.lineWidth = 0.8
  const x = (w - inset.w) / 2 - 3
  const y = (h - inset.h) / 2 - 3
  ctx.strokeRect(x, y, inset.w + 6, inset.h + 6)
  ctx.fillStyle = '#B58C52'
  for (const side of [1, -1]) {
    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.scale(side, side)
    ctx.translate(-w / 2, -h / 2)
    ctx.fillRect(x - 1, y - 1, 10, 1.6)
    ctx.fillRect(x - 1, y - 1, 1.6, 10)
    if (y > 28) {
      ctx.font = `12px ${FONT}`
      ctx.fillText(suit, w / 2, y / 2)
    }
    ctx.restore()
  }
  return c
}

const magic: Egg = {
  id: 'magic',
  hint: 'eggHintMagic',
  touchHint: 'eggHintTouchMagic',
  stillHint: 'eggHintStillMagic',
  async start(stage) {
    const { width: W, height: H } = stage
    const [CW, CH] = TUNE.card
    const all = stage.pieces(['card', 'text'])
    const lent = all.filter(p => p.kind === 'card' || p.el.matches('.job'))
    const labels = all.filter(p => !lent.includes(p))
    if (lent.length < 3)
      return stage.end()
    const sfx = stage.sfx()

    // ———— Snapshots ————
    // (kept from the last egg that took them, when the card still looks the same)
    const [shots, avatar] = await Promise.all([
      snapshots(lent, stage.signal),
      loadAvatar(),
    ])
    if (stage.ended)
      return

    // ———— Canvas and scene ————
    const bar = document.querySelector<HTMLElement>('.bar')
    if (bar)
      stage.style(bar, { 'z-index': '75' })
    stage.hide('.bar-name, .bar-actions > :not(#egg, #sound)')

    // the stage lights go down a little round the edges
    const veil = document.createElement('div')
    veil.className = 'egg-layer'
    veil.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:69;opacity:0;transition:opacity 260ms cubic-bezier(.23,1,.32,1);background:radial-gradient(ellipse at 48% 42%, ${stage.dark
      ? 'rgba(109,81,65,.24), rgba(5,8,16,.76)'
      : 'rgba(255,251,236,.52), rgba(97,69,47,.23)'});`
    document.body.append(veil)

    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;z-index:70;opacity:0;transition:opacity 0.3s ease;touch-action:none;`
    document.body.append(canvas)

    // what the magician says
    const say = document.createElement('div')
    say.className = 'egg-layer'
    say.style.cssText = `position:fixed;left:0;right:0;top:11vh;z-index:71;pointer-events:none;box-sizing:border-box;padding:0 24px;text-align:center;font:italic 500 clamp(19px, 5.2vw, 28px)/1.25 ${FONT};text-wrap:balance;letter-spacing:0.01em;color:${stage.dark
      ? '#F3EEE4'
      : '#1F1D24'};text-shadow:0 2px 18px ${stage.dark
      ? 'rgba(0,0,0,0.8)'
      : 'rgba(255,255,255,0.9)'};opacity:0;transform:translateY(4px);transition:opacity 190ms ease-out, transform 240ms cubic-bezier(.23,1,.32,1);`
    document.body.append(say)
    stage.signal.addEventListener('abort', () => {
      veil.remove()
      say.remove()
      canvas.remove()
    }, { once: true })
    function speak(key: MessageKey | null): void {
      if (!key) {
        say.style.opacity = '0'
        say.style.transform = stage.reduced ? 'none' : 'translateY(4px)'
        return
      }
      say.textContent = t(key)
      say.style.opacity = '1'
      say.style.transform = 'none'
    }

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'default',
      })
    }
    catch {
      return stage.end()
    }
    const ratio = Math.min(devicePixelRatio || 1, stage.maxDpr, Math.sqrt(3.2e6 / (W * H)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(W, H, false)
    renderer.setClearColor(0x000000, 0)
    renderer.toneMapping = THREE.NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap

    const scene = new THREE.Scene()
    const textures: THREE.Texture[] = []
    const keep = <T extends THREE.Texture>(tex: T): T => {
      textures.push(tex)
      return tex
    }
    // The page at z = 0, 1 unit = 1 px, filling the screen exactly; y up.
    const fov = TUNE.fov
    const dist = H / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2))
    const camera = new THREE.PerspectiveCamera(fov, W / H, dist * 0.15, dist * 3)
    camera.position.set(0, 0, dist)
    camera.lookAt(0, 0, 0)

    // the cloth, only where the cards' shadows fall on it
    const sun = new THREE.DirectionalLight(0xFFFFFF, 1)
    sun.position.set(-260, 420, 1200)
    sun.castShadow = true
    const shadowSize = stage.maxDpr < 2 || Math.min(W, H) < 540
      ? 1024
      : 2048
    sun.shadow.mapSize.set(shadowSize, shadowSize)
    const sc = sun.shadow.camera
    sc.left = -W / 2 - 200
    sc.right = W / 2 + 200
    sc.top = H / 2 + 200
    sc.bottom = -H / 2 - 200
    sc.near = 100
    sc.far = 3000
    sun.shadow.radius = 6
    sun.shadow.bias = -0.0005
    scene.add(sun, sun.target)
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0 })
    const table = new THREE.Mesh(new THREE.PlaneGeometry(W * 3, H * 3), shadowMat)
    table.receiveShadow = true

    // ———— The cards ————
    // All on a rig, with the cloth: the page's own plane to begin and end with, it tips back once the
    // show is on, to be looked at across a table, and leans a little toward the pointer.
    const rig = new THREE.Group()
    rig.add(table)
    scene.add(rig)
    const TILT = 0.72
    let tilt = 0
    /** While cards stand up (the tornado), they're drawn by distance from the eye, not height off the table. */
    let upright = false
    const seen = new THREE.Vector3()
    const eye = new THREE.Vector3()
    const light = new THREE.Vector3()
    const inverseRig = new THREE.Quaternion()
    const normal = new THREE.Vector3()
    const bodyGeo = cardGeometry(CW, CH, TUNE.radius)
    // A single shadow-only batch lets us skip the hidden ink, back and photo independently.
    const casters = new THREE.InstancedMesh(bodyGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), lent.length)
    casters.castShadow = true
    casters.frustumCulled = false
    casters.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    casters.layers.set(1)
    sc.layers.set(1)
    rig.add(casters)
    const printScale = Math.min(W, H) < 540 || ratio <= 1
      ? 2
      : 3
    const picGeo = new THREE.PlaneGeometry(1, 1)
    const backTex = keep(texture(backFace(avatar)))
    const order = lent.map((_, i) => i).sort(() => Math.random() - 0.5)
    const cards: Card[] = lent.map((p, i) => {
      const shot = shots[i]
      const home = {
        x: p.home.x - W / 2,
        y: H / 2 - p.home.y,
        w: p.home.w,
        h: p.home.h,
      }
      // the picture on the playing card: as big as fits in the face, the card's own shape
      const room = { w: CW - 22, h: CH - 58 }
      const fit = Math.min(room.w / home.w, room.h / home.h)
      const inset = { w: home.w * fit, h: home.h * fit }
      const n = order[i]!
      // Cards lie almost on top of each other, so no depth test: they're drawn in order of height
      // instead (see `layer`), like cards on a table.
      const flat = { transparent: true, depthTest: false, depthWrite: false }
      const front = new THREE.MeshBasicMaterial({
        map: keep(texture(frontFace(RANKS[n % 13]!, SUITS[Math.floor(n / 13) % 4]!, inset, printScale))),
        ...flat,
      })
      const back = new THREE.MeshBasicMaterial({ map: backTex, ...flat })
      const picMat = new THREE.MeshBasicMaterial({ alphaTest: 0.5, ...flat })
      if (shot)
        picMat.map = keep(texture(shot))
      else
        picMat.color.set(0xDDDDDD)
      const group = new THREE.Group()
      const face = new THREE.Mesh(bodyGeo, front)
      const rear = new THREE.Mesh(bodyGeo, back)
      rear.rotation.y = Math.PI
      rear.position.z = -0.12
      const pic = new THREE.Mesh(picGeo, picMat)
      pic.position.z = 0.12
      group.add(face, rear, pic)
      rig.add(group)
      return {
        depth: 0,
        lift: 0,
        piece: p,
        group,
        front,
        back,
        pic,
        picMat,
        face,
        rear,
        home,
        inset,
        pose: {
          x: home.x,
          y: home.y,
          z: 0,
          rx: 0,
          ry: 0,
          rz: 0,
          m: 0,
          s: 1,
        },
      }
    })

    const matrix = new THREE.Matrix4()
    function apply(c: Card, nod: number): void {
      const { x, y, z, rx, ry, rz, m, s } = c.pose
      const lift = c.lift * CH * s * 0.32
      const raisedX = x - Math.sin(rz) * lift
      const sideLimit = Math.max(0, W * 0.41 - CH * s * 0.56)
      c.group.position.set(lerp(raisedX, clamp(raisedX, -sideLimit, sideLimit), c.lift), y + Math.cos(rz) * lift, z + lift)
      c.group.rotation.set(rx + nod + tilt * c.lift * 0.68, ry, rz * (1 - 0.8 * c.lift), 'ZYX')
      c.group.scale.setScalar(s * (1 + c.lift * 0.14))
      const { w, h } = c.home
      const sx = lerp(w / CW, 1, m)
      const sy = lerp(h / CH, 1, m)
      c.face.scale.set(sx, sy, 1)
      c.rear.scale.copy(c.face.scale)
      c.pic.scale.set(lerp(w, c.inset.w, m), lerp(h, c.inset.h, m), 1)
      const show = smooth(0, 0.45, m)
      c.front.opacity = show
      c.back.opacity = show
      // Cull against the eye in rig space, including perspective at the edges of the fan.
      normal.set(0, 0, 1).applyQuaternion(c.group.quaternion)
      const facing = normal.dot(seen.subVectors(eye, c.group.position))
      c.face.visible = show > 0 && facing >= 0
      c.rear.visible = show > 0 && facing < 0
      c.pic.visible = facing >= 0
      const incidence = Math.abs(normal.dot(light))
      const shade = 0.69 + 0.35 * incidence
      c.front.color.setScalar(shade)
      c.back.color.setScalar(shade)
      if (show > 0 && c.group.position.z < 160) {
        matrix.compose(c.group.position, c.group.quaternion, c.group.scale).scale(c.face.scale)
        casters.setMatrixAt(casters.count++, matrix)
      }
    }
    const byHeight = cards.slice()
    function layer(): void {
      for (const c of cards) {
        c.depth = upright
          ? seen.copy(c.group.position).applyQuaternion(rig.quaternion).z
          : c.group.position.z
      }
      byHeight.sort((a, b) => a.depth - b.depth)
      byHeight.forEach((c, i) => {
        c.face.renderOrder = c.rear.renderOrder = i * 2 + 1
        c.pic.renderOrder = i * 2 + 2
        // A narrow strip of contact shade separates the individual sheets of each packet.
        const above = byHeight[i + 1]
        if (!above || upright || c.pose.m < 1)
          return
        const a = above.group.position
        const p = c.group.position
        const overlap = (1 - smooth(0, 48 * c.pose.s, Math.hypot(a.x - p.x, a.y - p.y))) * (1 - smooth(1, 20, a.z - p.z))
        c.front.color.multiplyScalar(1 - 0.19 * overlap)
        c.back.color.multiplyScalar(1 - 0.32 * overlap)
      })
    }

    // ———— Moving them ————
    let tweens: Tween[] = []
    let fanOpen = false
    let finger: { id: number, x: number, y: number, moved: boolean } | null = null
    let inspectUntil = 0
    let dirty = true
    let selected: Card | null = null
    let leaving = false
    function move(card: Card, to: Partial<Pose>, dur: number, opts: { delay?: number, ease?: Ease, arc?: number, morph?: [number, number], start?: () => void, home?: boolean } = {}): Promise<void> {
      // A cancelled ripple can still queue a continuation. Never replace a trip home with it.
      if (leaving && !opts.home)
        return Promise.resolve()
      const old = tweens.findIndex(tw => tw.card === card)
      if (old >= 0)
        tweens.splice(old, 1)[0]!.done()
      return new Promise((resolve) => {
        tweens.push({
          card,
          from: null,
          want: to,
          to: null,
          delay: opts.delay ?? 0,
          dur,
          t: 0,
          ease: opts.ease ?? easeInOut,
          arc: opts.arc ?? 0,
          morph: opts.morph ?? [0, 1],
          start: opts.start,
          done: resolve,
        })
      })
    }
    function run(step: number): void {
      for (const tw of tweens) {
        tw.t += step
        if (tw.t < tw.delay)
          continue
        if (!tw.from || !tw.to) {
          tw.from = { ...tw.card.pose }
          tw.to = {
            ...tw.card.pose,
            ...tw.want,
          }
          tw.start?.()
        }
        const k = clamp((tw.t - tw.delay) / tw.dur, 0, 1)
        const e = tw.ease(k)
        const f = tw.from
        const to = tw.to
        const p = tw.card.pose
        p.x = lerp(f.x, to.x, e)
        p.y = lerp(f.y, to.y, e)
        p.z = lerp(f.z, to.z, e) + Math.sin(Math.PI * k) * tw.arc
        p.rx = lerp(f.rx, to.rx, e)
        p.ry = lerp(f.ry, to.ry, e)
        p.rz = lerp(f.rz, to.rz, e)
        p.m = lerp(f.m, to.m, smooth(tw.morph[0], tw.morph[1], k))
        p.s = lerp(f.s, to.s, e)
        if (k >= 1) {
          tw.over = true
          tw.done()
        }
      }
      // (not by time: (t - delay) / dur can come out a hair under 1 when t >= delay + dur)
      tweens = tweens.filter(tw => !tw.over)
    }
    const together = (ps: Promise<void>[]): Promise<void> => Promise.all(ps).then(() => {})

    // ———— The deck ————
    // A size to look right on the tipped table; smaller on a small screen.
    const S = clamp(Math.min(W / 1000, H / 860) * 1.5, 0.6, 1.35)
    // Leave headroom for a raised card even on a short landscape display.
    const fanSize = Math.min(S, H / 655, W / 640)
    let deck: Card[] = [...cards].sort(() => Math.random() - 0.5)
    const n = deck.length
    const [SX, SY, SZ] = TUNE.stack
    const jitter = new Map(cards.map(c => [
      c,
      {
        x: rand(-0.8, 0.8),
        y: rand(-0.8, 0.8),
        r: rand(-0.012, 0.012),
      },
    ]))
    /** The k-th card up a squared deck at (x, y), face down unless said otherwise. */
    function inDeck(k: number, x = 0, y: number = TUNE.deckY, turn = 0, faceDown = true): Pose {
      return {
        x: x + k * SX,
        y: y + k * SY,
        z: 2 + k * SZ,
        rx: 0,
        ry: faceDown
          ? Math.PI
          : 0,
        rz: turn,
        m: 1,
        s: S,
      }
    }
    function squared(k: number, c: Card, loose = 1, x = 0, y: number = TUNE.deckY): Partial<Pose> {
      const j = jitter.get(c)!
      const p = inDeck(k, x, y)
      return {
        ...p,
        x: p.x + j.x * loose,
        y: p.y + j.y * loose,
        rz: j.r * loose,
      }
    }
    let lastSnap = 0
    function snap(): void {
      const now = performance.now()
      if (now - lastSnap > 18) {
        lastSnap = now
        sfx.snap()
      }
    }
    /** Squares the deck up where it is (or at x, y). */
    function square(dur = 0.25, x = 0, y: number = TUNE.deckY): Promise<void> {
      return together(deck.map((c, k) => move(c, squared(k, c, 1, x, y), dur, { ease: easeOut })))
    }

    /** Something driven by hand each frame for a while, not by tweens: k goes 0 to 1. */
    interface Drive { t: number, dur: number, ease: Ease, f: (k: number) => void, done: () => void, over?: boolean }
    let drives: Drive[] = []
    function drive(dur: number, f: (k: number) => void, ease: Ease = easeInOut): Promise<void> {
      return new Promise((resolve) => {
        if (leaving) {
          resolve()
          return
        }
        drives.push({ t: 0, dur, ease, f, done: resolve })
      })
    }

    // ———— The flourishes ————
    /** The riffle: cut in two, tipped toward each other, and let fall in together. */
    async function riffle(): Promise<void> {
      const cut = Math.round(n / 2 + rand(-2, 2))
      const left = deck.slice(0, cut)
      const right = deck.slice(cut)
      const gap = CW * 0.62 * S
      await together([
        ...left.map((c, k) => move(c, {
          ...inDeck(k, -gap, TUNE.deckY, 0.1),
          rx: -0.12,
        }, 0.32)),
        ...right.map((c, k) => move(c, {
          ...inDeck(k, gap, TUNE.deckY, -0.1),
          rx: -0.12,
        }, 0.32, { delay: 0.04 })),
      ])
      if (leaving)
        return
      const merged: Card[] = []
      let a = 0
      let b = 0
      let fromLeft = Math.random() < 0.5
      while (a < left.length || b < right.length) {
        const take = 1 + Math.floor(Math.random() * 2.2)
        for (let i = 0; i < take; i++) {
          if (fromLeft && a < left.length)
            merged.push(left[a++]!)
          else if (!fromLeft && b < right.length)
            merged.push(right[b++]!)
        }
        fromLeft = !fromLeft
      }
      await together(merged.map((c, k) => move(c, squared(k, c, 1.6), 0.16, {
        delay: 0.12 + k * 0.026,
        ease: easeOut,
        arc: 5,
        start: snap,
      })))
      deck = merged
      if (leaving)
        return
      await stage.wait(0.08)
      await square(0.18)
    }

    /** The fan: spread round in one hand, face up, a ripple along it, and shut again. */
    async function fan(): Promise<void> {
      const spread = Math.min(Math.PI * 0.85, 0.16 * n)
      const R = Math.min(CH * fanSize * 1.18, W * 0.26)
      const pivot = Math.min(-R * 0.74, H * 0.26 - R - CH * fanSize * 0.9)
      const at = (k: number): number => lerp(spread / 2, -spread / 2, n > 1
        ? k / (n - 1)
        : 0.5)
      const pose = (k: number, lift = 0): Partial<Pose> => {
        const a = at(k)
        return {
          x: -Math.sin(a) * (R + lift),
          y: pivot + Math.cos(a) * (R + lift),
          z: 2 + k * 0.6,
          rx: 0,
          ry: 0,
          rz: a,
          m: 1,
          s: fanSize,
        }
      }
      if (stage.reduced) {
        deck.forEach((c, k) => Object.assign(c.pose, pose(k)))
        fanOpen = true
        dirty = true
        return
      }
      // the deck to the pivot, and open
      await together(deck.map((c, k) => move(c, {
        ...squared(k, c),
        y: pivot + R,
      }, 0.3)))
      if (leaving)
        return
      await together(deck.map((c, k) => move(c, pose(k), 0.75, { delay: k * 0.014, ease: easeOut })))
      if (leaving)
        return
      fanOpen = true
      // a ripple, one way and back
      for (const dir of [1, -1]) {
        await together(deck.map((c, k) => {
          const i = dir > 0
            ? k
            : n - 1 - k
          return move(c, pose(k, CH * fanSize * 0.14), 0.2, { delay: i * 0.025, ease: easeOut })
            .then(() => move(c, pose(k), 0.28, { ease: easeInOut }))
        }))
        if (leaving)
          return
      }
      await pause(1.1)
      // Touch scrubbing holds the fan open through the gesture and a short reading pause.
      while (inspecting())
        await pause(0.12)
      fanOpen = false
      finger = null
      selected = null
      if (leaving)
        return
      // shut from the right, face down again
      await together(deck.map((c, k) => move(c, {
        ...squared(k, c),
        y: pivot + R,
        rz: at(0) * 0.3,
      }, 0.55, { delay: (n - 1 - k) * 0.01, ease: easeInOut })))
      if (leaving)
        return
      await square(0.35)
    }

    /** The spring: the deck squeezed and sprung from one hand to the other, and back. */
    async function spring(): Promise<void> {
      const reach = Math.min(W * 0.3, 360 * S)
      await square(0.35, -reach)
      for (const to of [reach, -reach]) {
        if (leaving)
          return
        // squeezed: bowed a little
        await together(deck.map(c => move(c, { rx: -0.25 }, 0.18)))
        // top card first; it lands at the bottom
        const from = [...deck].reverse()
        await together(from.map((c, i) => move(c, {
          ...squared(i, c, 1.4, to),
          rx: 0,
        }, 0.42, {
          delay: i * 0.022,
          arc: 220 * S,
          ease: easeInOut,
          start: snap,
        })))
        deck = from
      }
      if (leaving)
        return
      await square(0.4)
    }

    /** The waterfall: the deck held high over the table, and let go of a card at a time from the bottom. */
    async function waterfall(): Promise<void> {
      await together(deck.map((c, k) => move(c, {
        ...squared(k, c),
        z: CH * S * 1.7 + k * SZ,
        rx: 0.2,
      }, 0.5, { ease: easeOut })))
      if (leaving)
        return
      await together(deck.map((c, k) => move(c, {
        ...squared(k, c, 2.5),
        x: Math.sin(k * 0.7) * 6,
      }, 0.38, {
        delay: k * 0.045,
        ease: easeIn,
        start: snap,
      })))
      if (leaving)
        return
      await square(0.2)
    }

    /** Spread along the table, face down; turned over with a sweep, and back with another. */
    async function ribbon(): Promise<void> {
      const span = Math.min(W * 0.86, n * 34 * S + CW * S)
      const xAt = (k: number): number => lerp(-span / 2 + CW * S / 2, span / 2 - CW * S / 2, n > 1
        ? k / (n - 1)
        : 0.5)
      const y = TUNE.deckY - 20
      await together(deck.map((c, k) => move(c, {
        x: xAt(k),
        y,
        z: 2 + k * 0.6,
        rz: 0,
        rx: 0,
      }, 0.6, { delay: 0.1 + k * 0.012, ease: easeOut })))
      if (leaving)
        return
      // one card pushed over turns them all, like dominoes
      await together(deck.map((c, k) => move(c, { ry: 0 }, 0.34, { delay: k * 0.035, arc: 26 * S, start: snap })))
      if (leaving)
        return
      await stage.wait(0.6)
      await together(deck.map((c, k) => move(c, { ry: Math.PI }, 0.34, { delay: (n - 1 - k) * 0.035, arc: 26 * S })))
      if (leaving)
        return
      // swept up from the left
      await together(deck.map((c, k) => move(c, squared(k, c), 0.5, { delay: k * 0.015, ease: easeInOut })))
    }

    /** The Sybil cut: the deck in four packets, turning round each other, and back in a new order. */
    async function sybil(): Promise<void> {
      const parts = 4
      const size = Math.ceil(n / parts)
      const packets = Array.from({ length: parts }, (_, i) => deck.slice(i * size, (i + 1) * size))
      const r = CH * S * 0.62
      const spot = (slot: number): [number, number] => {
        const a = Math.PI / 2 + slot * Math.PI / 2
        return [
          Math.cos(a) * r * 1.25,
          TUNE.deckY + Math.sin(a) * r,
        ]
      }
      const place = (slot: number[], dur: number, lift: number): Promise<void> => together(packets.flatMap((pk, i) => {
        const [x, y] = spot(slot[i]!)
        return pk.map((c, k) => move(c, {
          ...squared(k, c, 1, x, y),
          z: 2 + slot[i]! * 6 + k * SZ,
          rz: (slot[i]! % 2 === 0
            ? 0.12
            : -0.12),
        }, dur, { delay: i * 0.06, arc: lift, ease: easeInOut }))
      }))
      const slots = [0, 1, 2, 3]
      await place(slots, 0.5, 30)
      for (let turn = 1; turn <= 3; turn++) {
        if (leaving)
          return
        await stage.wait(0.08)
        await place(slots.map(s => (s + turn) % 4), 0.42, 50)
      }
      if (leaving)
        return
      // back together, the packets in the order they're in now
      const order = [0, 1, 2, 3].sort((a, b) => ((b + 3) % 4) - ((a + 3) % 4))
      deck = order.flatMap(i => packets[i]!)
      await together(deck.map((c, k) => move(c, squared(k, c), 0.4, {
        delay: k * 0.006,
        arc: 20,
        start: k % 6 === 0
          ? snap
          : undefined,
      })))
    }

    /** The tornado: the cards stood up in a spiral on the table, spun round it, and back down into a deck. */
    async function tornado(): Promise<void> {
      const turns = 2.2
      const r = Math.min(W * 0.26, H * 0.22, 230)
      const h = Math.min(H * 0.28, 240)
      // Stood up (rx), and turned (rz) to face out from the middle: on the table, (sin a, -cos a).
      const helix = (k: number, spin: number): Partial<Pose> => {
        const u = n > 1
          ? k / (n - 1)
          : 0.5
        const a = u * Math.PI * 2 * turns + spin
        return {
          x: Math.sin(a) * r,
          y: TUNE.deckY - H * 0.14 - Math.cos(a) * r,
          z: CH * S * 0.31 + u * h,
          rx: Math.PI / 2,
          ry: 0,
          rz: a,
          m: 1,
          s: S * 0.62,
        }
      }
      upright = true
      await together(deck.map((c, k) => move(c, helix(k, 0), 0.9, { delay: k * 0.02, ease: easeOut })))
      if (leaving)
        return
      // spun twice round, faster and slower
      await drive(3.4, (k) => {
        deck.forEach((c, i) => Object.assign(c.pose, helix(i, k * Math.PI * 4)))
      })
      if (leaving)
        return
      for (const c of deck)
        c.pose.rz -= Math.round(c.pose.rz / (Math.PI * 2)) * Math.PI * 2
      // down from the top of the spiral first
      await together(deck.map((c, k) => move(c, squared(k, c), 0.6, { delay: (n - 1 - k) * 0.014, ease: easeInOut })))
      upright = false
    }

    // ———— The show ————
    const ACTS: [MessageKey, () => Promise<void>][] = [
      ['magicRiffle', riffle],
      ['magicFan', fan],
      ['magicSpring', spring],
      ['magicWaterfall', waterfall],
      ['magicRibbon', ribbon],
      ['magicSybil', sybil],
      ['magicTornado', tornado],
    ]
    let queued = false
    let cue = 0
    let next: (() => void) | null = null
    function inspecting(): boolean {
      return !queued && !leaving && (finger !== null || performance.now() < inspectUntil)
    }
    async function pause(seconds: number): Promise<void> {
      if (queued || leaving)
        return
      await new Promise<void>((resolve) => {
        next = resolve
        void stage.wait(seconds).then(resolve)
      })
      next = null
    }
    // Test against the printed plane of the fan, so a raised card doesn't mask its neighbour.
    const pointer = new THREE.Vector2()
    const ray = new THREE.Raycaster()
    const inverse = new THREE.Matrix4()
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -6)
    const hit = new THREE.Vector3()
    function pick(e: PointerEvent): void {
      selected = null
      if (!fanOpen)
        return
      pointer.set(e.clientX / W * 2 - 1, 1 - e.clientY / H * 2)
      ray.setFromCamera(pointer, camera)
      ray.ray.applyMatrix4(inverse.copy(rig.matrixWorld).invert())
      if (!ray.ray.intersectPlane(plane, hit))
        return
      let nearest = CW * fanSize * 0.5
      for (const c of deck) {
        const { x, y, rz } = c.pose
        const dx = hit.x - x
        const dy = hit.y - y
        const across = Math.abs(dx * Math.cos(rz) + dy * Math.sin(rz))
        const along = -dx * Math.sin(rz) + dy * Math.cos(rz)
        if (across <= nearest && along > -CH * fanSize * 0.55 && along < CH * fanSize * 0.9) {
          selected = c
          nearest = across
        }
      }
    }
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch')
        selected = null
    }, { signal: stage.signal })
    function advance(): void {
      queued = true
      cue = 0.32
      next?.()
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || leaving || !e.isPrimary)
        return
      pick(e)
      if (stage.reduced) {
        if (!selected) {
          deck.push(deck.shift()!)
          void fan()
        }
        return
      }
      if (fanOpen && e.pointerType === 'touch' && selected) {
        finger = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          moved: false,
        }
        return
      }
      advance()
    }, { signal: stage.signal })
    stage.on(window, 'pointerup', (e) => {
      if (leaving || finger?.id !== e.pointerId)
        return
      if (finger.moved)
        inspectUntil = performance.now() + 850
      else
        advance()
      finger = null
    })
    const release = (): void => {
      finger = null
      selected = null
    }
    stage.on(window, 'pointercancel', release)
    stage.on(window, 'blur', release)
    canvas.style.cursor = 'pointer'
    // the deck leans a little toward the pointer
    const lean = { x: 0, y: 0 }
    stage.on(window, 'pointermove', (e) => {
      if (leaving || (finger && finger.id !== e.pointerId))
        return
      if (finger && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > 6)
        finger.moved = true
      pick(e)
      if (stage.reduced)
        return
      lean.x = e.clientX / W * 2 - 1
      lean.y = e.clientY / H * 2 - 1
    }, { passive: true })

    async function show(): Promise<void> {
      if (stage.reduced) {
        speak('magicFan')
        await fan()
        return
      }
      tilt = TILT
      // Into a deck: each card leaves the page, turning into a playing card and over as it goes.
      await together(deck.map((c, k) => {
        const away = Math.hypot(c.home.x, c.home.y - TUNE.deckY) / Math.hypot(W, H)
        return move(c, {
          ...squared(k, c, 3),
          rz: (jitter.get(c)!.r * 3) + (c.home.x < 0
            ? -1
            : 1) * Math.PI * 2,
        }, 1.05, {
          delay: 0.15 + away * 0.6 + k * 0.012,
          arc: 160,
          morph: [0, 0.55],
          ease: easeInOut,
        })
      }))
      if (leaving)
        return
      // the spin was for show
      for (const c of deck)
        c.pose.rz -= Math.round(c.pose.rz / (Math.PI * 2)) * Math.PI * 2
      await square(0.2)
      for (let i = 0; ; i++) {
        if (leaving)
          return
        const [name, act] = ACTS[i % ACTS.length]!
        queued = false
        speak(name)
        await act()
        if (leaving)
          return
        await pause(0.5)
        speak(null)
        await pause(1.1)
      }
    }

    // ———— Running ————
    let time = 0
    let swapped = false
    let freed = false
    requestAnimationFrame(() => requestAnimationFrame(() => {
      canvas.style.opacity = '1'
      veil.style.opacity = '1'
    }))
    setTimeout(() => {
      if (stage.ended || freed)
        return
      swapped = true
      for (const p of lent)
        p.opacity = 0
      void show()
    }, 330)

    stage.pacedFrame((dt) => {
      if (freed)
        return
      const step = Math.min(dt, 0.05)
      time += step
      const tx = leaving
        ? 0
        : -tilt + lean.y * 0.08
      const ty = leaving
        ? 0
        : lean.x * 0.12
      const leaning = Math.abs(tx - rig.rotation.x) + Math.abs(ty - rig.rotation.y) > 0.0002
      if (!dirty && !leaving && time > 1 && !leaning && !tweens.length && !drives.length && !cue
        && !cards.some(c => c.lift !== Number(c === selected))) {
        return
      }
      dirty = false
      const pace = queued && !leaving
        ? step * 1.65
        : step
      run(pace)
      for (const d of drives) {
        d.t += pace
        const k = clamp(d.t / d.dur, 0, 1)
        d.f(d.ease(k))
        if (k >= 1) {
          d.over = true
          d.done()
        }
      }
      drives = drives.filter(d => !d.over)
      // leaning toward the pointer, and straight again on the way home
      const ease = 1 - Math.exp(-step * (leaving
        ? 12
        : 3))
      rig.rotation.x += (tx - rig.rotation.x) * ease
      rig.rotation.y += (ty - rig.rotation.y) * ease
      cue = Math.max(0, cue - step)
      const top = byHeight.at(-1)
      const liftEase = 1 - Math.exp(-step * 21)
      inverseRig.copy(rig.quaternion).invert()
      eye.copy(camera.position).applyQuaternion(inverseRig)
      light.copy(sun.position).normalize().applyQuaternion(inverseRig)
      casters.count = 0
      for (const c of cards) {
        const lift = c === selected
          ? 1
          : 0
        c.lift = Math.abs(lift - c.lift) < 0.001
          ? lift
          : lerp(c.lift, lift, liftEase)
        apply(c, cue && c === top
          ? 0.13 * Math.sin(Math.PI * cue / 0.32)
          : 0)
      }
      table.visible = casters.count > 0
      renderer.shadowMap.autoUpdate = table.visible
      casters.instanceMatrix.needsUpdate = table.visible
      layer()
      // the headings go, the shadows come
      for (const p of labels) {
        p.opacity = leaving
          ? p.opacity
          : Math.max(0, 1 - time * 3)
      }
      shadowMat.opacity = leaving
        ? shadowMat.opacity * (1 - step * 4)
        : Math.min(0.32, time * 0.4)
      renderer.render(scene, camera)
    }, () => dirty ? 0 : 60)

    function free(): void {
      if (freed)
        return
      freed = true
      sfx.dispose()
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh)
          (o.material as THREE.Material).dispose()
      })
      casters.dispose()
      bodyGeo.dispose()
      picGeo.dispose()
      table.geometry.dispose()
      for (const tex of textures)
        tex.dispose()
      sun.shadow.dispose()
      renderer.dispose()
      canvas.remove()
      veil.remove()
      say.remove()
    }

    return async (instant) => {
      leaving = true
      fanOpen = false
      release()
      cue = 0
      next?.()
      for (const task of [
        ...tweens,
        ...drives,
      ])
        task.done()
      tweens = []
      drives = []
      if (instant || !swapped) {
        free()
        return
      }
      // Everything stops where it is and goes home, turning back into the page's cards.
      speak(null)
      veil.style.opacity = '0'
      canvas.style.cursor = ''
      upright = false
      for (const c of cards) {
        // whichever way it was facing, the short way round to face up
        c.pose.ry -= Math.round(c.pose.ry / (Math.PI * 2)) * Math.PI * 2
        c.pose.rz -= Math.round(c.pose.rz / (Math.PI * 2)) * Math.PI * 2
      }
      const home = together(cards.map(c => move(c, {
        x: c.home.x,
        y: c.home.y,
        z: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        m: 0,
        s: 1,
      }, 1, {
        delay: Math.random() * 0.25,
        arc: 120,
        morph: [0.35, 1],
        home: true,
      })))
      const skip = (): void => {
        for (const tw of tweens)
          tw.done()
        tweens = []
      }
      stage.skip.addEventListener('abort', skip, { once: true })
      await home
      stage.skip.removeEventListener('abort', skip)
      rig.rotation.set(0, 0, 0)
      for (const p of lent)
        p.opacity = 1
      await stage.wait(0.04)
      canvas.style.opacity = '0'
      await stage.wait(0.32)
      free()
    }
  },
}

export default magic
