import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** Soft contact shadows where the cabinets meet the carpet. */
export function contactShadow(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 96
  const ctx = c.getContext('2d')!
  ctx.filter = 'blur(6px)'
  ctx.fillStyle = '#25152b'
  ctx.fillRect(16, 18, 96, 60)
  return c
}

type Point = [number, number, number]
const HALF_PI = Math.PI / 2
const FRONT = 0.43
const MILK = 0xFFF3D6
const STEEL = 0xAFBAC5
const INK = 0x221F36

/** The same cutout passes through the front skin and the metal surround into the prize bin. */
function fascia(w: number, h: number, depth: number, x: number, y: number, door: number): THREE.BufferGeometry {
  const rounded = (path: THREE.Path, cx: number, cy: number, width: number, height: number, radius: number): void => {
    const a = width / 2 - radius
    const b = height / 2 - radius
    path.absarc(cx + a, cy + b, radius, 0, HALF_PI)
    path.absarc(cx - a, cy + b, radius, HALF_PI, Math.PI)
    path.absarc(cx - a, cy - b, radius, Math.PI, 3 * HALF_PI)
    path.absarc(cx + a, cy - b, radius, 3 * HALF_PI, 2 * Math.PI)
    path.closePath()
  }
  const shape = new THREE.Shape()
  const hole = new THREE.Path()
  rounded(shape, x, y, w, h, 0.036)
  rounded(hole, door, 0.36, 0.309, 0.231, 0.023)
  shape.holes.push(hole)
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 4,
  })
}

/**
 * Display machines flanking the playable cabinet. All dimensions in metres, floor at y=0, front towards +z.
 * The shell, hardware, tubes, glass and moving carriage each take one draw. Every toy uses one shared
 * ellipsoid, instanced across the pile, including its ears, muzzle, eyes and little feet.
 */
export function makeNeighbour(left: boolean, dark: boolean) {
  const group = new THREE.Group()
  group.name = left ? 'POP' : 'LUCKY'
  const body = left ? 0x249CBB : 0x9264BC
  const pastel = left ? 0x8EE4E1 : 0xE4A3D4
  const deep = left ? 0x1A486B : 0x553675
  const neon = left ? 0x75FEF7 : 0xFFB854
  const accent = left ? 0xFF816E : 0xFFC66E
  const door = left
    ? -0.213
    : 0.213
  const shell = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.37, metalness: 0.12 })
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.23, metalness: 0.64 })
  const luminous = new THREE.MeshBasicMaterial({ vertexColors: true })
  const carriage = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.27, metalness: 0.42 })
  // Reflected overhead strips travel across each pane as the eye moves around the cabinet.
  const panes = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      opacity: { value: 0 },
    },
    vertexShader: `
      varying vec3 eye, facing;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        eye = world.xyz - cameraPosition;
        facing = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float opacity;
      varying vec3 eye, facing;
      void main() {
        vec3 ray = normalize(eye);
        vec3 n = normalize(facing);
        vec3 reflected = reflect(ray, n);
        float edge = pow(1. - clamp(-dot(n, ray), 0., 1.), 4.);
        float stripe = dot(reflected, vec3(.85, .53, .22));
        float shine = .14 * exp(-pow(abs(stripe - .28) * 26., 2.))
                    + .075 * exp(-pow(abs(stripe - .38) * 55., 2.));
        vec3 tint = mix(vec3(.48,.86,1.), vec3(1.,.93,.87), smoothstep(0.,.15,shine));
        gl_FragColor = vec4(tint, opacity * (.042 + shine + .23 * edge));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const fabric = new THREE.MeshStandardMaterial({ roughness: 0.94 })
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const tint = new THREE.Color()
  const frame = new THREE.Matrix4()
  const transform = new THREE.Matrix4()
  function part(material: THREE.Material, color: number, geo: THREE.BufferGeometry, pos: Point, rot?: Point): void {
    if (rot)
      transform.makeRotationFromEuler(new THREE.Euler(...rot))
    else
      transform.identity()
    geo.applyMatrix4(transform.setPosition(...pos).premultiply(frame))
    // Uniform attributes for merging. No UVs needed here; keep curved parts indexed.
    geo.deleteAttribute('uv')
    const count = geo.getAttribute('position').count
    if (!geo.index)
      geo.setIndex(new THREE.BufferAttribute(Uint16Array.from({ length: count }, (_, i) => i), 1))
    const colors = new THREE.Uint8BufferAttribute(count * 3, 3, true)
    tint.setHex(color)
    for (let i = 0; i < count; i++)
      colors.setXYZ(i, tint.r, tint.g, tint.b)
    geo.setAttribute('color', colors)
    const batch = batches.get(material) ?? []
    batch.push(geo)
    batches.set(material, batch)
  }
  function box(mat: THREE.Material, color: number, pos: Point, size: Point, r = 0, rot?: Point): void {
    part(mat, color, r
      ? new RoundedBoxGeometry(...size, 1, r)
      : new THREE.BoxGeometry(...size), pos, rot)
  }
  function pin(mat: THREE.Material, color: number, pos: Point, r: number, length: number, rot?: Point): void {
    part(mat, color, new THREE.CylinderGeometry(r, r, length, 12), pos, rot)
  }
  function bead(mat: THREE.Material, color: number, pos: Point, a: number, b = a, c = a): void {
    part(mat, color, new THREE.SphereGeometry(1, 10, 7).scale(a, b, c), pos)
  }

  // Kick plate, full box carcass, recessed prize hatch and a sprung return flap.
  box(shell, INK, [0, 0.046, 0], [0.965, 0.092, 0.809], 0.016)
  box(shell, body, [0, 0.437, -0.05], [1.02, 0.709, 0.76], 0.023)
  part(shell, body, fascia(1.01, 0.695, 0.101, 0, 0.437, door), [0, 0, 0.325])
  part(metal, MILK, fascia(0.37, 0.292, 0.014, door, 0.36, door), [0, 0, FRONT])
  box(shell, INK, [door, 0.36, 0.331], [0.317, 0.24, 0.008])
  box(metal, deep, [door, 0.397, 0.384], [0.295, 0.142, 0.008], 0, [-0.35, 0, 0])
  pin(metal, STEEL, [door, 0.465, 0.36], 0.009, 0.297, [0, 0, HALF_PI])
  box(shell, deep, [door, 0.245, 0.393], [0.295, 0.014, 0.122])
  box(luminous, neon, [door, 0.491, 0.45], [0.237, 0.006, 0.005])
  box(metal, STEEL, [0, 0.124, 0.43], [0.951, 0.024, 0.009])
  box(shell, INK, [-door, 0.409, 0.446], [0.224, 0.308, 0.039], 0.01)
  for (const s of [-1, 1]) {
    const x = -door + s * 0.05
    box(metal, STEEL, [x, 0.459, 0.47], [0.067, 0.092, 0.017], 0.006)
    box(shell, INK, [x, 0.462, 0.48], [0.014, 0.053, 0.008])
    box(luminous, 0xFF573A, [x, 0.462, 0.485], [0.005, 0.039, 0.003])
    pin(metal, STEEL, [-door + s * 0.091, 0.278, 0.465], 0.007, 0.004, [HALF_PI, 0, 0])
  }
  box(metal, STEEL, [-door, 0.344, 0.473], [0.128, 0.066, 0.042], 0.007)
  box(shell, INK, [-door, 0.347, 0.495], [0.105, 0.042, 0.004])
  // Side panels have raised paw insignia, louvres and the edge of a service door at the back.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++)
      box(metal, deep, [s * 0.51, 0.18 + i * 0.022, -0.226], [0.008, 0.01, 0.235])
    pin(metal, deep, [s * 0.512, 0.459, 0.04], 0.196, 0.018, [0, 0, HALF_PI])
    pin(shell, pastel, [s * 0.522, 0.459, 0.04], 0.175, 0.012, [0, 0, HALF_PI])
    bead(shell, deep, [s * 0.529, 0.419, 0.04], 0.012, 0.055, 0.078)
    for (let i = -1; i <= 1; i++)
      bead(shell, deep, [s * 0.529, 0.548 - Math.abs(i) * 0.028, 0.04 + i * 0.072], 0.012, 0.035, 0.028)
  }
  box(metal, deep, [0, 0.421, -0.431], [0.796, 0.515, 0.009])
  box(shell, body, [0, 0.421, -0.437], [0.784, 0.501, 0.006])
  for (let i = 0; i < 6; i++)
    box(metal, INK, [0, 0.215 + i * 0.023, -0.442], [0.58, 0.01, 0.008])

  // The fascia projects from the cabinet on a sloping shelf. Controls stand proud of it.
  frame.makeRotationX(0.24).setPosition(0, 0.746, 0.519)
  box(shell, body, [0, 0, 0], [1.014, 0.056, 0.202], 0.015)
  box(shell, INK, [0, 0.028, 0], [0.959, 0.009, 0.167], 0.004)
  box(luminous, neon, [0, 0.002, 0.101], [0.948, 0.005, 0.003])
  pin(metal, STEEL, [0.069, 0.041, 0], 0.036, 0.015)
  pin(metal, STEEL, [0.069, 0.079, 0], 0.008, 0.085)
  bead(shell, accent, [0.069, 0.129, 0], 0.03)
  pin(luminous, MILK, [0.295, 0.036, 0], 0.04, 0.009)
  pin(shell, accent, [0.295, 0.048, 0], 0.034, 0.018)
  for (const x of [-0.261, -0.206]) {
    for (const s of [-1, 1]) {
      box(luminous, 0xFF7755, [x, 0.034, s * 0.031], [0.038, 0.004, 0.007])
      box(luminous, 0xFF7755, [x + s * 0.018, 0.034, 0], [0.007, 0.004, 0.054])
    }
  }
  frame.identity()

  // The playfield sits between three sheets of tinted safety glass and a solid lit back.
  box(shell, MILK, [0, 0.795, 0], [1.017, 0.029, 0.857], 0.009)
  box(shell, deep, [0, 0.813, 0], [0.94, 0.012, 0.778])
  box(shell, deep, [0, 1.29, -0.408], [0.955, 0.979, 0.043])
  box(panes, pastel, [0, 1.285, 0.408], [0.956, 0.969, 0.005])
  for (const s of [-1, 1]) {
    box(panes, pastel, [s * 0.488, 1.285, 0], [0.005, 0.969, 0.78])
    for (const z of [-0.405, 0.405]) {
      box(shell, body, [s * 0.485, 1.285, z], [0.05, 0.98, 0.05], 0.008)
      box(metal, STEEL, [s * 0.511, 1.285, z], [0.004, 0.948, 0.016])
    }
    box(luminous, neon, [s * 0.47, 1.285, 0.43], [0.008, 0.931, 0.005])
    box(luminous, neon, [s * 0.453, 1.285, -0.382], [0.008, 0.94, 0.006])
    box(shell, pastel, [0, 1.265 + s * 0.245, -0.385], [0.921, 0.011, 0.004])
  }

  // Cross-slide, motor carriage, suspension and three articulated grab fingers.
  for (const s of [-1, 1])
    pin(metal, STEEL, [s * 0.393, 1.729, 0], 0.014, 0.771, [HALF_PI, 0, 0])
  const rail = left
    ? 0.09
    : -0.041
  const clawX = left
    ? 0.116
    : -0.145
  box(metal, STEEL, [0, 1.708, rail], [0.818, 0.037, 0.061], 0.006)
  box(carriage, pastel, [clawX, 1.693, rail], [0.147, 0.071, 0.11], 0.014)
  pin(carriage, INK, [clawX, 1.586, rail], 0.006, 0.149)
  for (let i = 0; i < 7; i++)
    pin(carriage, STEEL, [clawX, 1.527 + i * 0.017, rail], 0.014, 0.006)
  pin(carriage, body, [clawX, 1.489, rail], 0.043, 0.056)
  pin(carriage, MILK, [clawX, 1.465, rail], 0.045, 0.01)
  for (let i = 0; i < 3; i++) {
    frame.makeRotationY(i * Math.PI * 2 / 3 + (left ? 0.6 : 0.3)).setPosition(clawX, 1.457, rail)
    box(carriage, STEEL, [0, -0.036, 0.062], [0.017, 0.11, 0.014], 0, [-0.784, 0, 0])
    pin(carriage, INK, [0, -0.074, 0.101], 0.012, 0.021, [0, 0, HALF_PI])
    box(carriage, STEEL, [0, -0.118, 0.098], [0.015, 0.089, 0.012], 0, [0.075, 0, 0])
    box(carriage, INK, [0, -0.164, 0.082], [0.021, 0.012, 0.038], 0.004)
  }
  frame.identity()

  // The marquee letters are bent tubes, including their curved sections and round end caps.
  box(shell, body, [0, 1.945, 0], [1.02, 0.35, 0.86], 0.044)
  box(shell, MILK, [0, 1.78, 0], [1.017, 0.027, 0.855], 0.008)
  box(luminous, MILK, [0, 1.762, 0.302], [0.871, 0.014, 0.063])
  box(shell, pastel, [0, 1.948, 0.441], [0.854, 0.233, 0.046], 0.022)
  box(shell, deep, [0, 1.948, 0.454], [0.826, 0.209, 0.047], 0.022)
  const tube = 0.011
  function stroke(x: number, y: number, u: number, v: number): void {
    const dz = Math.hypot(u - x, v - y)
    pin(luminous, neon, [(x + u) / 2, (y + v) / 2, 0], tube, dz, [
      0,
      0,
      Math.atan2(x - u, v - y),
    ])
    bead(luminous, neon, [x, y, 0], tube)
    bead(luminous, neon, [u, v, 0], tube)
  }
  function arc(x: number, y: number, radius: number, start = 0, span = Math.PI * 2): void {
    part(luminous, neon, new THREE.TorusGeometry(radius, tube, 6, 20, span), [x, y, 0], [0, 0, start])
  }
  frame.makeTranslation(0, 1.948, 0.49)
  if (left) {
    arc(0, 0, 0.058)
    for (const x of [-0.202, 0.105]) {
      stroke(x, -0.058, x, 0.058)
      stroke(x, 0.058, x + 0.059, 0.058)
      stroke(x, -0.008, x + 0.059, -0.008)
      arc(x + 0.059, 0.025, 0.033, -HALF_PI, Math.PI)
    }
  }
  else {
    stroke(-0.317, 0.057, -0.317, -0.057)
    stroke(-0.317, -0.057, -0.244, -0.057)
    for (const x of [-0.194, -0.106])
      stroke(x, 0.057, x, -0.013)
    arc(-0.15, -0.013, 0.044, Math.PI, Math.PI)
    arc(0.002, 0, 0.057, 0.215 * Math.PI, 1.57 * Math.PI)
    stroke(0.101, -0.057, 0.101, 0.057)
    stroke(0.101, -0.008, 0.182, 0.057)
    stroke(0.125, 0.012, 0.182, -0.057)
    stroke(0.272, -0.003, 0.272, -0.057)
    for (const x of [0.222, 0.322])
      stroke(x, 0.057, 0.272, -0.003)
  }
  frame.identity()
  for (const s of [-1, 1]) {
    // The ears on the roof match the animals in the window.
    const ear = left ? 0.093 : 0.151
    const width = left ? 0.096 : 0.061
    bead(shell, body, [s * 0.301, 2.132, 0.217], width, ear, 0.059)
    bead(shell, pastel, [s * 0.301, 2.139, 0.244], width * 0.68, ear * 0.78, 0.042)
    for (let i = -7; i <= 7; i++) {
      bead(luminous, i % 2
        ? MILK
        : neon, [i * 0.064, 1.948 + s * 0.143, 0.433], 0.009)
    }
    for (let i = 0; i < 5; i++)
      box(metal, deep, [s * 0.51, 1.885 + i * 0.023, 0], [0.008, 0.012, 0.44])
    box(luminous, neon, [s * 0.51, 2.025, 0], [0.006, 0.009, 0.653])
  }

  const slide = new THREE.Group()
  group.add(slide)
  for (const [mat, geos] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, mat)
    for (const g of geos)
      g.dispose()
    mesh.castShadow = mat === shell
    mesh.receiveShadow = mat === shell || mat === metal
    const parent = mat === carriage
      ? slide
      : group
    parent.add(mesh)
  }
  group.add(plushPile(left, fabric))

  function setDark(night: boolean): void {
    // Local cabinet lamps keep the pile readable after the big arcade lights are turned off.
    fabric.emissive.setRGB(0.042, 0.035, 0.05).multiplyScalar(night ? 1.1 : 0.45)
    shell.emissive.setRGB(0.022, 0.018, 0.036).multiplyScalar(night ? 1 : 0)
    dark = night
  }
  setDark(dark)
  function update(t: number, reveal: number): void {
    panes.uniforms.opacity!.value = reveal * (dark ? 0.62 : 1)
    // Two short traversals with a long rest at each stop, out of phase across the aisle.
    const phase = (t + (left ? 0 : 5)) % 16
    const offset = THREE.MathUtils.smoothstep(phase, 3, 5.4) - THREE.MathUtils.smoothstep(phase, 11, 13.4)
    slide.position.x = -2.4 * clawX * offset
    luminous.color.setScalar((dark ? 2.4 : 1.65) * (1 + Math.sin(phase * Math.PI / 2) * 0.075))
  }
  return { group, setDark, update }
}

/** Nested rows of bears and rabbits. The end animals look out of the side panes. */
function plushPile(bears: boolean, material: THREE.Material): THREE.InstancedMesh {
  const suede = bears
    ? [
        0xEFB26C,
        0x86C9DC,
        0xF6C2BA,
        0x9BCAB5,
        0xFDF1C4,
      ]
    : [
        0xFCE2C0,
        0xEE8FAB,
        0xD6BEFF,
        0xA4D9ED,
        0xFFF1E2,
      ]
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 6), material, 18 * 14)
  const pose = new THREE.Matrix4()
  const part = new THREE.Matrix4()
  const size = new THREE.Vector3()
  const tint = new THREE.Color()
  let index = 0
  function soft(color: number, x: number, y: number, z: number, w: number, h: number, d: number, angle = 0): void {
    part.makeRotationZ(angle).scale(size.set(w, h, d)).setPosition(x, y, z)
    mesh.setMatrixAt(index, part.premultiply(pose))
    mesh.setColorAt(index, tint.setHex(color))
    index++
  }
  let id = 0
  for (let row = 0; row < 5; row++) {
    const upper = row >= 3
    const count = upper ? 3 : 4
    for (let i = 0; i < count; i++, id++) {
      // Upper toys nest in the valleys between rows, one column offset to either side.
      const offset = Number(row === (bears ? 3 : 4))
      const x = (i + offset - 1.5) * 0.223 + 0.008 * Math.sin(id * 6.5)
      const y = (upper ? 1.074 : 0.922) + 0.008 * Math.sin(id * 13)
      const z = (upper ? 0.115 : 0) + ((row % 3) - 1) * 0.23 + 0.013 * Math.cos(id * 7)
      const yaw = (Math.abs(x) > 0.25 && row !== 2
        ? Math.sign(x) * 1.1
        : 0) + Math.sin(id * 4.6) * 0.33
      const tip = Math.sin(id * 11 + (bears ? 0 : 1)) * 0.32
      pose.makeRotationFromEuler(new THREE.Euler(-0.1 + 0.19 * Math.cos(id * 9), yaw, tip, 'YXZ')).setPosition(x, y, z)
      const fur = suede[(id * 3 + row * 2) % suede.length]!
      soft(fur, 0, 0, 0, 0.103, 0.094, 0.092)
      for (const s of [-1, 1]) {
        const earX = bears ? 0.068 : 0.05
        const earY = bears ? 0.067 : 0.102
        const earH = bears ? 0.035 : 0.065
        soft(fur, s * earX, earY, 0, 0.034, earH, 0.027, -s * 0.31)
        soft(0xFFACAC, s * earX, earY, 0.012, 0.023, earH * 0.73, 0.019, -s * 0.31)
        soft(INK, s * 0.035, 0.011, 0.085, 0.008, 0.01, 0.006)
        soft(0xFF8795, s * 0.054, -0.009, 0.076, 0.014, 0.007, 0.006)
        soft(fur, s * 0.047, -0.079, 0.039, 0.03, 0.024, 0.032)
      }
      soft(MILK, 0, -0.014, 0.089, 0.031, 0.022, 0.012)
      soft(0x733C49, 0, -0.01, 0.101, 0.01, 0.007, 0.005)
      soft(MILK, 0, -0.032, -0.087, 0.028, 0.028, 0.026)
    }
  }
  mesh.count = index
  return mesh
}
