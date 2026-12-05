import type { Demo } from './types'

/**
 * Medalsmith's home-page honeycomb (medalsmith.app, Site/public/hero.js), cut down for a small
 * card: the showcase medals ripple in ring by ring from the middle, each turning in through the
 * frames of its turn, then the canvas drifts and can be dragged and flung. Without the page's
 * intro (the logo drawn as an outline and dropped in 3D) and its medal-on-show mode.
 *
 * The pictures are packed for this size (public/medalsmith): the stills in one row of 160px
 * cells, and the turns as one row per medal of 12 frames (every other one of the page's 24) at 88px.
 */

/** In atlas order. The logo first: it sits in the middle. */
const MEDALS = 21
const STILL = 160
const FRAME = 88
const FRAMES = 12
const SPIN = 1.15
/** How much larger than its place a picture is drawn: the frames leave room to turn. */
const OVERSCAN = 1.28
/** Past this many px of movement a press is a drag, not a click on the link. */
const SLOP = 5

const clamp = (v: number, a = 0, b = 1): number => Math.max(a, Math.min(b, v))
const mix = (a: number, b: number, t: number): number => a + (b - a) * t
const hexDistance = (q: number, r: number): number => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2
const medalAt = (q: number, r: number): number => (((q + 5 * r) % MEDALS) + MEDALS) % MEDALS

/** The app's curve for a medal growing in, which runs a little past full size. */
function grow(t: number): number {
  let low = 0
  let high = 1
  for (let step = 0; step < 14; step++) {
    const m = (low + high) / 2
    if (3 * (1 - m) ** 2 * m * 0.2 + 3 * (1 - m) * m ** 2 * 0.3 + m ** 3 < t)
      low = m
    else high = m
  }
  const u = (low + high) / 2
  return 3 * (1 - u) ** 2 * u * 0.9 + 3 * (1 - u) * u ** 2 * 1.1 + u ** 3
}

/** The ripple spreads ring by ring, with a little jitter so it does not march. */
function rippleDelay(q: number, r: number): number {
  const hash = Math.abs(Math.sin(q * 127.1 + r * 311.7) * 43758.5453) % 1
  return hexDistance(q, r) * 0.085 + hash * 0.05
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

interface Tile { q: number, r: number, key: string, x: number, y: number, scale: number }

export async function createMedalsmithDemo(canvas: HTMLCanvasElement): Promise<Demo | null> {
  const context = canvas.getContext('2d')
  if (!context)
    return null
  const ctx: CanvasRenderingContext2D = context
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const [stills, turns] = await Promise.all([
    load('/medalsmith/stills.webp'),
    load('/medalsmith/turns.webp'),
  ])

  let W = 0
  let H = 0
  let dpr = 1
  let offset = { x: 0, y: 0 }
  let velocity = { x: 0, y: 0 }
  let drifting = true
  let rippleStart = 0
  let raf = 0
  let last = 0
  const born = new Map<string, number>()
  /** Places that came into view at speed: they turn in without growing or fading in. */
  const swift = new Set<string>()
  let drag: { x: number, y: number, moved: boolean, last: number, speed: { x: number, y: number } } | null = null
  let dragged = false

  const tileSide = (): number => clamp(Math.min(W, H) * 0.28, 44, 80)
  const spacing = (): number => tileSide() * 1.12

  /** Medals shrink with distance from the middle and draw in toward it, so the rings stay close. */
  function placement(q: number, r: number): { x: number, y: number, scale: number } {
    const x = spacing() * (q + r / 2) + offset.x
    const y = spacing() * (Math.sqrt(3) / 2) * r + offset.y
    const u = Math.hypot(x, y) / Math.max(Math.min(W, H) * 0.8, 120)
    const scale = 0.36 + 0.64 * Math.exp(-1.05 * u * u)
    const pull = 0.6 + 0.4 * scale
    return { x: W / 2 + x * pull, y: H / 2 + y * pull, scale }
  }

  function visibleTiles(): Tile[] {
    const reach = Math.hypot(W, H) / 2 / 0.72 + spacing()
    const row = spacing() * Math.sqrt(3) / 2
    const tiles: Tile[] = []
    for (let r = Math.floor((-reach - offset.y) / row); r <= Math.ceil((reach - offset.y) / row); r++) {
      for (let q = Math.floor((-reach - offset.x) / spacing() - r / 2); q <= Math.ceil((reach - offset.x) / spacing() - r / 2); q++) {
        const at = placement(q, r)
        const half = tileSide() * at.scale * 0.65
        if (at.x <= -half || at.x >= W + half || at.y <= -half || at.y >= H + half)
          continue
        tiles.push({ q, r, key: `${q},${r}`, ...at })
      }
    }
    return tiles
  }

  function drawTile(tile: Tile, now: number): void {
    const t = now - (born.get(tile.key) ?? 0)
    if (t < 0)
      return
    const side = tileSide() * tile.scale * OVERSCAN
    const x = tile.x - side / 2
    const y = tile.y - side / 2
    const medal = medalAt(tile.q, tile.r)
    if (t < SPIN && !calm) {
      const frame = Math.min(FRAMES - 1, Math.floor(t / SPIN * FRAMES))
      const plain = swift.has(tile.key)
      const size = plain
        ? 1
        : 0.35 + 0.65 * grow(clamp(t / (SPIN * 0.45)))
      ctx.globalAlpha = plain
        ? 1
        : clamp(t / (SPIN * 0.25))
      const s = side * size
      ctx.drawImage(turns, frame * FRAME, medal * FRAME, FRAME, FRAME, x + (side - s) / 2, y + (side - s) / 2, s, s)
      ctx.globalAlpha = 1
      return
    }
    ctx.drawImage(stills, medal * STILL, 0, STILL, STILL, x, y, side, side)
  }

  function resize(): boolean {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height)
      return false
    dpr = Math.min(2, devicePixelRatio || 1)
    W = rect.width
    H = rect.height
    const w = Math.round(W * dpr)
    const h = Math.round(H * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    return true
  }

  function frame(time: number): void {
    raf = requestAnimationFrame(frame)
    if (!resize())
      return
    const now = time / 1000
    const dt = Math.min(now - last, 0.1)
    last = now
    if (drifting && !drag && !calm) {
      offset.x -= 11 * dt
      offset.y -= 7 * dt
    }
    if (!drag && Math.hypot(velocity.x, velocity.y) > 4) {
      offset.x += velocity.x * dt
      offset.y += velocity.y * dt
      const slow = Math.exp(-dt * 3.2)
      velocity = { x: velocity.x * slow, y: velocity.y * slow }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.imageSmoothingQuality = 'high'
    // Every place that comes into view turns in; at speed, at full size so the canvas isn't blank.
    const hurried = Boolean(drag?.moved) || Math.hypot(velocity.x, velocity.y) > 60
    const tiles = visibleTiles()
    const seen = new Set<string>()
    for (const tile of tiles) {
      seen.add(tile.key)
      if (!born.has(tile.key)) {
        born.set(tile.key, Math.max(rippleStart + rippleDelay(tile.q, tile.r), now))
        if (hurried)
          swift.add(tile.key)
      }
    }
    for (const key of born.keys()) {
      if (!seen.has(key)) {
        born.delete(key)
        swift.delete(key)
      }
    }
    // Small ones first, so the middle stands over the rim.
    tiles.sort((a, b) => a.scale - b.scale)
    for (const tile of tiles)
      drawTile(tile, now)
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0)
      return
    drag = {
      x: e.clientX,
      y: e.clientY,
      moved: false,
      last: performance.now(),
      speed: { x: 0, y: 0 },
    }
    dragged = false
    drifting = false
    velocity = { x: 0, y: 0 }
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!drag)
      return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < SLOP)
        return
      drag.moved = dragged = true
      Object.assign(drag, { x: e.clientX, y: e.clientY })
      return
    }
    const now = performance.now()
    const dt = Math.max((now - drag.last) / 1000, 0.001)
    offset.x += dx
    offset.y += dy
    drag.speed = {
      x: mix(drag.speed.x, dx / dt, 0.5),
      y: mix(drag.speed.y, dy / dt, 0.5),
    }
    Object.assign(drag, { x: e.clientX, y: e.clientY, last: now })
  })
  const release = (): void => {
    if (!drag)
      return
    const { moved, speed, last: at } = drag
    drag = null
    const pace = Math.hypot(speed.x, speed.y)
    // Let go while moving, the canvas coasts on and slows to a stop.
    if (moved && performance.now() - at < 80 && pace > 20 && !calm) {
      const held = Math.min(pace, 4000) / pace
      velocity = { x: speed.x * held, y: speed.y * held }
    }
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  // A drag isn't a click on the card's link, nor a drag of the link itself.
  const link = canvas.closest('a')
  link?.addEventListener('click', (e) => {
    if (dragged) {
      e.preventDefault()
      dragged = false
    }
  }, true)
  link?.addEventListener('dragstart', e => e.preventDefault())

  return {
    play(restart) {
      if (restart) {
        offset = { x: 0, y: 0 }
        velocity = { x: 0, y: 0 }
        drifting = true
        born.clear()
        swift.clear()
        rippleStart = performance.now() / 1000 + 0.12
      }
      if (!raf) {
        last = performance.now() / 1000
        raf = requestAnimationFrame(frame)
      }
    },
    pause() {
      cancelAnimationFrame(raf)
      raf = 0
      drag = null
    },
    prime() {
      if (!raf)
        resize()
    },
    syncTheme() {},
  }
}
