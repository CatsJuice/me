import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// One architectural bay, in metres. The local +Z axis points into the arcade.
const BAY = 2.88
const HEIGHT = 3.86
const BACK = -2.3
const HALF = 1.5 * BAY
const DEPTH = 5 * BAY

/** Indirect light on the plaster, including the penumbra under the trim. */
function plaster(dark: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 384
  c.height = 512
  const g = c.getContext('2d')!
  g.scale(c.width / BAY, c.height / HEIGHT)
  const wash = g.createLinearGradient(0, 0, 0, HEIGHT)
  wash.addColorStop(0, dark ? '#1a152d' : '#765c88')
  wash.addColorStop(0.13, dark ? '#473069' : '#ac93b6')
  wash.addColorStop(0.24, dark ? '#36285b' : '#c0aac5')
  wash.addColorStop(0.55, dark ? '#191b39' : '#d2bcc9')
  wash.addColorStop(0.77, dark ? '#252046' : '#a691ac')
  wash.addColorStop(0.81, dark ? '#11132a' : '#897798')
  wash.addColorStop(1, dark ? '#141225' : '#675c71')
  g.fillStyle = wash
  g.fillRect(0, 0, BAY, HEIGHT)

  const shade = g.createLinearGradient(0, 0, BAY, 0)
  for (const [stop, amount] of [
    [0, 0.62],
    [0.06, 0.23],
    [0.14, 0.04],
    [0.5, 0],
    [0.86, 0.04],
    [0.94, 0.23],
    [1, 0.62],
  ] as const)
    shade.addColorStop(stop, `rgba(32,17,58,${amount})`)
  g.fillStyle = shade
  g.fillRect(0, 0, BAY, HEIGHT)
  g.globalCompositeOperation = 'screen'
  const glow = g.createRadialGradient(1.44, 1.06, 0.04, 1.44, 1.06, 1.3)
  glow.addColorStop(0, dark ? '#74415e' : '#ffe1b7')
  glow.addColorStop(1, '#000')
  g.fillStyle = glow
  g.fillRect(0, 0, BAY, HEIGHT)
  g.beginPath()
  g.roundRect(0.24, HEIGHT - 3.08, BAY - 0.48, 2.73, 0.45)
  for (const [width, strength] of [
    [0.12, 0.24],
    [0.32, 0.3],
  ] as const) {
    g.filter = `blur(${width * 77}px)`
    g.lineWidth = width
    g.strokeStyle = `rgba(247,102,184,${strength})`
    g.stroke()
  }
  return c
}

/** A U-shaped solid moulding, with tangent quarter circles at the shoulders. */
function arch(half: number, top: number, width: number, depth: number): THREE.BufferGeometry {
  const path = new THREE.Shape()
  const r = 0.45 + half - 1.2
  const x = half - r
  const y = top - r
  path.moveTo(-half, 0.8)
  path.lineTo(-half, y)
  path.absarc(-x, y, r, Math.PI, Math.PI / 2, true)
  path.lineTo(x, top)
  path.absarc(x, y, r, Math.PI / 2, 0, true)
  path.lineTo(half, 0.8)
  path.lineTo(half - width, 0.8)
  path.lineTo(half - width, y)
  path.absarc(x, y, r - width, 0, Math.PI / 2, false)
  path.lineTo(-x, top - width)
  path.absarc(-x, y, r - width, Math.PI / 2, Math.PI, false)
  path.lineTo(-half + width, 0.8)
  path.closePath()
  return new THREE.ExtrudeGeometry(path, { depth, curveSegments: 6, bevelEnabled: false })
}

/** Pack each repeated module once. Fixtures and illuminated lenses have separate materials. */
class Parts {
  private readonly parts: THREE.BufferGeometry[] = []

  add(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number): void {
    const g = geo.index
      ? geo.toNonIndexed()
      : geo
    if (g !== geo)
      geo.dispose()
    g.translate(x, y, z)
    const rgb = new THREE.Color(color)
    const data = new Float32Array(g.getAttribute('position').count * 3)
    for (let i = 0; i < data.length; i += 3)
      rgb.toArray(data, i)
    g.setAttribute('color', new THREE.BufferAttribute(data, 3))
    this.parts.push(g)
  }

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number): void {
    this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z)
  }

  finish(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts)!
    for (const part of this.parts)
      part.dispose()
    this.parts.length = 0
    return merged
  }
}

export function makeRoom(dark: boolean) {
  const group = new THREE.Group()
  const finish = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.09 })
  const light = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
  const map = new THREE.CanvasTexture(plaster(dark))
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const wall = new THREE.MeshBasicMaterial({ map, toneMapped: false })
  const panel = new THREE.PlaneGeometry(BAY, HEIGHT).translate(0, HEIGHT / 2, 0)
  const trim = new Parts()
  const neon = new Parts()
  // Recessed alcoves: satin enamel, a dark reveal inside the rim, then the tube itself.
  trim.add(arch(1.3, 3.18, 0.104, 0.105), 0xC6ADC7, 0, 0, 0)
  trim.add(arch(1.205, 3.085, 0.038, 0.055), 0x674F73, 0, 0, 0)
  neon.add(arch(1.201, 3.081, 0.017, 0.014), 0xFF96C8, 0, 0, 0.056)
  // Low fluted panelling with an aluminium chair rail and a recessed floor light.
  trim.box(0x564F6F, 0, 0.44, 0.04, BAY, 0.74, 0.08)
  for (let i = 0; i < 24; i++)
    trim.box(0x8B81A1, -BAY / 2 + (i + 0.5) * BAY / 24, 0.47, 0.091, 0.103, 0.6, 0.024)
  trim.box(0xBCAAC6, 0, 0.8, 0.074, BAY, 0.075, 0.15)
  trim.box(0x3A2F4B, 0, 0.075, 0.064, BAY, 0.15, 0.13)
  neon.box(0x73DCE5, 0, 0.155, 0.116, BAY, 0.012, 0.014)
  // Pilasters are split at bay boundaries so corners also have a finished edge.
  for (const side of [-1, 1]) {
    trim.box(0xAD99B8, side * (BAY / 2 - 0.044), 1.68, 0.08, 0.088, 3.36, 0.16)
    trim.box(0x74627E, side * (BAY / 2 - 0.014), 1.76, 0.166, 0.028, 3.04, 0.014)
  }
  // The light trough projects over the wall. The diffusers are visible from below.
  trim.box(0x705674, 0, 3.35, 0.09, BAY, 0.15, 0.2)
  trim.box(0xB59FB9, 0, 3.64, 0.151, BAY, 0.43, 0.31)
  trim.box(0x574D6F, 0, 3.51, 0.31, BAY, 0.031, 0.02)
  neon.box(0x9ADFFE, 0, 3.434, 0.31, BAY, 0.023, 0.03)
  neon.box(0xFFE4B7, 0, 3.271, 0.145, 0.87, 0.013, 0.081)
  const casing = trim.finish()
  const strips = neon.finish()

  const matrix = new THREE.Matrix4()
  function repeat(parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, cols: number, rows = 1): void {
    const mesh = new THREE.InstancedMesh(geometry, material, cols * rows)
    for (let i = 0; i < cols * rows; i++) {
      const x = (i % cols - (cols - 1) * 0.5) * BAY
      const z = (Math.floor(i / cols) - (rows - 1) * 0.5) * BAY
      mesh.setMatrixAt(i, matrix.makeTranslation(x, 0, z))
    }
    parent.add(mesh)
  }

  function section(x: number, z: number, yaw: number, bays: number): THREE.Group {
    const section = new THREE.Group()
    section.position.set(x, 0, z)
    section.rotation.y = yaw
    repeat(section, panel, wall, bays)
    repeat(section, casing, finish, bays)
    repeat(section, strips, light, bays)
    group.add(section)
    return section
  }

  // The back extends past the returns. Even very wide lenses at the cutaway have a backdrop.
  section(0, BACK, 0, 5)
  const left = section(-HALF, BACK + DEPTH / 2, Math.PI / 2, 5)
  const right = section(HALF, BACK + DEPTH / 2, -Math.PI / 2, 5)
  const far = section(0, BACK + DEPTH, Math.PI, 5)
  const ceiling = new THREE.Group()
  ceiling.position.set(0, HEIGHT, BACK + DEPTH / 2)
  group.add(ceiling)
  trim.box(0xAC99B8, 0, 0.04, 0, BAY, 0.08, BAY)
  trim.box(0x695C76, 0, -0.04, 0, BAY, 0.08, 0.06)
  trim.box(0x695C76, 0, -0.04, 0, 0.06, 0.08, BAY)
  trim.box(0x695C76, 0, -0.045, 0, 1.76, 0.09, 0.34)
  neon.box(0xFFECD5, 0, -0.1, 0, 1.67, 0.024, 0.26)
  repeat(ceiling, trim.finish(), finish, 5, 5)
  repeat(ceiling, neon.finish(), light, 5, 5)

  function paint(): void {
    light.color.setScalar(dark ? 1.4 : 1.15)
    finish.emissive.setHex(dark ? 0x120D26 : 0x362340)
  }
  paint()
  return {
    group,
    textures: [map],
    setDark(next: boolean) {
      if (next === dark)
        return
      dark = next
      map.image = plaster(dark)
      map.needsUpdate = true
      paint()
    },
    view(eye: THREE.Vector3) {
      // Cut away the wall behind the lens when orbiting outside the room.
      left.visible = eye.x > -HALF + 0.33
      right.visible = eye.x < HALF - 0.33
      far.visible = eye.z < BACK + DEPTH - 0.33
      group.scale.y = Math.max(1, (eye.y + 0.42) / HEIGHT)
    },
  }
}
