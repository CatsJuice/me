import type { Stage } from './stage'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { t } from '../core/i18n'

/**
 * A brass case contains a real project from the current page. Read its same-origin
 * poster, even when the original is still below the lazy loading threshold.
 */
function screenTexture(tile: Element, name: string, stage: Stage) {
  const poster = tile.querySelector<HTMLImageElement>('.poster img')!
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 408
  const ctx = canvas.getContext('2d')!
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  ctx.fillStyle = '#10202e'
  ctx.fillRect(0, 0, 480, 408)
  ctx.fillStyle = '#faffff'
  ctx.font = '600 29px system-ui'
  ctx.fillText(name, 12, 395, 448)
  const img = new Image()
  img.addEventListener('load', () => {
    ctx.drawImage(img, 0, 0, 480, 360)
    texture.needsUpdate = true
  }, { signal: stage.signal })
  img.src = poster.currentSrc || (stage.dark && tile.querySelector('source')?.srcset) || poster.src
  return texture
}

/**
 * Broken ledges below the reef, and a continuous bank of silt at the bottom.
 * Everything is solid so a projecting lip can hide the lower part of a card.
 */
function ledge(x: number, y: number, side: number, bottom = false) {
  // A single indexed surface per site, from the silt to the tips of the polyps.
  const xyz: number[] = []
  const colors: number[] = []
  const faces: number[] = []
  const lights: number[] = []
  const glow: number[] = []
  const rgb = new THREE.Color()
  let seed = Math.floor(-y * 7183)
  function rand(a: number, b: number) {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return a + (seed >>> 0) / 4294967296 * (b - a)
  }
  function vertex(u: number, h: number, z: number, c: number, value = 1) {
    xyz.push(x + (side || 1) * u, y + h, z)
    rgb.setHex(c).multiplyScalar(value)
    colors.push(rgb.r, rgb.g, rgb.b)
  }
  function join(k: number, n: number, wrap = true) {
    const count = wrap
      ? n
      : n - 1
    for (let i = 0; i < count; i++) {
      const a = k + i
      const b = k + (i + 1) % n
      faces.push(a, a + n, b, b, a + n, b + n)
    }
  }

  // The submarine passes over an undercut ridge. Its top is almost level at
  // the case, rising to broken crags further out and falling steeply below.
  function height(u: number) {
    const ripple = 0.053 * Math.sin(u * 3.5) + 0.063 * Math.cos(u * 1.67)
    if (bottom)
      return ripple - 0.07 + 0.23 * Math.max(0, Math.abs(u) - 6.7)
    return ripple - 0.12 + 0.52 * Math.max(0, u - 1.54) - 0.83 * Math.max(0, -u - 1.38)
  }
  const profile = [
    [-4.6, -0.39, 0x173752],
    [-2.3, 0.03, 0x376073],
    [-1.3, 0.04, 0x527181],
    [-0.7, 0, 0x356484],
    [-0.46, -0.18, 0x1C3659],
    [-0.86, -0.45, 0x0E1D39],
    [-0.52, -0.69, 0x192A4D],
    [-0.42, -1.17, 0x142142],
    [-1.31, -1.92, 0x0F1D38],
    [-1.72, -3.42, 0x091229],
    [-3.64, -6.24, 0x03081B],
    [-6.4, -10.8, 0x020615],
  ] as const
  const steps = bottom ? 86 : 33
  for (let i = 0; i <= steps; i++) {
    const u = bottom
      ? 40 * i / steps - 20
      : 22 * (i / steps) ** 1.54 - 2.24
    const k = xyz.length / 3
    const slope = height(u)
    const taper = bottom
      ? 0
      : Math.max(0, -u - 1.62)
    const dent = rand(-0.13, 0.12)
    for (const [z, dy, c] of profile) {
      const rough = Math.min(1, Math.abs(dy) + 0.13)
      const drift = bottom
        ? 0
        : dy * dy * 0.132
      const py = slope + dy + rough * rand(-0.26, 0.26) + dent * rough
      const pz = z + rand(-0.24, 0.19) * rough + dent - taper * 1.4
      // Round the exposed end back into the rock on the far side.
      const end = taper * Math.max(0, -z - 1.3)
      vertex(u + drift + end * 0.66, py - end * 0.56, pz, c, rand(0.36, 0.95))
    }
    if (i)
      join(k - profile.length, profile.length, false)
  }

  // Successive irregular rings form a boulder, a faceted mineral or a
  // luminous colony. Angle and bend vary over the length of each stalk.
  function growth(u: number, h: number, z: number, size: number, radius: number, kind: 'stone' | 'quartz' | 'polyp' | 'vent') {
    const rock = kind === 'stone'
    const slender = kind === 'polyp'
    const n = slender ? 4 : 6
    const lean = rand(-0.42, 0.42) * size
    const phase = rand(0, 6.28)
    const cyan = bottom || side < 0
    const rim = cyan ? 0x65FFF4 : 0xD498FF
    const body = cyan ? 0x14859B : 0x7653D8
    let ring = 0
    function section(f: number, r: number, c: number) {
      const k = xyz.length / 3
      const bend = slender
        ? 0.081 * size * Math.sin(f * 7 + phase)
        : 0
      const cx = u + f * lean + bend
      for (let i = 0; i < n; i++) {
        const a = phase + i * Math.PI * 2 / n
        const width = radius * r * (rock
          ? rand(0.72, 1.24)
          : 1)
        const rise = f + (rock
          ? r * rand(-0.12, 0.12)
          : 0)
        const pz = Math.min(-0.49, z + Math.sin(a) * width * 0.85 + (size < 0
          ? f * 0.42
          : 0))
        vertex(cx + Math.cos(a) * width, h + size * rise, pz, c, rand(0.56, 1.24))
      }
      if (ring++)
        join(k - n, n)
    }
    if (rock) {
      section(0, 0, 0x060F20)
      section(0.28, 0.83, 0x0B1430)
      section(0.59, 1, 0x172547)
      section(0.88, 0.71, 0x284263)
      section(1, 0, 0x417389)
      return
    }
    if (slender) {
      for (let i = 0; i < 6; i++) {
        section(i * 0.18, 0.8 - i * 0.085, i < 3
          ? 0x19476F
          : body)
      }
      section(0.94, 1.13, rim)
      section(0.99, 0.81, 0xE1FFFF)
      section(1, 0, rim)
    }
    else if (kind === 'vent') {
      section(0, 1.62, 0x0C1A34)
      section(0.34, 1.12, 0x192C4B)
      section(0.82, 0.69, 0x29536D)
      section(1, 0.89, rim)
      section(1, 0.66, rim)
      section(0.92, 0.52, body)
      section(0.83, 0, 0x06293E)
    }
    else {
      section(0, 0.78, 0x111832)
      section(0.67, 1, body)
      section(0.82, 0.92, rim)
      section(1, 0, 0xE0FFFF)
    }
    // Use the actual cap position so the halo follows the bend of the stalk.
    const tip = xyz.length - 3
    lights.push(xyz[tip]!, xyz[tip + 1]!, xyz[tip + 2]! + radius * 0.76)
    rgb.setHex(rim).multiplyScalar(rand(0.26, 0.56))
    glow.push(rgb.r, rgb.g, rgb.b)
  }

  // Clustered basalt, with the largest formations tucked away from the cards.
  for (let i = 0; i < (bottom ? 73 : 36); i++) {
    const u = bottom
      ? rand(-13, 13)
      : rand(-1.86, 8)
    const clear = bottom
      ? Math.abs(u) < 6.96
      : u < 1.51
    const r = rand(0.11, clear ? 0.58 : 1.19)
    const h = height(u) - (clear ? 0.26 : 0.03) - rand(0, 0.98) * r
    const z = clear
      ? rand(-1.48, -0.43)
      : rand(-2.63, -0.83)
    growth(u, h - 1.15 * r, z, 1.88 * r, r, 'stone')
  }
  const patches = bottom
    ? [-9.18, -7.3, -0.36, 0.5, 7.64, 9.43]
    : [-1.57, 1.79, 3.16, 5.1]
  for (const [j, u] of patches.entries()) {
    const small = bottom
      ? Math.abs(u) < 1
      : j === 0
    const kind = j % 3 === 0
      ? 'quartz'
      : side < 0 && !small
        ? 'vent'
        : 'polyp'
    const count = kind === 'polyp'
      ? 10
      : 5
    const scale = small
      ? 0.56
      : rand(1.16, 1.91)
    const z = small
      ? -1.37
      : -1.83
    for (let i = 0; i < count; i++) {
      const dx = rand(-0.38, 0.38) * scale
      const h = height(u + dx)
      const length = scale * rand(0.4, 1.12)
      const r = kind === 'polyp'
        ? 0.039
        : kind === 'vent'
          ? 0.13
          : 0.094
      growth(u + dx, h - 0.17, z + rand(-0.32, 0.24), length + 0.17, r * scale, kind)
    }
  }

  // Silhouette of the broken end of each shelf. A few small colonies cling
  // to its underside, well below the salvage target.
  if (!bottom) {
    for (let i = 0; i < 12; i++) {
      const d = rand(0.23, 4.72)
      const r = rand(0.36, 0.96)
      const u = -1.82 + d * d * 0.12
      growth(u + rand(-0.26, 0.32), -d - r * 2, -1.87, r * 2.14, r, 'stone')
    }
    for (let i = 0; i < 8; i++)
      growth(rand(-2.02, -1.39), rand(-0.77, -0.48), -0.82, rand(-1.5, -0.34), 0.036, 'polyp')
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    vertexShader: `
      varying vec3 p, n, tint;
      void main(){
        p = position;
        n = normal;
        tint = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 p, n, tint;
      float hash(vec3 v) {
        vec3 q = fract(v * vec3(.1031,.103,.0973));
        q += dot(q, q.yzx+33.33);
        return fract((q.x+q.y)*q.z);
      }
      void main(){
        vec3 N = normalize(n);
        if (!gl_FrontFacing) N *= -1.;
        float key = max(0., dot(N, vec3(-.38,.85,.36)));
        float edge = pow(1.-abs(N.z), 3.);
        vec3 q = p*77.;
        float grain = hash(floor(q)) + .56*hash(floor(q*.24));
        float silt = smoothstep(.83,.99, grain*.68) * key;
        vec3 shade = tint * (.19 + .67*key + .35*edge) * (.67 + .38*grain);
        shade += .092 * silt * vec3(.24,.52,.66);
        gl_FragColor = vec4(mix(shade,tint,smoothstep(.16,.59,max(tint.g,tint.b))),1.);
        #include <colorspace_fragment>
      }`,
  }))

  // In-scattering is a soft, depth-tested halo around each luminous tip.
  const points = new THREE.BufferGeometry()
  points.setAttribute('position', new THREE.Float32BufferAttribute(lights, 3))
  points.setAttribute('color', new THREE.Float32BufferAttribute(glow, 3))
  const haze = new THREE.Points(points, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      pixels: {
        value: new THREE.Vector2(),
      },
    },
    vertexShader: `
      varying vec3 tint;
      uniform vec2 pixels;
      void main(){
        tint = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        gl_PointSize = .4*pixels.y*projectionMatrix[1][1]/gl_Position.w;
      }`,
    fragmentShader: `
      varying vec3 tint;
      void main(){
        vec2 p = gl_PointCoord-.5;
        gl_FragColor = vec4(tint, exp(-dot(p,p)*28.)*.42);
      }`,
  }))
  haze.onBeforeRender = renderer => renderer.getDrawingBufferSize(haze.material.uniforms.pixels!.value)
  mesh.add(haze)
  return mesh
}

export function salvage(stage: Stage, narrow: boolean) {
  const root = new THREE.Group()
  const tiles = [
    ...document.querySelectorAll('.toys .toy:has(.poster img)'),
  ]
  const cases = new RoundedBoxGeometry(2.33, 2, 0.24, 3, 0.12)
  const glass = new THREE.PlaneGeometry(2.14, 1.8)
  const gem = new THREE.OctahedronGeometry(0.15)
  const sideX = narrow ? 2.56 : 4.85
  // Favour five distinct scenes, starting with the island on the sand.
  // If a project changes its recording, fall back to another current tile.
  const sites = [
    [-2.45, 14.85, 'covelet-2'],
    [sideX, 34.35, 'nerina'],
    [-sideX, 51.41, 'random-city'],
    [
      narrow
        ? -2.38
        : -4.43,
      66.64,
      'racing-pro',
    ],
    [
      narrow ? 2.78 : 5.65,
      66.61,
      'terra-works',
    ],
  ] as const
  const cards = sites.slice(0, tiles.length).map(([x, depth, id], i) => {
    const match = tiles.findIndex(el => el.querySelector(`.poster img[src$="/${id}.avif"]`))
    const tile = tiles.splice(Math.max(0, match), 1)[0]!
    const name = tile.querySelector('.toy-name')!.textContent!
    const casework = new THREE.Mesh(cases, new THREE.MeshPhongMaterial({ color: 0xA08152, shininess: 70 }))
    const screen = new THREE.Mesh(glass, new THREE.MeshBasicMaterial({
      map: screenTexture(tile, name, stage),
    }))
    screen.position.z = 0.124
    casework.add(screen)
    const sign = Math.sign(x)
    const anchor = new THREE.Vector3(x, -depth, i
      ? -1.33
      : -1.65)
    casework.position.copy(anchor)
    const beacon = new THREE.Mesh(gem, new THREE.MeshBasicMaterial({ color: 0x9BFFFF }))
    root.add(casework, beacon)
    if (i === 1 || i === 2)
      root.add(ledge(x, -depth - 0.28, sign))
    return {
      casework,
      screen,
      anchor,
      name,
      sign,
      beacon,
      delay: Infinity,
      lift: 0,
    }
  })
  root.add(ledge(0, -66.95, 0, true))
  let found = 0
  let message = ''
  let timer = 0
  const dim = new THREE.Color(0x6EA4B6)
  const bright = new THREE.Color(0xFFFFFF)
  function ping(origin: THREE.Vector3) {
    let hit = false
    for (const card of cards) {
      const distance = card.anchor.distanceTo(origin)
      if (distance > 7.25 || card.delay !== Infinity)
        continue
      card.delay = stage.reduced
        ? 0
        : Math.max(0, (distance - 1) / 7)
      hit = true
    }
    return hit
  }
  function update(time: number, dt: number, sub: THREE.Vector3) {
    let near = false
    timer -= dt
    for (const [i, card] of cards.entries()) {
      const { anchor, sign, casework, screen, beacon } = card
      const distance = anchor.distanceTo(sub)
      const key = 1 << i
      card.delay -= dt
      if (card.delay <= 0 && !(found & key)) {
        found |= key
        message = timer > 0
          ? `${message} · ${card.name}`
          : card.name
        if (found === (1 << cards.length) - 1)
          message = `${t('diveFound')}  ${cards.length} / ${cards.length}  ✦`
        timer = 2.6
      }
      near ||= card.delay === Infinity && distance < 6.2
      const lit = !!(found & key)
      const lift = card.lift = THREE.MathUtils.damp(card.lift, Number(lit), stage.reduced ? 22 : 4.6, dt)
      casework.position.y = anchor.y + lift * (0.89 + 0.068 * Math.sin(time * 1.53 + i))
      casework.rotation.set(-0.16, -0.27 * sign, sign * (0.24 - lift * 0.19))
      casework.material.emissive.setRGB(0.062 + 0.58 * lift, 0.04 + 0.29 * lift, 0.015)
      screen.material.color.copy(dim).lerp(bright, lift)
      beacon.position.copy(casework.position)
      beacon.position.y += 1.42 + 0.082 * Math.sin(time * 2.4 + i)
      beacon.rotation.y = time * 1.3
      beacon.material.color.setHex(lit ? 0xFFDB60 : 0x9BFFFF)
      beacon.visible = !lit || lift < 0.98
    }
    return {
      found,
      prompt: timer > 0
        ? message
        : near
          ? t('diveSearch')
          : '',
    }
  }
  return {
    root,
    ping,
    update,
    count: cards.length,
  }
}
