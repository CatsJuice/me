import type { Point } from '../paint'
import type { Fold } from './render'
import type { Sticker } from './stock'

function smooth(t: number) {
  const x = Math.max(0, Math.min(1, t))
  return x * x * (3 - 2 * x)
}

export function curl(s: Sticker, q: Point): Fold {
  const a = Math.atan2(q.y / s.h, q.x / s.w)
  const n = {
    x: Math.cos(a),
    y: Math.sin(a),
  }
  return {
    s,
    n,
    edge: s.edge(n),
    depth: 0,
    lift: 0,
  }
}

// As in Sticker Forge, the pointer holds a point *on the paper*. Before
// the half turn it travels on a cylinder. Past πR it travels on the back,
// twice as fast as the crease. Tighten small folds to avoid initial slack.
function travel(depth: number, radius: number) {
  if (depth >= Math.PI * radius)
    return 2 * depth - Math.PI * radius
  return depth - radius * Math.sin(depth / radius)
}

function axis({ s, n }: Fold) {
  const c = Math.cos(s.angle) * s.size
  const b = Math.sin(s.angle) * s.size
  return { x: n.x * c - n.y * b, y: n.y * c + n.x * b }
}

export function grab(f: Fold, origin: Point) {
  const { s, n: normal, depth: preview } = f
  const c = Math.cos(s.angle)
  const b = Math.sin(s.angle)
  const radius = Math.min(s.w, s.h) * 0.128
  let detached = false
  let returning: { depth: number, radius: number, n: Point } | undefined
  let span = 0
  let far = 0
  const radiusAt = (depth: number) => Math.min(radius, depth / 2.55)

  function pull(dx: number, dy: number) {
    const distance = Math.hypot(dx, dy) / s.size
    if (!detached) {
      const len = Math.hypot(dx, dy) || 1
      const x = -(dx * c + dy * b) / len
      const y = -(dy * c - dx * b) / len
      // An outward tug relaxes the edge. Near the grab, keep the preview
      // normal stable while the first few pixels establish a direction.
      const inward = smooth((x * normal.x + y * normal.y + 0.22) / 0.48)
      const blend = smooth(distance / 12) * inward
      const nx = normal.x + (x - normal.x) * blend
      const ny = normal.y + (y - normal.y) * blend
      const length = Math.hypot(nx, ny)
      const n = { x: nx / length, y: ny / length }
      const edge = s.edge(n)
      const along = origin.x * n.x + origin.y * n.y
      // Measure all the way to the opposite die cut, including the last
      // antialiased texel. No distance cap or percentage can free the sheet.
      far = s.edge({ x: -n.x, y: -n.y }) + 1.5
      span = along + far
      const target = distance * inward
      const maximum = travel(span, radiusAt(span))
      detached = target >= maximum && inward === 1
      if (!detached) {
        let lo = 0
        let hi = span
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2
          if (travel(mid, radiusAt(mid)) < target)
            lo = mid
          else
            hi = mid
        }
        const inset = Math.max(0, edge - along)
        const start = smooth(target / (12 + inset * 0.45))
        const depth = lo + inset * start + preview * (1 - smooth(distance / 20))
        const r = Math.max(0.1, radiusAt(lo), depth * 0.24 * (1 - start))
        // A pointer can skip a long way between two events. Follow the
        // outward stroke directly, but ease a large reversal onto the page.
        if (f.depth - depth > (returning
          ? 0
          : 0.1 * span)) {
          returning = { depth, radius: r, n }
          return
        }
        f.depth = depth
        f.radius = r
      }
      returning = undefined
      f.n = n
      f.edge = edge
      if (!detached)
        return
    }
    // Lock the last crease direction once free. Even if the hand turns
    // back, the flipped sheet stays in the hand until pointerup.
    const a = axis(f)
    const r = radiusAt(span)
    const at = travel(span, r)
    const excess = Math.hypot(dx + a.x * at, dy + a.y * at) / s.size
    const tension = smooth(excess / (0.45 * span))
    f.lift = tension
    f.depth = f.edge + far
    f.radius = r + (1 - r) * tension
    const offset = travel(span, f.radius)
    f.landing = { x: dx + a.x * offset, y: dy + a.y * offset }
  }

  function relax(dt: number) {
    if (!returning)
      return false
    const target = returning
    const k = Math.exp(-dt * 29)
    const x = target.n.x + k * (f.n.x - target.n.x)
    const y = target.n.y + k * (f.n.y - target.n.y)
    const length = Math.hypot(x, y)
    f.n = { x: x / length, y: y / length }
    f.edge = s.edge(f.n)
    f.depth = target.depth + k * (f.depth - target.depth)
    f.radius = target.radius + k * ((f.radius ?? 0) - target.radius)
    if (Math.abs(f.depth - target.depth) < 0.05) {
      Object.assign(f, target)
      f.edge = s.edge(f.n)
      returning = undefined
    }
    return true
  }

  return {
    pull,
    relax,
    get detached() { return detached },
  }
}

// Midpoint of the projected silhouette along the fold. Keep that midpoint
// continuous as the sheet turns face up, even when clamped to a page edge.
function shift(f: Fold, far: number) {
  const r = f.radius ?? 0
  const crease = f.edge - f.depth
  const lo = Math.min(-far, 2 * crease + Math.PI * r - f.edge)
  const hi = Math.min(f.edge, crease + r)
  return (lo + hi - f.edge + far) / 2
}

export function settle(f: Fold, place?: (point: Point) => void) {
  const { s, depth, lift, radius = Math.min(depth * 0.24, 15), landing } = f
  const a = axis(f)
  const far = s.edge({ x: -f.n.x, y: -f.n.y }) + 1.5
  const offset = place
    ? shift(f, far)
    : 0
  const center = {
    x: s.x + (landing?.x ?? 0) + a.x * offset,
    y: s.y + (landing?.y ?? 0) + a.y * offset,
  }
  place?.(center)
  const dx = center.x - s.x
  const dy = center.y - s.y
  const duration = 0.17 + 0.23 * Math.min(1, depth / (f.edge + far))
  let elapsed = 0
  return (dt: number) => {
    elapsed += dt
    const t = Math.min(1, elapsed / duration)
    const remaining = 1 - smooth(t)
    f.depth = depth * remaining
    f.lift = lift * remaining
    f.radius = Math.min(f.depth / 2.55, radius + Math.sin(t * Math.PI) * (Math.min(s.w, s.h) * 0.128 - radius))
    const delta = place
      ? shift(f, far)
      : 0
    f.landing = { x: dx * remaining - a.x * delta, y: dy * remaining - a.y * delta }
    return t === 1
  }
}
