/**
 * A page to look at the cat (`/debug/cat.html` on the dev server; it isn't built): every pose the
 * egg puts it in, playing on a loop, and a free panel with a slider for each part of its `Look`.
 */
import type { Coat, Look } from '../eggs/cat-draw'
import { BLACK, drawCat, lookAt, rig, strike, WHITE } from '../eggs/cat-draw'

const REST: Look = {
  walk: 0,
  stride: 0,
  crouch: 0,
  sit: 0,
  loaf: 0,
  air: 0,
  hunt: 0,
  wiggle: 0,
  groom: 0,
  lick: 0,
  stretch: 0,
  yawn: 0,
  rear: 0,
  paw: 0,
  pawX: 0,
  pawY: 0,
  paw2X: 0,
  paw2Y: 0,
  front: 0.2,
  lookX: 0.6,
  lookY: 0,
  gaze: 0,
  blink: 0,
  happy: 0,
  sleep: 0,
  mouth: 0,
  tail: 0,
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
function smooth(k: number): number {
  k = clamp(k, 0, 1)
  return k * k * (3 - 2 * k)
}
/** A blink now and then. */
function blink(t: number): number {
  return t % 3.2 < 0.12
    ? 1
    : 0
}

/** One frame of a pose: how it holds itself, and what it's after (in its own frame, feet at the origin). */
interface Frame {
  look: Partial<Look>
  /** What it's looking at; it turns its head to it. */
  at?: { x: number, y: number }
  /** Batting at `at`: strokes so far. */
  bat?: number
  /** A paw held down on `at`. */
  press?: boolean
  /** Off the ground by this much (up is −). */
  lift?: number
}

interface Pose { name: string, note: string, frame: (t: number) => Frame }

const POSES: Pose[] = [
  {
    name: '走',
    note: '平时溜达',
    frame: t => ({
      look: { walk: t * 10.6, stride: 1, tail: t * 2.2 },
    }),
  },
  {
    name: '小跑',
    note: '追激光时冲过去',
    frame: t => ({
      look: {
        walk: t * 34,
        stride: 1,
        tail: t * 3,
        hunt: 0.4,
      },
      at: { x: 90, y: -4 },
    }),
  },
  {
    name: '站着',
    note: '发呆、眨眼',
    frame: t => ({
      look: {
        tail: t * 2.2,
        blink: blink(t),
      },
    }),
  },
  {
    name: '坐',
    note: '走到卡片边缘坐下',
    frame: t => ({
      look: {
        sit: 1,
        tail: t * 2.2,
        blink: blink(t),
      },
    }),
  },
  {
    name: '坐着看你',
    note: '进场、推卡前后',
    frame: t => ({
      look: {
        sit: 1,
        front: 1,
        lookX: 0,
        tail: t * 2.2,
        blink: blink(t),
      },
    }),
  },
  {
    name: '喵',
    note: '点一下猫 / 进场',
    frame: t => ({
      look: {
        sit: 1,
        front: 0.9,
        lookX: 0,
        mouth: Math.max(0, Math.sin(t * 3)),
        tail: t * 2.2,
      },
    }),
  },
  {
    name: '被撸',
    note: '按住猫来回蹭',
    frame: t => ({
      look: {
        sit: 0.6,
        front: 0.9,
        happy: 1,
        tail: t * 4,
      },
    }),
  },
  {
    name: '睡',
    note: '撸够了 / 最后睡觉',
    frame: t => ({
      look: { loaf: 1, sleep: 1, tail: t * 0.6 },
    }),
  },
  {
    name: '蹲下准备跳',
    note: '每次跳之前',
    frame: t => ({
      look: { crouch: 1, front: 0, tail: t * 2.2 },
    }),
  },
  {
    name: '跳',
    note: '跳上 / 跳下卡片',
    frame: (t) => {
      const u = (t % 1.2) / 0.8
      return u < 1
        ? {
            look: {
              air: Math.sin(Math.PI * u),
              tail: t * 2.2,
            },
            lift: -4 * 40 * u * (1 - u),
          }
        : {
            look: { crouch: 0.7 },
          }
    },
  },
  {
    name: '坐着不动 → 突然低头盯',
    note: '推卡片前',
    frame: (t) => {
      const k = smooth(((t % 3) - 1.4) * 8)
      return {
        look: { sit: 1, hunt: k, tail: t * 2.2 },
        at: k > 0.1
          ? { x: 30, y: 0 }
          : undefined,
      }
    },
  },
  {
    name: '扒拉卡片',
    note: '一阵快扒，停下盯一会儿',
    frame: (t) => {
      const c = t % 1.5
      return {
        look: { sit: 1, hunt: 1, tail: t * 2.2 },
        at: { x: 26, y: 0 },
        bat: c < 0.6
          ? c / 0.15
          : undefined,
      }
    },
  },
  {
    name: '扒鼠标',
    note: '鼠标挡在卡片上',
    frame: t => ({
      look: { sit: 1, tail: t * 2.2 },
      at: { x: 34, y: -34 },
      bat: (t % 1.2) < 0.45
        ? (t % 1.2) / 0.15
        : undefined,
    }),
  },
  {
    name: '扭屁股',
    note: '激光在面前，扑之前',
    frame: t => ({
      look: {
        crouch: 1,
        wiggle: 1,
        hunt: 1,
        tail: t * 2.2,
      },
      at: { x: 42, y: -2 },
    }),
  },
  {
    name: '扑 → 按住',
    note: '扑到激光上，爪子按住',
    frame: (t) => {
      const c = t % 2.2
      const u = c / 0.45
      if (u < 1) {
        return {
          look: { air: Math.sin(Math.PI * u) * 0.8, hunt: 1, tail: t * 2.2 },
          at: { x: 50 - 24 * u, y: -1 },
          lift: -4 * 18 * u * (1 - u),
        }
      }
      return {
        look: { hunt: 1, tail: t * 2.2 },
        at: { x: 26, y: -1 },
        press: c < 1.6,
      }
    },
  },
  {
    name: '爪子按住',
    note: '按着激光，低头看爪子',
    frame: t => ({
      look: { hunt: 1, tail: t * 2.2 },
      at: { x: 26, y: -1 },
      press: true,
    }),
  },
  {
    name: '站起来扒拉',
    note: '激光稍高、够不着',
    frame: t => ({
      look: { rear: 1, tail: t * 2.2 },
      at: { x: 16, y: -62 },
      bat: t / 0.15,
    }),
  },
  {
    name: '站起来举爪',
    note: '站起、还没扒',
    frame: t => ({
      look: {
        rear: 1,
        tail: t * 2.2,
        blink: blink(t),
      },
      at: { x: 14, y: -72 },
    }),
  },
  {
    name: '抬头看',
    note: '激光在墙上',
    frame: t => ({
      look: {
        sit: 1,
        tail: t * 2.2,
        blink: blink(t),
      },
      at: { x: 24, y: -95 },
    }),
  },
  {
    name: '往上跳着拍',
    note: '激光更高',
    frame: (t) => {
      const u = (t % 1.5) / 0.6
      if (u >= 1) {
        return {
          look: { crouch: 0.6, tail: t * 2.2 },
          at: { x: 20, y: -110 },
        }
      }
      const lift = -4 * 60 * u * (1 - u)
      return {
        look: { air: Math.sin(Math.PI * u) * 0.8, tail: t * 2.2 },
        at: { x: 20, y: -110 },
        lift,
        bat: u > 0.3 && u < 0.3 + 1
          ? (u - 0.3) * 0.6 / 0.15
          : undefined,
      }
    },
  },
  {
    name: '找激光',
    note: '松开后左看右看',
    frame: t => ({
      look: { sit: 1, tail: t * 2.2 },
      at: {
        x: Math.sin(t * 1.6) > 0
          ? 200
          : -200,
        y: -40,
      },
    }),
  },
  {
    name: '洗脸',
    note: '闲时小动作',
    frame: t => ({
      look: {
        sit: 1,
        groom: 1,
        lick: t * 9,
        tail: t * 1.2,
      },
    }),
  },
  {
    name: '伸懒腰 + 哈欠',
    note: '闲时小动作',
    frame: (t) => {
      const c = t % 3.4
      const s = smooth(c * 2) * (1 - smooth((c - 2.6) * 2.5))
      const y = smooth((c - 0.6) * 4) * (1 - smooth((c - 2) * 4))
      return {
        look: {
          stretch: s,
          yawn: y,
          mouth: y,
          tail: t * 1.5,
        },
      }
    },
  },
  {
    name: '甩尾巴',
    note: '等着、被看着',
    frame: t => ({
      look: {
        sit: 1,
        tail: t * 6,
        blink: blink(t),
      },
    }),
  },
]

// ———— Drawing ————
let coat: Coat = BLACK
let speed = 1
let bones = false

/** A Look for a frame: the pose, the head turned to what it's after, and the paws on it. */
function settle(f: Frame): Look {
  const L: Look = {
    ...REST,
    ...f.look,
  }
  const lift = f.lift ?? 0
  if (f.at) {
    const ty = f.at.y - lift
    // twice: where the head is depends on where it's turned
    for (let i = 0; i < 2; i++)
      Object.assign(L, lookAt(L, f.at.x, ty))
    L.front = 0
    if (f.bat !== undefined) {
      strike(L, f.bat, f.at.x, ty)
      L.paw = 1
    }
    else if (f.press) {
      L.pawX = f.at.x
      L.pawY = Math.max(ty, -6)
      L.paw = 1
    }
  }
  return L
}

function paint(canvas: HTMLCanvasElement, L: Look, at: { x: number, y: number } | undefined, lift: number, scale: number): void {
  const dpr = window.devicePixelRatio || 1
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const ox = w * 0.45
  const oy = h * 0.88
  const dark = document.documentElement.classList.contains('dark')
  // the ground, and its shadow on it
  ctx.strokeStyle = dark
    ? '#2c2c30'
    : '#e4e4e0'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, oy + 0.5)
  ctx.lineTo(w, oy + 0.5)
  ctx.stroke()
  ctx.fillStyle = dark
    ? 'rgba(0, 0, 0, 0.35)'
    : 'rgba(40, 20, 20, 0.16)'
  ctx.beginPath()
  ctx.ellipse(ox, oy, 34 * scale, 4.5 * scale, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.save()
  ctx.translate(ox, oy + lift * scale)
  ctx.scale(scale, scale)
  drawCat(ctx, L, coat)
  if (bones) {
    const r = rig(L)
    ctx.fillStyle = '#2a9df4'
    for (const p of [
      r.hip,
      r.sh,
      r.head,
      r.feet.nearFront,
      r.feet.farFront,
      r.feet.nearBack,
      r.feet.farBack,
    ]) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()

  if (at) {
    // the laser dot
    const x = ox + at.x * scale
    const y = oy + at.y * scale
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 12)
    glow.addColorStop(0, 'rgba(255, 40, 40, 0.85)')
    glow.addColorStop(0.25, 'rgba(255, 30, 30, 0.45)')
    glow.addColorStop(1, 'rgba(255, 0, 0, 0)')
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(x, y, 12, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#FFE4E4'
    ctx.beginPath()
    ctx.arc(x, y, 1.8, 0, Math.PI * 2)
    ctx.fill()
  }
}

// ———— The poses ————
const grid = document.getElementById('poses')!
const cells = POSES.map((pose) => {
  const el = document.createElement('div')
  el.className = 'pose'
  const canvas = document.createElement('canvas')
  const p = document.createElement('p')
  p.innerHTML = `<b>${pose.name}</b><span>${pose.note}</span>`
  el.append(canvas, p)
  grid.append(el)
  return { pose, canvas }
})

// ———— Free: a slider for each part ————
const RANGES: Partial<Record<keyof Look, [number, number]>> = {
  walk: [0, Math.PI * 2],
  lick: [0, Math.PI * 8],
  tail: [0, Math.PI * 2],
  pawX: [-40, 60],
  pawY: [-90, 10],
  paw2X: [-40, 60],
  paw2Y: [-90, 10],
  lookX: [-1, 1],
  lookY: [-1, 1],
  gaze: [-1, 0.8],
}
const free: Look = { ...REST }
const target = { x: 40, y: -60 }
const opts = { play: true, look: false, bat: false }
const knobs = document.getElementById('knobs')!
const all = document.createElement('div')
all.className = 'all'
all.innerHTML = `
  <label><input type="checkbox" data-opt="play" checked> 时钟走（walk / tail / lick）</label>
  <label><input type="checkbox" data-opt="look"> 看红点</label>
  <label><input type="checkbox" data-opt="bat"> 扒红点</label>
  <button id="reset">重置</button>`
knobs.append(all)
const inputs = new Map<keyof Look, { input: HTMLInputElement, out: HTMLOutputElement }>()
for (const key of Object.keys(REST) as (keyof Look)[]) {
  const [lo, hi] = RANGES[key] ?? [0, 1]
  const row = document.createElement('div')
  row.className = 'row'
  row.innerHTML = `<span>${key}</span><input type="range" min="${lo}" max="${hi}" step="${(hi - lo) / 200}" value="${free[key]}"><output></output>`
  knobs.append(row)
  const input = row.querySelector('input')!
  const out = row.querySelector('output')!
  out.textContent = free[key].toFixed(2)
  input.addEventListener('input', () => {
    free[key] = Number(input.value)
    out.textContent = free[key].toFixed(2)
  })
  inputs.set(key, { input, out })
}
for (const box of all.querySelectorAll<HTMLInputElement>('input[data-opt]')) {
  box.addEventListener('change', () => {
    opts[box.dataset.opt as keyof typeof opts] = box.checked
  })
}
document.getElementById('reset')!.addEventListener('click', () => {
  Object.assign(free, REST)
  for (const [key, { input, out }] of inputs) {
    input.value = String(free[key])
    out.textContent = free[key].toFixed(2)
  }
})
const freeCanvas = document.getElementById('free') as HTMLCanvasElement
const FREE_SCALE = 3
freeCanvas.addEventListener('pointerdown', (e) => {
  const r = freeCanvas.getBoundingClientRect()
  target.x = (e.clientX - r.left - r.width * 0.45) / FREE_SCALE
  target.y = (e.clientY - r.top - r.height * 0.88) / FREE_SCALE
})

// ———— Controls ————
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-coat]')) {
  b.addEventListener('click', () => {
    coat = b.dataset.coat === 'white'
      ? WHITE
      : BLACK
    for (const o of document.querySelectorAll('[data-coat]'))
      o.classList.toggle('on', o === b)
  })
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-bg]')) {
  b.addEventListener('click', () => {
    document.documentElement.classList.toggle('dark', b.dataset.bg === 'dark')
    for (const o of document.querySelectorAll('[data-bg]'))
      o.classList.toggle('on', o === b)
  })
}
const speedIn = document.getElementById('speed') as HTMLInputElement
const speedOut = document.getElementById('speedOut')!
speedIn.addEventListener('input', () => {
  speed = Number(speedIn.value)
  speedOut.textContent = `${speed}×`
})
document.getElementById('bones')!.addEventListener('change', (e) => {
  bones = (e.target as HTMLInputElement).checked
})

// ———— Each frame ————
let clock = 0
let last = performance.now()
function tick(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000) * speed
  last = now
  clock += dt
  for (const [i, { pose, canvas }] of cells.entries()) {
    // each its own blink: the clocks are a little apart
    const f = pose.frame(clock + i * 0.37)
    paint(canvas, settle(f), f.at, f.lift ?? 0, 1.7)
  }

  if (opts.play) {
    free.walk = (free.walk + dt * 10.6 * Math.max(free.stride, 0.0001)) % (Math.PI * 2)
    free.tail = (free.tail + dt * 2.2) % (Math.PI * 2)
    free.lick = (free.lick + dt * 9) % (Math.PI * 8)
    for (const key of ['walk', 'tail', 'lick'] as const) {
      const k = inputs.get(key)!
      k.input.value = String(free[key])
      k.out.textContent = free[key].toFixed(2)
    }
  }
  const L = settle({
    look: free,
    at: opts.look || opts.bat
      ? target
      : undefined,
    bat: opts.bat
      ? clock / 0.15
      : undefined,
  })
  if (!opts.look && !opts.bat) {
    Object.assign(L, {
      gaze: free.gaze,
      lookX: free.lookX,
      lookY: free.lookY,
      front: free.front,
    })
  }
  paint(freeCanvas, L, target, 0, FREE_SCALE)
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
