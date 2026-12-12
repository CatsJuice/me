import type { Stage } from '../stage'
import type { Card, Sticker } from './stock'
import { designs, finishes, HEIGHT, PAGE } from './stock'

const STORE = 'egg:stickers:1'
const LAYOUTS = 'egg:stickers:layouts'

// Measure once, before any covers leave the grid. A sliver at the edge ranks
// below a fully visible tile. Only borrow offscreen covers if none are visible.
export function catalog(stage: Stage, compact: boolean) {
  const top = document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0
  const cards = Array.from(document.querySelectorAll<HTMLElement>('.toy[data-project-id]'), (el) => {
    const id = Number(el.dataset.projectId)
    const poster = el.querySelector('img')!
    const r = el.querySelector('.cover')!.getBoundingClientRect()
    const w = Math.max(0, Math.min(stage.width, r.right) - Math.max(0, r.left))
    const h = Math.max(0, Math.min(stage.height, r.bottom) - Math.max(top, r.top))
    const ratio = w * h / (r.width * r.height || 1)
    const distance = Math.max(0, top - r.bottom, r.top - stage.height)
    const score = ratio > 0
      ? Math.round(ratio * 1000)
      : -distance
    const card: Card = {
      id,
      name: el.querySelector('.toy-name')!.textContent!,
      poster: poster.currentSrc || poster.src,
      favorite: false,
      finish: designs[id]?.[1] ?? 'paper',
    }
    return { card, score }
  })
  const capacity = compact ? 5 : 10
  const ranked = cards.slice().sort((a, b) => b.score - a.score)
  const visible = ranked.filter(item => item.score > 0)
  const first = (visible.length ? visible : ranked).slice(0, capacity).map(item => item.card)
  const all = cards.map(item => item.card)
  const rest = all.filter(card => !first.includes(card))
  const pages = [first]
  // Balance the last few sheets so one sticker never gets a page by accident.
  for (let left = Math.ceil(rest.length / capacity); left; left--)
    pages.push(rest.splice(0, Math.ceil(rest.length / left)))

  const byId = new Map(all.map(card => [card.id, card]))
  try {
    // The first edition kept these fields alongside its ten fixed positions.
    for (const entry of JSON.parse(localStorage.getItem(STORE) ?? '[]')) {
      const card = byId.get(entry?.id)
      if (card) {
        card.favorite = entry.favorite === true
        if (finishes.includes(entry.finish))
          card.finish = entry.finish
      }
    }
  }
  catch {}
  // Keep favorites in a stable order even if the home page is reordered.
  const favorites = () => all.filter(card => card.favorite).sort((a, b) => a.id - b.id)
  const layouts = new Map<string, StickerLayout[]>()
  try {
    for (const entry of JSON.parse(localStorage.getItem(LAYOUTS) ?? '[]')) {
      if (typeof entry?.[0] === 'string' && Array.isArray(entry[1]))
        layouts.set(entry[0], entry[1])
    }
  }
  catch {}

  // A pose belongs to this exact set of stickers. A heart and a finish belong
  // to the project, regardless of the spread or device on which they were set.
  const key = (list: Sticker[], album: boolean) => (album
    ? 'hearts'
    : compact ? 'single' : 'spread')
  + list.map(s => s.id).sort((a, b) => a - b).join(',')

  function restore(list: Sticker[], album: boolean) {
    const saved = layouts.get(key(list, album))
    if (!saved)
      return
    for (const item of saved) {
      const index = list.findIndex(s => s.id === item?.id)
      if (index < 0 || ![item.x, item.y, item.angle].every(Number.isFinite))
        continue
      if (item.x < 0 || item.x >= (compact || album || list.length <= 5
        ? PAGE
        : 2 * PAGE) || item.y < 0 || item.y > HEIGHT) {
        continue
      }
      const s = list.splice(index, 1)[0]!
      Object.assign(s, { x: item.x, y: item.y, angle: item.angle })
      list.push(s)
    }
  }

  function save(list: Sticker[], album: boolean) {
    for (const s of list) {
      const card = byId.get(s.id)!
      card.finish = s.finish
      card.favorite = s.favorite
    }
    const id = key(list, album)
    layouts.delete(id)
    layouts.set(id, list.map(({ id, x, y, angle }) => ({ id, x, y, angle })))
    if (layouts.size > 32)
      layouts.delete(layouts.keys().next().value!)
    try {
      localStorage.setItem(STORE, JSON.stringify(all.map(({ id, favorite, finish }) => ({ id, favorite, finish }))))
      localStorage.setItem(LAYOUTS, JSON.stringify([...layouts]))
      return true
    }
    catch {
      return false
    }
  }

  return { pages, favorites, restore, save }
}

type StickerLayout = Pick<Sticker, 'id' | 'x' | 'y' | 'angle'>
