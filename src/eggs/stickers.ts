import type { Point } from './paint'
import type { Fold, View } from './stickers/render'
import type { Pose, Sticker } from './stickers/stock'
import type { Action } from './stickers/tools'
import type { Egg } from './types'
import { sprite } from './paint'
import { paper, secrets } from './stickers/book'
import { catalog } from './stickers/catalog'
import { drawDesk } from './stickers/desk'
import { curl, grab, settle } from './stickers/peel'
import { printer } from './stickers/render'
import { decode, HEIGHT, local, makeStickers, PAGE } from './stickers/stock'
import titleUrl from './stickers/title.svg'
import { workshop, zh } from './stickers/tools'
import { albumMotion, rearrange } from './stickers/transition'

interface Drag {
  id: number
  start: Point
  initial: Pose
  peel?: ReturnType<typeof grab>
  from: Point
  point: Point
  target: Point
  pulled: boolean
  twist?: { id: number, point: Point, angle: number }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const direction = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x)
const pose = ({ x, y, angle }: Pose) => ({ x, y, angle })

function arrangeFavorites(pieces: Sticker[]) {
  const columns = Math.max(1, Math.round(Math.sqrt(pieces.length * 0.86)))
  const rows = Math.ceil(pieces.length / columns)
  const height = 480 / rows
  return pieces.map((s, i) => {
    const row = Math.floor(i / columns)
    const count = Math.min(pieces.length - row * columns, columns)
    const width = 410 / count
    const x = 250 + (i % columns - (count - 1) / 2) * width
    const y = 95 + (row + 0.5) * height
    const size = Math.min(height / s.h, width / s.w, 2)
    return {
      ...s,
      x,
      y,
      size,
      angle: (i % 2
        ? 1
        : -1) * 0.075,
    }
  })
}

const stickers: Egg = {
  id: 'stickers',
  hint: 'eggHintStickers',
  touchHint: 'eggHintTouchStickers',
  async start(stage) {
    // A direct link can open before the first user gesture. Start audio on demand.
    let audio = navigator.userActivation?.hasBeenActive
      ? stage.sfx()
      : null
    function sound() {
      return audio ??= stage.sfx()
    }
    const { width, height, signal, reduced } = stage
    const compact = width / height < 1.03
    const library = catalog(stage, compact)
    const desk = stage.layer2d()
    const base = stage.layer2d()
    const assets = await Promise.all([
      makeStickers(signal, library.pages[0]!),
      decode(titleUrl),
      printer(stage),
    ]).catch((error) => {
      if (!stage.ended)
        throw error
    })
    if (!assets || stage.ended)
      return
    const [first, title, print] = assets
    let original = first
    let items = original.slice()
    library.restore(items, false)
    print.load(items)
    const surface = print.canvas
    surface.style.pointerEvents = 'auto'
    surface.style.touchAction = 'none'
    surface.style.webkitUserSelect = 'none'
    const ui = workshop(stage, action)
    const motion = albumMotion(stage, desk, base, surface, ui.root)
    let index = 0
    let loading = false
    let favorites = false
    let single = items.length <= 5
    let selected = items.find(p => p.id === 13)
    let view: View
    let moving: Sticker[] | undefined
    let glide: ReturnType<typeof rearrange> | undefined
    let deskWidth = 0
    let drag: Drag | undefined
    let fold: Fold | undefined
    let landing: ReturnType<typeof settle> | undefined
    let hover = 0
    let dirty = true
    let pointer: Point = { x: 240, y: 185 }
    let light = pointer
    let revealed = 0
    let localeZh = zh()
    let saveTimer = 0
    const sideOffset = width < 686
      ? -10
      : 0

    function update() {
      ui.update(selected, library.favorites().length, index, library.pages.length, favorites, single, view)
      dirty = true
    }

    function pageOffset() {
      return library.pages.slice(0, index).reduce((n, list) => n + (list.length > 5
        ? 2
        : 1), 0)
    }

    function peeling() {
      return fold && fold.depth > fold.edge * 0.6
        ? fold.s
        : undefined
    }

    function background() {
      const { ctx } = base
      const w = single
        ? PAGE
        : PAGE * 2
      ctx.clearRect(0, 0, width, height)
      ctx.save()
      ctx.translate((width - w * view.scale) / 2 + sideOffset, view.y)
      ctx.scale(view.scale, view.scale)
      paper(ctx, title, single, favorites, pageOffset())
      ctx.restore()
      if (!favorites)
        secrets(ctx, view, items, zh(), peeling())
    }

    function layout() {
      const w = single
        ? PAGE
        : 2 * PAGE
      const side = width < 686
        ? 41 + sideOffset
        : 58
      const top = height <= 510
        ? 55
        : width <= 760
          ? 103
          : 76
      const paging = width <= 760 && !favorites && height > 510
      const bottom = ui.reserved + (paging
        ? (height <= 740 && width <= 685
            ? 38
            : 76)
        : height <= 510
          ? 18
          : 30)
      const scale = Math.max(0.1, Math.min((width - side * 2) / w, (height - top - bottom) / HEIGHT, 1.65))
      const x = (width - w * scale) / 2 + sideOffset
      const y = top + (height - top - bottom - HEIGHT * scale) / 2
      view = { x, y, scale, width, height }
      if (!selected || !items.includes(selected))
        selected = items.at(-1)
      if (!deskWidth) {
        deskWidth = w * view.scale
        drawDesk(desk.ctx, width, height, deskWidth, stage.dark)
      }
      background()
      update()
    }

    function remember() {
      clearTimeout(saveTimer)
      saveTimer = 0
      if (!library.save(items, favorites) && !stage.ended) {
        ui.note(zh()
          ? '浏览器未允许保存，仅本次有效'
          : 'Storage unavailable · kept for this session')
      }
      dirty = true
    }
    signal.addEventListener('abort', () => {
      if (drag)
        release(drag)
      if (saveTimer)
        remember()
    }, { once: true })

    function front(s: Sticker) {
      dirty = true
      if (selected === s && items.at(-1) === s)
        return
      selected = s
      items.splice(items.indexOf(s), 1)
      items.push(s)
      update()
    }

    function constrain(s: Sticker, target: Point) {
      const c = Math.cos(s.angle)
      const b = Math.sin(s.angle)
      const left = !single && target.x >= PAGE
        ? PAGE
        : 0
      // Fit the actual silhouette to the paper, leaving room for the rings.
      const margin = left || single
        ? 22
        : 0
      const right = left + PAGE - (!left && !single
        ? 22
        : 0)
      const reach = (x: number, y: number) => s.edge({ x, y }) * s.size + 3
      s.x = clamp(target.x, left + margin + reach(-c, b), right - reach(c, -b))
      s.y = clamp(target.y, reach(-b, -c), HEIGHT - reach(b, c))
    }

    function rotate(s: Sticker, angle: number) {
      s.angle = (s.angle + angle) % (2 * Math.PI)
      constrain(s, s)
      front(s)
      dirty = true
    }

    function exportPoster() {
      const file = favorites
        ? 'oooo-favorites.png'
        : `oooo-sticker-book-${index + 1}.png`
      const w = single
        ? PAGE
        : PAGE * 2
      const dpr = 3
      const out = sprite(w, HEIGHT, dpr)
      const { ctx } = out
      paper(ctx, title, single, favorites, pageOffset(), true)
      const old = { width: surface.width, height: surface.height }
      try {
        // A fresh frame at print resolution. Copy before the browser discards the GL buffer.
        surface.width = out.canvas.width
        surface.height = out.canvas.height
        print.draw({
          x: 0,
          y: 0,
          width: w,
          height: HEIGHT,
          scale: 1,
        }, items, { x: w * 0.34, y: 100 })
        ctx.drawImage(surface, 0, 0, w, HEIGHT)
      }
      finally {
        Object.assign(surface, old)
        print.draw(view, items, light)
      }
      out.canvas.toBlob((blob) => {
        if (stage.ended)
          return
        if (!blob) {
          ui.note(zh()
            ? '海报导出失败'
            : 'Could not export the poster')
          return
        }
        const link = document.createElement('a')
        link.download = file
        link.href = URL.createObjectURL(blob)
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 10000)
      })
    }

    // Keep the current leaf interactive until a navigation request, and
    // keep it visible until the next set of cuts has finished decoding.
    async function show(next: number, album: boolean, back: boolean) {
      const cards = album
        ? library.favorites()
        : library.pages[next]!
      if (!cards.length) {
        ui.note(zh()
          ? '选一枚贴纸，点 ♥ 加入收藏'
          : 'Pick a sticker and tap ♥ to save it')
        return
      }
      loading = true
      ui.root.ariaBusy = 'true'
      try {
        const cuts = await makeStickers(signal, cards, album)
        if (stage.ended || motion.busy)
          return
        const nextSingle = album || cards.length <= 5
        if (!reduced) {
          print.draw(view, moving ?? items, light, fold)
          const kind = album !== favorites || nextSingle !== single
            ? 'album'
            : single ? 'single' : 'spread'
          motion.turn(view, kind, back, () => print.draw(view, items, light))
        }
        sound().flutter()
        ui.note('')
        moving = glide = undefined
        fold = landing = undefined
        hover = revealed = 0
        favorites = album
        single = nextSingle
        index = next
        original = cuts
        items = album
          ? arrangeFavorites(cuts)
          : cuts.slice()
        library.restore(items, album)
        print.load(items)
        const id = selected?.id
        selected = items.find(s => s.id === id) ?? items.find(s => s.id === 13)
        layout()
      }
      catch (error) {
        if (!signal.aborted) {
          console.error('[stickers] page', error)
          ui.note(zh()
            ? '翻页失败，请重试'
            : 'Could not load this page. Try again.')
        }
      }
      finally {
        loading = false
        ui.root.removeAttribute('aria-busy')
      }
    }

    function action(id: Action) {
      if (drag || loading || motion.busy)
        return
      if (saveTimer)
        remember()
      if (id === 'next' || id === 'previous') {
        const count = library.pages.length
        const step = id === 'next'
          ? 1
          : -1
        if (!favorites && count > 1)
          void show((index + step + count) % count, false, step < 0)
        return
      }
      if (id === 'album') {
        void show(index, !favorites, favorites)
        return
      }
      const movingLayout = id === 'reset' || id === 'rotate' || (id === 'heart' && favorites && items.length > 1)
      const before = !reduced && movingLayout
        ? (moving ?? items).map(s => ({ ...s }))
        : undefined
      sound().pat()
      fold = undefined
      landing = undefined
      hover = 0
      dirty = true
      const s = selected
      if (id === 'reset') {
        items = favorites
          ? arrangeFavorites(original)
          : original.slice()
        if (!favorites) {
          for (const item of items)
            Object.assign(item, item.home)
        }
        layout()
        remember()
      }
      else if (s) {
        if (id === 'heart') {
          s.favorite = !s.favorite
          if (s.favorite) {
            sound().plop()
            ui.note(zh()
              ? '已收藏 · 点右侧心形标签查看'
              : 'Saved · tap the heart tab to view')
          }
          if (favorites) {
            remember()
            if (items.length === 1) {
              void show(index, false, true)
              return
            }
            original = original.filter(item => item.id !== s.id)
            items = arrangeFavorites(items.filter(item => item.id !== s.id))
            layout()
          }
        }
        else if (id === 'rotate') {
          rotate(s, Math.PI / 12)
        }
        else if (id === 'pick') {
          front(items[0]!)
        }
        else if (id === 'export') {
          exportPoster()
          return
        }
        else {
          s.finish = id
          if (favorites)
            original.find(item => item.id === s.id)!.finish = id
          front(s)
        }
        remember()
        update()
      }
      if (before) {
        glide = rearrange(before, items, id === 'rotate'
          ? 0.16
          : 0.34)
      }
    }

    const position = (e: MouseEvent) => ({ x: (e.clientX - view.x) / view.scale, y: (e.clientY - view.y) / view.scale })
    function hit(p: Point) {
      const direct = items.findLast((s) => {
        const q = local(p, s)
        return s.contains(q.x, q.y)
      })
      return direct ?? items.findLast((s) => {
        const q = local(p, s)
        return Math.abs(q.x) < s.w / 2 && Math.abs(q.y) < s.h / 2 && s.rim(q) * s.size * view.scale < 4
      })
    }

    function rimDistance(s: Sticker, q: Point, touch: boolean) {
      if (Math.hypot(q.x / s.w, q.y / s.h) <= 0.18)
        return 0
      const band = Math.min(Math.min(s.w, s.h) * 0.24 * view.scale * s.size, touch ? 21 : 18)
      return Math.max(0, band - s.rim(q) * s.size * view.scale)
    }

    surface.addEventListener('pointerdown', (e) => {
      if (loading || motion.busy || e.button !== 0)
        return
      const p = position(e)
      if (drag && fold) {
        if (!drag.peel && !drag.twist && drag.id !== e.pointerId) {
          surface.setPointerCapture(e.pointerId)
          drag.twist = { id: e.pointerId, point: p, angle: direction(drag.point, p) - fold.s.angle }
          drag.from = pose(fold.s)
          drag.start = midpoint(drag.point, p)
          drag.target = drag.from
          drag.pulled = true
        }
        return
      }
      const s = hit(p)
      if (!s) {
        hover = 0
        return
      }
      moving = glide = undefined
      surface.setPointerCapture(e.pointerId)
      surface.style.cursor = 'grabbing'
      pointer = p
      const q = local(p, s)
      if (saveTimer)
        remember()
      const startDepth = !landing && fold?.s === s
        ? fold.depth
        : 0
      landing = undefined
      fold = curl(s, q)
      fold.depth = startDepth
      const rim = rimDistance(s, q, e.pointerType === 'touch')
      drag = {
        id: e.pointerId,
        initial: pose(s),
        peel: rim
          ? grab(fold, q)
          : undefined,
        from: pose(s),
        point: p,
        start: p,
        target: p,
        pulled: false,
      }
      hover = 0
      front(s)
      sound().tick()
    }, { signal })

    surface.addEventListener('pointermove', (e) => {
      if (loading || motion.busy)
        return
      const p = position(e)
      if (!drag || e.pointerId === drag.id)
        pointer = p
      dirty = true
      if (!drag || !fold) {
        if (reduced && e.pointerType !== 'touch')
          pointer = light
        const s = hit(p)
        surface.style.cursor = s ? 'grab' : ''
        hover = 0
        if (s && !reduced && e.pointerType !== 'touch') {
          const q = local(p, s)
          const f = curl(s, q)
          hover = Math.min(24, rimDistance(s, q, false) * 1.4)
          if (hover > 0 && !landing && !fold?.landing) {
            fold = {
              ...f,
              depth: fold?.s === s
                ? Math.min(28, fold.depth)
                : 0,
            }
          }
        }
        return
      }
      const d = drag
      if (e.pointerId === d.id)
        d.point = p
      else if (e.pointerId === d.twist?.id)
        d.twist.point = p
      else
        return
      if (d.twist)
        fold.s.angle = direction(d.point, d.twist.point) - d.twist.angle
      const center = d.twist
        ? midpoint(d.point, d.twist.point)
        : d.point
      const dx = center.x - d.start.x
      const dy = center.y - d.start.y
      const distance = Math.hypot(dx, dy)
      if (distance > 4 && !d.pulled) {
        d.pulled = true
        sound().swish()
      }
      if (d.peel) {
        const prev = fold.depth
        const free = d.peel.detached
        d.peel.pull(dx, dy)
        if (!free && d.peel.detached) {
          sound().snap()
          if (!favorites && Math.hypot(fold.s.x - fold.s.home.x, fold.s.y - fold.s.home.y) < 25)
            discover(fold.s)
        }
        else if (!free && Math.floor(prev / 9) !== Math.floor(fold.depth / 9)) {
          sound().tick()
        }
      }
      else if (d.pulled) {
        d.target = { x: d.from.x + dx, y: d.from.y + dy }
      }
    }, { signal })

    function release(d: Drag) {
      for (const id of [d.id, d.twist?.id]) {
        if (id !== undefined && surface.hasPointerCapture(id))
          surface.releasePointerCapture(id)
      }
    }

    // The pose saved to disk is always the final pose. Smooth only its visual offset.
    function endDrag(cancel: boolean) {
      if (!drag || !fold)
        return
      const d = drag
      const s = fold.s
      drag = undefined
      release(d)
      if (d.peel) {
        const free = !cancel && d.peel.detached
        landing = settle(fold, free
          ? point => constrain(s, point)
          : undefined)
        if (free)
          sound().pat()
      }
      else if (cancel) {
        const before = pose(s)
        Object.assign(s, d.initial)
        fold.landing = { x: before.x - s.x, y: before.y - s.y }
      }
      else if (d.pulled) {
        const before = pose(s)
        constrain(s, d.target)
        if (!reduced) {
          fold.landing = { x: before.x - s.x, y: before.y - s.y }
        }
        sound().pat()
      }
      surface.style.cursor = ''
      hover = 0
      remember()
    }

    surface.addEventListener('pointerup', (e) => {
      if (!drag || (drag.id !== e.pointerId && drag.twist?.id !== e.pointerId))
        return
      if (drag.twist) {
        // Either finger may lift first. Rebase the gesture on the remaining finger.
        if (drag.id === e.pointerId) {
          drag.id = drag.twist.id
          drag.point = drag.twist.point
        }
        drag.start = drag.point
        drag.from = drag.target
        drag.twist = undefined
        return
      }
      endDrag(false)
    }, { signal })
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      surface.addEventListener(type, (e) => {
        if (e.pointerId === drag?.id || e.pointerId === drag?.twist?.id)
          endDrag(true)
      }, { signal })
    }
    stage.on(window, 'blur', () => endDrag(true))
    stage.on(window, 'wheel', (e) => {
      if (drag || loading || motion.busy || e.ctrlKey || e.target !== surface)
        return
      const s = hit(position(e)) ?? selected
      if (s) {
        rotate(s, clamp(e.deltaY, -100, 100) * 0.0025)
        clearTimeout(saveTimer)
        saveTimer = window.setTimeout(remember, 150)
      }
    })
    stage.on(window, 'keydown', (e) => {
      if (drag || loading || motion.busy || e.ctrlKey || e.metaKey || e.altKey)
        return
      if (e.key === ' ' && e.target instanceof HTMLButtonElement && e.target.closest('.sf-workshop')) {
        e.target.click()
        return
      }
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        action(e.key === 'PageUp'
          ? 'previous'
          : 'next')
        return
      }
      if (!selected)
        return
      const step = e.shiftKey ? 20 : 6
      if (e.key.startsWith('Arrow')) {
        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
        const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
        constrain(selected, { x: selected.x + dx * step, y: selected.y + dy * step })
        front(selected)
        remember()
      }
      else if (e.key === 'r') {
        action('rotate')
      }
      else if (e.key === 'f') {
        action('heart')
      }
      else if (e.key === 'm') {
        sound().toggle()
      }
      else if (e.key === 'Enter' && e.target === document.body) {
        action('pick')
      }
    })
    stage.theme(() => drawDesk(desk.ctx, width, height, deskWidth, stage.dark))
    layout()
    if (selected && !reduced) {
      fold = curl(selected, { x: selected.w / 2, y: -selected.h / 4 })
      hover = 33
    }
    function discover(s: Sticker) {
      sound().meow(1.15 + s.id % 5 * 0.09, 0.24)
      ui.discover(s.home, view)
    }
    const animate = (dt: number) => {
      const flights = motion.frame(dt, view, moving ?? items, single
        ? 0
        : -1)
      if (flights && motion.busy) {
        // Keep the same curled surface on the flying card until it flattens.
        if (landing?.(dt * 1.85)) {
          landing = undefined
          fold = undefined
        }
        const flying = fold && flights.find(s => s.id === fold?.s.id)
        print.draw(view, flights, light, flying && fold
          ? { ...fold, s: flying }
          : undefined)
        return
      }
      if (localeZh !== zh()) {
        localeZh = zh()
        update()
        background()
      }
      const blend = reduced
        ? 1
        : 1 - Math.exp(-dt * 22)
      const ease = (value: number, target: number) => {
        if (Math.abs(value - target) < 0.005)
          return target
        dirty = true
        return value + (target - value) * blend
      }
      light = {
        x: ease(light.x, pointer.x),
        y: ease(light.y, pointer.y),
      }
      if (landing) {
        dirty = true
        if (landing(reduced ? 1 : dt)) {
          landing = undefined
          fold = undefined
          hover = 0
        }
      }
      else if (drag?.peel) {
        if (drag.peel.relax(dt))
          dirty = true
      }
      else if (fold) {
        const s = fold.s
        fold.depth = ease(fold.depth, reduced ? 0 : hover)
        fold.lift = ease(fold.lift, drag && !reduced
          ? 1
          : 0)
        if (drag?.pulled) {
          s.x = ease(s.x, drag.target.x)
          s.y = ease(s.y, drag.target.y)
        }
        const offset = fold.landing
        if (!drag && offset) {
          offset.x = ease(offset.x, 0)
          offset.y = ease(offset.y, 0)
          if (!offset.x && !offset.y)
            fold.landing = undefined
        }
        if (!drag && !fold.depth && !fold.lift && !offset)
          fold = undefined
      }
      if (glide) {
        dirty = true
        moving = glide(dt)
        if (!moving)
          glide = undefined
      }
      if (!dirty)
        return
      if (!favorites) {
        const uncover = peeling()
        const moved = original.reduce((bits, s, i) => s !== uncover && Math.hypot(s.x - s.home.x, s.y - s.home.y) < 25
          ? bits
          : bits | (1 << i), 0)
        if (moved !== revealed) {
          revealed = moved
          background()
          if (drag && !drag.peel && fold && Math.hypot(fold.s.x - fold.s.home.x, fold.s.y - fold.s.home.y) >= 25)
            discover(fold.s)
        }
      }
      print.draw(view, moving ?? items, light, fold)
      dirty = false
    }
    animate(0)
    stage.pacedFrame(animate, () => drag ? 0 : 60)
    return (instant) => {
      // Take off from the current pose. An interrupted drag stays ephemeral
      // and never overwrites the last placement on disk.
      if (!motion.busy && fold && !landing) {
        const s = fold.s
        landing = settle(fold, drag?.peel?.detached
          ? point => Object.assign(s, point)
          : undefined)
      }
      if (drag) {
        const active = drag
        drag = undefined
        release(active)
      }
      return motion.exit(instant)
    }
  },
}
export default stickers
