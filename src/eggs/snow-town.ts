import type { Stage } from './stage'
import * as THREE from 'three'
import { DRACO_GLTF_CONFIG, DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { HorizontalTiltShiftShader } from 'three/examples/jsm/shaders/HorizontalTiltShiftShader.js'
import { VerticalTiltShiftShader } from 'three/examples/jsm/shaders/VerticalTiltShiftShader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import sceneUrl from './assets/snow-tram.glb?url'

/**
 * A corner of a town for the snow egg, in the empty bottom of the left column (the two-column
 * layout only): a tram stop in the snow, with a shelter, a bench and an oil lamp burning amber,
 * and a tram that comes in from the left edge of the screen, waits at the stop, goes on out of
 * sight past the column, and comes round again.
 *
 * It's a real model (made in Blender, exported to a Draco-compressed glTF), lit here the way it
 * was lit there: a cold moon from behind, a warm wash from the street, the lamp's amber pool and
 * the tram's own lit windows. It sits on its own canvas under the snow layer, so the flakes fall
 * in front of it; the lamp and the tram's headlight also light the falling flakes (`lights`, in
 * page px).
 */
export interface Town {
  readonly ready: boolean
  /** The lamp and the headlight, CSS px: x, y, radius, strength, each. */
  lights: Float32Array
  /** Where it is on the page, CSS px: from the left edge to `right`, and from `top` down. */
  area: { right: number, top: number }
  /** A flake at this point of the page (CSS px, its radius): whether it came down on the tram's roof. */
  catch: (x: number, y: number, size: number) => boolean
  /** Brushes the snow off the tram's roof within `r` of this point; what came off, in CSS px. */
  sweep: (x: number, y: number, r: number) => { x: number, y: number, radius: number }[]
  /** Start fading out, or remove and release it immediately at the end of the fade. */
  leave: (instant: boolean) => void
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const rand = (a: number, b: number): number => a + Math.random() * (b - a)
const easeOut = (t: number): number => 1 - (1 - t) ** 3
const easeIn = (t: number): number => t ** 3

/** Seconds: coming in, standing, going out; and away between visits. */
const ARRIVE = 7
const DWELL = 6
const LEAVE = 6.5
const AWAY: [number, number] = [4, 8]

/** The part of the street in view, along the track (scene units, metres). */
const VIEW_X: [number, number] = [-5.3, 7.1]
/** The camera's tilt down and its turn to the right, rad. */
const PITCH = -0.56
const YAW = -0.24
/** How far the view turns with the pointer over it, rad: across and up/down. */
const SWAY: [number, number] = [0.09, 0.05]
/**
 * The snow on the tram's roof: how many strips along it, how deep it can get and how deep it is to
 * start with (scene units), and how much a flake brings (per px of its radius) and the snow that
 * nobody sees falling (per second).
 */
const CAP = {
  strips: 44,
  max: 0.26,
  start: 0.08,
  flake: 0.0035,
  dust: 0.0025,
}
/** Where the tram's middle stands at the stop, and half its length. */
const STOP_X = -0.95
const HALF = 3.4
/** The tilt-shift's blur, px per unit of distance from the line in focus (the whole height is 1). */
const BLUR = 5.4
/** The oil lamp's flame. */
const LAMP = new THREE.Vector3(4.24, 1.785, -0.357)

type Phase = 'away' | 'in' | 'stop' | 'out'

/** A node's name as the glTF loader has it (it turns spaces into underscores). */
const node = (name: string): string => THREE.PropertyBinding.sanitizeNodeName(name)

export function makeTown(stage: Stage, W: number, columnBottom: number, under: Element): Town | null {
  const H = stage.height
  const high = stage.maxDpr > 1.5
  const low = stage.maxDpr === 1

  // The view: from up and off to the left of the street, looking down across the tracks at the
  // stop, squared to the strip of street the tram runs along. Its height follows from what's in it.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  /** Turns the camera about the middle of the street, `dx`, `dy` rad off its resting angle. */
  const pivot = new THREE.Vector3(1, 0.8, 0)
  const back = new THREE.Vector3()
  const angle = new THREE.Euler(0, 0, 0, 'YXZ')
  function aim(dx: number, dy: number): void {
    camera.quaternion.setFromEuler(angle.set(PITCH + dy, YAW + dx, 0))
    camera.position.copy(pivot).add(back.set(0, 0, 30).applyQuaternion(camera.quaternion))
    camera.updateMatrixWorld()
  }
  aim(0, 0)
  camera.updateMatrixWorld()
  const view = new THREE.Box3()
  const corner = new THREE.Vector3()
  for (const x of VIEW_X) {
    for (const [y, z] of [
      [0, 5],
      [3.4, -9],
      [2.75, -2.1],
    ] as const)
      view.expandByPoint(corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse))
  }
  camera.left = view.min.x
  camera.right = view.max.x
  camera.top = view.max.y
  camera.bottom = view.min.y
  camera.updateProjectionMatrix()
  /** How far along the track the tram's middle has to be for all of it to be out of sight. */
  function outOfSight(side: -1 | 1): number {
    const edge = side < 0
      ? view.min.x
      : view.max.x
    for (let x = STOP_X; ; x += side * 0.25) {
      let near = side < 0
        ? -Infinity
        : Infinity
      for (const dx of [-HALF, HALF]) {
        for (const y of [0, 2.4]) {
          for (const z of [0.5, 1.9]) {
            const cx = corner.set(x + dx, y, z).applyMatrix4(camera.matrixWorldInverse).x
            near = side < 0
              ? Math.max(near, cx)
              : Math.min(near, cx)
          }
        }
      }
      if (side * (near - edge) > 1.4)
        return x
    }
  }
  const h = Math.round(W * (view.max.y - view.min.y) / (view.max.x - view.min.x))
  if (H - columnBottom - 8 < h * 0.75)
    return null
  const top = H - h

  const canvas = document.createElement('canvas')
  canvas.className = 'egg-layer'
  canvas.setAttribute('aria-hidden', 'true')
  // Faded out at the right, where the tram goes out of sight, and a little at the top.
  const mask = 'linear-gradient(to right, #000 calc(100% - 48px), transparent), linear-gradient(to bottom, transparent, #000 40px)'
  canvas.style.cssText = `position:fixed;left:0;top:${top}px;width:${W}px;height:${h}px;pointer-events:none;z-index:70;opacity:0;transition:opacity 1.2s ease;mask-image:${mask};-webkit-mask-image:${mask};mask-composite:intersect;-webkit-mask-composite:source-in;`
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      powerPreference: low ? 'low-power' : 'default',
    })
  }
  catch {
    canvas.remove()
    return null
  }
  const ratio = Math.min(devicePixelRatio || 1, stage.maxDpr, 1.5)
  renderer.setPixelRatio(ratio)
  renderer.setSize(W, h, false)
  renderer.setClearColor(0x000000, 0)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = !low
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true

  const scene = new THREE.Scene()
  // the far side of the street a little lost in the snowy air
  scene.fog = new THREE.Fog(0x0B0E1A, 30, 48)
  // Glow for the lamp, the headlight and the windows; tone mapping last. Over a clear background
  // the glow adds onto the page.
  const composer = !low && renderer.extensions.has('EXT_color_buffer_float')
    ? new EffectComposer(renderer)
    : null
  composer?.addPass(new RenderPass(scene, camera))
  if (high && composer) {
    const bloom = new UnrealBloomPass(new THREE.Vector2(W, h), 0.44, 0.42, 0.95)
    composer.addPass(bloom)
    // addPass resets bloom to the full drawing buffer. The halo needs less detail.
    bloom.setSize(W * 0.8, h * 0.8)
  }
  // A tilt-shift: sharp along the track at the stop, softening above and below it, so the street
  // reads as a model town.
  const focus = new THREE.Vector3(STOP_X + 3, 1, 0.4).project(camera)
  for (const shader of composer
    ? [HorizontalTiltShiftShader, VerticalTiltShiftShader]
    : []) {
    const pass = new ShaderPass(shader)
    const vertical = shader === VerticalTiltShiftShader
    pass.uniforms[vertical
      ? 'v'
      : 'h']!.value = BLUR / ((vertical
      ? h
      : W) * ratio)
    pass.uniforms.r!.value = (focus.y + 1) / 2
    composer?.addPass(pass)
  }
  composer?.addPass(new OutputPass())
  function render(step: number): void {
    if (composer)
      composer.render(step)
    else
      renderer.render(scene, camera)
  }

  // ———— Light ————

  // the night sky, cold from above and nearly nothing from the snow
  scene.add(new THREE.HemisphereLight(0x5A6C9C, 0x10121C, 0.9))
  // the moon, high and behind, rimming the roofs
  const moon = new THREE.DirectionalLight(0x7D99FF, 1.4)
  moon.position.set(1, 6.4, -1.5)
  scene.add(moon)
  // a little cold fill from our side, so the near faces aren't black
  const fill = new THREE.DirectionalLight(0x8FA4D8, 0.35)
  fill.position.set(0.5, 3, 10)
  scene.add(fill)
  // light from a window somewhere up the street behind us, warm across the tram and the snow
  const facade = new THREE.SpotLight(0xFFB37A, 22, 0, 0.9, 1, 1.4)
  facade.position.set(-5, 3.8, 4)
  facade.target.position.set(0.5, 0.6, 0)
  facade.castShadow = !low
  const shadowSize = high ? 1024 : 512
  facade.shadow.mapSize.set(shadowSize, shadowSize)
  facade.shadow.bias = -0.0008
  facade.shadow.radius = 4
  scene.add(facade, facade.target)
  // the oil lamp's amber pool on the platform
  const lampLight = new THREE.PointLight(0xFF9440, 7, 0, 2)
  lampLight.position.copy(LAMP).y -= 0.15
  // The facade already casts the tram's shadow. Keep this little fill light shadowless
  // so a flickering lamp never needs six additional shadow maps.
  scene.add(lampLight)

  // ———— The model ————

  /** Where the tram's middle comes in from and goes out to: just out of sight. */
  const startX = outOfSight(-1)
  const endX = outOfSight(1)

  const draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG)
  const loader = new GLTFLoader().setDRACOLoader(draco)
  let tram: THREE.Object3D | null = null
  /** The headlight, in the tram's own frame. */
  const head = new THREE.Vector3()
  let lampGlass: THREE.MeshStandardMaterial | null = null
  let gone = false
  let ready = false
  let leaving = false
  const request = new AbortController()
  async function load(): Promise<void> {
    const response = await fetch(sceneUrl, { signal: request.signal })
    if (!response.ok)
      throw new Error(`Tram model: ${response.status}`)
    const data = await response.arrayBuffer()
    if (leaving || gone)
      return
    const gltf = await loader.parseAsync(data, '')
    if (gone || leaving) {
      free(gltf.scene)
      return
    }
    const root = gltf.scene
    root.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh)
        return
      mesh.castShadow = true
      mesh.receiveShadow = true
      const mat = mesh.material as THREE.MeshStandardMaterial
      if (mat.name === 'Oil lamp glass') {
        lampGlass = mat
        mesh.castShadow = false
      }
      // the tram's windows, lit from inside, a little brighter than the render had them
      if (mat.name.startsWith('Window'))
        mat.emissiveIntensity = 3.2
      if (mat.name.startsWith('Lamp'))
        mesh.castShadow = false
    })
    tram = root.getObjectByName('Tram') ?? null
    if (tram) {
      // It was modelled facing left; this street runs left to right.
      tram.scale.x = -1
      tram.getObjectByName(node('Marker light'))?.getWorldPosition(head)
      tram.worldToLocal(head)
      // warm light from its windows, spilling on the snow beside the track
      const spill = new THREE.PointLight(0xFFA35A, 2.2, 5, 1.6)
      spill.position.set(0, 0.9, 2)
      tram.add(spill)
      // and its headlight, ahead along the rails
      const beam = new THREE.SpotLight(0xFFE2B8, 18, 9, 0.38, 0.6, 1.4)
      beam.position.copy(head)
      beam.target.position.set(head.x - 4, 0.2, head.z)
      tram.add(beam, beam.target)
      tram.position.x = startX
      tram.visible = true
      roofSnow(tram, root)
    }
    scene.add(root)
    await stage.wait(0.016)
    if (gone || leaving)
      return
    const neighbourhood = await surroundings(root, tram, stage, request.signal)
    if (!neighbourhood || gone || leaving)
      return
    scene.add(neighbourhood)
    // The scene renders to a linear buffer when postprocessing is enabled.
    // Prewarming against the screen would compile a second, unused colour space.
    if (composer)
      renderer.setRenderTarget(composer.readBuffer)
    await renderer.compileAsync(scene, camera)
    if (gone || leaving)
      return
    if (tram) {
      tram.visible = false
      await renderer.compileAsync(scene, camera)
      if (gone || leaving)
        return
    }
    renderer.setRenderTarget(null)
    await stage.wait(0.016)
    if (gone || leaving)
      return
    render(0)
    under.before(canvas)
    ready = true
    requestAnimationFrame(() => {
      if (!leaving && !gone)
        canvas.style.opacity = '1'
    })
  }
  void load().catch(dispose).finally(() => draco.dispose())

  // ———— Snow on the roof ————

  // A drift along the tram's roof, as deep in each strip as the snow that has come down there; the
  // flakes add to it and the pointer brushes it off. It stays on between visits.
  const cap = new Float32Array(CAP.strips + 1)
  const shaped = new Float32Array(CAP.strips + 1)
  for (let i = 0; i <= CAP.strips; i++)
    cap[i] = CAP.start * (0.75 + 0.5 * Math.sin(i * 0.7) * Math.sin(i * 0.23 + 1))
  const roof = { y: 1.8, x0: -3.1, x1: 3.1, half: 0.4 }
  const ACROSS = 7
  let capGeo: THREE.BufferGeometry | null = null
  let capDirty = true
  /** Small fixed lumps, so the drift isn't smooth as a pipe. */
  const lumps = new Float32Array((CAP.strips + 1) * ACROSS).map((_, k) => Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1)

  function roofSnow(tramObj: THREE.Object3D, rootObj: THREE.Object3D): void {
    // the snow the model came with is replaced by this one
    const old = rootObj.getObjectByName(node('Snow cap on railcar'))
    if (old)
      old.visible = false
    const top = tramObj.getObjectByName('Rooftop') as THREE.Mesh | undefined
    if (top?.geometry) {
      top.geometry.computeBoundingBox()
      const box = top.geometry.boundingBox!.clone().applyMatrix4(top.matrix)
      roof.y = box.max.y
      roof.x0 = box.min.x + 0.06
      roof.x1 = box.max.x - 0.06
      roof.half = (box.max.z - box.min.z) / 2
    }
    let snowMat: THREE.Material | null = null
    rootObj.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined
      if (mat && mat.name === 'Snow')
        snowMat = mat
    })
    capGeo = new THREE.BufferGeometry()
    capGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((CAP.strips + 1) * ACROSS * 3), 3))
    const index: number[] = []
    for (let i = 0; i < CAP.strips; i++) {
      for (let j = 0; j < ACROSS - 1; j++) {
        const a = i * ACROSS + j
        const b = a + ACROSS
        index.push(a, a + 1, b, b, a + 1, b + 1)
      }
    }
    capGeo.setIndex(index)
    shapeCap()
    const mesh = new THREE.Mesh(capGeo, snowMat ?? new THREE.MeshStandardMaterial({ color: 0xA3AEC9, roughness: 0.9 }))
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    tramObj.add(mesh)
  }

  function shapeCap(): void {
    if (!capGeo)
      return
    const pos = capGeo.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i <= CAP.strips; i++) {
      const x = roof.x0 + (roof.x1 - roof.x0) * i / CAP.strips
      // a little rounded off at the ends of the roof
      const end = Math.min(1, Math.min(i, CAP.strips - i) / 2.5)
      const depth = cap[i]! * (0.4 + 0.6 * end)
      for (let j = 0; j < ACROSS; j++) {
        const u = j / (ACROSS - 1) * 2 - 1
        const z = u * (roof.half + 0.02)
        const k = i * ACROSS + j
        const y = depth > 0.004
          ? roof.y + depth * Math.sqrt(Math.max(0, 1 - u * u)) * (0.85 + 0.3 * lumps[k]!)
          : roof.y - 0.01
        pos.setXYZ(k, x, y, z)
      }
    }
    pos.needsUpdate = true
    capGeo.computeVertexNormals()
    shaped.set(cap)
    capDirty = false
  }

  /** Spreads `amount` of snow over the strips about `i`. */
  function addSnow(i: number, amount: number): void {
    for (let d = -3; d <= 3; d++) {
      const k = i + d
      if (k < 0 || k > CAP.strips)
        continue
      cap[k] = Math.min(CAP.max, cap[k]! + amount * Math.exp(-d * d / 3) / 3)
    }
    if (Math.abs(cap[i]! - shaped[i]!) > 0.005)
      capDirty = true
  }

  // An orthographic projection maps the tram roof to a parallelogram. Invert
  // that affine map once per rendered pose, not once for every falling flake.
  const clipToPage = new THREE.Matrix4().makeScale(W / 2, -h / 2, 1).setPosition(W / 2, top + h / 2, 0)
  const tramToPage = new THREE.Matrix4()
  const pageToRoof = new THREE.Matrix3()
  function projectRoof(world: THREE.Matrix4): void {
    tramToPage.copy(clipToPage).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse).multiply(world)
    const m = tramToPage.elements
    // The roof has a constant local y. The two remaining axes are x and z.
    pageToRoof.set(m[0], m[8], m[12] + m[4] * roof.y, m[1], m[9], m[13] + m[5] * roof.y, 0, 0, 1).invert()
  }
  const hit = new THREE.Vector2()
  /** The strip of the roof under this point of the page, or -1. */
  function stripAt(px: number, py: number): number {
    if (!tram || !tram.visible)
      return -1
    hit.set(px, py).applyMatrix3(pageToRoof)
    if (Math.abs(hit.y) > roof.half || hit.x < roof.x0 || hit.x > roof.x1)
      return -1
    return Math.round((hit.x - roof.x0) / (roof.x1 - roof.x0) * CAP.strips)
  }

  const crest = new THREE.Vector3()
  function sweepRoof(px: number, py: number, r: number): { x: number, y: number, radius: number }[] {
    const out: { x: number, y: number, radius: number }[] = []
    if (!tram || !tram.visible || px > W + r || py < top - r)
      return out
    const unit = W / (camera.right - camera.left)
    const strip = (roof.x1 - roof.x0) / CAP.strips
    let run: { x: number, y: number, sum: number, n: number } | null = null
    const drop = (): void => {
      if (!run)
        return
      out.push({
        x: run.x / run.n,
        y: run.y / run.n,
        radius: clamp(Math.sqrt(run.sum * strip) * unit * 0.9, 1.5, 9),
      })
      run = null
    }
    for (let i = 0; i <= CAP.strips; i++) {
      const depth = cap[i]!
      const { x: cx, y: cy } = crest.set(roof.x0 + strip * i, roof.y + depth, 0).applyMatrix4(tramToPage)
      if (depth > 0.012 && Math.hypot(cx - px, cy - py) < r + 3) {
        const off = depth
        cap[i] = 0
        capDirty = true
        run ??= { x: 0, y: 0, sum: 0, n: 0 }
        run.x += cx
        run.y += cy
        run.sum += off
        run.n += 1
        if (run.n >= 4)
          drop()
      }
      else {
        drop()
      }
    }
    drop()
    return out
  }

  // ———— Going round ————

  let phase: Phase = 'away'
  let clock = 0
  let away = 1.5
  let x = startX

  function go(next: Phase): void {
    phase = next
    clock = 0
    if (next === 'away') {
      away = rand(...AWAY)
      x = startX
    }
  }

  function move(dt: number): number {
    clock += dt
    const was = x
    if (phase === 'away') {
      // it waits until the model is in
      if (clock >= away && ready && tram)
        go('in')
    }
    else if (phase === 'in') {
      const t = clamp(clock / ARRIVE, 0, 1)
      x = startX + (STOP_X - startX) * easeOut(t)
      if (t >= 1)
        go('stop')
    }
    else if (phase === 'stop') {
      if (clock >= DWELL)
        go('out')
    }
    else {
      const t = clamp(clock / LEAVE, 0, 1)
      x = STOP_X + (endX - STOP_X) * easeIn(t)
      if (t >= 1)
        go('away')
    }
    const speed = dt > 0
      ? Math.abs(x - was) / dt
      : 0
    const level = phase === 'away'
      ? 0
      : clamp(speed / 4, 0, 1)
    return level
  }

  // ———— Each frame ————

  /** A point in the scene, in page px. */
  const at = new THREE.Vector3()
  function onPage(p: THREE.Vector3): [number, number] {
    at.copy(p).project(camera)
    return [(at.x + 1) / 2 * W, top + (1 - at.y) / 2 * h]
  }
  const headPage = new THREE.Vector3()

  const lights = new Float32Array([0, 0, 1, 0, 0, 0, 1, 0])
  let time = 0
  let elapsed = 0
  let lastShadowX = startX
  let lastShadowPhase: Phase = 'away'
  const tracks = makeTracks(scene, stage.reduced)
  // A little parallax: with the pointer over the town the view turns toward it, as if leaning in to
  // look; it settles back when the pointer leaves.
  const lean = { x: 0, y: 0, tx: 0, ty: 0 }
  addEventListener('pointermove', (e) => {
    if (stage.reduced)
      return
    const inside = e.clientX < W + 40 && e.clientY > top - 40
    lean.tx = inside
      ? clamp(e.clientX / W * 2 - 1, -1, 1)
      : 0
    lean.ty = inside
      ? clamp((e.clientY - top) / h * 2 - 1, -1, 1)
      : 0
  }, { signal: stage.signal, passive: true })
  function centreView(): void {
    lean.tx = 0
    lean.ty = 0
  }
  stage.on(document, 'pointerleave', centreView)
  stage.on(window, 'pointercancel', centreView)
  stage.on(window, 'blur', centreView)
  stage.on(window, 'pointerup', (e) => {
    if (e.pointerType === 'touch')
      centreView()
  })

  stage.frame((dt) => {
    if (gone || leaving || !ready)
      return
    elapsed += Math.min(dt, 0.1)
    const active = phase === 'in' || phase === 'out' || Math.abs(lean.x - lean.tx) + Math.abs(lean.y - lean.ty) > 0.005
    const fps = active
      ? (high ? 60 : 30)
      : 15
    if (!capDirty && elapsed + 0.0001 < 1 / fps)
      return
    const step = elapsed
    elapsed = 0
    const ease = 1 - Math.exp(-step * 3.5)
    lean.x += (lean.tx - lean.x) * ease
    lean.y += (lean.ty - lean.y) * ease
    aim(lean.x * SWAY[0], -lean.y * SWAY[1])
    time += step
    if (stage.reduced && phase === 'away') {
      go('stop')
      x = STOP_X
    }
    const level = stage.reduced
      ? 0
      : move(step)

    // the lamp breathes a little, and now and then catches
    const flicker = stage.reduced
      ? 1
      : 0.95 + 0.04 * Math.sin(time * 13) * Math.sin(time * 3.1) - (Math.random() < 0.24 * step
        ? 0.3
        : 0)
    lampLight.intensity = 7 * flicker
    if (lampGlass)
      lampGlass.emissiveIntensity = 6 * flicker

    if (tram) {
      tram.visible = phase !== 'away'
      tram.position.x = x
      // rocking a little on the joints while it moves
      tram.position.y = -0.1815 + Math.sin(time * 9) * 0.006 * level
      tram.rotation.x = Math.sin(time * 5.3) * 0.004 * level
    }
    if (tram && tram.visible) {
      for (let i = 0; i <= CAP.strips; i++) {
        cap[i] = Math.min(CAP.max, cap[i]! + CAP.dust * step * (0.6 + 0.8 * lumps[i * ACROSS + 3]!))
        if (cap[i]! - shaped[i]! > 0.005)
          capDirty = true
      }
    }
    const changed = lastShadowPhase !== phase || Math.abs(lastShadowX - x) > 0.04 || capDirty
    if (stage.reduced && !changed)
      return
    if (changed) {
      renderer.shadowMap.needsUpdate = true
      lastShadowPhase = phase
      lastShadowX = x
    }
    if (capDirty)
      shapeCap()
    tracks(step, x, level, !!tram?.visible)
    render(step)

    // where the lights are on the page, for the falling flakes
    const [lx, ly] = onPage(LAMP)
    lights[0] = lx
    lights[1] = ly + h * 0.1
    lights[2] = W * 0.16
    lights[3] = 0.9 * flicker
    if (tram && tram.visible) {
      projectRoof(tram.matrixWorld)
      const { x: hx, y: hy } = headPage.copy(head).applyMatrix4(tramToPage)
      lights[4] = hx + W * 0.1
      lights[5] = hy
      lights[6] = W * 0.1
      lights[7] = 0.7 * clamp((W - hx) / 60, 0, 1) * clamp(hx / 30, 0, 1)
    }
    else {
      lights[7] = 0
    }
  })

  function free(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh && !(o instanceof THREE.Points))
        return
      mesh.geometry.dispose()
      for (const m of ([] as THREE.Material[]).concat(mesh.material))
        m.dispose()
    })
  }

  function dispose(): void {
    if (gone)
      return
    gone = true
    ready = false
    canvas.remove()
    request.abort()
    free(scene)
    facade.shadow.dispose()
    for (const pass of composer?.passes ?? [])
      pass.dispose()
    composer?.dispose()
    renderer.dispose()
  }

  return {
    get ready() { return ready },
    lights,
    area: { right: W, top },
    catch(px, py, size) {
      if (gone || px > W || py < top)
        return false
      const i = stripAt(px, py)
      if (i < 0)
        return false
      addSnow(i, CAP.flake * size)
      return true
    },
    sweep(px, py, r) {
      return gone
        ? []
        : sweepRoof(px, py, r)
    },
    leave(instant) {
      leaving = true
      request.abort()
      lights[3] = 0
      lights[7] = 0
      if (instant || !ready) {
        dispose()
        return
      }
      canvas.style.transition = 'opacity 0.45s ease'
      canvas.style.opacity = '0'
    },
  }
}

/**
 * Powder lifted by the wheels and a pair of grooves slowly filling back in. Both live
 * in the street's coordinates, so the tram and the fence occlude them as the view turns.
 */
function makeTracks(scene: THREE.Scene, reduced: boolean): (dt: number, x: number, speed: number, visible: boolean) => void {
  if (reduced)
    return () => {}
  const strips = 80
  const rails = [0.75, 1.62]
  const snow = new THREE.BufferGeometry()
  const verts: number[] = []
  const triangles: number[] = []
  for (let i = 0; i <= strips; i++) {
    const x = -8 + 16 * i / strips
    for (const z of rails) {
      const off = verts.length / 3
      verts.push(x, 0.103, z - 0.13, x, 0.103, z + 0.13)
      if (i < strips)
        triangles.push(off, off + 1, off + 4, off + 1, off + 5, off + 4)
    }
  }
  snow.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  snow.setIndex(triangles)
  const furrows = new THREE.BufferAttribute(new Float32Array((strips + 1) * 16), 4)
  snow.setAttribute('color', furrows)
  const path = new THREE.Mesh(snow, new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  }))
  scene.add(path)
  const trackAge = new Float32Array(strips + 1).fill(8)

  const budget = 80
  const cloud = new THREE.BufferGeometry()
  const position = new THREE.BufferAttribute(new Float32Array(budget * 3), 3)
  const color = new THREE.BufferAttribute(new Float32Array(budget * 4), 4)
  cloud.setAttribute('position', position)
  cloud.setAttribute('color', color)
  const powder = new THREE.Points(cloud, new THREE.PointsMaterial({
    size: 2.8,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  }))
  powder.frustumCulled = false
  powder.visible = false
  scene.add(powder)
  let carry = 0
  const puffs: { x: number, z: number, vx: number, vz: number, age: number, life: number }[] = []
  return (dt, x, speed, visible) => {
    for (let i = 0; i <= strips; i++) {
      const along = -8 + 16 * i / strips
      const age = visible && Math.abs(along - x) < HALF - 0.3
        ? 0
        : trackAge[i]! + dt
      trackAge[i] = age
      const fill = clamp((age - 1) / 5, 0, 1) * 0.65
      for (let j = 0; j < 4; j++)
        furrows.setXYZW(i * 4 + j, 0.35, 0.43, 0.6, fill)
    }
    furrows.needsUpdate = true
    if (visible && x > -11 && x < 11)
      carry += speed * dt * 115
    while (carry >= 1 && puffs.length < budget) {
      carry--
      const side = Math.random() < 0.3
        ? -1
        : 1
      puffs.push({
        x: x + (Math.random() < 0.5
          ? -2.6
          : 2.6) + rand(-0.3, 0.3),
        z: 1.185 + side * 0.44,
        vx: rand(-1.1, 0.4) * speed,
        vz: side * rand(0.2, 1.3) * speed,
        age: 0,
        life: rand(0.28, 0.83) * (0.5 + 0.5 * speed),
      })
    }
    carry %= 1
    let count = 0
    for (const p of puffs) {
      p.age += dt
      const t = p.age / p.life
      if (t >= 1)
        continue
      p.x += p.vx * dt
      p.z += p.vz * dt
      position.setXYZ(count, p.x, 0.15 + 2.4 * p.life * p.life * t * (1 - t), p.z)
      color.setXYZW(count, 0.67, 0.78, 1, 0.84 * (1 - t))
      puffs[count++] = p
    }
    puffs.length = count
    powder.visible = count > 0
    if (count) {
      cloud.setDrawRange(0, count)
      position.needsUpdate = color.needsUpdate = true
    }
  }
}

/** A small seeded random, so the town is laid out the same each time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The rest of the town around the stop, so it isn't a lone strip in the dark: snow fields to
 * either side of the line, a row of small houses with their windows lit and pines behind the
 * platform, a fence, drifts and a few more pines in front, the poles and wire the tram runs under
 * and two more street lamps. Low and simple, in the model's own snow; the tilt-shift softens it.
 */
async function surroundings(root: THREE.Object3D, tram: THREE.Object3D | null, stage: Stage, signal: AbortSignal): Promise<THREE.Group | null> {
  const rand = seeded(7)
  const between = (a: number, b: number): number => a + rand() * (b - a)
  const group = new THREE.Group()

  let snow: THREE.Material | null = null
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | undefined
    if (mat && mat.name === 'Snow')
      snow = mat
  })
  const std = (color: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...extra })
  const mats = {
    snow: snow ?? std(0xA3AEC9),
    drift: std(0xA3AEC9, { flatShading: true }),
    walls: [
      std(0x8A7A62),
      std(0x4A5870),
      std(0x8A5A36),
      std(0x5B4636),
    ],
    roof: std(0x262A34),
    lit: std(0xFFA050, { emissive: 0xFF9440, emissiveIntensity: 2.4 }),
    dark: std(0x141822),
    pine: std(0x1C3A30, { flatShading: true }),
    trunk: std(0x2A1C14),
    wood: std(0x3A281C),
    iron: std(0x15181E, { roughness: 0.6, metalness: 0.4 }),
    bulb: std(0xFFB060, { emissive: 0xFFA050, emissiveIntensity: 6 }),
  }
  type Key = Exclude<keyof typeof mats, 'walls'> | `wall${number}`
  const buckets = new Map<Key, THREE.BufferGeometry[]>()
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const v = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  /** Places a piece: its own transform, then the parent's (a house, turned on its spot). */
  function put(key: Key, geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, parent?: THREE.Matrix4): void {
    m4.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one)
    if (parent)
      m4.premultiply(parent)
    const g = (geo.index
      ? geo.toNonIndexed()
      : geo.clone()).applyMatrix4(m4)
    g.deleteAttribute('uv')
    const list = buckets.get(key) ?? []
    list.push(g)
    buckets.set(key, list)
  }

  // ———— The ground: fields of snow, rolling a little away from the line ————
  const ground = new THREE.PlaneGeometry(48, 20, 96, 40).rotateX(-Math.PI / 2)
  const pos = ground.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    // flat across the track and the platform, rising into soft banks beyond
    const away = Math.max(0, z - 2.9, -2.4 - z)
    const bank = Math.min(1, away / 1.6)
    const roll = 0.12 + 0.08 * Math.sin(x * 0.9 + z * 0.4) + 0.06 * Math.sin(x * 2.3 - z * 1.7)
    pos.setY(i, -0.03 + bank * roll)
  }
  ground.translate(2, 0, 0)
  ground.computeVertexNormals()
  const field = new THREE.Mesh(ground, mats.snow)
  field.receiveShadow = true
  group.add(field)

  // ———— Houses behind the platform ————
  const house = (x: number, z: number): void => {
    const w = between(2, 3.2)
    const d = between(1.8, 2.4)
    const hw = between(1.3, 2.2)
    const rise = d * between(0.3, 0.42)
    const wall: Key = `wall${Math.floor(rand() * mats.walls.length)}`
    const at = new THREE.Matrix4().compose(v.set(x, 0, z), q.setFromEuler(e.set(0, between(-0.15, 0.15), 0)), one)
    put(wall, new THREE.BoxGeometry(w, hw, d), 0, hw / 2, 0, 0, 0, 0, at)
    // the gable, and the roof over it with snow on it
    const gable = new THREE.Shape([
      new THREE.Vector2(-d / 2, 0),
      new THREE.Vector2(d / 2, 0),
      new THREE.Vector2(0, rise),
    ])
    const prism = new THREE.ExtrudeGeometry(gable, { depth: w, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-w / 2, 0, 0)
    put(wall, prism, 0, hw, 0, 0, 0, 0, at)
    const slope = Math.atan2(rise, d / 2)
    const slab = Math.hypot(d / 2 + 0.2, rise + 0.1)
    for (const side of [-1, 1]) {
      const cz = side * (d / 4 + 0.05)
      const cy = hw + rise / 2 + 0.04
      put('roof', new THREE.BoxGeometry(w + 0.3, 0.08, slab), 0, cy, cz, side * slope, 0, 0, at)
      put('snow', new THREE.BoxGeometry(w + 0.34, 0.1, slab * 0.96), 0, cy + 0.08 * Math.cos(slope), cz + side * 0.08 * Math.sin(slope) * 0.5, side * slope, 0, 0, at)
    }
    if (rand() < 0.7) {
      const cx = between(-w / 3, w / 3)
      put('roof', new THREE.BoxGeometry(0.24, 0.7, 0.24), cx, hw + rise * 0.7, -d * 0.12, 0, 0, 0, at)
      put('snow', new THREE.BoxGeometry(0.3, 0.08, 0.3), cx, hw + rise * 0.7 + 0.38, -d * 0.12, 0, 0, 0, at)
    }
    // windows on the front and on the side we can see, most of them lit; and a door
    const win = new THREE.PlaneGeometry(0.3, 0.38)
    const rows = hw > 1.8
      ? 2
      : 1
    const cols = Math.max(1, Math.floor(w / 0.85))
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r === 0 && c === 0)
          continue
        put(rand() < 0.65
          ? 'lit'
          : 'dark', win, -w / 2 + (c + 0.5) * w / cols, 0.95 + r * 0.75, d / 2 + 0.01, 0, 0, 0, at)
      }
    }
    put('dark', new THREE.PlaneGeometry(0.42, 0.8), -w / 2 + 0.5 * w / cols, 0.4, d / 2 + 0.01, 0, 0, 0, at)
    put(rand() < 0.6
      ? 'lit'
      : 'dark', win, -w / 2 - 0.01, 1, between(-d / 4, d / 4), 0, -Math.PI / 2, 0, at)
    // snow banked against the front
    put('drift', new THREE.SphereGeometry(1, 9, 5).scale(w * 0.45, 0.18, 0.35), 0, 0, d / 2 + 0.2, 0, 0, 0, at)
  }

  const pine = (x: number, z: number, height: number): void => {
    put('trunk', new THREE.CylinderGeometry(0.06, 0.08, height * 0.25, 5), x, height * 0.12, z)
    const tiers = 3
    for (let t = 0; t < tiers; t++) {
      const k = 1 - t / tiers
      const r = height * 0.32 * k + 0.12
      const hh = height * 0.42 * (0.7 + 0.3 * k)
      const base = height * 0.18 + t * height * 0.24
      const turn = rand() * Math.PI
      put('pine', new THREE.ConeGeometry(r, hh, 7), x, base + hh / 2, z, 0, turn, 0)
      put('drift', new THREE.ConeGeometry(r * 0.78, hh * 0.5, 7), x, base + hh * 0.72, z, 0, turn, 0)
    }
  }

  let batchStart = performance.now()
  async function nextBatch(): Promise<boolean> {
    await stage.wait(0.001)
    batchStart = performance.now()
    return !signal.aborted && !stage.ended && !stage.skip.aborted
  }
  for (let x = -16; x < 20;) {
    if (performance.now() - batchStart >= 6 && !await nextBatch())
      return null
    const z = between(-6.4, -4.6)
    if (rand() < 0.3) {
      for (let i = 0; i < 3; i++)
        pine(x + between(-0.6, 0.6), z + between(-0.8, 0.8), between(1.6, 2.8))
      x += between(1.8, 2.6)
    }
    else {
      house(x, z)
      x += between(3.1, 3.9)
    }
  }
  // a dark wall of pines along the back
  for (let x = -18; x < 22; x += between(0.5, 0.9)) {
    if (performance.now() - batchStart >= 6 && !await nextBatch())
      return null
    pine(x, between(-9.6, -7.6), between(2.2, 3.6))
  }

  // ———— In front of the line ————
  for (let x = -16; x < 20; x += 0.9) {
    if (Math.sin(x * 0.37) < -0.55)
      continue
    put('wood', new THREE.BoxGeometry(0.08, 0.6, 0.08), x, 0.3, 3.2)
    put('wood', new THREE.BoxGeometry(0.92, 0.05, 0.04), x + 0.45, 0.24, 3.2)
    put('wood', new THREE.BoxGeometry(0.92, 0.05, 0.04), x + 0.45, 0.48, 3.2)
    put('snow', new THREE.BoxGeometry(0.9, 0.04, 0.08), x + 0.45, 0.53, 3.2)
  }
  for (let i = 0; i < 26; i++)
    put('drift', new THREE.SphereGeometry(1, 9, 5).scale(between(0.6, 1.6), between(0.15, 0.32), between(0.5, 1)), between(-16, 20), 0.05, between(3.6, 7))
  for (let x = -15; x < 20; x += between(2.5, 4.5)) {
    if (rand() < 0.6)
      pine(x, between(5.4, 6.8), between(1.3, 2.2))
  }

  // ———— The overhead wire and its poles, on the near side ————
  const tramZ = 1.185
  const top = tram
    ? new THREE.Box3().setFromObject(tram).max.y
    : 2.4
  const wireY = top + 0.02
  const poleZ = 2.35
  for (let x = -16; x < 20; x += 5.5) {
    put('iron', new THREE.CylinderGeometry(0.045, 0.06, wireY + 0.3, 6), x, (wireY + 0.3) / 2, poleZ)
    put('iron', new THREE.BoxGeometry(0.04, 0.04, poleZ - tramZ + 0.15), x, wireY + 0.14, (poleZ + tramZ) / 2)
    put('iron', new THREE.BoxGeometry(0.02, 0.14, 0.02), x, wireY + 0.07, tramZ)
    put('snow', new THREE.CylinderGeometry(0.06, 0.07, 0.04, 6), x, wireY + 0.32, poleZ)
  }
  put('iron', new THREE.CylinderGeometry(0.014, 0.014, 40, 4), 2, wireY, tramZ, 0, 0, Math.PI / 2)

  // ———— Two more street lamps, up the street either way ————
  for (const [x, z] of [
    [-7.4, -3.1],
    [11.6, -3.3],
  ] as const) {
    put('iron', new THREE.CylinderGeometry(0.04, 0.06, 2.6, 6), x, 1.3, z)
    put('iron', new THREE.BoxGeometry(0.4, 0.04, 0.04), x + 0.18, 2.55, z)
    put('bulb', new THREE.SphereGeometry(0.09, 8, 6), x + 0.36, 2.45, z)
    const light = new THREE.PointLight(0xFF9A48, 5, 7, 1.6)
    light.position.set(x + 0.36, 2.3, z)
    group.add(light)
  }

  // one mesh per material
  for (const [key, list] of buckets) {
    if (performance.now() - batchStart >= 6 && !await nextBatch())
      return null
    const geo = mergeGeometries(list)
    for (const g of list)
      g.dispose()
    if (!geo)
      continue
    const mat = key.startsWith('wall')
      ? mats.walls[Number(key.slice(4))]!
      : mats[key as Exclude<Key, `wall${number}`>]
    const mesh = new THREE.Mesh(geo, mat)
    mesh.castShadow = key !== 'lit' && key !== 'dark' && key !== 'bulb'
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
