import type { Layer2D, Stage } from '../stage'
import type { View } from './render'
import type { Sticker } from './stock'
import { HEIGHT, PAGE } from './stock'

const mix = (a: number, b: number, t: number) => a + (b - a) * t
function smooth(a: number, b: number, t: number) {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return k * k * (3 - 2 * k)
}

// Keep the actual poster (or the paused video frame). The masonry transform
// belongs to the li, so only move its cover. All coordinates are viewport px.
function sources(stage: Stage) {
  const tiles = Array.from(document.querySelectorAll<HTMLElement>('.toys > li'), (el) => {
    const cover = el.querySelector<HTMLElement>('.cover')!
    const meta = el.querySelector<HTMLElement>('.toy-meta')!
    const card = cover.parentElement!
    const id = Number(card.dataset.projectId)
    return {
      el,
      cover,
      meta,
      id,
      card,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    }
  })
  for (const { el, cover, meta } of tiles) {
    stage.style(el, { 'z-index': '68' })
    stage.style(cover, { 'transform': 'none', 'opacity': '1', 'box-shadow': 'none' })
    stage.style(meta, { opacity: '1' })
  }
  return new Map(tiles.map(t => [t.id, t]))
}

export function albumMotion(stage: Stage, desk: Layer2D, pages: Layer2D, surface: HTMLCanvasElement, ui: HTMLElement) {
  const tiles = sources(stage)
  const { width, height, reduced } = stage
  const bar = document.querySelector<HTMLElement>('.bar')!
  const oldBrand = document.querySelectorAll<HTMLElement>('.bar-name, .bar-actions .social, .edge-blur')
  const speaker = document.querySelector<HTMLElement>('#sound')!
  const brand = ui.querySelector<HTMLElement>('.sf-brand')!
  const dock = ui.querySelector<HTMLElement>('.sf-dock')!
  const tabs = ui.querySelectorAll<HTMLElement>('.sf-album')
  for (const el of [...oldBrand, speaker]) {
    stage.style(el, { opacity: '1' })
    if (el !== speaker)
      stage.disable(el)
  }
  stage.style(bar, { '--sf-light': '0%' })
  desk.canvas.style.zIndex = '66'
  const book = pages.canvas
  book.style.zIndex = '67'
  let closing = false
  let right: HTMLCanvasElement | undefined
  function unsplit() {
    right?.remove()
    right = undefined
    book.style.clipPath = ''
    book.style.transform = ''
  }
  stage.signal.addEventListener('abort', unsplit, { once: true })

  // The two halves use the same perspective and share one hinge down to
  // the subpixel. Only keep the extra half sheet while the book is turning.
  function open(view: View, page: number, t: number) {
    const spread = page === -1
    const visible = smooth(0.08, 0.32, t)
    book.style.opacity = String(visible)
    if (reduced || t >= 0.76 || t === 0) {
      if (right || book.style.transform)
        unsplit()
      return
    }
    if (spread && !right) {
      right = book.cloneNode() as HTMLCanvasElement
      right.getContext('2d')!.drawImage(book, 0, 0)
      book.after(right)
      book.style.clipPath = 'inset(0 50% 0 0)'
      right.style.clipPath = 'inset(0 0 0 50%)'
    }
    const lift = 1 - smooth(0.04, 0.67, t)
    const angle = 1 - smooth(0.12, 0.76, t)
    const y = view.y + HEIGHT * view.scale / 2
    const spine = spread
      ? width / 2
      : view.x + page * PAGE * view.scale
    const origin = `${spine}px ${y}px`
    const move = `translate3d(0,${height * 0.43 * lift}px,0) rotate(${-9 * lift}deg) scale(${1 - 0.22 * lift}) perspective(${width * 1.9}px) rotateX(${lift * 28}deg)`
    book.style.transformOrigin = origin
    book.style.transform = `${move} rotateY(${angle * (spread
      ? 78
      : -68)}deg)`
    if (right) {
      right.style.transformOrigin = origin
      right.style.transform = `${move} rotateY(${-78 * angle}deg)`
      right.style.opacity = String(visible)
    }
  }

  // Capture the old leaf with its ink still attached. On a spread the
  // stationary half stays visible until the new leaf has folded over it.
  type Turn = 'single' | 'spread' | 'album'
  let leaf: HTMLCanvasElement | undefined
  let still: HTMLCanvasElement | undefined
  let printBack: (() => void) | undefined
  let time = 0
  let kind: Turn
  let reverse = false

  function clearTurn() {
    leaf?.remove()
    still?.remove()
    leaf = still = undefined
    printBack = undefined
    for (const tab of tabs)
      tab.style.opacity = ''
    for (const layer of [book, surface]) {
      layer.style.transform = ''
      layer.style.opacity = '1'
    }
  }
  stage.signal.addEventListener('abort', () => {
    if (leaf)
      clearTurn()
  }, { once: true })

  const half = (left: boolean) => left ? 'inset(0 50% 0 0)' : 'inset(0 0 0 50%)'
  function turn(view: View, mode: Turn, back: boolean, redraw: () => void) {
    time = 0
    kind = mode
    reverse = back
    leaf = book.cloneNode() as HTMLCanvasElement
    const ctx = leaf.getContext('2d')!
    function copy() {
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
      ctx.drawImage(book, 0, 0)
      ctx.drawImage(surface, 0, 0, ctx.canvas.width, ctx.canvas.height)
    }
    copy()
    leaf.style.zIndex = kind === 'single' && back
      ? '66'
      : '72'
    leaf.style.transformOrigin = kind === 'single'
      ? `${view.x}px ${view.y + HEIGHT * view.scale / 2}px`
      : 'center'
    surface.after(leaf)
    if (mode === 'spread') {
      still = leaf.cloneNode() as HTMLCanvasElement
      still.getContext('2d')!.drawImage(leaf, 0, 0)
      still.style.zIndex = '71'
      still.style.clipPath = half(!back)
      leaf.style.clipPath = half(back)
      leaf.before(still)
      printBack = () => {
        // The GL drawing buffer is transient. Copy it in the same frame.
        redraw()
        copy()
        ctx.canvas.style.clipPath = half(!back)
      }
      return
    }
    for (const layer of [book, surface]) {
      layer.style.transformOrigin = leaf.style.transformOrigin
      layer.style.opacity = '0'
    }
  }

  function advanceTurn(dt: number) {
    if (!leaf)
      return
    time += dt * (closing ? 2 : 1)
    const t = smooth(0, kind === 'single'
      ? 0.38
      : 0.49, time)
    if (t === 1) {
      clearTurn()
      return
    }
    const perspective = `perspective(${width * 2.8}px)`
    const dir = reverse
      ? -1
      : 1
    if (kind === 'spread') {
      if (t >= 0.5 && printBack) {
        printBack()
        printBack = undefined
      }
      const angle = (t < 0.5
        ? -t
        : 1 - t) * 180 * dir
      leaf.style.transform = `${perspective} rotateY(${angle}deg)`
      leaf.style.filter = `brightness(${1 - 0.14 * Math.sin(Math.PI * t)})`
      return
    }
    if (kind === 'single') {
      leaf.style.transform = `${perspective} rotateY(${(reverse
        ? 10
        : -90) * t}deg)`
      leaf.style.opacity = String(1 - smooth(0.92, 1, t))
      for (const layer of [book, surface]) {
        layer.style.opacity = String(smooth(0, 0.1, t))
        layer.style.transform = `${perspective} rotateY(${(reverse
          ? -90
          : 10) * (1 - t)}deg)`
      }
      return
    }
    const flip = (k: number) => `${perspective} rotateY(${k * 180 * dir}deg) rotateX(${Math.sin(Math.PI * t) * -7}deg)`
    leaf.style.transform = flip(-Math.min(0.5, t))
    leaf.style.opacity = String(Number(t < 0.5))
    for (const layer of [book, surface]) {
      layer.style.opacity = String(Number(t >= 0.5))
      layer.style.transform = flip(Math.min(0.5, 1 - t))
    }
    for (const tab of tabs)
      tab.style.opacity = String(smooth(0.57, 0.99, t))
  }

  // Use one reversible clock for the backdrop, book, both sides of every
  // flying card and the controls. A press during entry retraces the same path.
  let progress = reduced ? 1 : 0
  let finish: (() => void) | undefined
  let settled = false

  function render(view: View, items: Sticker[], page: number) {
    const t = progress
    // Read the stationary parents together. The mobile Indie accordion can
    // still be closing, and the grid can reflow when the locale changes.
    const ids = new Set(items.map(s => s.id))
    if (t < 0.62 || closing || reduced) {
      for (const tile of tiles.values()) {
        if (!ids.has(tile.id))
          continue
        const r = tile.card.getBoundingClientRect()
        tile.w = r.width
        tile.h = r.width * 0.75
        tile.x = r.x + r.width / 2
        tile.y = r.y + tile.h / 2
      }
    }
    const mat = smooth(0.04, 0.48, t)
    desk.canvas.style.opacity = String(mat)
    desk.canvas.style.transform = mat === 1
      ? ''
      : `scale(${1 + (1 - mat) * 0.12})`
    surface.style.opacity = t ? '1' : '0'
    bar.style.setProperty('--sf-light', `${mat * 100}%`)
    const title = smooth(0.26, 0.58, t)
    const tools = smooth(0.66, 1, t)
    const fade = smooth(0, 0.29, t)
    for (const el of oldBrand)
      el.style.opacity = String(1 - fade)
    speaker.style.opacity = brand.style.opacity = String(title)
    brand.style.transform = `translateY(${(title - 1) * 18}px)`
    dock.style.opacity = String(tools)
    dock.style.transform = `translateY(${(1 - tools) * 55}px)`
    for (const tab of tabs) {
      tab.style.opacity = String(tools)
      tab.style.transform = tools === 1
        ? ''
        : `translateX(${(tools - 1) * 32}px)`
    }
    ui.inert = closing || t < 1
    open(view, page, t)
    for (const tile of tiles.values()) {
      tile.meta.style.opacity = String(1 - fade)
      if (!ids.has(tile.id))
        tile.cover.style.opacity = String(1 - fade)
    }
    const airborne: Sticker[] = []
    for (const s of items) {
      const tile = tiles.get(s.id)
      if (!tile?.w) {
        airborne.push({
          ...s,
          opacity: smooth(0.5, 0.92, t),
        })
        continue
      }
      const delay = (s.id * 0.618 % 1) * 0.135
      const u = smooth(0.025 + delay, 0.85 + delay, t)
      const arc = Math.sin(u * Math.PI)
      const turn = smooth(0.135, 0.665, u)
      const w = tile.w / (s.w * s.size * view.scale)
      const h = tile.h / (s.h * s.size * view.scale)
      const fromY = Math.max(-tile.h, Math.min(height + tile.h, tile.y))
      const x = mix(tile.x, view.x + s.x * view.scale, u) + arc * (s.id % 2
        ? 28
        : -28)
      const y = mix(fromY, view.y + s.y * view.scale, u) - arc * Math.min(118, height * 0.14)
      const angle = Math.atan2(Math.sin(s.angle), Math.cos(s.angle)) * u + arc * (s.id % 2
        ? 0.16
        : -0.16)
      // Hand off edge-on. The cover and the die cut rotate around the same
      // point and their projected widths match throughout the turn.
      const flip = Math.cos(turn * Math.PI)
      const size = mix(w, 1, u) * (1 + arc * 0.15)
      const heightScale = mix(h, 1, u) * (1 + arc * 0.15)
      tile.cover.style.opacity = String(1 - smooth(-0.07, 0.07, -flip))
      if (t === 0 || flip <= -0.07) {
        tile.cover.style.transform = 'none'
        tile.cover.style.boxShadow = 'none'
      }
      else {
        tile.cover.style.transform = `translate(${x - tile.x}px,${y - tile.y}px) rotate(${angle}rad) scale(${Math.max(0.035, flip) * size / w},${heightScale / h})`
        tile.cover.style.boxShadow = `0 ${arc * 12}px ${arc * 24}px #17132044,0 0 0 ${arc * 6}px white`
      }
      if (flip < 0.07) {
        airborne.push({
          ...s,
          x: (x - view.x) / view.scale,
          y: (y - view.y) / view.scale,
          angle,
          size: s.size * heightScale,
          squeeze: Math.max(0.035, -flip) * size / heightScale,
          elevation: arc,
          opacity: smooth(-0.07, 0.07, -flip),
        })
      }
    }
    return airborne
  }

  function frame(dt: number, view: View, items: Sticker[], page: number) {
    if (leaf) {
      advanceTurn(dt)
      return
    }
    if (settled && !closing)
      return
    // A slow first texture upload must not skip the lift or the edge-on turn.
    progress = Math.min(1, Math.max(0, progress + Math.min(dt, 0.05) * (closing
      ? -1.24
      : 0.92)))
    const flights = render(view, items, page)
    if (progress === 1)
      settled = true
    if (progress === 0 && closing)
      finish?.()
    return flights
  }

  function exit(instant: boolean) {
    closing = true
    ui.inert = true
    if (instant || !progress || stage.skip.aborted)
      return
    return new Promise<void>((resolve) => {
      finish = resolve
      stage.skip.addEventListener('abort', resolve.bind(null, undefined), { once: true })
    })
  }

  return {
    frame,
    turn,
    exit,
    get busy() { return !settled || closing || !!leaf },
  }
}

// Capture poses, never bitmaps, so highlights keep tracking a reset or rotation.
export function rearrange(before: Sticker[], after: Sticker[], duration: number) {
  let elapsed = 0
  const previous = new Map(before.map(s => [s.id, s]))
  return (dt: number) => {
    elapsed += dt
    const t = smooth(0, duration, elapsed)
    if (t === 1)
      return
    return after.map((s) => {
      const start = previous.get(s.id)
      if (!start)
        return { ...s, opacity: t }
      const delta = s.angle - start.angle
      return {
        ...s,
        x: mix(start.x, s.x, t),
        y: mix(start.y, s.y, t),
        size: mix(start.size, s.size, t),
        angle: start.angle + Math.atan2(Math.sin(delta), Math.cos(delta)) * t,
      }
    })
  }
}
