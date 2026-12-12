import type { AtlasTile } from './back-atlas'
import * as THREE from 'three'
import { random } from './paint'

// A page bay is a rectangle in XY. Its rails continue along Z into the next
// copy, with open shafts through the walls, ceiling and floor.
const W = 6.4
const H = W * 0.75
const D = W
const count = 14
export const period = count * D
export const behind = 9
export function wrap(z: number): number {
  return THREE.MathUtils.euclideanModulo(z - behind, period) - period + behind
}
type XYZ = [number, number, number]

export interface WindowPane {
  center: THREE.Vector3
  right: THREE.Vector3
  up: THREE.Vector3
  tile: AtlasTile
  id: number
}

function geometry(base: THREE.BufferGeometry, attributes: Record<string, [number, number[]]>): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry()
  g.setIndex(base.index)
  for (const [name, buffer] of Object.entries(base.attributes))
    g.setAttribute(name, buffer)
  for (const [name, [n, values]] of Object.entries(attributes))
    g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), n))
  return g
}

// Fine parallel fibres follow each axis through multiple bays. Use one
// instanced line draw for all of them, including the travelling highlights.
function threads(low: boolean): THREE.InstancedBufferGeometry {
  const rand = random(8723)
  const origins: number[] = []
  const spans: number[] = []
  const seeds: number[] = []
  function trace(x: number, y: number, z: number, width: number, height: number, depth: number, seed: number): void {
    origins.push(x, y, z)
    spans.push(width, height, depth)
    seeds.push(seed)
  }
  const n = low ? 12 : 22
  for (const sign of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const a = sign * (0.19 + rand() ** 2 * 0.88)
      const b = (rand() - 0.5) * 0.77
      const seed = rand()
      for (let k = 0; k < count; k++) {
        const z = -D * k + 1.6
        for (const edge of [-1, 1]) {
          trace(0, edge * H / 2 + a, z + b, W * 8, 0, 0, seed + k * 0.43)
          trace(edge * W / 2 + a, 0, z + b, 0, H * 10, 0, seed + k * 0.27)
          for (const side of [-1, 1]) {
            const x = edge * W / 2 + (i % 2
              ? b
              : a)
            const y = side * H / 2 + (i % 2
              ? a
              : b)
            trace(x, y, z - D / 2, 0, 0, D, seed)
          }
        }
      }
    }
  }
  const segment = new THREE.BufferGeometry()
  segment.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0], 3))
  return geometry(segment, {
    origin: [3, origins],
    span: [3, spans],
    seed: [1, seeds],
  })
}

export function lattice(tiles: AtlasTile[], low: boolean) {
  const rand = random(77891)
  const positions: number[] = []
  const sizes: number[] = []
  const styles: number[] = []
  const panes: WindowPane[] = []
  const centers: number[] = []
  const rights: number[] = []
  const ups: number[] = []
  const rects: number[] = []
  const text = tiles.filter(t => t.kind === 'text')
  const projects = tiles.filter(t => t.kind === 'project')

  function rail(x: number, y: number, z: number, sx: number, sy: number, sz: number, light = 0): void {
    positions.push(x, y, z)
    sizes.push(sx, sy, sz)
    styles.push(rand(), light)
  }

  // Cross sections have a dark spine, thin leaves and separate filaments.
  // Only build individual filaments where the eye can actually resolve them.
  function bundle(x: number, y: number, z: number, axis: number, near: boolean): void {
    const span = axis === 1
      ? H
      : W
    const thick = axis === 2
      ? 0.41
      : 0.265
    function strand(a: number, b: number, width: number, depth: number, light: number): void {
      if (axis === 0)
        rail(x, y + a, z + b, span, width, depth, light)
      else if (axis === 1)
        rail(x + a, y, z + b, width, span, depth, light)
      else
        rail(x + a, y + b, z, width, depth, span, light)
    }
    strand(0, 0, thick, thick * 1.22, 0)
    const n = near
      ? (low ? 4 : 9)
      : 0
    for (let i = 0; i < n; i++) {
      const side = i % 2
        ? 1
        : -1
      const a = side * (0.57 + rand() * 0.58) * thick
      const b = (rand() - 0.5) * thick * 1.3
      const width = 0.012 + rand() ** 3 * 0.09
      const shine = i % 3 === 1
        ? 0.35 + rand() * 0.95
        : 0
      if (i % 4 < 2)
        strand(a, b, width, width * 1.4, shine)
      else
        strand(b, a, width * 1.4, width, shine)
    }
  }

  function windowAt(pos: XYZ, right: XYZ, up: XYZ, size: number, tile: AtlasTile): void {
    const center = new THREE.Vector3(...pos)
    const u = new THREE.Vector3(...right).multiplyScalar(size)
    const v = new THREE.Vector3(...up).multiplyScalar(size * 0.75)
    centers.push(...pos)
    rights.push(...u.toArray())
    ups.push(...v.toArray())
    rects.push(tile.u, tile.v, tile.du, tile.dv)
    panes.push({
      center,
      right: u,
      up: v,
      tile,
      id: panes.length,
    })
    // Bevelled edges project from the glass, in all three orientations.
    const edge = size * 0.015
    for (const s of [-0.5, 0.5]) {
      rail(center.x + u.x * s, center.y, center.z + u.z * s, edge, Math.abs(v.y) + edge, Math.abs(v.z) + edge)
      rail(center.x, center.y + v.y * s, center.z + v.z * s, Math.abs(u.x) + edge, edge, Math.abs(u.z) + edge)
    }
  }

  let serial = 0
  function bay(pos: XYZ, right: XYZ, up: XYZ, width: number, hero?: AtlasTile): void {
    const cols = hero
      ? 1
      : rand() > 0.69
        ? 2
        : 1
    const pitch = width * (hero ? 0.84 : 0.74) / cols
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < cols; j++) {
        const a = (i - (cols - 1) * 0.5) * pitch
        const b = (j - (cols - 1) * 0.5) * pitch * 0.75
        const p: XYZ = [pos[0] + a * right[0], pos[1] + b * up[1], pos[2] + a * right[2] + b * up[2]]
        const pool = rand() < 0.32
          ? text
          : projects
        const tile = hero ?? pool[serial++ % pool.length] ?? tiles[0]!
        windowAt(p, right, up, pitch * 0.94, tile)
      }
    }
  }

  const across = low ? 3 : 5
  // The same phase is used for all axes in each slab. Tiles wrap only
  // behind the viewer or beyond the fog; there are no per-frame allocations.
  for (let k = 0; k < count; k++) {
    const z = -D * k + 1.6
    for (let i = -across; i <= across; i++) {
      for (let j = -across - 1; j <= across + 1; j++) {
        const x = i * W
        const y = j * H
        const near = Math.abs(i + 0.5) < 2 && Math.abs(j + 0.5) < 2
        bundle(x, y + H / 2, z, 0, near)
        bundle(x + W / 2, y, z, 1, near)
        bundle(x + W / 2, y + H / 2, z - D / 2, 2, near)
        if (Math.abs(i) > 2 || Math.abs(j) > 3)
          continue
        // Leave the centre open, like looking through a stack of cut pages.
        const entry = k === 1 && !i && Math.abs(j) === 1
        if (entry || ((i || j) && rand() < 0.53)) {
          bay([x, y, z], [1, 0, 0], [0, 1, 0], W, entry
            ? text[j > 0
              ? 2
              : 1]
            : undefined)
        }
        const side = i >= 0
          ? 1
          : -1
        const floor = j >= 0
          ? 1
          : -1
        const beside = !j && (i === -1 || i === 0)
        const hero = beside && k === 1
          ? (side === 1
              ? projects[0]
              : text[0])
          : undefined
        if (hero || rand() < (beside ? 0.55 : 0.22))
          bay([x + W / 2, y, z - D / 2], [0, 0, side], [0, 1, 0], W, hero)
        if (rand() < 0.16)
          bay([x, y + H / 2, z - D / 2], [1, 0, 0], [0, 0, floor], W)
      }
    }
  }
  const rods = geometry(new THREE.BoxGeometry(), {
    origin: [3, positions],
    extent: [3, sizes],
    style: [2, styles],
  })
  const glass = geometry(new THREE.PlaneGeometry(), {
    origin: [3, centers],
    across: [3, rights],
    above: [3, ups],
    rect: [4, rects],
  })

  const dust = new THREE.BufferGeometry()
  const points = new Float32Array((low ? 2300 : 6600) * 3)
  for (let i = 0; i < points.length; i += 3) {
    points[i] = (rand() - 0.5) * 24
    points[i + 1] = (rand() - 0.5) * 20
    points[i + 2] = rand() * period
  }
  dust.setAttribute('position', new THREE.BufferAttribute(points, 3))
  // Reuse the GPU instance data. For a candidate hit, reject the ray if
  // it enters any beam or window frame before reaching the glass.
  const origins = rods.getAttribute('origin').array
  const extents = rods.getAttribute('extent').array
  const box = new THREE.Box3()
  const point = new THREE.Vector3()
  function blocked(ray: THREE.Ray, travel: number, limit: number): boolean {
    for (let i = 0; i < origins.length; i += 3) {
      const z = wrap(origins[i + 2]! + travel)
      if (Math.abs(z) > limit + D / 2)
        continue
      const x = origins[i]!
      const y = origins[i + 1]!
      const w = extents[i]! / 2
      const h = extents[i + 1]! / 2
      const d = extents[i + 2]! / 2
      box.min.set(x - w, y - h, z - d)
      box.max.set(x + w, y + h, z + d)
      if (ray.intersectBox(box, point) && point.distanceToSquared(ray.origin) < limit * limit)
        return true
    }
    return false
  }
  return {
    rods,
    glass,
    panes,
    dust,
    fibres: threads(low),
    blocked,
  }
}
