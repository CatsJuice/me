import type { IEventCollision, Body as MBody, Constraint as MConstraint } from 'matter-js'
import type { Blast } from './fireball'
import type { Sprites } from './fx'
import type { Piece } from './stage'
import type { Egg } from './types'
import Matter from 'matter-js'
import { fireballs, LIFE } from './fireball'
import { sprites } from './fx'
import { drawMissile, LENGTH, missileSprite } from './missile'

const { Bodies, Body, Composite, Constraint, Engine, Events, Query, Sleeping, Vector } = Matter

/** Collision category of the floor. */
const FLOOR = 0x0002

/** One physics step, s. Always the same: the solver is only stable at a fixed step. */
const STEP = 1 / 120

/** Everything worth tuning, in one place. Distances in CSS px, times in seconds. */
const TUNE = {
  /** How long a missile takes to come down. */
  flight: 1.15,
  /** Blast reach: pieces much further than this barely move. */
  reach: 520,
  /** Launch speed at the blast's heart, px per physics step (1/60 s). */
  punch: 30,
  /** Extra lift, so things fly up before they fall. */
  lift: 7,
  spin: 0.32,
  shake: 30,
  gravity: 1.15,
  /** Cards are stiff and dull: they clatter down and stop, rather than bounce about. */
  bounce: 0.08,
  friction: 0.7,
  /** How hard a grabbed piece follows the pointer (0–1). */
  grip: 0.14,
  /** How fast the shock front spreads: a piece is thrown when it gets there, px/s. */
  wave: 1500,
  /** Pieces this close are scorched (more, closer); this close, they burn as they fly. */
  char: 300,
  burn: 170,
  /** Struck pieces shrink as they fly, so the pile they land in stays low: the nearest to `near`, the furthest to `far`, never below `least` however many blasts. */
  shrink: {
    near: 0.72,
    far: 0.86,
    least: 0.6,
    rate: 6,
  },
  /** Most smoke and fire puffs alive at once. */
  maxPuffs: 520,
  maxBits: 640,
}

interface Point { x: number, y: number }

// These procedural sprites depend only on the palette. Reuse them across repeated plays.
const palettes = new Map<boolean, Sprites>()
function paletteFor(dark: boolean): Sprites {
  let result = palettes.get(dark)
  if (!result) {
    result = sprites(dark)
    palettes.set(dark, result)
  }
  return result
}

/**
 * A puff of fire turning into smoke (`blast`: hot for `heat` s, then smoke), or smoke, dust, or a
 * missile's trail from the start. Sizes in px; `grow` px/s, slowing.
 */
interface Puff {
  kind: 'blast' | 'smoke' | 'dust' | 'trail'
  x: number
  y: number
  vx: number
  vy: number
  size: number
  grow: number
  age: number
  life: number
  heat: number
  rot: number
  spin: number
  img: number
  alpha: number
}

/** A spark, an ember drifting up with the smoke, or a chip of debris. */
interface Bit {
  kind: 'spark' | 'ember' | 'chip'
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  rot: number
  spin: number
  color: string
}

interface Missile {
  from: Point
  to: Point
  t: number
}

/** A piece the shock front will reach at `at` (s), and how hard it is hit there. */
interface Hit {
  body: MBody
  at: number
  k: number
  nx: number
  ny: number
  d: number
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a)

/**
 * Boom: a missile drops in from the top edge and the page blows apart. A fireball boils up and
 * rolls into a column of smoke; the shock front throws each piece as it gets to it; the nearest
 * are scorched, the very nearest burn as they fly; sparks, embers and debris rain down; everything
 * falls and piles up at the bottom under real physics, kicking up dust as it lands. Grab pieces to
 * throw them; click empty space to call in another missile there.
 */
const boom: Egg = {
  id: 'boom',
  hint: 'eggHintBoom',
  touchHint: 'eggHintTouchBoom',
  start(stage) {
    // Keep the compact toolbar reachable even when the page comes apart.
    const pieces = stage.width <= 450 || stage.reduced
      ? stage.pieces(['card', 'text'])
      : stage.pieces()
    const scorch = stage.layer2d({ place: 'back', maxDpr: 1 })
    // The fireballs, ray-marched (soft by nature, so a low resolution does), under the 2D effects.
    const glLayer = stage.reduced
      ? null
      : stage.layerGL({ place: 'front', maxDpr: 0.85 })
    const drawFire = glLayer
      ? fireballs(glLayer.gl, glLayer.canvas, glLayer.dpr, stage.signal)
      : null
    const blasts: Blast[] = []
    const fx = stage.layer2d({ place: 'front', maxDpr: 1.5 })
    const { width: W, height: H } = stage
    let look = paletteFor(stage.dark)
    const missileImg = missileSprite(fx.dpr)
    stage.theme(dark => look = paletteFor(dark))
    const sfx = stage.sfx()

    const engine = Engine.create({
      gravity: { x: 0, y: TUNE.gravity, scale: 0.001 },
      positionIterations: 14,
      velocityIterations: 10,
      // Whatever has come to rest goes to sleep and stays put, instead of the pile shuffling for ever.
      enableSleeping: true,
    })
    const bodies = new Map<MBody, Piece>()
    for (const p of pieces) {
      const w = Math.max(4, p.home.w)
      const h = Math.max(4, p.home.h)
      const body = Bodies.rectangle(p.home.x, p.home.y, w, h, {
        restitution: TUNE.bounce,
        friction: TUNE.friction,
        frictionStatic: 1.2,
        frictionAir: 0.012,
        slop: 0.02,
        sleepThreshold: 40,
        chamfer: {
          radius: Math.min(8, w / 4, h / 4),
        },
        density: 0.0015,
      })
      bodies.set(body, p)
    }
    const wall = 400
    const floor = Bodies.rectangle(W / 2, H + wall / 2, W * 3, wall, {
      isStatic: true,
      friction: 0.9,
      frictionStatic: 1.5,
      collisionFilter: { category: FLOOR },
    })
    // Pieces hanging over the bottom edge start half inside the floor, and the solver would fling
    // them (and the whole pile) up out of it. They pass through the floor until they're clear of
    // it; if they drop instead, they drop off the bottom of the screen.
    const under = new Set<MBody>()
    for (const body of bodies.keys()) {
      if (body.bounds.max.y > H - 1) {
        under.add(body)
        body.collisionFilter.mask = ~FLOOR
      }
    }
    const bounds = [
      floor,
      Bodies.rectangle(-wall / 2, -H, wall, H * 4, { isStatic: true }),
      Bodies.rectangle(W + wall / 2, -H, wall, H * 4, { isStatic: true }),
      // High above the screen, so nothing is lost to the sky.
      Bodies.rectangle(W / 2, -H * 1.2 - wall / 2, W * 3, wall, { isStatic: true }),
    ]
    // Pieces join the world (and start to fall) only once something hits them.
    Composite.add(engine.world, bounds)
    const live = new Set<MBody>()
    function wake(body: MBody): void {
      Sleeping.set(body, false)
      if (live.has(body))
        return
      live.add(body)
      Composite.add(engine.world, body)
    }

    const puffs: Puff[] = []
    const bits: Bit[] = []
    const budget = stage.maxDpr === 1 || stage.reduced
      ? 0.55
      : 1
    // Leave the card pile legible when a single cloud would cover most of a phone.
    const smokeOpacity = stage.reduced
      ? 0.22
      : Math.min(0.78, Math.max(0.32, W / 1220))
    const palette = document.createElement('canvas')
    palette.width = palette.height = 3
    const sample = palette.getContext('2d', { willReadFrequently: true })
    // Pick up the colours of the closest visible project poster. Cache only the nine swatches.
    const swatches = new WeakMap<HTMLImageElement, string[]>()
    function paperColors(at: Point): string[] {
      let poster: HTMLImageElement | null = null
      let nearest = TUNE.char ** 2
      for (const [body, p] of bodies) {
        const d = (body.position.x - at.x) ** 2 + (body.position.y - at.y) ** 2
        if (p.kind !== 'card' || d >= nearest)
          continue
        const img = p.el.querySelector('img')
        if (img?.naturalWidth && img.currentSrc.startsWith(`${location.origin}/`)) {
          nearest = d
          poster = img
        }
      }
      if (!sample || !poster)
        return []
      const cached = swatches.get(poster)
      if (cached)
        return cached
      sample.clearRect(0, 0, 3, 3)
      sample.drawImage(poster, 0, 0, 3, 3)
      const { data } = sample.getImageData(0, 0, 3, 3)
      const colors: string[] = []
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3]! > 100)
          colors.push(`rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`)
      }
      swatches.set(poster, colors)
      return colors
    }
    const missiles: Missile[] = []
    const hits: Hit[] = []
    const rings: { x: number, y: number, age: number }[] = []
    const flashes: { x: number, y: number, age: number }[] = []
    /** Smoke rising from a blast's heart for a while, and from pieces on fire. */
    const columns: { x: number, y: number, until: number }[] = []
    const burning = new Map<MBody, number>()
    const charred = new Map<Piece, number>()
    /** The size each struck piece is shrinking to. */
    const shrinking = new Map<MBody, number>()
    let held: { body: MBody, pull: MConstraint, id: number } | null = null
    /** When each piece last threw up dust, so a bouncing one doesn't make a sandstorm. */
    const dusted = new WeakMap<MBody, number>()
    let time = 0
    let owed = 0
    /** When the last knock and the last tick of debris sounded, so a pile settling isn't a drum roll. */
    let lastKnock = -1
    let lastTick = -1
    function knock(power: number): void {
      if (time - lastKnock < 0.035)
        return
      lastKnock = time
      sfx.thud(power)
    }

    function add(p: Omit<Puff, 'age' | 'rot' | 'spin' | 'img'> & Partial<Puff>): void {
      if (puffs.length >= TUNE.maxPuffs * budget)
        puffs.shift()
      puffs.push({
        age: 0,
        rot: Math.random() * Math.PI * 2,
        spin: rand(-0.6, 0.6),
        img: Math.floor(Math.random() * 4),
        ...p,
      })
    }

    function launch(to: Point): void {
      sfx.incoming(TUNE.flight)
      missiles.push({
        from: { x: to.x + (Math.random() - 0.5) * W * 0.5, y: -LENGTH },
        to,
        t: 0,
      })
    }

    function explode(at: Point): void {
      if (!stage.reduced) {
        flashes.push({ ...at, age: 0 })
        rings.push({ ...at, age: 0 })
      }
      sfx.explode()
      stage.shake(TUNE.shake)
      burnMark(scorch.ctx, at, stage.dark)

      // The fireball: ray-marched where WebGL2 is there; otherwise a hot core of puffs. Either way,
      // puffs thrown out that slow, cool and billow into smoke.
      if (drawFire) {
        blasts.push({
          x: at.x,
          y: at.y,
          age: 0,
          size: rand(150, 190),
          seed: Math.random() * 10,
        })
      }
      for (let i = 0; i < (drawFire ? 0 : 9); i++) {
        const a = Math.random() * Math.PI * 2
        const s = rand(0, 90)
        add({
          kind: 'blast',
          x: at.x,
          y: at.y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 40,
          size: rand(120, 180),
          grow: rand(140, 220),
          life: rand(3.5, 5.5),
          heat: rand(1.2, 1.7),
          alpha: 0.95,
        })
      }
      for (let i = 0; i < (drawFire ? 16 : 38); i++) {
        const a = Math.random() * Math.PI * 2
        const s = rand(drawFire ? 260 : 120, 820) * Math.random() ** 0.4
        add({
          kind: 'blast',
          x: at.x,
          y: at.y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s * 0.8 - 90,
          size: rand(44, 100),
          grow: rand(110, 240),
          life: rand(2.6, 5),
          heat: rand(0.45, 1.05),
          alpha: 0.9,
        })
      }
      // Dust blown out low and wide.
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2
        add({
          kind: 'dust',
          x: at.x,
          y: at.y,
          vx: Math.cos(a) * rand(300, 700),
          vy: Math.sin(a) * rand(100, 300),
          size: rand(40, 80),
          grow: rand(80, 160),
          life: rand(1.6, 2.8),
          heat: 0,
          alpha: 0.5,
        })
      }
      columns.push({ ...at, until: time + 1.8 })

      // Sparks, embers, debris.
      for (let i = 0; i < 130 * budget; i++) {
        const a = Math.random() * Math.PI * 2
        const s = rand(380, 1500) * Math.random() ** 0.3
        bits.push({
          kind: 'spark',
          x: at.x,
          y: at.y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 220,
          age: 0,
          life: rand(0.5, 1.7),
          size: rand(1, 2.6),
          rot: 0,
          spin: 0,
          color: '',
        })
      }
      for (let i = 0; i < 45 * budget; i++) {
        const a = Math.random() * Math.PI * 2
        const r = rand(0, 70)
        bits.push({
          kind: 'ember',
          x: at.x + Math.cos(a) * r,
          y: at.y + Math.sin(a) * r,
          vx: rand(-60, 60),
          vy: rand(-220, -60),
          age: 0,
          life: rand(2, 4.5),
          size: rand(1.2, 2.6),
          rot: Math.random() * 10,
          spin: rand(2, 5),
          color: '',
        })
      }
      const chips = stage.dark
        ? [
            '#1c1c1e',
            '#2c2b2a',
            '#3a3836',
            '#55524d',
            '#8a8378',
          ]
        : [
            '#1d1b19',
            '#34302c',
            '#f3f1ec',
            '#e2ddd2',
            '#c9c2b4',
            '#6d665c',
          ]
      chips.push(...paperColors(at))
      for (let i = 0; i < 70 * budget; i++) {
        const a = Math.random() * Math.PI * 2
        const s = rand(150, 950) * Math.random() ** 0.5
        bits.push({
          kind: 'chip',
          x: at.x,
          y: at.y,
          vx: Math.cos(a) * s,
          vy: Math.sin(a) * s - 320,
          age: 0,
          life: rand(9, 14),
          size: rand(2.5, 8),
          rot: Math.random() * Math.PI,
          spin: rand(-14, 14),
          color: chips[Math.floor(Math.random() * chips.length)]!,
        })
      }

      const excess = bits.length - Math.floor(TUNE.maxBits * budget)
      if (excess > 0)
        bits.splice(0, excess)

      // The shock front: each piece is thrown when it gets there.
      for (const body of bodies.keys()) {
        if (body.position.y > H + 1000)
          continue
        const dx = body.position.x - at.x
        const dy = body.position.y - at.y
        const d = Math.hypot(dx, dy) || 1
        hits.push({
          body,
          at: time + d / TUNE.wave,
          k: Math.exp(-d / TUNE.reach),
          nx: dx / d,
          ny: dy / d,
          d,
        })
      }
    }

    function strike(hit: Hit): void {
      const { body, k } = hit
      const piece = bodies.get(body)!
      // A queued hit must not wake a tile that has already fallen out of the world.
      if (piece.opacity === 0)
        return
      wake(body)
      const speed = (TUNE.punch * k + 3) * (stage.reduced ? 0.28 : 1)
      Body.setVelocity(body, {
        x: body.velocity.x + hit.nx * speed + (Math.random() - 0.5) * 4,
        y: body.velocity.y + hit.ny * speed - (stage.reduced
          ? 0
          : TUNE.lift * k + 2),
      })
      if (!stage.reduced)
        Body.setAngularVelocity(body, body.angularVelocity + (Math.random() - 0.5) * TUNE.spin * (0.4 + k))
      if (held?.body !== body)
        piece.z = 2 + Math.round(k * 20)
      // Each blast takes a share off what is left, so later blasts still shrink, but less and less.
      const { near, far, least } = TUNE.shrink
      const to = Math.max(least, (shrinking.get(body) ?? piece.scale) * (far + (near - far) * k))
      shrinking.set(body, to)
      // Scorched by the heat, the nearest most; the very nearest catch fire.
      const c = Math.max(charred.get(piece) ?? 0, 1 - hit.d / TUNE.char)
      if (c > 0) {
        charred.set(piece, c)
        stage.style(piece.el, { filter: `brightness(${(1 - c * 0.6).toFixed(3)}) sepia(${(c * 0.55).toFixed(3)}) saturate(${(1 - c * 0.35).toFixed(3)}) contrast(${(1 + c * 0.15).toFixed(3)})` })
      }
      if (hit.d < TUNE.burn)
        burning.set(body, time + rand(2.5, 4.5))
    }

    // Pieces landing hard throw up dust where they hit the floor.
    Events.on(engine, 'collisionStart', (e: IEventCollision<typeof engine>) => {
      for (const pair of e.pairs) {
        // cards knocking into each other
        if (bodies.has(pair.bodyA) && bodies.has(pair.bodyB)) {
          const v = Math.hypot(pair.bodyA.velocity.x - pair.bodyB.velocity.x, pair.bodyA.velocity.y - pair.bodyB.velocity.y)
          if (v > 6)
            knock(Math.min(0.6, v / 40))
          continue
        }
        const other = pair.bodyA === floor
          ? pair.bodyB
          : pair.bodyB === floor
            ? pair.bodyA
            : null
        if (!other || !bodies.has(other) || other.speed < 7 || time - (dusted.get(other) ?? -9) < 0.4)
          continue
        dusted.set(other, time)
        knock(Math.min(1, other.speed / 22))
        const contacts = pair.collision.supports
        for (let i = 0; i < 3 + Math.min(5, other.speed / 4); i++) {
          const side = Math.random() < 0.5
            ? -1
            : 1
          const point = contacts[i % 2] ?? contacts[0] ?? other.position
          add({
            kind: 'dust',
            x: point.x + rand(-9, 9),
            y: Math.min(point.y, H) - 4,
            vx: side * rand(60, 220),
            vy: rand(-90, -20),
            size: rand(18, 34),
            grow: rand(40, 90),
            life: rand(1, 1.8),
            heat: 0,
            alpha: 0.45,
          })
        }
      }
    })

    // Grabbing: a spring from the pointer to the point held on the piece.
    const targets = [
      ...bodies.keys(),
    ]
    stage.on(window, 'pointerdown', (e) => {
      if (held || !e.isPrimary || e.button !== 0 || (e.target instanceof Element && e.target.closest('#egg, #sound')))
        return
      const point = { x: e.clientX, y: e.clientY }
      const hits = Query.point(targets, point)
      // Respect actual stacking contexts (header, columns and z-index) before falling back to z.
      const order = hits.length > 1
        ? document.elementsFromPoint(point.x, point.y)
        : []
      const hit = hits.sort((a, b) => {
        const pa = bodies.get(a)!
        const pb = bodies.get(b)!
        const ia = order.indexOf(pa.el)
        const ib = order.indexOf(pb.el)
        return ia >= 0 && ib >= 0
          ? ia - ib
          : pb.z - pa.z
      })[0]
      e.preventDefault()
      if (!hit) {
        launch(point)
        return
      }
      wake(hit)
      // Matter rotates this offset by the change in angle from the instant of pickup.
      // Supplying an unrotated local point makes an already tilted card snap on contact.
      const pull = Constraint.create({
        pointA: point,
        bodyB: hit,
        pointB: Vector.sub(point, hit.position),
        stiffness: TUNE.grip,
        damping: 0.1,
        length: 0,
      })
      Composite.add(engine.world, pull)
      held = { body: hit, pull, id: e.pointerId }
      bodies.get(hit)!.z = 40
    }, { capture: true, passive: false })
    stage.on(window, 'pointermove', (e) => {
      if (held && e.pointerId === held.id) {
        held.pull.pointA.x = e.clientX
        held.pull.pointA.y = e.clientY
      }
    })
    const release = (e?: PointerEvent): void => {
      if (!held || (e && e.pointerId !== held.id))
        return
      bodies.get(held.body)!.z = 39
      Composite.remove(engine.world, held.pull)
      held = null
    }
    stage.on(window, 'pointerup', release)
    stage.on(window, 'pointercancel', release)
    stage.on(window, 'blur', () => release())

    function moving(): boolean {
      for (const b of live) {
        if (!b.isSleeping)
          return true
      }
      return false
    }
    let hadFx = false

    stage.pacedFrame((frameDt) => {
      const dt = Math.min(frameDt, 1 / 20)
      time += dt

      // The shock front arriving.
      for (let i = hits.length - 1; i >= 0; i--) {
        if (hits[i]!.at <= time)
          strike(hits.splice(i, 1)[0]!)
      }

      const physics = held || shrinking.size || moving()
      const effects = missiles.length || burning.size || columns.length || puffs.length || bits.length
        || flashes.length || rings.length || blasts.length
      if (!effects && hadFx)
        fx.ctx.clearRect(0, 0, W, H)
      hadFx = !!effects
      if (!physics && !effects)
        return
      // Fixed steps, however long the frame was (left over time carries to the next frame).
      owed = physics
        ? Math.min(owed + frameDt, STEP * 8)
        : 0
      while (owed >= STEP) {
        Engine.update(engine, STEP * 1000)
        owed -= STEP
      }
      for (const body of under) {
        if (body.bounds.max.y < H - 2) {
          body.collisionFilter.mask = 0xFFFFFFFF
          under.delete(body)
        }
        else if (body.position.y > H + 1500 && held?.body !== body) {
          // Let the stage pause the preview as well as retiring its physics.
          bodies.get(body)!.opacity = 0
          Composite.remove(engine.world, body)
          under.delete(body)
          live.delete(body)
          shrinking.delete(body)
          burning.delete(body)
        }
      }
      const ease = 1 - Math.exp(-dt * TUNE.shrink.rate)
      for (const [body, to] of shrinking) {
        const piece = bodies.get(body)!
        const was = piece.scale
        const now = was - to < 0.002
          ? to
          : was + (to - was) * ease
        const ratio = now / was
        Body.scale(body, ratio, ratio)
        if (held?.body === body) {
          held.pull.pointB.x *= ratio
          held.pull.pointB.y *= ratio
        }
        piece.scale = now
        wake(body)
        if (now === to)
          shrinking.delete(body)
      }
      for (const body of live) {
        if (!physics)
          break
        const piece = bodies.get(body)!
        piece.x = body.position.x - piece.home.x
        piece.y = body.position.y - piece.home.y
        piece.angle = body.angle
        if (!stage.reduced && piece.kind === 'card') {
          // Airborne cards bank with their travel. Keep the held and settled faces flat.
          const bank = held?.body === body || body.isSleeping
            ? 0
            : Math.min(1, body.speed / 10)
          piece.tiltX = bank * Math.max(-0.31, Math.min(0.31, body.velocity.y * 0.014))
          piece.tiltY = bank * Math.max(-0.28, Math.min(0.28, -body.velocity.x * 0.017))
        }
      }

      // Missiles: falling, trailing smoke; on arrival, the blast.
      for (const m of missiles) {
        m.t += dt / TUNE.flight
        const pos = missileAt(m, m.t)
        const back = missileAt(m, m.t - 0.02)
        const ang = Math.atan2(pos.y - back.y, pos.x - back.x)
        const tx = pos.x - Math.cos(ang) * (LENGTH / 2 + 22)
        const ty = pos.y - Math.sin(ang) * (LENGTH / 2 + 22)
        const count = Math.floor(m.t * TUNE.flight * 120) - Math.floor((m.t * TUNE.flight - dt) * 120)
        for (let i = 0; i < count; i++) {
          add({
            kind: 'trail',
            x: tx + rand(-3, 3),
            y: ty + rand(-3, 3),
            vx: rand(-25, 25),
            vy: rand(-25, 15),
            size: rand(12, 20),
            grow: rand(30, 55),
            life: rand(1.8, 3),
            heat: 0,
            alpha: 0.6,
          })
        }
      }
      for (let i = missiles.length - 1; i >= 0; i--) {
        if (missiles[i]!.t >= 1)
          explode(missiles.splice(i, 1)[0]!.to)
      }

      // Smoke rising from the blast's heart, and from whatever is burning.
      for (const c of columns) {
        if (Math.random() < dt * 26) {
          add({
            kind: 'blast',
            x: c.x + rand(-25, 25),
            y: c.y + rand(-15, 15),
            vx: rand(-30, 30),
            vy: rand(-260, -150),
            size: rand(40, 70),
            grow: rand(60, 110),
            life: rand(3, 5),
            heat: rand(0.12, 0.3),
            alpha: 0.85,
          })
        }
      }
      prune(columns, c => c.until < time)
      // Fire crackles while anything's burning.
      if (Math.random() < dt * (columns.length * 10 + burning.size * 5))
        sfx.crackle()
      for (const [body, until] of burning) {
        if (until < time) {
          burning.delete(body)
          continue
        }
        const p = bodies.get(body)!
        const spread = Math.min(p.home.w, p.home.h) * 0.35
        if (Math.random() < dt * 18) {
          add({
            kind: 'blast',
            x: body.position.x + rand(-spread, spread),
            y: body.position.y + rand(-spread, spread),
            vx: rand(-15, 15),
            vy: rand(-90, -40),
            size: rand(22, 36),
            grow: rand(40, 70),
            life: rand(1.6, 2.6),
            heat: rand(0.25, 0.5),
            alpha: 0.42,
          })
        }
      }

      // Puffs: slowing in the air, rising while hot, drifting with the breeze, spreading out.
      const billowDrag = Math.exp(-2.6 * dt)
      const dustDrag = Math.exp(-2.2 * dt)
      const driftDrag = Math.exp(-1.3 * dt)
      const growth = Math.exp(-0.9 * dt)
      for (const p of puffs) {
        p.age += dt
        const hot = Math.max(0, 1 - p.age / Math.max(p.heat, 1e-3))
        const f = p.kind === 'blast'
          ? billowDrag
          : p.kind === 'dust'
            ? dustDrag
            : driftDrag
        p.vx = p.vx * f + 14 * dt
        p.vy *= f
        p.vy -= (p.kind === 'blast'
          ? 50 + 260 * hot
          : p.kind === 'smoke'
            ? 60
            : p.kind === 'dust'
              ? -18
              : 8) * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.size += p.grow * dt
        p.grow *= growth
        p.rot += p.spin * dt
      }
      prune(puffs, p => p.age >= p.life)

      const emberX = Math.exp(-1.2 * dt)
      const emberY = Math.exp(-0.6 * dt)
      const sparkDrag = Math.exp(-0.8 * dt)
      const paperDrag = Math.exp(-0.4 * dt)
      for (const b of bits) {
        b.age += dt
        if (b.kind === 'ember') {
          b.vx += Math.sin(b.age * b.spin + b.rot) * 90 * dt
          b.vy -= 20 * dt
          b.vx *= emberX
          b.vy *= emberY
        }
        else {
          b.vy += (b.kind === 'spark'
            ? 1100
            : 1500) * dt
          const f = b.kind === 'spark'
            ? sparkDrag
            : paperDrag
          b.vx *= f
          b.vy *= f
          b.rot += b.spin * dt
        }
        b.x += b.vx * dt
        b.y += b.vy * dt
        // The floor and the sides.
        const r = b.kind === 'chip'
          ? b.size * 0.4
          : 1
        if (b.y > H - r && b.vy > 0) {
          if (b.kind === 'chip' && b.vy > 260 && time - lastTick > 0.03 && Math.random() < 0.5) {
            lastTick = time
            sfx.tick()
          }
          b.y = H - r
          b.vy *= b.kind === 'spark'
            ? -0.35
            : -0.25
          b.vx *= 0.55
          b.spin *= 0.4
          if (Math.abs(b.vy) < 50) {
            b.vy = 0
            if (b.kind === 'chip' && Math.abs(b.vx) < 14) {
              // Once still, a fleck belongs to the floor. No more physics or repainting.
              stamp(scorch.ctx, b, 0.84)
              b.age = b.life
            }
          }
        }
        if (b.x < r || b.x > W - r) {
          b.x = Math.min(W - r, Math.max(r, b.x))
          b.vx *= -0.4
        }
      }
      prune(bits, b => b.age >= b.life)
      for (const r of rings)
        r.age += dt
      prune(rings, r => r.age > 1.2)
      for (const f of flashes)
        f.age += dt
      prune(flashes, f => f.age > 0.7)
      for (const b of blasts)
        b.age += dt
      prune(blasts, b => b.age > LIFE)
      drawFire?.(blasts, stage.dark)

      if (effects || puffs.length) {
        draw(fx.ctx)
        hadFx = true
      }
    }, () => held ? 0 : 60)

    function stamp(ctx: CanvasRenderingContext2D, b: Bit, opacity: number): void {
      const face = Math.cos(b.rot * 1.7)
      const h = b.size * 0.6 * Math.abs(face) + 0.8
      ctx.save()
      ctx.globalAlpha = opacity
      ctx.translate(b.x, b.y)
      ctx.rotate(b.rot)
      ctx.fillStyle = face > 0
        ? b.color
        : '#b7ac9e'
      ctx.fillRect(-b.size / 2, -h / 2, b.size, h)
      // The torn paper catches light on the upward-facing edge as the chip flips.
      if (h > 2.5) {
        ctx.fillStyle = 'rgba(255,249,224,.68)'
        ctx.fillRect(-b.size / 2, -h / 2, b.size, 0.85)
      }
      ctx.restore()
    }

    function draw(ctx: CanvasRenderingContext2D): void {
      ctx.clearRect(0, 0, W, H)
      // The blast's light, washing over everything near it.
      ctx.globalCompositeOperation = 'lighter'
      for (const f of flashes) {
        const k = f.age / 0.7
        const r = 260 + k * 700
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r)
        g.addColorStop(0, `rgba(255, 236, 200, ${0.85 * (1 - k) ** 2})`)
        g.addColorStop(0.3, `rgba(255, 170, 80, ${0.45 * (1 - k) ** 2})`)
        g.addColorStop(1, 'rgba(255, 120, 40, 0)')
        ctx.fillStyle = g
        ctx.fillRect(f.x - r, f.y - r, r * 2, r * 2)
      }
      ctx.globalCompositeOperation = 'source-over'

      // Smoke, dust and trails, oldest (furthest back) first.
      for (const p of puffs) {
        const smoke = p.kind === 'blast' || p.kind === 'smoke'
        const fade = 1 - smooth(p.life * (smoke ? 0.23 : 0.45), p.life, p.age)
        let a = p.alpha * fade * (smoke ? smokeOpacity : 1)
        if (p.kind === 'blast') {
          // Smoke shows as the fire in it dies down.
          a *= smooth(0, 1, p.age / (p.heat * 0.9 + 0.05))
        }
        else if (p.kind === 'trail' || p.kind === 'smoke') {
          a *= smooth(0, 0.15, p.age)
        }
        if (a < 0.01)
          continue
        const img = look[p.kind === 'blast'
          ? 'smoke'
          : p.kind][p.img]!
        sprite(ctx, fx.dpr, img, p.x, p.y, p.size, p.rot, a)
      }

      // Fire, glowing through its smoke. Added light shows on a dark page; on a light one it would
      // vanish into the white, so there it's laid on as paint.
      ctx.globalCompositeOperation = stage.dark
        ? 'lighter'
        : 'source-over'
      for (const p of puffs) {
        if (p.kind !== 'blast')
          continue
        const hot = 1 - p.age / p.heat
        if (hot <= 0)
          continue
        const s = p.size * (0.9 + 0.1 * hot)
        if (hot > 0.45)
          sprite(ctx, fx.dpr, look.hot[p.img]!, p.x, p.y, s, p.rot, Math.min(1, (hot - 0.45) / 0.3) * 0.95)
        sprite(ctx, fx.dpr, look.warm[p.img]!, p.x, p.y, s, p.rot, hot ** 1.4 * 0.9)
      }
      // All sprites set an absolute transform. Restore the base scale once for the batch.
      ctx.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0)
      ctx.globalAlpha = 1
      for (const b of bits) {
        const k = b.age / b.life
        if (b.kind === 'spark') {
          ctx.strokeStyle = `rgba(255, ${Math.round(225 - k * 140)}, ${Math.round(120 - k * 90)}, ${1 - k})`
          ctx.lineWidth = b.size
          ctx.beginPath()
          ctx.moveTo(b.x, b.y)
          ctx.lineTo(b.x - b.vx * 0.022, b.y - b.vy * 0.022)
          ctx.stroke()
        }
        else if (b.kind === 'ember') {
          const a = (1 - k) * (0.6 + 0.4 * Math.sin(b.age * 20 + b.rot))
          ctx.fillStyle = `rgba(255, 150, 60, ${a * 0.35})`
          ctx.beginPath()
          ctx.arc(b.x, b.y, b.size * 3, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = `rgba(255, 220, 150, ${a})`
          ctx.beginPath()
          ctx.arc(b.x, b.y, b.size * 0.8, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.globalCompositeOperation = 'source-over'

      // Debris: tumbling chips (a flat chip tumbling shows thinner and wider by turns).
      for (const b of bits) {
        if (b.kind !== 'chip')
          continue
        stamp(ctx, b, 1 - smooth(b.life - 1.2, b.life, b.age))
      }

      // The shock front: a bright, thin edge with a faint shadowed band behind it.
      for (const r of rings) {
        const k = r.age / 1.2
        const R = 40 + r.age * TUNE.wave
        ctx.lineWidth = 26 * (1 - k) + 2
        ctx.strokeStyle = `rgba(0, 0, 0, ${0.07 * (1 - k)})`
        ctx.beginPath()
        ctx.arc(r.x, r.y, Math.max(1, R - 14), 0, Math.PI * 2)
        ctx.stroke()
        ctx.lineWidth = 3 * (1 - k) + 0.5
        ctx.strokeStyle = `rgba(255, 252, 240, ${0.55 * (1 - k) ** 1.5})`
        ctx.beginPath()
        ctx.arc(r.x, r.y, R, 0, Math.PI * 2)
        ctx.stroke()
      }

      for (const m of missiles) {
        crosshair(ctx, m.to, time)
        const pos = missileAt(m, m.t)
        const ahead = missileAt(m, m.t + 0.01)
        drawMissile(ctx, missileImg, look, pos.x, pos.y, Math.atan2(ahead.y - pos.y, ahead.x - pos.x), time, stage.dark)
      }
    }

    // The first one comes down somewhere around the middle of the screen.
    launch({ x: W * (0.25 + Math.random() * 0.5), y: H * (0.3 + Math.random() * 0.35) })

    return () => {
      // The scorching fades as the pieces fly home.
      for (const piece of charred.keys()) {
        stage.style(piece.el, {
          transition: stage.reduced ? 'none' : 'filter 240ms ease-out',
          filter: 'none',
        })
      }
      Events.off(engine, 'collisionStart')
      sfx.dispose()
      Engine.clear(engine)
    }
  },
}

export default boom

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Draws a sprite centred at (x, y), `size` px across, turned `rot`; `dpr` is the canvas's scale. */
function sprite(ctx: CanvasRenderingContext2D, dpr: number, img: HTMLCanvasElement, x: number, y: number, size: number, rot: number, alpha: number): void {
  const r = size * Math.SQRT1_2
  if (x < -r || y < -r || (x - r) * dpr > ctx.canvas.width || (y - r) * dpr > ctx.canvas.height)
    return
  const c = Math.cos(rot) * dpr
  const s = Math.sin(rot) * dpr
  ctx.globalAlpha = Math.min(1, alpha)
  ctx.setTransform(c, s, -s, c, x * dpr, y * dpr)
  ctx.drawImage(img, -size / 2, -size / 2, size, size)
}

function prune<T>(list: T[], gone: (item: T) => boolean): void {
  let j = 0
  for (const item of list) {
    if (!gone(item))
      list[j++] = item
  }
  list.length = j
}

/** Speeding up along a slight arc, as if it fell rather than flew. */
function missileAt(m: Missile, t: number): Point {
  const k = Math.max(0, Math.min(1, t)) ** 1.7
  const bend = Math.sin(k * Math.PI) * 40
  return {
    x: m.from.x + (m.to.x - m.from.x) * k + bend,
    y: m.from.y + (m.to.y - m.from.y) * k,
  }
}

/** A blinking crosshair where it will land. */
function crosshair(ctx: CanvasRenderingContext2D, at: Point, time: number): void {
  if (Math.sin(time * 18) < -0.2)
    return
  ctx.save()
  ctx.strokeStyle = 'rgba(230, 40, 40, 0.9)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(at.x, at.y, 18, 0, Math.PI * 2)
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const) {
    ctx.moveTo(at.x + dx * 8, at.y + dy * 8)
    ctx.lineTo(at.x + dx * 28, at.y + dy * 28)
  }
  ctx.stroke()
  ctx.restore()
}

/**
 * A scorch on the page itself, behind everything, that stays until the page is put back: a black
 * heart, soot blown out in streaks, a ragged edge, flecks of ash.
 */
function burnMark(ctx: CanvasRenderingContext2D, at: Point, dark: boolean): void {
  const r = 150 + Math.random() * 70
  const soot = dark ? '8, 6, 5' : '24, 18, 14'
  ctx.save()
  const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, r)
  g.addColorStop(0, `rgba(${soot}, 0.85)`)
  g.addColorStop(0.35, `rgba(${soot}, 0.6)`)
  g.addColorStop(0.7, `rgba(60, 40, 25, 0.22)`)
  g.addColorStop(1, 'rgba(60, 40, 25, 0)')
  ctx.fillStyle = g
  ctx.beginPath()
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2
    const rr = r * (0.72 + Math.random() * 0.28)
    ctx.lineTo(at.x + Math.cos(a) * rr, at.y + Math.sin(a) * rr)
  }
  ctx.fill()
  // Streaks of soot blown outward.
  ctx.filter = 'blur(5px)'
  ctx.lineCap = 'round'
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * Math.PI * 2
    const r0 = r * rand(0.3, 0.6)
    const r1 = r * rand(0.75, 1.15)
    ctx.strokeStyle = `rgba(${soot}, ${rand(0.04, 0.11).toFixed(2)})`
    ctx.lineWidth = rand(6, 18)
    ctx.beginPath()
    ctx.moveTo(at.x + Math.cos(a) * r0, at.y + Math.sin(a) * r0)
    ctx.lineTo(at.x + Math.cos(a) * r1, at.y + Math.sin(a) * r1)
    ctx.stroke()
  }
  ctx.filter = 'none'
  // Flecks of ash.
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * Math.PI * 2
    const d = r * Math.random() ** 0.6 * 1.5
    ctx.fillStyle = Math.random() < 0.3
      ? 'rgba(160, 150, 140, 0.5)'
      : `rgba(${soot}, 0.6)`
    ctx.fillRect(at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, rand(1, 3), rand(1, 3))
  }
  ctx.restore()
}
