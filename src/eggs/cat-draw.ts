/**
 * The cat, drawn as one soft silhouette. Every part is laid down twice, first fattened
 * in the outline colour and then in fur, so the outline only runs round the outside and the parts
 * melt into each other. The face goes on top.
 */

/** How the cat is holding itself; it eases toward what it's asked for. */
export interface Look {
  /** Walk cycle, rad, and how much of a stride (0 standing). */
  walk: number
  stride: number
  /** Low to the ground, about to spring. */
  crouch: number
  sit: number
  /** Curled up, paws tucked. */
  loaf: number
  /** Stretched out, mid-jump. */
  air: number
  /** Head down and forward, eyes on something. */
  hunt: number
  /** Rump up and shimmying, about to pounce. */
  wiggle: number
  /** A paw up to its face, washing: three licks of the paw, then a wipe of it up over the face. `lick` is the clock, a lick a turn. */
  groom: number
  lick: number
  /** Front legs out and chest down, rump up: a long stretch. */
  stretch: number
  /** Up on its back legs, both front paws off the ground. */
  rear: number
  /** Head back, mouth wide, eyes shut. */
  yawn: number
  /** How far the near front paw is at (pawX, pawY), in the cat's own frame; up on its back legs, the far one's at (paw2X, paw2Y). */
  paw: number
  pawX: number
  pawY: number
  paw2X: number
  paw2Y: number
  /** Face turned toward you, 0 side on. */
  front: number
  /** Where the pupils are, -1–1. */
  lookX: number
  lookY: number
  /** Which way the head's pointed, rad: down (+) or up (−). */
  gaze: number
  blink: number
  /** Eyes shut happy (^ ^), or asleep (︶ ︶). */
  happy: number
  sleep: number
  mouth: number
  /** Tail sway clock. */
  tail: number
}

/** A cat's colours. */
export interface Coat {
  /** The outline, and how wide. */
  ink: string
  line: number
  fur: string
  /** Six-digit hex for the coat and its translucent crown highlight. */
  sheen: string
  /** The far legs, a shade back. */
  far: string
  ear: string
  /** The fur inside the ears. */
  tuft: string
  /** The iris, and darker at its edge; the rim round the eye. */
  iris: string
  irisEdge: string
  lid: string
  pupil: string
  nose: string
  /** Shut eyes and the mouth. */
  soft: string
  whisker: string
  /** The lines between its toes, and a crease or two. */
  crease: string
}

/** A black cat for the light page, a white one for the dark. */
export const BLACK: Coat = {
  ink: '#5A5662',
  line: 1.1,
  fur: '#272630',
  sheen: '#514C5E',
  far: '#17171B',
  ear: '#654959',
  tuft: 'rgba(255, 255, 255, 0.16)',
  iris: '#F2D466',
  irisEdge: '#C08A22',
  lid: '#0C0C0F',
  pupil: '#111',
  nose: '#B57480',
  soft: '#8A8590',
  whisker: 'rgba(255, 255, 255, 0.3)',
  crease: 'rgba(0, 0, 0, 0.45)',
}
export const WHITE: Coat = {
  ink: '#3B3B44',
  line: 1.6,
  fur: '#F8F6F0',
  sheen: '#FFFFFF',
  far: '#E2E0DB',
  ear: '#F4B4BC',
  tuft: 'rgba(255, 255, 255, 0.9)',
  iris: '#A9D6F2',
  irisEdge: '#4C8FC4',
  lid: '#2E2E36',
  pupil: '#1C1C24',
  nose: '#EE9AA6',
  soft: '#4A4A54',
  whisker: 'rgba(59, 59, 68, 0.42)',
  crease: 'rgba(59, 59, 68, 0.22)',
}

interface Pt { x: number, y: number }
const P = (x: number, y: number): Pt => ({ x, y })
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/** Hit tests, tracking and paw targets only need the shoulder or head. */
function shoulder(L: Look, landing = 0, breath = Math.sin(L.tail * 4.2) * L.sleep): Pt {
  const heave = L.stride * Math.cos(2 * L.walk) * 0.82 + L.happy * Math.sin(L.tail * 2) * 0.65
  const sh = P(
    13 - L.sit * 4 + L.air * 5 + L.hunt * 4 + L.stretch * 5,
    -21 + L.crouch * 7 * 1.1 - L.sit * 12 + L.loaf * 9 + L.hunt * 6 + L.stretch * 10 + landing * 4 - breath * 0.9 - heave,
  )
  sh.x = lerp(sh.x, 3, L.rear)
  sh.y = lerp(sh.y, -43, L.rear)
  return sh
}

export function headOf(L: Look, sh = shoulder(L)): Pt {
  const head = P(
    sh.x + lerp(lerp(lerp(lerp(lerp(10, 6, L.sit), 13, L.loaf), 15, L.air), 13, L.hunt), 13, L.stretch),
    sh.y + lerp(lerp(lerp(lerp(lerp(-13, -14, L.sit), -5, L.loaf), -5, L.air), -6, L.hunt), -9, L.stretch) + Math.sin(L.walk * 2) * L.stride * 0.8,
  )
  head.x = lerp(head.x, sh.x + 5, L.rear)
  head.y = lerp(head.y, sh.y - 13, L.rear)
  // looking up, the neck stretches up with it; looking down, the head drops a little
  head.x += L.gaze < 0
    ? L.gaze * 2
    : L.gaze * 2.5
  head.y += L.gaze < 0
    ? L.gaze * 8
    : L.gaze * 3
  return head
}

/** Where the parts are, for a pose: feet at the origin, facing +x, 1 unit about 1 px at size 1. */
export function rig(L: Look, landing = 0): {
  hip: Pt
  sh: Pt
  head: Pt
  tilt: number
  feet: { farBack: Pt, farFront: Pt, nearBack: Pt, nearFront: Pt }
  /** The near front leg's elbow, when it's bent up to wash. */
  elbow: Pt | null
  tail: Pt[]
} {
  const down = L.crouch * 7
  const breath = Math.sin(L.tail * 4.2) * L.sleep
  const hip = P(
    -17 + L.sit * 4 - L.air * 5 + Math.sin(L.tail * 7) * 2.2 * L.wiggle,
    -19 + down + L.sit * 5 + L.loaf * 6 - L.wiggle * 5 - L.stretch * 6 + landing * 1.5 - breath * 0.45,
  )
  const sh = shoulder(L, landing, breath)
  if (L.rear > 0) {
    // up on its back legs: rump low over the back feet, chest straight up over it
    hip.x = lerp(hip.x, -8, L.rear)
    hip.y = lerp(hip.y, -15, L.rear)
  }
  const foot = (base: number, off: number, root: Pt, sitAt: Pt, airAt: Pt): Pt => {
    // A radian of phase is eight pixels of travel. Plant for half a cycle, then
    // swing forward smoothly to meet the next foothold at zero world speed.
    const ph = (L.walk + off) % (Math.PI * 2)
    const swing = Math.max(0, ph / Math.PI - 1)
    const advance = swing * swing * (3 - 2 * swing)
    let x = base + (Math.PI / 2 - ph + 2 * Math.PI * advance) * 8 * L.stride
    let y = -6 * Math.sin(swing * Math.PI) ** 2 * L.stride
    x = lerp(x, sitAt.x, L.sit)
    y = lerp(y, sitAt.y, L.sit)
    x = lerp(x, airAt.x, L.air)
    y = lerp(y, airAt.y, L.air)
    x = lerp(x, root.x + 5, L.loaf)
    y = lerp(y, -2, L.loaf)
    return P(x, y)
  }
  const feet = {
    farBack: foot(hip.x + 2, Math.PI, hip, P(hip.x + 15, 0), P(hip.x - 18, hip.y + 10)),
    farFront: foot(sh.x + 2, 0, sh, P(sh.x + 5, 0), P(sh.x + 17, sh.y + 6)),
    nearBack: foot(hip.x, 0, hip, P(hip.x + 12, 0), P(hip.x - 16, hip.y + 12)),
    nearFront: foot(sh.x, Math.PI, sh, P(sh.x + 1, 0), P(sh.x + 19, sh.y + 8)),
  }
  if (L.stretch > 0) {
    // front paws reaching out along the ground
    feet.nearFront = P(lerp(feet.nearFront.x, sh.x + 21, L.stretch), lerp(feet.nearFront.y, 0, L.stretch))
    feet.farFront = P(lerp(feet.farFront.x, sh.x + 18, L.stretch), lerp(feet.farFront.y, 0, L.stretch))
  }
  if (L.rear > 0) {
    const r = L.rear
    feet.nearBack = P(lerp(feet.nearBack.x, -1, r), lerp(feet.nearBack.y, 0, r))
    feet.farBack = P(lerp(feet.farBack.x, -10, r), lerp(feet.farBack.y, 0, r))
    // front paws held up in front of its chest
    feet.nearFront = P(lerp(feet.nearFront.x, sh.x + 11, r), lerp(feet.nearFront.y, sh.y + 8, r))
    feet.farFront = P(lerp(feet.farFront.x, sh.x + 9, r), lerp(feet.farFront.y, sh.y + 11, r))
  }
  if (L.paw > 0) {
    // out to where it's batting, as far as the leg goes
    const s = P(sh.x + 3, sh.y + 3)
    const to = (x: number, y: number): Pt => {
      let dx = x - s.x
      let dy = y - s.y
      const d = Math.hypot(dx, dy)
      if (d > 30) {
        dx *= 30 / d
        dy *= 30 / d
      }
      return P(s.x + dx, s.y + dy)
    }
    const a = to(L.pawX, L.pawY)
    feet.nearFront = P(lerp(feet.nearFront.x, a.x, L.paw), lerp(feet.nearFront.y, a.y, L.paw))
    if (L.rear > 0) {
      const b = to(L.paw2X, L.paw2Y)
      const k = L.paw * L.rear
      feet.farFront = P(lerp(feet.farFront.x, b.x, k), lerp(feet.farFront.y, b.y, k))
    }
  }
  const head = headOf(L, sh)
  const { wiping, bob } = washing(L)
  // washing, the head bows to the paw, and further into it as it wipes
  const tilt = L.gaze + L.hunt * 0.1 - L.air * 0.12 - L.yawn * 0.4
    + L.groom * (0.28 + bob * 0.05 + wiping * 0.3)
  let elbow: Pt | null = null
  if (L.groom > 0) {
    // the paw: up under its chin, bobbing as the tongue goes up it; or wiped up over the cheek to the ear
    const fs = (1 - L.front) * 4.5
    const c = Math.cos(tilt)
    const sn = Math.sin(tilt)
    const onFace = (x: number, y: number): Pt => P(head.x + x * c - y * sn, head.y + x * sn + y * c)
    // wiping, the whole leg comes up: the elbow out in front of its chin, the paw curled back over the eye
    const paw = onFace(lerp(fs + 8, fs - 1, wiping), lerp(15.5 - bob * 2.5, -3.5, wiping))
    // (a foot is drawn a little below and behind where it's put)
    feet.nearFront = P(lerp(feet.nearFront.x, paw.x - 1, L.groom), lerp(feet.nearFront.y, paw.y + 3.4, L.groom))
    const chest = P(sh.x + 11, sh.y + 12)
    const chin = onFace(fs + 12, 13)
    elbow = P(
      lerp(sh.x + 3, lerp(chest.x, chin.x, wiping), L.groom),
      lerp(sh.y + 18, lerp(chest.y, chin.y, wiping), L.groom),
    )
  }
  // the tail: a curve from the rump, up and swaying, or round the feet when it sits or curls up
  const root = P(hip.x - 11 + L.rear * 6, hip.y - 2 + L.rear * 8)
  const low = Math.max(L.sit, L.loaf, L.rear)
  const sway = Math.sin(L.tail) * 6
  // When curled, the tail still peeks round the haunch and flicks past the front paws.
  const flick = (1 - L.sleep) * (1 + Math.sin(L.tail * 1.3)) * 3
  const end = P(lerp(root.x - 10 + sway, hip.x + 38, low), lerp(root.y - 26 + L.air * 16 - landing * 9, -3 + breath, low))
  const ctrl = P(lerp(root.x - 20, hip.x - 32, low), lerp(root.y - 2, 2, low))
  // up on its back legs it's out behind, along the ground, the tip flicking
  end.x = lerp(end.x, hip.x - 32, L.rear)
  end.y = lerp(end.y, -4 + sway * 0.6, L.rear)
  ctrl.x = lerp(ctrl.x, hip.x - 14, L.rear)
  ctrl.y = lerp(ctrl.y, 1, L.rear)
  const tail: Pt[] = []
  for (let i = 0; i <= 10; i++) {
    const t = i / 10
    const u = 1 - t
    // a little hook at the tip when it's up
    const hook = t > 0.75
      ? (t - 0.75) * 20 * (1 - low)
      : 0
    const curl = Math.max(0, t * 3 - 2)
    tail.push(P(
      u * u * root.x + 2 * u * t * ctrl.x + t * t * end.x + hook * Math.tanh(sway),
      u * u * root.y + 2 * u * t * ctrl.y + t * t * end.y - curl * curl * flick * low * (1 - L.rear),
    ))
  }
  return {
    hip,
    sh,
    head,
    tilt,
    feet,
    elbow,
    tail,
  }
}

/** Where it is in washing: how far into a wipe (0–1, up and back), and the bob of a lick (0–1). */
function washing(L: Look): { wiping: number, bob: number } {
  const w = (L.lick / (Math.PI * 2)) % 4
  return w >= 3
    ? {
        wiping: Math.sin(Math.PI * (w - 3)),
        bob: 0,
      }
    : {
        wiping: 0,
        bob: Math.sin(Math.PI * (w % 1)),
      }
}

/** Which way to turn the head, and the eyes in it, to look at (tx, ty), in the cat's own frame. */
export function lookAt(L: Look, tx: number, ty: number): { gaze: number, lookX: number, lookY: number } {
  const head = headOf(L)
  const ex = tx - head.x
  const ey = ty - head.y
  const a = Math.atan2(ey, Math.max(Math.abs(ex), 4))
  const gaze = clamp(a * 0.85, -1, 0.8)
  return {
    gaze,
    lookX: clamp(ex / 25, -1, 1),
    lookY: clamp((a - gaze) * 3 + Math.sign(ey) * 0.35, -1, 1),
  }
}

/**
 * Puts the paws where they are in a stroke of batting at (tx, ty), in the cat's own frame; `bat`
 * counts the strokes. On all fours one paw reaches out over it, comes down on it, rakes it back,
 * and lifts; up on its back legs both paws go at it, turn about, out and back.
 */
export function strike(L: Look, bat: number, tx: number, ty: number): void {
  const sh = shoulder(L)
  if (L.rear > 0.3) {
    const rest = P(sh.x + 10, sh.y + 6)
    const reach = (u: number): Pt => {
      const k = Math.sin(Math.PI * u) ** 0.7
      return P(lerp(rest.x, tx + 3, k), lerp(rest.y, ty, k))
    }
    const a = reach(bat % 1)
    const b = reach((bat + 0.5) % 1)
    L.pawX = a.x
    L.pawY = a.y
    L.paw2X = b.x
    L.paw2Y = b.y
    return
  }
  const rest = P(sh.x + 9, sh.y - 1)
  const u = bat % 1
  const smooth = (k: number): number => k * k * (3 - 2 * k)
  if (u < 0.35) {
    const k = smooth(u / 0.35)
    L.pawX = lerp(rest.x, tx + 6, k)
    L.pawY = lerp(rest.y, ty - 8, k)
  }
  else if (u < 0.6) {
    const k = (u - 0.35) / 0.25
    L.pawX = lerp(tx + 6, tx - 5, k)
    L.pawY = lerp(ty - 8, ty, Math.min(1, k * 2.5))
  }
  else {
    const k = smooth((u - 0.6) / 0.4)
    L.pawX = lerp(tx - 5, rest.x, k)
    L.pawY = lerp(ty, rest.y, k) - Math.sin(k * Math.PI) * 4
  }
}

/** Draws the cat, feet at the origin, facing +x. */
export function drawCat(ctx: CanvasRenderingContext2D, L: Look, C: Coat, landing = 0): void {
  const { hip, sh, head, tilt, feet, elbow, tail } = rig(L, landing)
  const fs = (1 - L.front) * 4.5
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // ——— the shapes, fattened by e ———
  /** Two circles and the skin stretched between them. */
  const addCapsule = (a: Pt, ra: number, b: Pt, rb: number): void => {
    const d = Math.hypot(b.x - a.x, b.y - a.y)
    const th = Math.atan2(b.y - a.y, b.x - a.x)
    const al = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / Math.max(d, 0.001))))
    ctx.moveTo(a.x + Math.cos(th + al) * ra, a.y + Math.sin(th + al) * ra)
    ctx.arc(a.x, a.y, ra, th + al, th - al + Math.PI * 2)
    ctx.arc(b.x, b.y, rb, th - al, th + al)
    ctx.closePath()
  }
  const capsule = (a: Pt, ra: number, b: Pt, rb: number, e: number): void => {
    ctx.beginPath()
    addCapsule(a, ra + e, b, rb + e)
    ctx.fill()
  }
  const leg = (root: Pt, f: Pt, e: number, thick: number): void => {
    if (L.loaf > 0.9)
      return
    capsule(P(root.x, root.y + 4), thick, P(f.x + 1, f.y - 3.4), 3.6, e)
  }
  const tailShape = (e: number): void => {
    // Two connected, tapered sections, in place of a path and stroke per segment.
    for (const start of [0, 5]) {
      const a = tail[start]!
      ctx.lineWidth = (start ? 7.3 : 8.7) + e * 2
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      for (let i = start + 1; i <= start + 5; i++)
        ctx.lineTo(tail[i]!.x, tail[i]!.y)
      ctx.stroke()
    }
  }
  // Flatten the ears when petted. The ear facing a moving target turns towards it.
  const earAngle = (side: number): number => side * (0.12 + 0.19 * L.happy + 0.08 * L.sleep - 0.09 * L.hunt)
    + L.lookX * (side > 0
      ? 0.07
      : 0.1) * (1 - L.sleep)
  const earX = (side: number): number => side * 8.5 - (1 - L.front) * 3 + (side > 0
    ? 0
    : 1)
  // Build the whole silhouette before painting. Local transforms pose the ears and
  // cheeks, but the light stays in the same space from forehead to shoulder.
  const body = (e: number): void => {
    ctx.beginPath()
    // Arch the back from the rump into the nape as the shoulders rise.
    const rump = 13 + L.loaf * 2
    const chest = 11 + L.sit
    ctx.moveTo(hip.x - rump, hip.y)
    ctx.bezierCurveTo(
      hip.x - rump,
      hip.y - 18 - L.sit * 5,
      sh.x - 10 - L.sit * 2,
      sh.y - chest + L.sit * 8,
      sh.x,
      sh.y - chest,
    )
    const belly = Math.atan2(sh.y - hip.y, sh.x - hip.x) + Math.PI / 2
    ctx.arc(sh.x, sh.y, chest, -Math.PI / 2, belly)
    ctx.arc(hip.x, hip.y, rump, belly, Math.PI)
    ctx.closePath()
    addCapsule(sh, 10.5 + L.sit, head, 10)
    const oval = (x: number, y: number, rx: number, ry: number): void => {
      ctx.moveTo(x + rx, y)
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
    }
    oval((hip.x + sh.x) / 2, (hip.y + sh.y) / 2 + 4, 12 + L.loaf * 3 - L.rear * 3, 9)
    if (L.sit > 0.05) {
      const k = Math.min(1, L.sit * 1.4)
      oval(hip.x + 7, hip.y + 3, 16 * k, 12 * k)
    }

    // Curve the bib back into the front leg as the chest comes down.
    const bib = clamp((-sh.y - 12) / 9, 0, 1) * (1 - L.air)
    ctx.save()
    ctx.translate(sh.x, sh.y)
    ctx.moveTo(8, -6)
    ctx.quadraticCurveTo(11 + 6 * bib, 2, 7 + 5 * bib, 10)
    ctx.lineTo(7 + 2 * bib, 8)
    ctx.quadraticCurveTo(8 + 3 * bib, 10, 4, 10 + 5 * bib)
    ctx.closePath()
    ctx.restore()

    ctx.save()
    ctx.translate(head.x, head.y)
    ctx.rotate(tilt)
    // Let the far cheek follow the turn of the jaw.
    const cheek = L.front
    ctx.moveTo(0, -13)
    ctx.bezierCurveTo(10, -13, 16, -8, 16, 1)
    ctx.quadraticCurveTo(16, 4, 15 + 2 * cheek, 6)
    ctx.lineTo(15 - cheek, 5.5)
    ctx.quadraticCurveTo(14 + cheek, 8, 10 + 3 * cheek, 10.5)
    ctx.lineTo(10, 10)
    ctx.quadraticCurveTo(0, 17, -10, 10)
    ctx.lineTo(-13, 10.5)
    ctx.quadraticCurveTo(-15, 8, -14, 5.5)
    ctx.lineTo(-17, 6)
    ctx.quadraticCurveTo(-16, 4, -16, 1)
    ctx.bezierCurveTo(-16, -8, -10, -13, 0, -13)
    ctx.closePath()
    for (const side of [-1, 1]) {
      const ex = earX(side)
      const tip = ex + side * 1.5
      ctx.save()
      ctx.rotate(earAngle(side))
      ctx.moveTo(ex - 6, -3)
      ctx.quadraticCurveTo(ex - 8.5, -10, tip - 2, -20)
      ctx.quadraticCurveTo(tip, -23, tip + 2, -20)
      ctx.quadraticCurveTo(ex + 8.5, -10, ex + 6, -3)
      ctx.closePath()
      ctx.restore()
    }
    ctx.restore()
    ctx.fill()
    if (e) {
      ctx.lineWidth = 2 * e
      ctx.stroke()
    }
    else {
      // Fade the brow light out across the neck with no cut at the chin.
      const light = ctx.createRadialGradient(head.x - 3, head.y - 5, 1, head.x, head.y, 16)
      light.addColorStop(0, `${C.sheen}a0`)
      light.addColorStop(1, `${C.sheen}00`)
      ctx.fillStyle = light
      ctx.fill()
    }
  }
  // the outline, everything fattened; then the fur, back to front
  const pass = (e: number, far: string, fur: string | CanvasGradient): void => {
    ctx.fillStyle = ctx.strokeStyle = far
    leg(hip, feet.farBack, e, 5.5)
    leg(sh, feet.farFront, e, 4.8)
    ctx.fillStyle = ctx.strokeStyle = fur
    tailShape(e)
    leg(hip, feet.nearBack, e, 6)
    if (elbow && L.loaf < 0.9) {
      // bent at the elbow, up to its face
      capsule(P(sh.x, sh.y + 4), 5, elbow, 4, e)
      capsule(elbow, 4, P(feet.nearFront.x + 1, feet.nearFront.y - 3.4), 3.7, e)
    }
    else {
      leg(sh, feet.nearFront, e, 5)
    }
    body(e)
  }
  pass(C.line, C.ink, C.ink)
  // Follow the slope of the back when sitting, standing up or stretching out.
  const dx = head.x - hip.x
  const dy = head.y - hip.y
  const length = Math.hypot(dx, dy)
  const nx = -dy / length
  const ny = dx / length
  const coat = ctx.createLinearGradient(hip.x - nx * 16, hip.y - ny * 16, hip.x + nx * 18, hip.y + ny * 18)
  coat.addColorStop(0, C.sheen)
  coat.addColorStop(0.46, C.fur)
  coat.addColorStop(1, C.far)
  pass(0, C.far, coat)

  // ——— the little things ———
  ctx.strokeStyle = C.crease
  ctx.lineWidth = 0.7
  // toes on the paws that are down
  if (L.loaf < 0.9 && L.sit < 0.9) {
    for (const f of [
      feet.nearBack,
      ...(elbow
        ? []
        : [feet.nearFront]),
    ]) {
      if (f.y < -3)
        continue
      const c = P(f.x + 1, f.y - 3.4)
      for (const dx of [1.1, 2.6]) {
        ctx.beginPath()
        ctx.moveTo(c.x + dx, c.y + 3.3)
        ctx.lineTo(c.x + dx - 0.3, c.y + 1.4)
        ctx.stroke()
      }
    }
  }
  // the line of its thigh, sitting
  if (L.sit > 0.5 && L.loaf < 0.5) {
    ctx.globalAlpha = (L.sit - 0.5) * 2
    ctx.lineWidth = 0.9
    ctx.beginPath()
    ctx.arc(hip.x + 5, hip.y + 3, 10.5, -2.4, 0.17)
    ctx.stroke()
    // Reveal the crease only once the tail has settled below the knee.
    if (L.sit > 0.85) {
      ctx.globalAlpha = clamp((L.sit - 0.85) / 0.15, 0, 1)
      ctx.beginPath()
      ctx.moveTo(tail[4]!.x, tail[4]!.y - 3.5)
      ctx.bezierCurveTo(tail[6]!.x, tail[6]!.y - 3, tail[8]!.x, tail[8]!.y - 3, tail[9]!.x, tail[9]!.y - 3.4)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // ——— the face ———
  ctx.save()
  ctx.translate(head.x, head.y)
  ctx.rotate(tilt)
  for (const side of [-1, 1]) {
    const ex = earX(side)
    ctx.save()
    ctx.rotate(earAngle(side))
    ctx.fillStyle = C.ear
    ctx.beginPath()
    ctx.moveTo(ex - 3, -8)
    ctx.lineTo(ex + side * 1.2, -16.5)
    ctx.lineTo(ex + 3, -8)
    ctx.closePath()
    ctx.fill()
    // and the fur in it, curling up out of it
    ctx.strokeStyle = C.tuft
    ctx.lineWidth = 0.55
    for (const k of [-1.6, 0, 1.6]) {
      ctx.beginPath()
      ctx.moveTo(ex + k, -7.5)
      ctx.quadraticCurveTo(ex + k * 0.6, -10.5, ex + k * 1.4 + side * 0.6, -13)
      ctx.stroke()
    }
    ctx.restore()
  }

  // eyes: big and low; the pupils go wide when it's after something
  const shut = Math.max(L.blink, L.happy, L.sleep, L.yawn, L.groom * 0.8)
  for (const side of [-1, 1]) {
    const ex = fs + side * 6.2
    const ey = 0.5
    if (shut > 0.6) {
      ctx.strokeStyle = C.soft
      ctx.lineWidth = 1.6
      ctx.beginPath()
      if (L.sleep >= L.happy) {
        ctx.moveTo(ex - 2.8, ey)
        ctx.quadraticCurveTo(ex, ey + 2.6, ex + 2.8, ey)
      }
      else {
        ctx.moveTo(ex - 2.8, ey + 1)
        ctx.quadraticCurveTo(ex, ey - 2.6, ex + 2.8, ey + 1)
      }
      ctx.stroke()
      continue
    }
    const open = 1 - shut / 0.6
    const px = ex + L.lookX * 1.5
    const py = ey + L.lookY * 1.6
    const ry = Math.max(0.3, 3.9 * open)
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(ex, ey, 3.4, ry, 0, 0, Math.PI * 2)
    ctx.clip()
    // the iris, lighter round the pupil, and darker at its edge
    const g = ctx.createRadialGradient(px, py, 0.5, ex, ey, 4)
    g.addColorStop(0, C.iris)
    g.addColorStop(0.55, C.iris)
    g.addColorStop(1, C.irisEdge)
    ctx.fillStyle = g
    ctx.fill()
    ctx.fillStyle = C.pupil
    ctx.beginPath()
    ctx.ellipse(px, py, lerp(1.4, 2.9, L.hunt), 3.3, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ctx.beginPath()
    ctx.arc(px - 1.1, py - 1.5, 1.1, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 0.75
    ctx.beginPath()
    ctx.arc(px + 1.1, py + 1.3, 0.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    // a dark rim round it, heavier along the top
    ctx.strokeStyle = C.lid
    ctx.lineWidth = 0.6
    ctx.beginPath()
    ctx.ellipse(ex, ey, 3.4, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.ellipse(ex, ey, 3.4, ry, 0, Math.PI * 1.08, Math.PI * 1.95)
    ctx.stroke()
  }

  // nose and mouth
  ctx.fillStyle = C.nose
  ctx.beginPath()
  ctx.moveTo(fs - 1.7, 4.2)
  ctx.quadraticCurveTo(fs, 3.6, fs + 1.7, 4.2)
  ctx.quadraticCurveTo(fs + 0.4, 6, fs, 6)
  ctx.quadraticCurveTo(fs - 0.4, 6, fs - 1.7, 4.2)
  ctx.fill()
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
  ctx.beginPath()
  ctx.ellipse(fs - 0.4, 4.4, 0.7, 0.35, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = C.soft
  ctx.lineWidth = 1
  if (L.mouth > 0.1) {
    ctx.fillStyle = '#7E3440'
    ctx.beginPath()
    ctx.moveTo(fs - 2.4 - L.yawn, 7)
    ctx.quadraticCurveTo(fs, 7 + 5 * L.mouth * (1 + L.yawn), fs + 2.4 + L.yawn, 7)
    ctx.closePath()
    ctx.fill()
  }
  else {
    ctx.beginPath()
    ctx.moveTo(fs - 2.6, 7.2)
    ctx.quadraticCurveTo(fs - 1.3, 8.4, fs, 6.4)
    ctx.quadraticCurveTo(fs + 1.3, 8.4, fs + 2.6, 7.2)
    ctx.stroke()
  }
  // whisker pads, three whiskers a side, and two over each eye
  ctx.fillStyle = C.crease
  for (const side of [-1, 1]) {
    for (const [dx, dy] of [
      [3.5, 5.6],
      [4.6, 6.6],
      [3.6, 7.4],
    ] as const) {
      ctx.beginPath()
      ctx.arc(fs + side * dx, dy, 0.32, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.strokeStyle = C.whisker
  ctx.lineWidth = 0.6
  ctx.beginPath()
  for (const side of [-1, 1]) {
    for (const [y0, y1, len] of [
      [5, 2.5, 21],
      [6, 6, 22],
      [7, 9.5, 19.5],
    ] as const) {
      ctx.moveTo(fs + side * 9, y0)
      ctx.quadraticCurveTo(fs + side * (len - 5), y0 - 0.6, fs + side * len, y1 + 2 * L.sleep - 1.7 * L.hunt)
    }
    ctx.moveTo(fs + side * 5, -4.5)
    ctx.quadraticCurveTo(fs + side * 7.5, -8, fs + side * 11.5, -9.5)
    ctx.moveTo(fs + side * 7, -4)
    ctx.quadraticCurveTo(fs + side * 10, -6.5, fs + side * 13.5, -7)
  }
  ctx.stroke()
  ctx.restore()

  if (elbow && L.groom > 0.3 && L.loaf < 0.9) {
    // the washing forearm over its face: just fur, with a soft edge and toes, not an outline
    const paw = P(feet.nearFront.x + 1, feet.nearFront.y - 3.4)
    ctx.globalAlpha = Math.min(1, (L.groom - 0.3) * 3)
    ctx.fillStyle = C.fur
    ctx.strokeStyle = C.far
    ctx.lineWidth = 0.9
    capsule(elbow, 3.9, paw, 3.7, 0)
    ctx.stroke()
    const th = Math.atan2(paw.y - elbow.y, paw.x - elbow.x)
    ctx.strokeStyle = C.soft
    ctx.lineWidth = 0.6
    for (const side of [-1, 1]) {
      const a = th + side * 0.35
      ctx.beginPath()
      ctx.moveTo(paw.x + Math.cos(a) * 3.6, paw.y + Math.sin(a) * 3.6)
      ctx.lineTo(paw.x + Math.cos(a) * 2, paw.y + Math.sin(a) * 2)
      ctx.stroke()
    }
    // and the tongue on it, mid-lick
    const { bob } = washing(L)
    if (bob > 0.25) {
      const fs = (1 - L.front) * 4.5
      ctx.save()
      ctx.translate(head.x, head.y)
      ctx.rotate(tilt)
      ctx.fillStyle = '#E98A97'
      ctx.beginPath()
      ctx.ellipse(fs + 4.5, 10.5 - bob * 0.8, 1.9, 1.3 + bob * 0.6, 0.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    ctx.globalAlpha = 1
  }
}
