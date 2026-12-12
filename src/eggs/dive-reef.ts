import * as THREE from 'three'

type Point = [number, number, number]
const tau = Math.PI * 2

/** Each outcrop, including the growth on its surface, is one indexed mesh. */
class Batch {
  positions: number[] = []
  colors: number[] = []
  indices: number[] = []
  private tint = new THREE.Color()

  vertex(x: number, y: number, z: number, color: number, light = 1) {
    const c = this.tint.setHex(color)
    this.colors.push(c.r * light, c.g * light, c.b * light)
    return this.positions.push(x, y, z) / 3 - 1
  }

  /** Join two successive rings, or leave the seam open for a strip of cloth. */
  join(start: number, n: number, closed = true) {
    for (let i = 0; i < (closed
      ? n
      : n - 1); i++) {
      const a = start + i
      const b = start + (i + 1) % n
      this.indices.push(a, a + n, b, b, a + n, b + n)
    }
  }

  /** A lathe about an arbitrary axis, specified as [distance, radius, tint]. */
  turn(p: Point, q: Point, sides: number, profile: [number, number, number][]) {
    const axis = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    const u = new THREE.Vector3(axis.y, -axis.x, 0)
    if (!u.lengthSq())
      u.set(1, 0, 0)
    u.normalize()
    const v = new THREE.Vector3().crossVectors(u, axis).normalize()
    const start = this.positions.length / 3
    for (const [f, r, c] of profile) {
      for (let i = 0; i < sides; i++) {
        const a = Math.cos(i * tau / sides) * r
        const b = Math.sin(i * tau / sides) * r
        this.vertex(
          p[0] + axis.x * f + u.x * a + v.x * b,
          p[1] + axis.y * f + u.y * a + v.y * b,
          p[2] + axis.z * f + u.z * a + v.z * b,
          c,
        )
      }
    }
    for (let i = 1; i < profile.length; i++)
      this.join(start + (i - 1) * sides, sides)
  }

  rod(a: Point, b: Point, r: number, color: number) {
    this.turn(a, b, 6, [
      [0, r, color],
      [1, r, color],
    ])
  }

  mesh(material: THREE.Material) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geo.setIndex(this.indices)
    geo.computeVertexNormals()
    return new THREE.Mesh(geo, material)
  }
}

export function createReef(narrow: boolean, low: boolean, width: number) {
  const root = new THREE.Group()
  const stone = new THREE.MeshLambertMaterial({ vertexColors: true })
  const cloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
  const leaves = new Batch()
  const folds: { index: number, phase: number, flex: number, y: number }[] = []
  // Replaying the same dive should put each ledge and wreck in the same place.
  let seed = 794
  function rand(a: number, b: number) {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return a + (b - a) * (seed >>> 0) / 4294967296
  }

  function rock(g: Batch, x: number, y: number, z: number, w: number, h: number, d: number, drift = 0, sand = false) {
    const distant = z < -8
    const n = low
      ? 7
      : distant ? 10 : 15
    const roughness = sand ? 0.014 : 0.082
    const sides = Array.from({ length: n }, () => rand(0.82, 1.14))
    const layers = [
      [-1, 0.02, 0x091733],
      [-0.87, 0.66, 0x102244],
      [-0.62, 0.79, 0x162E52],
      [-0.32, 0.87, 0x1B3856],
      [-0.17, 1, 0x295069],
      [
        -0.07,
        0.95,
        sand ? 0x829972 : 0x2A7C82,
      ],
      [
        -0.012,
        0.76,
        sand ? 0xFFDB9B : 0x3C9784,
      ],
      [
        0,
        0,
        sand ? 0xFFDEA8 : 0x80C997,
      ],
    ] as const
    let k = g.positions.length / 3
    for (const [dy, radius, c] of layers) {
      for (let i = 0; i < n; i++) {
        const angle = i * tau / n
        const r = sides[i]! * radius * rand(0.88, 1.12)
        const ledge = drift * dy * dy * (0.88 + Math.sin(x * 2 + dy * 7) * 0.12)
        const ridge = distant
          ? Math.sin(angle * 2 + x) * 0.86 * r
          : 0
        g.vertex(
          x + Math.cos(angle) * r * w + ledge + Math.sin(dy * 17 + x) * r * w * 0.05,
          y + ridge + dy * h + roughness * rand(-1, 1) * r * Math.min(h, 6, -dy * 32 + 0.46),
          z + Math.sin(angle) * r * d - Math.abs(ledge) * 0.37,
          distant ? 0x175774 : c,
          rand(0.68, 1.07),
        )
      }
      if (dy !== -1)
        g.join(k - n, n)
      k += n
    }
  }

  /** Different erosion at the crown and base, with occlusion in the crevices. */
  function boulder(g: Batch, x: number, y: number, z: number, w: number, h: number, d: number) {
    const n = low
      ? 5
      : w < 0.3
        ? 6
        : 9
    const lean = rand(-0.36, 0.36)
    const light = rand(0.55, 1.12) * (z < -10
      ? 0.33
      : 1)
    const moss = rand(0, 1) > 0.45
    const crest = moss ? 0x86CFA6 : 0x5AAAB2
    const mid = moss ? 0x337D78 : 0x396282
    const colors = [0x0E213E, 0x1A4059, mid, crest, crest]
    for (let row = 0; row <= 4; row++) {
      const a = Math.PI * row / 4
      const v = -Math.cos(a)
      const k = g.positions.length / 3
      for (let i = 0; i < n; i++) {
        const theta = tau * i / n + x + v * 0.18
        const r = Math.sin(a) * rand(0.84, 1.14)
        g.vertex(
          x + w * (Math.cos(theta) * r + lean * v),
          y + h * (v + r * rand(-0.22, 0.22)),
          z + d * Math.sin(theta) * r,
          colors[row]!,
          light * rand(0.69, 1.2),
        )
      }
      if (row)
        g.join(k - n, n)
    }
  }

  // A broad sea fan, with short finger-like forks at each growing tip.
  function fan(g: Batch, x: number, y: number, z: number, size: number, pink: boolean) {
    const base = pink ? 0x9E305F : 0xC13624
    const middle = pink ? 0xF95686 : 0xFF6430
    const tip = pink ? 0xFFB9A4 : 0xFFE484
    const branch = (p: Point, angle: number, length: number, level: number) => {
      const r = length * 0.124
      const q: Point = [p[0] + length * Math.sin(angle), p[1] + length * Math.cos(angle), p[2] + length * rand(-0.4, 0.4)]
      if (level) {
        const c = level > 1
          ? base
          : middle
        g.turn(p, q, 5, [
          [-0.18, r * 1.3, c],
          [1.07, r * 0.74, middle],
          [1.14, 0, middle],
        ])
        for (let i = -1; i <= 1; i++) {
          const dir = angle * 0.57 + i * rand(0.49, 1.12) + rand(-0.23, 0.23)
          branch(q, dir, length * rand(0.53, 0.85), level - 1)
        }
      }
      else {
        g.turn(p, q, 5, [
          [-0.1, r * 1.15, middle],
          [0.8, r, middle],
          [0.99, r * 0.7, tip],
          [1.09, 0, tip],
        ])
      }
    }
    const forks = low && (z < -4 || size < 1.5)
      ? 1
      : 2
    for (let i = -1; i <= 1; i++)
      branch([x, y, z], i * 0.97 + rand(-0.2, 0.2), size * rand(0.37, 0.53), forks)
  }

  // Overlapping lobes of plate coral, with a pale growing rim.
  function plates(g: Batch, x: number, y: number, z: number, size: number) {
    const n = low ? 4 : 7
    for (let i = 0; i < n; i++) {
      const a = i * 2.4
      const u = Math.cos(a) * size
      const v = Math.sin(a) * size
      const r = size * (0.53 - i * 0.029)
      const h = (0.19 + i * 0.061) * size
      g.turn([x + u * 0.24, y - 0.38, z + v * 0.16 - 0.27], [x + u * 0.45, y + h, z + v * 0.45], low ? 7 : 10, [
        [0, r * 0.19, 0x571D66],
        [0.83, r * 0.69, 0x9A5087],
        [1, r, 0xFFB1AD],
        [1.03, r, 0xFFDAAD],
        [0.98, 0, 0xE95972],
      ])
    }
  }

  function sponges(g: Batch, x: number, y: number, z: number, size: number, violet = false) {
    const foot = violet ? 0x641A6C : 0xB72B16
    const wall = violet ? 0xBE50D5 : 0xFF8D1A
    const rim = violet ? 0xFF94D7 : 0xFFDE5F
    const lip = violet ? 0xD34CAA : 0xFFC55C
    for (let i = 0; i < (low ? 5 : 7); i++) {
      const dx = rand(-0.5, 0.5)
      const dz = rand(-0.3, 0.3)
      const r = size * rand(0.09, 0.19)
      g.turn(
        [x + dx * size * 0.55, y - 0.24 * size, z + dz * size],
        [x + dx * size, y + size * rand(0.48, 1.1), z + (dz + 0.28) * size],
        low ? 6 : 9,
        [
          [0, 0.91 * r, foot],
          [0.85, r, wall],
          [1, r, rim],
          [1, 0.7 * r, lip],
          [0.73, 0.55 * r, 0x7E3019],
          [0.6, 0, 0x4E1627],
        ],
      )
    }
  }

  // Each blade bends along a central rib. Its two sides twist with height.
  function kelp(x: number, y: number, z: number, size: number, jade: boolean) {
    const steps = low || size < 1.5
      ? 8
      : 14
    const count = low ? 6 : 11
    for (let i = 0; i < count; i++) {
      const spread = (2 * i / (count - 1) - 1)
      const phase = rand(0, tau)
      const length = size * rand(0.54, 1.24) * (1 - Math.abs(spread) * 0.35)
      const dz = rand(-0.22, 0.22)
      for (let j = 0; j <= steps; j++) {
        const f = j / steps
        const a = f * 8 + phase
        const width = length * (0.004 + Math.sin(f * Math.PI) * 0.056)
        const cx = x + size * (spread * (0.06 + f * 0.42) + 0.051 * Math.sin(a))
        const cy = y + length * f
        const cz = z + dz * length * f
        const tip = jade ? 0x52EDBC : 0xB7E955
        const base = jade ? 0x047E82 : 0x24865C
        const idx = leaves.positions.length / 3
        folds.push({
          index: idx * 3,
          phase: x + a * 0.48,
          flex: length * 0.075 * f ** 1.5,
          y: cy,
        })
        for (let k = -1; k <= 1; k++) {
          const arc = Math.sin(a) * 1.2
          const light = (0.25 + f * 0.82) * (k === 0
            ? 1.5
            : 1)
          leaves.vertex(cx + k * width * Math.cos(arc), cy, cz + width * (k
            ? k * Math.sin(arc)
            : 0.4), f > 0.74
            ? tip
            : base, light)
        }
        if (j)
          leaves.join(idx - 3, 3, false)
      }
    }
  }

  // Receding stacks behind the two lips of the canyon.
  const center = narrow ? 0.36 : 0.95
  const edge = THREE.MathUtils.clamp(width * 0.46, 4.72, 9)
  const coast = new Batch()
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 11; i++) {
      const x = sign * (i * 1.46 + 4.9)
      const top = rand(-6, -2.1) + Math.min(7, i * 0.57)
      const z = rand(-19, -12)
      rock(coast, x, top, z, rand(2.2, 4), top + rand(22, 29), 3.6, sign * 16)
      if (!low)
        rock(coast, x, top - 3, rand(-13, -10), rand(1.8, 3.4), top + rand(21, 25), 2.8, sign * 11)
      boulder(coast, x, top - 0.92, z, 2.4, rand(1.25, 2.4), 2.6)
    }
    rock(coast, sign * 12, -3.5, -6, 4.9, 24, 3.8, sign * 12)
    rock(coast, sign * 10.1, -6, -5, 3.6, 16, 2.9, sign * 6)
    for (let i = 0; i < 7; i++) {
      const x = sign * (i * 1.74 + 4.35)
      const y = Math.min(-2.7, -6.55 + i * 1.06) + rand(-0.64, 0.66)
      const z = rand(-9.5, -7.3)
      rock(coast, x, y, z, 2.1, rand(9, 15), 1.95, sign * 5)
      boulder(coast, x + 0.34, y - 0.16, z, 1.22, rand(0.7, 1.3), 1.4)
      if (i % 2 === 0)
        fan(coast, x, y + 0.13, z + 0.62, rand(1.5, 2.1), (i === 0) === (sign < 0))
      if (!low || i % 2 === 0)
        kelp(x + sign * 0.9, y - 0.38, z + 0.4, rand(2.4, 4.6), i % 3 !== 0)
    }
  }
  rock(coast, 0.5, -14.76, -6.7, 9, 6.1, 4.2, 9)
  for (let j = 0; j < 12; j++) {
    rock(coast, j - 5, -15.13 + rand(-0.52, 0.12), -4.9, 1.84, rand(3.1, 5.6), 1.7, 4)
    boulder(coast, j - 5, -14.83, -4.23, 1.24, rand(0.3, 0.87), 1.1)
    if (!(j % 3))
      kelp(j - 5, -14.93, -3.85, rand(1, 2), true)
  }
  plates(coast, -2.7, -14.66, -3.7, 1.16)
  fan(coast, -3.53, -14.48, -4.6, 1.94, true)
  kelp(-3.96, -14.72, -5.3, 3.58, true)
  root.add(coast.mesh(stone))

  function garden(x: number, y: number, z: number, scale: number, side: number, violet = false) {
    const g = new Batch()
    rock(g, x + side * scale, y, z - 0.55, 3.15 * scale, 7.7 * scale, 2.1 * scale, 5 * side)
    rock(g, x - side * scale, y - 0.94 * scale, z, 1.98 * scale, 5.4 * scale, 1.73 * scale, 4 * side)
    for (let i = 0; i < (low ? 13 : 29); i++) {
      const d = rand(-2.23, 2.25)
      const s = rand(0.22, 0.8) * scale
      const top = y + scale * (d > -1.22
        ? -0.29
        : -1.28)
      boulder(g, x + d * scale * side, top, z + rand(-0.28, 0.94) * scale, s * 1.42, s, s)
    }
    kelp(x + side * scale, y - 0.34 * scale, z - 0.6, 3.6 * scale, side > 0)
    kelp(x - side * 1.7 * scale, y - 1.15 * scale, z - 0.4, 2.29 * scale, side < 0)
    fan(g, x - side * scale * 0.44, y + 0.06 * scale, z + 0.18, scale * 1.98, side > 0)
    sponges(g, x - side * scale * 1.94, y - 0.97 * scale, z + 0.34, scale * 1.19, violet)
    plates(g, x + side * scale * 0.7, y + 0.08, z + 0.58, 0.92 * scale)
    kelp(x - side * scale * 0.96, y - 0.18 * scale, z + 0.49, 1.33 * scale, true)
    root.add(g.mesh(stone))
  }

  garden(center - edge, -3.6, -3.1, 1.15, -1)
  garden(center + edge - 0.46, -3.86, -2.8, 1.12, 1, true)
  garden(-5.93, -10.47, -5.33, 0.94, -1, true)
  garden(7.85, -10.26, -6.6, 1.02, 1)
  garden(-6.9, -15.9, -2.9, 1, -1)
  garden(5.7, -15.4, -2.1, 1.24, 1)

  // Close growth sweeps past the viewer much faster during a turn.
  for (const sign of [-1, 1]) {
    const x = center + THREE.MathUtils.clamp(width * 0.46, 3.4, 10) * sign
    const y = (narrow
      ? -6.28
      : -4.78) + (sign === 1
      ? 0.13
      : 0)
    const g = new Batch()
    rock(g, x + sign * 0.74, y, -1.23, 2.37, 4.3, 1.12, 5 * sign)
    for (let i = 0; i < (low ? 9 : 18); i++) {
      const r = rand(0.32, 0.61)
      boulder(g, x + rand(-1, 1.55) * sign, y - 0.27, -0.9, r * 1.43, r, r)
    }
    kelp(x - sign * 0.06, y - 0.24, -0.65, sign < 0
      ? 2.94
      : 2.46, sign < 0)
    fan(g, x - sign * 0.76, y, -0.8, 1.08, sign < 0)
    plates(g, x + sign * 0.42, y + 0.04, -0.87, 1.22)
    root.add(g.mesh(stone))
  }

  const ledge = new Batch()
  rock(ledge, -2.45, -15.15, -1.55, 2.32, 4.8, 1.47, -3.2, true)
  rock(ledge, -2.98, -15.77, -3.42, 3.85, 8.12, 2.6, -7)
  for (let i = 0; i < 22; i++) {
    const r = rand(0.05, 0.21)
    boulder(ledge, -2.45 + rand(-1.5, 1.5), -15.22, rand(-1.18, -0.81), 1.3 * r, r, r)
  }
  sponges(ledge, -1, -15.36, -1.3, 0.81)
  kelp(-3.94, -15.41, -1.5, 1.74, true)
  root.add(ledge.mesh(stone))
  const timber = makeWreck(rand)
  sponges(timber, -3.87, 1.17, 0.28, 0.47)
  fan(timber, 2.95, 0.76, 0.39, 0.93, false)
  plates(timber, -1.86, 0.6, 0.98, 0.52)
  const wreck = timber.mesh(cloth)
  wreck.position.set(0.94, -13.46, -5)
  wreck.rotation.set(0.04, -0.31, -0.19, 'ZYX')
  root.add(wreck)

  const blades = leaves.mesh(cloth)
  const position = blades.geometry.getAttribute('position') as THREE.BufferAttribute
  position.setUsage(THREE.DynamicDrawUsage)
  root.add(blades)

  return {
    root,
    update(time: number, depth: number) {
      // The far ridges stay in view well after the kelp leaves the top edge.
      root.visible = depth < (narrow ? 55 : 45)
      blades.visible = depth < (narrow ? 31 : 26)
      if (!blades.visible)
        return
      for (const { index, phase, flex, y } of folds) {
        if (Math.abs(depth + y) > 13)
          continue
        const shift = flex * Math.sin(time * 1.3 + phase)
        for (let i = index; i < index + 9; i += 3)
          position.array[i] = leaves.positions[i]! + shift
      }
      position.needsUpdate = true
    },
  }
}

/** Curved planking, broken bulwarks and a few ribbons of sail left on the spars. */
function makeWreck(rand: (a: number, b: number) => number) {
  const g = new Batch()
  const wood = 0x7C4939
  const trim = 0xDE9D55
  const dark = 0x371F29
  const rope = 0x604339

  // Stations from the transom to the stem. The keel is shorter than the deck.
  function hull(t: number, f: number, side = 1): Point {
    return [
      t * (3.29 + 1.08 * f),
      -1.52 + 2.11 * f + (0.48 + 0.46 * f) * t ** 4,
      1.34 * (1 - 0.14 * t - 0.85 * t ** 4) * Math.sqrt(f) * side,
    ]
  }

  for (const side of [-1, 1]) {
    for (let row = 0; row < 9; row++) {
      const band = row === 3 || row === 7
      const c = band
        ? trim
        : row % 2
          ? 0x8C5340
          : wood
      for (let j = 0; j < 22; j++) {
        const t = (j - 11) / 11
        if (side > 0 && ((row >= 7 && j === 13) || (row === 8 && j === 14)))
          continue
        const k = g.positions.length / 3
        const value = rand(0.76, 1.15)
        for (const r of [row, row + 1]) {
          for (const p of [t, t + 1 / 11]) {
            const [x, y, z] = hull(p, r / 9, side)
            g.vertex(x, y, z, c, (r === row
              ? 0.51
              : 1) * value)
          }
        }
        g.join(k, 2, false)
      }
    }
    for (let j = 0; j < 22; j++) {
      const t = (j - 11) / 11
      const a = hull(t, 1, side)
      const b = hull(t + 1 / 11, 1, side)
      if (j === 13 || j === 14)
        continue
      g.rod(a, b, 0.069, trim)
      const tip: Point = [a[0], a[1] + 0.39, a[2]]
      g.rod(a, tip, 0.041, wood)
      if (j < 6 || j > 16 || j === 10)
        g.rod(tip, [b[0], b[1] + 0.39, b[2]], 0.051, wood)
    }
  }

  const deck = g.positions.length / 3
  for (let j = 0; j <= 22; j++) {
    const t = (j - 11) / 11
    for (const side of [-1, 1])
      g.vertex(...hull(t, 1, side), dark)
    if (j)
      g.join(deck + (j - 1) * 2, 2, false)
  }

  // Hollow brass-rimmed portholes and a transom.
  for (let j = -4; j <= 4; j++) {
    const [x, y, z] = hull(j * 0.173, 0.607)
    g.turn([x, y, z - 0.16], [x, y, z + 0.16], 12, [
      [0, 0.164, dark],
      [0.87, 0.169, trim],
      [1, 0.133, trim],
      [0.93, 0.115, dark],
      [0.87, 0, 0x0F1733],
    ])
  }
  for (let i = 0; i < 9; i++)
    g.rod(hull(-1, i / 9, 1), hull(-1, i / 9, -1), 0.16, wood)

  function line(a: Point, b: Point, sag: number) {
    let p = a
    for (let i = 1; i <= 8; i++) {
      const t = i / 8
      const q: Point = [
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]) - sag * t * (1 - t) * 4,
        a[2] + t * (b[2] - a[2]),
      ]
      g.rod(p, q, 0.016, rope)
      p = q
    }
  }

  const mast: Point = [-1.32, 5.36, 0]
  const bow: Point = [5.74, 2.12, 0]
  g.turn([-1.32, 0.15, 0], mast, 9, [
    [0, 0.17, dark],
    [0.95, 0.09, wood],
    [1, 0.075, trim],
  ])
  g.turn([-1.32, 4.29, 0], [-1.32, 4.68, 0], 12, [
    [0, 0.17, dark],
    [0.51, 0.42, wood],
    [0.94, 0.42, wood],
    [1, 0.46, trim],
  ])
  g.rod([1.1, 0.31, 0], [2.61, 3.34, 0], 0.10, wood)
  g.rod([3.49, 1.1, 0], bow, 0.092, wood)
  line(mast, bow, 0.77)
  line(mast, [-4.24, 1.65, 0], 0.21)
  line([2.54, 3.21, 0], [3.81, 1.3, 0], 0.26)
  for (const t of [-0.64, -0.52, -0.4, -0.15])
    line([-1.32, 4.29, 0], hull(t, 1), 0.12)

  // Frayed sail panels follow a shallow billow with a torn bottom hem.
  g.rod([-3.21, 4.11, 0.36], [0.72, 3.93, -0.11], 0.073, wood)
  for (let i = 0; i < 23; i++) {
    if (i === 6 || i === 16)
      continue
    const length = (i < 6 || i > 16
      ? 1.28
      : 0.56) * rand(0.45, 1.51)
    for (let row = 0; row < 6; row++) {
      const f = row / 5
      const k = g.positions.length / 3
      for (const j of [i, i + 1]) {
        const t = j / 23
        const x = -3.05 + 3.55 * t + f * 0.19
        const y = 4.09 - 0.15 * t - f * length
        const z = 0.34 - 0.4 * t + Math.sin(f * 2.4) * 0.4 + Math.cos(j * 1.88) * 0.04
        g.vertex(x, y, z, row === 5
          ? 0x727D68
          : 0xF3D393, 0.89 - 0.19 * Math.sin(j * 1.88))
      }
      if (row)
        g.join(k - 2, 2, false)
    }
  }
  return g
}
