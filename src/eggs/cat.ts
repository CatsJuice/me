import type { Look } from './cat-draw'
import type { Piece } from './stage'
import type { Egg } from './types'
import { BLACK, drawCat, headOf, lookAt, strike, WHITE } from './cat-draw'

/**
 * A cat. It drops from over the egg button onto the card under it, has a good look at you, and then gets
 * on with what cats do: it jumps up onto the cards and knocks them off, one by one. At the edge of
 * one it sits a while, quite still, then all at once its head goes down and it bats at the next
 * card in quick bursts till it goes over; a card on its own goes when the cat jumps off it. They
 * fall and pile up at the bottom.
 *
 * Put the cursor on the card it's after and it bats at that instead, and given long enough it
 * gives up and goes for another. Hold the mouse on it and rub to stroke it: it shuts its eyes and
 * purrs, and stroked long enough it curls up and sleeps for a while. A click and it meows.
 */

const TUNE = {
  /** The cat's size against a card, and its limits. */
  size: [0.65, 1.15],
  /** Walking, px/s (times its size). */
  stroll: 85,
  trot: 170,
  /** How far it can jump: across, up, px (times its size). */
  reach: [240, 340],
  /** Falling cards, px/s². */
  gravity: 2600,
  /** How much rather it goes for a card higher up than one lower down, in jumps. */
  climb: 1.2,
} as const

/** One stroke of a paw batting at something, s. */
const STROKE = 0.15

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k
const rand = (a: number, b: number): number => a + Math.random() * (b - a)

/** A place to stand: the top of a card, or the bottom of the screen. */
interface Surface { piece: Piece | null, left: number, right: number, y: number }

/** A card coming down, or down. */
interface Fall {
  piece: Piece
  x: number
  y: number
  a: number
  vx: number
  vy: number
  va: number
  down: boolean
  rest: number
  ground: number
}

/** One thing the cat is doing; `step` is called each frame it isn't held or asleep, until it says it's done. */
interface Task { step: (dt: number) => boolean, done: () => void }

const cat: Egg = {
  id: 'cat',
  hint: 'eggHintCat',
  touchHint: 'eggHintTouchCat',
  start(stage) {
    const W = stage.width
    const H = stage.height
    const cards = stage.pieces(['card'])
    if (!cards.length) {
      stage.end()
      return
    }
    const sfx = stage.sfx()
    const root = document.documentElement
    stage.style(root, { cursor: '' })

    const typical = cards.map(c => c.home.w).sort((a, b) => a - b)[Math.floor(cards.length / 2)]!
    const S = clamp(typical / 160, TUNE.size[0], TUNE.size[1])
    // Three small sprites follow different points in the world. Their canvases stay at
    // native resolution and stage shake remains independent of their local transforms.
    const width = Math.ceil(192 * S)
    const height = Math.ceil(180 * S)
    const shadow = stage.layer2d({ width: 96, height: 20 })
    const { canvas, ctx, dpr } = stage.layer2d({ width, height })
    const dotLayer = stage.layer2d({ width: 36, height: 36 })
    const shade = shadow.ctx.createRadialGradient(48, 48, 0, 48, 48, 48)
    shade.addColorStop(0, 'rgba(21, 12, 28, 0.42)')
    shade.addColorStop(0.46, 'rgba(21, 12, 28, 0.24)')
    shade.addColorStop(1, 'rgba(21, 12, 28, 0)')
    shadow.ctx.scale(1, 10 / 48)
    shadow.ctx.fillStyle = shade
    shadow.ctx.fillRect(0, 0, 96, 96)
    shadow.canvas.style.opacity = '0'
    const glow = dotLayer.ctx.createRadialGradient(18, 18, 0, 18, 18, 16)
    glow.addColorStop(0, '#fff')
    glow.addColorStop(0.1, '#ffe4e4')
    glow.addColorStop(0.14, '#ff2727')
    glow.addColorStop(0.27, 'rgba(255, 30, 30, 0.48)')
    glow.addColorStop(1, 'rgba(255, 0, 0, 0)')
    dotLayer.ctx.fillStyle = glow
    dotLayer.ctx.fillRect(0, 0, 36, 36)
    dotLayer.canvas.style.opacity = '0'
    const floor: Surface = {
      piece: null,
      left: -200,
      right: W + 200,
      y: H - 3,
    }

    // ———— The cards: where they are, whether they've gone ————
    const falls = new Map<Piece, Fall>()
    const moving = new Set<Fall>()
    const wobble = new Map<Piece, { a: number, v: number }>()
    const guarded = new Map<Piece, number>()
    let clock = 0
    const top = (p: Piece): Surface => ({
      piece: p,
      left: p.home.x - p.home.w / 2,
      right: p.home.x + p.home.w / 2,
      y: p.home.y - p.home.h / 2,
    })
    /** Cards still up there, with room above them for a cat. */
    const standing = (): Piece[] => cards.filter((p) => {
      const y = p.home.y - p.home.h / 2
      return !falls.has(p) && y > 70 * S && y < H - 20
    })
    const isGuarded = (p: Piece): boolean => (guarded.get(p) ?? 0) > clock
    /** The card right beside this one, on this side, at the same height. */
    function beside(p: Piece, dir: number): Piece | null {
      const a = top(p)
      let best: Piece | null = null
      let gap = 44
      for (const q of standing()) {
        if (q === p)
          continue
        const b = top(q)
        if (Math.abs(b.y - a.y) > 8)
          continue
        const g = dir > 0
          ? b.left - a.right
          : a.left - b.right
        if (g > -4 && g < gap) {
          gap = g
          best = q
        }
      }
      return best
    }
    const lonely = (p: Piece): boolean => !beside(p, 1) && !beside(p, -1)

    function fall(p: Piece, dir: number, push: number): void {
      if (falls.has(p))
        return
      const w = wobble.get(p)
      const f: Fall = {
        piece: p,
        x: p.home.x + p.x,
        y: p.home.y + p.y,
        a: w?.a ?? 0,
        vx: dir * push * rand(0.85, 1.15),
        vy: -rand(40, 140),
        va: dir * rand(2.2, 3.4),
        down: false,
        rest: 0,
        ground: H - 2,
      }
      falls.set(p, f)
      moving.add(f)
      wobble.delete(p)
      p.z = 5 + falls.size
    }
    /** Only a new arrival needs to find its support. An older card never floats up to meet it. */
    function support(x: number, w: number): number {
      let y = H - 2
      for (const f of falls.values()) {
        if (!f.down)
          continue
        const box = f.piece.home
        const width = box.w * Math.abs(Math.cos(f.rest)) + box.h * Math.abs(Math.sin(f.rest))
        if (Math.abs(f.x - x) < (width + w) * 0.35)
          y = Math.min(y, f.ground - 7)
      }
      return y
    }
    function runFalls(dt: number): void {
      for (const f of moving) {
        const { w, h } = f.piece.home
        if (!f.down) {
          f.vy += TUNE.gravity * dt
          f.x += f.vx * dt
          f.y += f.vy * dt
          f.a += f.va * dt
          f.vx *= 1 - dt * 0.4
          const half = Math.abs(w / 2 * Math.sin(f.a)) + Math.abs(h / 2 * Math.cos(f.a))
          const width = Math.abs(w * Math.cos(f.a)) + Math.abs(h * Math.sin(f.a))
          const ground = support(f.x, width)
          if (f.y + half >= ground) {
            f.y = ground - half
            if (f.vy > 420) {
              sfx.thud(Math.min(1, f.vy / 1600))
              if (!stage.reduced)
                stage.shake(Math.min(5, f.vy / 400))
              f.vy *= -0.22
              f.va *= 0.45
              f.vx *= 0.6
            }
            else {
              f.down = true
              f.ground = ground
              f.rest = Math.round(f.a / (Math.PI / 2)) * (Math.PI / 2) + rand(-0.12, 0.12)
            }
          }
        }
        else {
          // settle flat
          f.a += (f.rest - f.a) * (1 - Math.exp(-dt * 8))
          const half = Math.abs(w / 2 * Math.sin(f.a)) + Math.abs(h / 2 * Math.cos(f.a))
          f.y = f.ground - half
          if (Math.abs(f.rest - f.a) < 0.0005)
            moving.delete(f)
        }
        f.piece.x = f.x - f.piece.home.x
        f.piece.y = f.y - f.piece.home.y
        f.piece.angle = f.a
      }
      for (const [p, w] of wobble) {
        w.v += (-260 * w.a - 12 * w.v) * dt
        w.a += w.v * dt
        p.angle = w.a
        if (Math.abs(w.a) < 0.0005 && Math.abs(w.v) < 0.005) {
          p.angle = 0
          wobble.delete(p)
        }
      }
    }
    function nudge(p: Piece, dir: number, k: number): void {
      const w = wobble.get(p) ?? { a: 0, v: 0 }
      w.v += dir * k
      wobble.set(p, w)
    }

    // ———— The cat ————
    const L: Look = {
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
      paw: 0,
      pawX: 0,
      pawY: 0,
      paw2X: 0,
      paw2Y: 0,
      rear: 0,
      front: 0.2,
      lookX: 0,
      lookY: 0,
      gaze: 0,
      blink: 0,
      happy: 0,
      sleep: 0,
      mouth: 0,
      tail: 0,
    }
    // what it's asked to hold; it eases toward these
    const want = {
      crouch: 0,
      sit: 0,
      loaf: 0,
      hunt: 0,
      wiggle: 0,
      groom: 0,
      stretch: 0,
      yawn: 0,
      rear: 0,
      front: 0.2,
    }
    // it drops in from just over the egg button, if there's one to be seen; otherwise it walks in from the side
    const egg = document.getElementById('egg')?.getBoundingClientRect()
    const above: Surface | null = egg && egg.width > 0 && egg.bottom > 0
      ? {
          piece: null,
          left: egg.left,
          right: egg.right,
          y: -4,
        }
      : null
    const me = {
      x: above
        ? (above.left + above.right) / 2
        : W + 70 * S,
      y: above?.y ?? floor.y,
      dir: -1,
      surf: above ?? floor,
      airborne: false,
    }
    let task: Task | null = null
    let leaving = false
    let held = false
    let asleep = 0
    let landedAt = -Infinity
    function land(): void {
      landedAt = clock
      sfx.pat()
    }
    let fond = 0
    let rubbed = 0
    /** How far it's been stroked since the button went down. */
    let stroked = 0
    let staring = false
    /** Batting at something: strokes so far (-1 not), and at what (world). */
    let bat = -1
    let batAt = { x: 0, y: 0 }
    /** Whether that's its own idea, a swat at a cursor flicked past (run here), not a task's. */
    let playful = false
    /** What it has its eyes on, if anything. */
    let prey: (() => { x: number, y: number }) | null = null
    /** What it has a paw pressed down on, if anything. */
    let press: (() => { x: number, y: number }) | null = null
    /** The laser pointer: on while the button's held down anywhere but on the cat. */
    const laser = { on: false, x: 0, y: 0 }
    /** Whether it's after the laser (or looking for where it went), not getting on with the cards. */
    let chasing = false

    const pointer = {
      x: -999,
      y: -999,
      vx: 0,
      vy: 0,
      in: false,
      t: 0,
    }
    let contact: number | null = null
    stage.on(window, 'pointermove', (e) => {
      if (contact !== null && e.pointerId !== contact)
        return
      const now = performance.now()
      const dt = Math.max(1, now - pointer.t) / 1000
      pointer.vx = pointer.in
        ? (e.clientX - pointer.x) / dt
        : 0
      pointer.vy = pointer.in
        ? (e.clientY - pointer.y) / dt
        : 0
      if (held) {
        const d = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y)
        rubbed += d
        stroked += d
      }
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.t = now
      pointer.in = true
      if (laser.on) {
        laser.x = e.clientX
        laser.y = e.clientY
      }
    }, { passive: true })
    stage.on(document, 'pointerleave', () => {
      pointer.in = false
    })

    /** Where its head is, and whether a point is on the cat. */
    const head = (): { x: number, y: number } => {
      const h = headOf(L)
      return { x: me.x + me.dir * h.x * S, y: me.y + h.y * S }
    }
    function onCat(x: number, y: number): boolean {
      const cx = me.x + me.dir * 4 * S
      const cy = me.y - 24 * S
      const hd = head()
      return ((x - cx) / (40 * S)) ** 2 + ((y - cy) / (24 * S)) ** 2 < 1 || Math.hypot(x - hd.x, y - hd.y) < 19 * S
    }

    let downAt: { x: number, y: number } | null = null
    stage.on(window, 'pointerdown', (e) => {
      if (e.button !== 0 || leaving || contact !== null || (e.target as Element | null)?.closest?.('button, .bar-actions'))
        return
      contact = e.pointerId
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.t = performance.now()
      pointer.in = true
      pointer.vx = pointer.vy = 0
      e.preventDefault()
      if (me.airborne || !onCat(e.clientX, e.clientY)) {
        laser.on = true
        laser.x = e.clientX
        laser.y = e.clientY
        return
      }
      held = true
      rubbed = 0
      stroked = 0
      downAt = { x: e.clientX, y: e.clientY }
    })
    const cancel = (): void => {
      contact = null
      held = false
      rubbed = stroked = 0
      downAt = null
      pointer.in = false
      laser.on = false
    }
    stage.on(window, 'pointercancel', (e) => {
      if (e.pointerId === contact)
        cancel()
    })
    stage.on(window, 'blur', cancel)
    stage.on(window, 'pointerup', (e) => {
      if (e.pointerId !== contact)
        return
      contact = null
      laser.on = false
      if (e.pointerType === 'touch')
        pointer.in = false
      if (!held)
        return
      held = false
      if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6 && stroked < 12) {
        // just a click: hello
        meow(1.05)
      }
      else if (fond >= 1 && !asleep) {
        asleep = rand(8, 11)
        fond = 0
      }
      downAt = null
    })

    let mouthUntil = 0
    function meow(pitch = 1): void {
      sfx.meow(pitch * rand(0.95, 1.08))
      mouthUntil = clock + 0.45
    }

    const overCard = (p: Piece): boolean => {
      if (!pointer.in)
        return false
      const s = top(p)
      return pointer.x > s.left - 12 && pointer.x < s.right + 12 && pointer.y > s.y - 60 * S && pointer.y < p.home.y + p.home.h / 2 + 12
    }
    const mid = (s: Surface): number => s.piece
      ? (s.left + s.right) / 2
      : me.x

    /** The first surface below the paws, including cards lying on their sides in the pile. */
    function beneath(x: number, y: number, pileOnly = false): number {
      let ground = floor.y
      for (const p of cards) {
        const { w, h } = p.home
        const f = falls.get(p)
        if (!f) {
          const top = p.home.y - h / 2
          if (!pileOnly && Math.abs(x - p.home.x) <= w / 2 && top >= y - 1)
            ground = Math.min(ground, top)
          continue
        }
        if (!f.down)
          continue
        // Intersect a vertical line with both pairs of sides of the rotated rectangle.
        const c = Math.cos(f.a)
        const s = Math.sin(f.a)
        const dx = x - f.x
        if (Math.abs(dx) > (Math.abs(w * c) + Math.abs(h * s)) / 2)
          continue
        const a = Math.abs(s) > 0.0001
          ? (-dx * c / s - w / (2 * Math.abs(s)))
          : -Infinity
        const b = Math.abs(c) > 0.0001
          ? (dx * s / c - h / (2 * Math.abs(c)))
          : -Infinity
        const top = f.y + Math.max(a, b)
        if (top >= y - 1)
          ground = Math.min(ground, top)
      }
      return ground
    }

    // ———— Tasks: walking, jumping, waiting, swiping ————
    function run(t: Omit<Task, 'done'>): Promise<void> {
      return new Promise((resolve) => {
        if (leaving) {
          resolve()
          return
        }
        task = { ...t, done: resolve }
      })
    }
    const wait = (s: number): Promise<void> => {
      let t = 0
      return run({
        step: (dt) => {
          t += dt
          return t >= s
        },
      })
    }
    function walkTo(x: number, fast = false): Promise<void> {
      const speed = (fast
        ? TUNE.trot
        : TUNE.stroll) * S
      return run({
        step: (dt) => {
          const d = x - me.x
          if (Math.abs(d) < 1.5) {
            me.x = x
            return true
          }
          me.dir = Math.sign(d)
          const step = Math.min(Math.abs(d), speed * dt)
          me.x += me.dir * step
          L.walk += step / (8 * S)
          L.stride = Math.min(1, L.stride + dt * 6)
          return false
        },
      })
    }
    /** A crouch and a wiggle, then off, to a point on another surface. */
    async function jump(to: Surface, x: number): Promise<void> {
      me.dir = Math.sign(x - me.x) || me.dir
      want.crouch = 1
      want.sit = 0
      want.front = 0
      await wait(0.42)
      if (leaving)
        return
      const from = { x: me.x, y: me.y }
      const was = me.surf
      // a card standing on its own goes when it's kicked off from
      if (!stage.reduced && was.piece && lonely(was.piece) && !isGuarded(was.piece) && !overCard(was.piece))
        fall(was.piece, -me.dir, 110)
      const up = from.y - to.y
      const T = 0.38 + Math.hypot(x - from.x, up) / 1500
      const arc = stage.reduced
        ? 8
        : 26 + Math.max(0, up) * 0.32
      me.airborne = true
      want.crouch = 0
      sfx.swish()
      let t = 0
      await run({
        step: (dt) => {
          t = Math.min(1, t + dt / T)
          me.x = lerp(from.x, x, t)
          me.y = lerp(from.y, to.y, t) - 4 * arc * t * (1 - t)
          L.air = Math.sin(Math.PI * Math.min(1, t * 1.15))
          return t >= 1
        },
      })
      me.airborne = false
      L.air = 0
      me.surf = to
      me.y = to.y
      land()
      want.crouch = 0.7
      await wait(0.16)
      want.crouch = 0
    }
    /** Bats at something, quick, n strokes; `hit` on each, as the paw comes down on it. */
    function scrabble(at: () => { x: number, y: number }, n: number, hit: () => void): Promise<void> {
      bat = 0
      playful = false
      return run({
        step: (dt) => {
          batAt = at()
          const was = bat
          bat += dt / STROKE
          if (Math.floor(was - 0.45) < Math.floor(bat - 0.45))
            hit()
          if (bat >= n) {
            bat = -1
            return true
          }
          return false
        },
      })
    }

    // ———— Where to go ————
    /** Something to do from up on a card: a card beside it to push off, or this one, to kick off. */
    function chore(s: Surface): { push: Piece, dir: number } | null {
      if (!s.piece)
        return null
      for (const dir of [me.dir, -me.dir]) {
        const q = beside(s.piece, dir)
        if (q && !isGuarded(q))
          return { push: q, dir }
      }
      return null
    }
    function reachable(a: Surface, b: Surface): boolean {
      const gap = Math.max(0, b.left - a.right, a.left - b.right)
      const up = a.y - b.y
      if (!b.piece)
        return true
      return gap < TUNE.reach[0] * S && up < TUNE.reach[1] * S && up > -520 * S
    }
    /** The nearest card with something to do on it, and the way there (each surface to jump to). */
    function plan(): Surface[] | null {
      const nodes = [
        floor,
        ...standing().map(top),
      ]
      const key = (s: Surface): Piece | null => s.piece
      const start = nodes.find(s => s.piece === me.surf.piece) ?? floor
      const prev = new Map<Piece | null, Surface | null>([
        [
          key(start),
          null,
        ],
      ])
      // every card with something to do on it, and how many jumps away
      let frontier = [start]
      const found: { s: Surface, hops: number }[] = []
      for (let hops = 1; frontier.length; hops++) {
        const next: Surface[] = []
        for (const a of frontier) {
          const options = nodes.filter(b => !prev.has(key(b)) && reachable(a, b))
            .sort((p, q) => Math.abs(mid(p) - me.x) - Math.abs(mid(q) - me.x))
          for (const b of options) {
            prev.set(key(b), a)
            const p = b.piece
            if (p && !isGuarded(p) && (chore(b) || lonely(p)))
              found.push({ s: b, hops })
            next.push(b)
          }
        }
        frontier = next
      }
      // a near one, but not always the nearest, and up is as good as down: it likes being high up
      const score = (f: { s: Surface, hops: number }): number => f.hops
        + Math.abs(mid(f.s) - me.x) / (W * 0.5)
        - (f.s.y < me.surf.y - 20
          ? TUNE.climb
          : 0)
        + Math.random() * 1.2
      const best = found.map(f => ({
        f,
        k: score(f),
      })).sort((p, q) => p.k - q.k)[0]?.f.s
      if (!best)
        return null
      const path: Surface[] = []
      for (let s: Surface | null = best; s && s !== start; s = prev.get(key(s)) ?? null)
        path.unshift(s)
      return path
    }

    async function travel(path: Surface[]): Promise<void> {
      for (const to of path) {
        if (leaving)
          return
        const here = me.surf
        // walk to the best place to jump from, then jump to the nearest place on the other
        const m = 14 * S
        const aim = clamp(mid(to), to.left + m, to.right - m)
        const from = clamp(aim, here.left + m, here.right - m)
        await walkTo(from)
        if (leaving)
          return
        const land = to.piece
          ? clamp(me.x + Math.sign(aim - me.x) * 30 * S, to.left + m, to.right - m)
          : clamp(me.x + me.dir * 60 * S, 40, W - 40)
        await jump(to, land)
      }
    }

    /** Sits at the edge, still, then drops its head, eyes on it, and bats at it till it goes; or at the cursor, if that's in the way. */
    async function push(q: Piece, dir: number): Promise<void> {
      const here = me.surf
      const edge = dir > 0
        ? here.right - 12 * S
        : here.left + 12 * S
      await walkTo(edge)
      if (leaving)
        return
      me.dir = dir
      want.sit = 1
      want.front = 0.15
      // sits there a while, still, as if it hadn't noticed
      await wait(rand(0.9, 1.7))
      if (leaving)
        return
      // then all at once: head down, eyes on it
      const spot = (): { x: number, y: number } => {
        const s = top(q)
        return {
          x: dir > 0
            ? s.left + 10 * S
            : s.right - 10 * S,
          y: s.y,
        }
      }
      const at = (): { x: number, y: number } => ({ x: pointer.x, y: pointer.y })
      const done = (): void => {
        prey = null
        want.hunt = 0
      }
      prey = spot
      want.hunt = 1
      await wait(rand(0.35, 0.6))
      let bouts = 0
      let patience = 0
      while (bouts < 3) {
        if (leaving)
          return done()
        if (overCard(q)) {
          // the cursor's in the way: at that instead
          prey = at
          await scrabble(at, Math.round(rand(2, 4)), () => sfx.swish())
          patience++
          if (patience >= 4) {
            guarded.set(q, clock + 7)
            done()
            want.front = 1
            meow(0.85)
            await wait(0.7)
            want.sit = 0
            return
          }
          prey = spot
          await wait(rand(0.2, 0.5))
          continue
        }
        // a quick go at it, then still again, watching; the last one has it over
        bouts++
        const last = bouts === 3
        const n = last
          ? 2
          : Math.round(rand(3, 5))
        let hits = 0
        await scrabble(spot, n, () => {
          hits++
          sfx.pat()
          if (last && hits === n)
            fall(q, dir, 150)
          else
            nudge(q, dir, 0.35 + bouts * 0.2)
        })
        if (!last)
          await wait(rand(0.35, 0.8))
      }
      // and watch it go
      prey = () => ({ x: q.home.x + q.x, y: q.home.y + q.y })
      await wait(0.8)
      done()
      await wait(0.3)
      want.sit = 0
    }

    // ———— Little things it does now and then ————
    /** Sits and washes its face. */
    async function groom(): Promise<void> {
      want.sit = 1
      await wait(0.4)
      want.groom = 1
      await wait(rand(1.6, 2.8))
      want.groom = 0
      await wait(0.35)
    }
    /** A long stretch, front paws out, and a big yawn. */
    async function stretch(): Promise<void> {
      want.sit = 0
      want.stretch = 1
      await wait(0.55)
      want.yawn = 1
      mouthUntil = clock + 1
      await wait(1.1)
      want.yawn = 0
      want.stretch = 0
      await wait(0.4)
    }
    /** Has a look round: over there, over there, then you. */
    async function lookRound(): Promise<void> {
      want.sit = 1
      for (const side of [me.dir, -me.dir]) {
        prey = () => ({ x: me.x + side * 300 * S, y: me.y - rand(20, 120) * S })
        await wait(rand(0.5, 0.9))
      }
      prey = null
      staring = true
      want.front = 1
      await wait(0.6)
      staring = false
      want.front = 0.2
    }
    async function fidget(): Promise<void> {
      const pick = Math.random()
      if (pick < 0.4)
        await groom()
      else if (pick < 0.7)
        await stretch()
      else
        await lookRound()
      want.sit = 0
    }

    // ———— The laser pointer ————
    const dot = (): { x: number, y: number } => ({ x: laser.x, y: laser.y })
    /** What a point is over: the highest card top below it (give or take the gap between cards), or the floor. */
    function under(p: { x: number, y: number }): Surface {
      const slack = 24 * S
      let best = floor
      for (const s of standing().map(top)) {
        if (p.x > s.left - slack && p.x < s.right + slack && s.y > p.y - 14 && s.y < best.y)
          best = s
      }
      return best
    }
    /** The way from where it is to a surface, a jump at a time. */
    function route(goal: Surface): Surface[] | null {
      const nodes = [
        floor,
        ...standing().map(top),
      ]
      const start = nodes.find(n => n.piece === me.surf.piece) ?? floor
      const prev = new Map<Piece | null, Surface | null>([
        [
          start.piece,
          null,
        ],
      ])
      let frontier = [start]
      while (frontier.length) {
        const next: Surface[] = []
        for (const a of frontier) {
          for (const b of nodes) {
            if (prev.has(b.piece) || !reachable(a, b))
              continue
            prev.set(b.piece, a)
            if (b.piece === goal.piece) {
              const path: Surface[] = []
              for (let s: Surface | null | undefined = b; s && s !== start; s = prev.get(s.piece))
                path.unshift(s)
              return path
            }
            next.push(b)
          }
        }
        frontier = next
      }
      return null
    }
    /** Runs flat out along where it is, toward x (which can move), for a moment. */
    function dash(to: () => number): Promise<void> {
      const speed = TUNE.trot * 1.6 * S
      let t = 0
      return run({
        step: (dt) => {
          t += dt
          const x = clamp(to(), Math.max(30, me.surf.left + 10 * S), Math.min(W - 30, me.surf.right - 10 * S))
          const d = x - me.x
          if (!laser.on || Math.abs(d) < 2 || t > 0.6)
            return true
          me.dir = Math.sign(d)
          const step = Math.min(Math.abs(d), speed * dt)
          me.x += me.dir * step
          L.walk += step / (8 * S)
          L.stride = Math.min(1, L.stride + dt * 8)
          return false
        },
      })
    }
    /** Keeps still a while, or till the dot goes or moves off. */
    function hold(s: number): Promise<void> {
      const p0 = dot()
      let t = 0
      return run({
        step: (dt) => {
          t += dt
          const p = dot()
          return t >= s || !laser.on || Math.hypot(p.x - p0.x, p.y - p0.y) > 36 * S
        },
      })
    }
    /** A hop where it is: up, and along to x, swatting at the top if asked. */
    async function hop(x: number, height: number, swat: boolean): Promise<void> {
      const from = { x: me.x, y: me.y }
      const T = 0.26 + height / (900 * S)
      me.airborne = true
      want.crouch = 0
      sfx.swish()
      let t = 0
      await run({
        step: (dt) => {
          const was = t
          t = Math.min(1, t + dt / T)
          me.x = lerp(from.x, x, t)
          me.y = from.y - 4 * height * t * (1 - t)
          L.air = Math.sin(Math.PI * t) * 0.8
          if (swat && was < 0.3 && t >= 0.3) {
            bat = 0
            playful = true
            batAt = dot()
          }
          return t >= 1
        },
      })
      me.airborne = false
      L.air = 0
      me.y = from.y
      land()
      want.crouch = 0.7
      await wait(0.12)
      want.crouch = 0
    }
    /** After the dot: across, up, along, and pounce; till it goes. */
    async function pursue(): Promise<void> {
      prey = dot
      want.hunt = 1
      want.sit = 0
      if (Math.random() < 0.5)
        sfx.meow(1.5, 0.12)
      await hold(0.3)
      for (;;) {
        if (!laser.on || leaving)
          break
        const p = dot()
        let s = under(p)
        // high up on the page with nothing under it: stay put and look up at it
        if (!s.piece && me.surf.piece && floor.y - p.y > 190 * S)
          s = me.surf
        if (s.piece !== me.surf.piece) {
          // it's on another card, or down on the floor: the next jump on the way there
          const to = route(s)?.[0]
          if (!to) {
            // can't get there: just watch it
            want.sit = 1
            await hold(0.4)
            want.sit = 0
            continue
          }
          const m = 14 * S
          const aim = clamp(to.piece === s.piece
            ? p.x
            : mid(to), to.left + m, to.right - m)
          await dash(() => clamp(aim, me.surf.left + m, me.surf.right - m))
          if (!laser.on)
            break
          if (Math.abs(me.x - clamp(aim, me.surf.left + m, me.surf.right - m)) > 4)
            continue
          await jump(to, to.piece
            ? clamp(aim, to.left + m, to.right - m)
            : clamp(aim, 40, W - 40))
          want.hunt = 1
          continue
        }
        const dx = p.x - me.x
        const high = s.y - p.y
        // head down for one on the ground, up for one up the wall
        want.hunt = high < 46 * S
          ? 1
          : 0
        if (Math.abs(dx) > 50 * S) {
          // along to it, flat out
          await dash(() => dot().x - Math.sign(dot().x - me.x) * 30 * S)
          continue
        }
        me.dir = Math.sign(dx) || me.dir
        if (high < 46 * S) {
          // right there: down low, the rump going, and pounce
          want.crouch = 1
          want.wiggle = 1
          await hold(rand(0.35, 0.8))
          want.wiggle = 0
          if (!laser.on)
            break
          // so it comes down with its front paws on it
          me.dir = Math.sign(dot().x - me.x) || me.dir
          const x = clamp(dot().x - me.dir * 24 * S, Math.max(30, me.surf.left + 8 * S), Math.min(W - 30, me.surf.right - 8 * S))
          await hop(x, 18 * S, false)
          if (!laser.on)
            break
          // got it: a paw held down on it, eyes on the paw; then a peek under, to see
          press = dot
          sfx.pat()
          await hold(rand(0.6, 1.2))
          press = null
          await hold(rand(0.25, 0.5))
        }
        else if (high < 105 * S) {
          // just out of reach: up on its back legs, both paws going at it
          want.crouch = 0
          want.sit = 0
          want.rear = 1
          await hold(0.25)
          if (laser.on)
            await scrabble(dot, Math.round(rand(4, 7)), () => {})
          bat = -1
          await hold(rand(0.3, 0.6))
          want.rear = 0
          await hold(0.2)
        }
        else if (high < 190 * S) {
          // up the wall: a look up at it, and a leap
          want.sit = 1
          await hold(rand(0.3, 0.6))
          want.sit = 0
          want.crouch = 1
          await hold(0.2)
          if (!laser.on)
            break
          await hop(me.x + me.dir * 6 * S, Math.min(high, 150 * S) * 0.85, true)
          await hold(rand(0.2, 0.4))
        }
        else {
          // out of reach: sits and stares up at it
          want.crouch = 0
          want.sit = 1
          await hold(0.5)
          want.sit = 0
        }
      }
      want.crouch = 0
      want.wiggle = 0
      want.hunt = 0
      want.rear = 0
      bat = -1
      press = null
    }
    /** Where did it go? A look round for it; over early if it's back. */
    async function puzzled(): Promise<void> {
      want.sit = 1
      for (const side of [me.dir, -me.dir]) {
        prey = () => ({ x: me.x + side * 300 * S, y: me.y - 60 * S })
        let t = 0
        const s = rand(0.5, 0.8)
        await run({
          step: (dt) => {
            t += dt
            return t >= s || laser.on
          },
        })
        if (laser.on)
          return
      }
      prey = null
      await wait(0.3)
      want.sit = 0
    }
    /** Drops whatever it was up to (and never goes back to it) and goes after the dot. */
    async function chase(): Promise<void> {
      chasing = true
      task = null
      bat = -1
      press = null
      playful = false
      prey = null
      staring = false
      asleep = 0
      for (const k of [
        'crouch',
        'sit',
        'loaf',
        'hunt',
        'wiggle',
        'groom',
        'stretch',
        'yawn',
        'rear',
      ] as const)
        want[k] = 0
      want.front = 0.2
      if (me.surf !== floor && !me.surf.piece)
        await jump(floor, me.x)
      for (;;) {
        await pursue()
        if (leaving)
          return
        await puzzled()
        if (leaving)
          return
        if (!laser.on)
          break
      }
      prey = null
      chasing = false
      void roam()
    }

    // ———— Its day ————
    async function enter(): Promise<void> {
      if (above) {
        // Straight down from over the egg button onto the card under it, then a look at you
        const under = (s: Surface): number => Math.hypot(Math.max(0, s.left - me.x, me.x - s.right) * 3, s.y)
        const below = standing().map(top).sort((a, b) => under(a) - under(b))[0] ?? floor
        const m = 16 * S
        const x = below.piece
          ? clamp(me.x, below.left + m, below.right - m)
          : me.x
        const from = { x: me.x, y: me.y }
        me.dir = -1
        me.airborne = !stage.reduced
        if (!stage.reduced)
          sfx.swish()
        let t = stage.reduced ? 1 : 0
        await run({
          step: (dt) => {
            t = Math.min(1, t + dt / (0.28 + below.y / 2000))
            me.x = lerp(from.x, x, t)
            me.y = lerp(from.y, below.y, t * t)
            L.air = Math.sin(Math.PI * Math.min(1, t * 1.1)) * 0.6
            return t >= 1
          },
        })
        me.airborne = false
        L.air = 0
        me.surf = below
        me.y = below.y
        land()
        want.crouch = 0.8
        await wait(0.18)
        want.crouch = 0
        want.sit = 1
        await wait(0.45)
        staring = true
        want.front = 1
        await wait(0.4)
        meow()
        await wait(1)
        staring = false
        want.front = 0.2
      }
      else {
        // In from the side, a look round, a look at you
        await walkTo(W - 140 * S)
        want.sit = 1
        await wait(0.5)
        staring = true
        want.front = 1
        await wait(0.4)
        meow()
        await wait(1)
        staring = false
        want.front = 0.2
      }
    }
    async function roam(): Promise<void> {
      want.sit = 0
      if (stage.reduced) {
        // Keep the laser, strokes and little gestures, without automatic jumps and card drops.
        want.sit = 1
        return
      }
      for (;;) {
        if (leaving)
          return
        const job = chore(me.surf)
        if (job) {
          await push(job.push, job.dir)
          if (Math.random() < 0.3)
            await fidget()
          continue
        }
        if (me.surf.piece && lonely(me.surf.piece) && !isGuarded(me.surf.piece)) {
          // on one on its own: a look at you before kicking it off
          want.sit = 1
          staring = true
          want.front = 1
          await wait(1)
          staring = false
          want.sit = 0
        }
        const path = plan()
        if (path?.length) {
          await travel(path)
          if (Math.random() < 0.2)
            await fidget()
          continue
        }
        if (standing().some(p => isGuarded(p))) {
          // they're watched: wait a bit, and pass the time
          if (Math.random() < 0.6) {
            await fidget()
          }
          else {
            want.sit = 1
            await wait(1.5)
            want.sit = 0
          }
          continue
        }
        // Done. Down, a proud look at you, and a nap on the heap.
        if (me.surf.piece)
          await jump(floor, clamp(me.x + me.dir * 60 * S, 60, W - 60))
        const napX = clamp(W / 2 + rand(-80, 80), 60, W - 60)
        await walkTo(napX)
        const bed = beneath(napX, 0, true)
        if (bed < floor.y - 8 && !leaving)
          await jump({ ...floor, y: bed }, napX)
        want.sit = 1
        staring = true
        want.front = 1
        await wait(0.6)
        meow(1.1)
        await wait(1.4)
        staring = false
        want.sit = 0
        want.loaf = 1
        asleep = Infinity
        return
      }
    }
    void enter().then(roam)

    // ———— Each frame ————
    let blinkAt = rand(2, 5)
    let lastPaint = 0
    let paintBudget = 0
    let cursor = ''
    let dotVisible = false
    let lastLeft = Number.NaN
    let lastTop = Number.NaN
    let lastPurr = 0
    stage.frame((dt) => {
      dt = Math.min(dt, 0.05)
      clock += dt
      runFalls(dt)

      const idle = held || asleep > 0
      if (asleep > 0 && asleep !== Infinity && !held) {
        asleep -= dt
        if (asleep <= 0) {
          asleep = 0
          want.loaf = 0
          meow(1.1)
        }
      }
      // stroking: happy eyes, a purr, and fond of you
      if (held) {
        fond = Math.min(1.2, fond + Math.min(rubbed, 80) / (1400 * S))
        rubbed = 0
      }
      const purring = leaving || sfx.muted
        ? 0
        : held
          ? 0.9
          : asleep > 0
            ? 0.35
            : 0
      if (purring !== lastPurr) {
        sfx.purr(purring)
        lastPurr = purring
      }
      // the laser: it's off after that, whatever it was doing (once it's landed)
      if (laser.on && !chasing && !held && !me.airborne && !leaving)
        void chase()
      const walk = L.walk
      if (!idle && task && !leaving) {
        if (task.step(dt)) {
          const t = task
          task = null
          t.done()
        }
      }
      if (walk === L.walk)
        L.stride = Math.max(0, L.stride - dt * 5)
      // Keep physics and input on the stage clock. Only rasterize the cat at
      // 60 Hz, carrying unused time across frames on e.g. 90 and 144 Hz displays.
      const resting = !held && !leaving && !laser.on && !chasing
      const interval = resting && asleep > 0 && L.sleep > 0.99
        ? 1 / 20
        : resting && stage.reduced
          ? 1 / 30
          : 1 / 60
      paintBudget += dt
      if (paintBudget + 0.0005 < interval && laser.on === dotVisible)
        return
      paintBudget = clamp(paintBudget - interval, -0.0005, interval)
      dt = clock - lastPaint
      lastPaint = clock

      // where it's looking: at the cursor if it's close, or you if staring
      const hd = head()
      const dx = pointer.x - hd.x
      const dy = pointer.y - hd.y
      const near = pointer.in && Math.hypot(dx, dy) < 320 * S
      const ease = 1 - Math.exp(-dt * 9)
      const eye = prey && !held && asleep <= 0
        ? prey()
        : null
      const frontWant = held || asleep > 0
        ? 0.9
        : eye
          ? 0
          : near && !me.airborne
            ? Math.max(want.front, 0.65)
            : want.front
      L.front += (frontWant - L.front) * ease
      // the eyes, and the head turned with them: right round to what it's after, a little toward the cursor
      let lx = staring
        ? 0
        : 0.6
      let ly = 0
      let gz = 0
      if (eye) {
        const to = lookAt(L, (eye.x - me.x) * me.dir / S, (eye.y - me.y) / S)
        gz = to.gaze
        lx = to.lookX
        ly = to.lookY
      }
      else if (near) {
        gz = clamp(Math.atan2(dy, Math.abs(dx)) * 0.35, -0.35, 0.3)
        lx = clamp(dx * me.dir / 60, -1, 1)
        ly = clamp(dy / 60, -1, 1)
      }
      if (held || asleep > 0)
        gz = 0
      L.lookX += (lx - L.lookX) * (1 - Math.exp(-dt * 16))
      L.lookY += (ly - L.lookY) * (1 - Math.exp(-dt * 16))
      L.gaze += (gz - L.gaze) * (1 - Math.exp(-dt * 12))
      L.crouch += (want.crouch - L.crouch) * ease
      const calm = held || asleep > 0
        ? 0
        : 1
      L.wiggle += (want.wiggle * calm - L.wiggle) * ease
      L.groom += (want.groom * calm - L.groom) * (1 - Math.exp(-dt * 6))
      L.stretch += (want.stretch * calm - L.stretch) * (1 - Math.exp(-dt * 5))
      L.yawn += (want.yawn * calm - L.yawn) * (1 - Math.exp(-dt * 7))
      L.rear += (want.rear * calm - L.rear) * (1 - Math.exp(-dt * 10))
      L.lick += dt * 9
      // it drops into a stare all at once, and comes out of it slowly
      L.hunt += ((held || asleep > 0
        ? 0
        : want.hunt) - L.hunt) * (1 - Math.exp(-dt * (want.hunt > L.hunt
        ? 16
        : 5)))
      L.sit += ((held
        ? Math.max(want.sit, 0.6)
        : want.sit) * (1 - L.loaf) - L.sit) * ease
      L.loaf += ((asleep > 0
        ? 1
        : want.loaf) - L.loaf) * (1 - Math.exp(-dt * 4))
      L.happy += ((held
        ? 1
        : 0) - L.happy) * ease
      L.sleep += ((asleep > 0 && !held
        ? 1
        : 0) - L.sleep) * ease
      L.mouth += ((clock < mouthUntil
        ? 1
        : 0) - L.mouth) * (1 - Math.exp(-dt * 20))
      L.tail += dt * (asleep > 0
        ? 0.6
        : held
          ? 4
          : 2.2)
      const since = clock - landedAt
      const landing = since < 0.55 && !stage.reduced
        ? Math.sin(since * 15) * Math.exp(-since * 6)
        : 0
      // blinking
      blinkAt -= dt
      if (blinkAt < 0) {
        L.blink = 1
        blinkAt = rand(2.5, 6)
      }
      L.blink = Math.max(0, L.blink - dt * 7)

      // the paw: batting, a stroke at a time: out over it, down, raked back, and up again
      if (bat >= 0) {
        strike(L, bat, (batAt.x - me.x) * me.dir / S, (batAt.y - me.y) / S)
        L.paw = Math.min(1, L.paw + dt * 14)
      }
      else if (press) {
        // a paw held down on it
        const p = press()
        L.pawX = (p.x - me.x) * me.dir / S
        L.pawY = Math.max((p.y - me.y) / S, -6)
        L.paw = Math.min(1, L.paw + dt * 16)
      }
      else {
        L.paw = Math.max(0, L.paw - dt * 8)
        const fast = performance.now() - pointer.t < 90 && Math.hypot(pointer.vx, pointer.vy) > 900
        if (fast && near && Math.hypot(dx, dy) < 90 * S && !idle && !me.airborne && !laser.on) {
          bat = 0
          playful = true
          batAt = { x: pointer.x, y: pointer.y }
          sfx.swish()
          pointer.vx = pointer.vy = 0
        }
      }
      if (bat >= 0 && playful) {
        // a swat of its own (not a task's): it runs here, one stroke
        bat += dt / STROKE
        if (bat >= 1)
          bat = -1
      }

      // the cursor: an open hand over the cat, a closed one stroking
      const over = !leaving && (held || (pointer.in && onCat(pointer.x, pointer.y)))
      const nextCursor = held
        ? 'grabbing'
        : laser.on
          ? 'none'
          : over
            ? 'grab'
            : ''

      if (nextCursor !== cursor) {
        cursor = nextCursor
        root.style.cursor = cursor
      }

      // Keep subpixel motion in the drawing, moving its backing surface by whole device pixels.
      const left = Math.round((me.x - width / 2) * dpr) / dpr
      const top = Math.round((me.y - height + 30 * S) * dpr) / dpr
      const dark = stage.dark
      if (lastLeft !== left || lastTop !== top) {
        canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`
        lastLeft = left
        lastTop = top
      }
      ctx.clearRect(0, 0, width, height)
      const ground = me.airborne
        ? beneath(me.x, me.y)
        : me.y
      const lift = clamp((ground - me.y) / (180 * S), 0, 1)
      const breadth = S * (0.86 - 0.18 * L.sit + 0.22 * lift)
      const softness = S * (0.63 + 0.32 * lift)
      shadow.canvas.style.opacity = String((dark ? 1 : 0.65) * (1 - lift) ** 1.5)
      shadow.canvas.style.transform = `translate3d(${me.x - 48}px, ${ground - 10}px, 0) scale(${breadth}, ${softness})`
      ctx.save()
      ctx.translate(me.x - left, me.y - top)
      ctx.scale(me.dir * S, S)
      drawCat(ctx, L, dark ? WHITE : BLACK, landing)
      ctx.restore()
      // asleep: z z z
      if (L.sleep > 0.5 && !held) {
        ctx.fillStyle = dark
          ? 'rgba(255, 241, 221, 0.85)'
          : 'rgba(58, 42, 42, 0.75)'
        ctx.font = `italic 600 ${Math.round(12 * S)}px ui-serif, Georgia, serif`
        for (let i = 0; i < 3; i++) {
          const k = (clock * 0.45 + i / 3) % 1
          ctx.globalAlpha = Math.sin(Math.PI * k) * (L.sleep - 0.5) * 2
          ctx.fillText('z', hd.x - left + me.dir * (6 + k * 22) * S, hd.y - top - (10 + k * 34) * S)
        }
        ctx.globalAlpha = 1
      }
      if (laser.on !== dotVisible) {
        dotVisible = laser.on
        dotLayer.canvas.style.opacity = dotVisible ? '1' : '0'
      }
      if (laser.on) {
        const x = laser.x + (stage.reduced
          ? 0
          : rand(-0.6, 0.6))
        const y = laser.y + (stage.reduced
          ? 0
          : rand(-0.6, 0.6))
        dotLayer.canvas.style.transform = `translate3d(${x - 18}px, ${y - 18}px, 0)`
      }
    })

    return async (instant) => {
      leaving = true
      // Drop the old task just as a laser chase does. Resolving it here would
      // continue the earlier jump (including its landing sound) over the exit.
      task = null
      bat = -1
      prey = null
      press = null
      cancel()
      for (const k of [
        'hunt',
        'wiggle',
        'groom',
        'stretch',
        'yawn',
        'rear',
      ] as const)
        want[k] = 0
      sfx.purr(0)
      if (instant || stage.reduced || stage.skip.aborted) {
        sfx.dispose()
        return
      }
      // a leap off the nearest side
      const away = me.x < W / 2
        ? -1
        : 1
      asleep = 0
      want.loaf = 0
      L.loaf = 0
      const from = { x: me.x, y: me.y }
      const to = {
        x: away < 0
          ? -90 * S
          : W + 90 * S,
        y: Math.min(H - 3, from.y + 40),
      }
      me.dir = away
      me.airborne = true
      const start = performance.now()
      stage.frame(() => {
        const t = Math.min(1, (performance.now() - start) / 430)
        me.x = lerp(from.x, to.x, t)
        me.y = lerp(from.y, to.y, t) - 4 * 60 * t * (1 - t)
        L.air = Math.sin(Math.PI * t)
      }, -1)
      await stage.wait(0.44)
      canvas.style.opacity = '0'
      shadow.canvas.style.opacity = '0'
      sfx.dispose()
    }
  },
}

export default cat
