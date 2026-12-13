import type { Stage } from './stage'
import type { Egg } from './types'
import * as THREE from 'three'
import { makeAtlas } from './back-atlas'
import { flight } from './fold-flight'
import { dust, gallery } from './fold-hall'
import { snapshots } from './snapshot'
import './fold.css'

const { clamp, lerp, smoothstep } = THREE.MathUtils
const quarter = Math.PI / 2

// Capture only the visible cards at their actual viewport coordinates. The
// same texture spans all five leaves so cuts through a card remain aligned.
async function sheet(stage: Stage, width: number, height: number) {
  const pieces = stage.pieces(['card', 'text'])
  const images = await snapshots(pieces, stage.signal)
  if (stage.ended)
    return
  const canvas = document.createElement('canvas')
  const scale = Math.min(devicePixelRatio, stage.maxDpr, 2048 / Math.max(stage.width, stage.height))
  canvas.width = stage.width * scale
  canvas.height = stage.height * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor
  ctx.fillRect(0, 0, stage.width, stage.height)
  pieces.forEach(({ home: { x, y, w, h } }, i) => {
    const img = images[i]
    if (img)
      ctx.drawImage(img, x - w / 2, y - h / 2, w, h)
  })
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const materials: THREE.MeshBasicMaterial[] = []
  const group = new THREE.Group()
  group.position.y = -5
  const depth = height * 0.54
  function leaf(x: number, z: number, w: number, d: number, pivotX: number, pivotZ: number) {
    const geometry = new THREE.PlaneGeometry(w, d)
    const uv = geometry.attributes.uv!
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 0.5 + (x + (uv.getX(i) - 0.5) * w) / width, 0.5 + (-z + (uv.getY(i) - 0.5) * d) / height)
    }
    geometry.rotateX(-quarter)
    geometry.translate(x - pivotX, 0, z - pivotZ)
    const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, transparent: true })
    materials.push(material)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(pivotX, 0, pivotZ)
    group.add(mesh)
    return mesh
  }
  leaf(0, 0, 10, depth, 0, 0)
  const wings = [-1, 1].map(sign => leaf(sign * (width + 10) / 4, 0, width / 2 - 5, height, sign * 5, 0))
  const ends = [-1, 1].map(sign => leaf(0, sign * (height + depth) / 4, 10, (height - depth) / 2, 0, sign * depth / 2))
  return {
    group,
    update(t: number) {
      group.visible = t < 0.94
      for (const material of materials)
        material.opacity = 1 - smoothstep(t, 0.61, 0.94)
      const bend = smoothstep(t, 0.04, 0.58)
      const roof = smoothstep(t, 0.38, 0.81)
      wings.forEach((wing, i) => {
        wing.rotation.z = (i * 2 - 1) * quarter * bend
        wing.material.color.setScalar(1 - (0.22 + i * 0.22) * bend)
        wing.scale.x = lerp(1, 20 / (width - 10), bend)
      })
      ends.forEach((end, i) => {
        end.rotation.x = (1 - i * 2) * quarter * (bend + (i ? 0 : roof))
        end.position.y = i
          ? 0
          : 10 * roof
        end.material.color.setScalar(1 - 0.35 * bend)
        end.scale.z = lerp(1, 2 * Math.min(depth, 8) / (height - depth), bend)
      })
    },
    dispose() {
      for (const child of group.children)
        (child as THREE.Mesh).geometry.dispose()
      materials.forEach(material => material.dispose())
      texture.dispose()
    },
  }
}

const fold: Egg = {
  id: 'fold',
  hint: 'eggHintFold',
  touchHint: 'eggHintTouchFold',
  hintDelay: 2.5,
  async start(stage) {
    const aspect = stage.width / stage.height
    const width = aspect < 1
      ? 16
      : 20
    const height = width / aspect
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
    if (!context)
      return stage.end()
    const renderer = new THREE.WebGLRenderer({ canvas, context })
    renderer.setPixelRatio(Math.min(stage.maxDpr, devicePixelRatio, 1.5))
    renderer.setSize(stage.width, stage.height, false)
    canvas.className = 'fold-space'
    canvas.setAttribute('aria-hidden', 'true')
    stage.untilRestored(() => {
      canvas.remove()
      renderer.dispose()
      renderer.forceContextLoss()
    })
    canvas.addEventListener('webglcontextlost', () => stage.end(), { signal: stage.signal })
    const scene = new THREE.Scene()
    const horizon = new THREE.Color(0xFFF3D1)
    const paper = new THREE.Color(getComputedStyle(document.body).backgroundColor)
    const sky = paper.clone()
    scene.background = sky
    const camera = new THREE.PerspectiveCamera(72, aspect, 0.04, 160)
    const atlas = makeAtlas(stage)
    const photos = new THREE.CanvasTexture(atlas.canvas)
    photos.anisotropy = 4
    const walls = [0, 1, 2, 3].map(side => gallery(atlas, side, photos))
    scene.add(...walls)
    stage.untilRestored(() => {
      for (const wall of walls) {
        wall.geometry.dispose()
        wall.material.dispose()
        wall.dispose()
      }
      photos.dispose()
    })
    const page = stage.reduced
      ? undefined
      : await sheet(stage, width, height)
    if (stage.ended)
      return
    if (page) {
      scene.add(page.group)
      stage.untilRestored(page.dispose)
    }
    const particles = stage.reduced
      ? null
      : dust()
    if (particles) {
      scene.add(particles.cloud)
      stage.untilRestored(particles.dispose)
    }
    const sound = stage.sfx()
    const drive = flight(stage, renderer, scene, camera)
    let dirty = true
    void atlas.ready.then(() => {
      if (!stage.ended) {
        photos.needsUpdate = true
        dirty = true
      }
    })
    let intro = stage.reduced ? 1 : 0
    let leaving = false
    let exitTime = 0
    let travel = 0
    let clock = 0
    let extra = 0
    let roll = 0
    let from = 0
    let goal = 0
    let turn = 1
    let yaw = 0
    let pitch = 0
    let lookX = 0
    let lookY = 0
    let hovered = -1
    const pointer = new THREE.Vector2()
    const ray = new THREE.Raycaster()
    const axis = new THREE.Vector3(0, 0, 1)
    // Intersect the four infinite supporting planes, independent of the
    // decorative relief and the moving seam between neighbouring bays.
    function pick(e: PointerEvent) {
      pointer.set(e.clientX / stage.width * 2 - 1, 1 - e.clientY / stage.height * 2)
      ray.setFromCamera(pointer, camera)
      const { origin: p, direction: d } = ray.ray
      const tx = d.x
        ? (Math.sign(d.x) * 5 - p.x) / d.x
        : Infinity
      const ty = d.y
        ? (Math.sign(d.y) * 5 - p.y) / d.y
        : Infinity
      return tx < ty
        ? (d.x > 0
            ? 1
            : 3)
        : (d.y > 0
            ? 2
            : 0)
    }
    // Crossing the drag threshold before the hold delay commits to looking.
    // After ignition the same pointer can steer without cutting the throttle.
    const delay = 300
    let drag: { start: number, boost: boolean, id: number, x: number, y: number, yaw: number, pitch: number, moved: boolean } | undefined
    canvas.addEventListener('pointerdown', (e: PointerEvent) => {
      if (leaving || intro < 1 || drag || e.button !== 0)
        return
      canvas.setPointerCapture(e.pointerId)
      drag = {
        start: performance.now(),
        boost: false,
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        yaw: lookX,
        pitch: lookY,
        moved: false,
      }
      hovered = -1
    }, { signal: stage.signal })
    function checkHold() {
      if (drag && !drag.boost && !drag.moved && performance.now() - drag.start >= delay) {
        drag.boost = true
        sound.spacePing()
      }
    }
    canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal: stage.signal })
    canvas.addEventListener('pointermove', (e: PointerEvent) => {
      if (leaving)
        return
      if (!drag) {
        hovered = pick(e)
      }
      else if (drag.id === e.pointerId) {
        checkHold()
        const dx = e.clientX - drag.x
        const dy = e.clientY - drag.y
        drag.moved ||= Math.hypot(dx, dy) > (e.pointerType === 'touch'
          ? 11
          : 5)
        if (drag.moved) {
          lookX = drag.yaw + dx * 3 / stage.width
          lookY = clamp(drag.pitch + dy * 2.5 / stage.height, -1.38, 1.38)
        }
      }
      dirty = true
    }, { signal: stage.signal })
    function release() {
      drag = undefined
      dirty = true
    }
    function cancelPointer(e: PointerEvent) {
      if (drag?.id === e.pointerId)
        release()
    }
    canvas.addEventListener('lostpointercapture', cancelPointer, { signal: stage.signal })
    canvas.addEventListener('pointercancel', cancelPointer, { signal: stage.signal })
    stage.on(window, 'blur', release)
    stage.on(document, 'visibilitychange', release)
    canvas.addEventListener('pointerleave', () => {
      hovered = -1
      dirty = true
    }, { signal: stage.signal })
    canvas.addEventListener('pointerup', (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId || leaving)
        return
      checkHold()
      if (!drag.moved && !drag.boost) {
        const angle = pick(e) * quarter
        from = roll
        goal = angle + Math.round((roll - angle) / (2 * Math.PI)) * 2 * Math.PI
        turn = 0
        lookX = lookY = 0
        sound.swish()
        dirty = true
      }
      release()
    }, { signal: stage.signal })
    function draw(dt: number) {
      checkHold()
      if (stage.reduced && !dirty && !drag?.boost)
        return
      dirty = false
      intro = leaving
        ? clamp((exitTime - performance.now()) * 0.00115, 0, 1)
        : Math.min(intro + dt * 0.36, 1)
      const k = smoothstep(intro, 0.17, 1)
      const settle = smoothstep(intro, 0.58, 1)
      const follow = stage.reduced
        ? 1
        : 1 - Math.exp(-dt * 11)
      yaw = lerp(yaw, lookX, follow)
      pitch = lerp(pitch, lookY, follow)
      if (turn < 1) {
        turn = stage.reduced
          ? 1
          : Math.min(1, turn + dt * 0.89)
        roll = lerp(from, goal, smoothstep(turn, 0, 1))
        if (turn === 1 && !leaving) {
          roll %= 2 * Math.PI
          sound.land()
        }
      }
      const lift = Math.sin(Math.PI * turn)
      // Speed has no ceiling. Only the visual effects saturate. Keep the
      // camera sway on its own clock so fast travel never shakes the view.
      if (drag?.boost) {
        extra += dt * 6.4
      }
      else {
        extra = stage.reduced || extra < 0.03
          ? 0
          : extra * Math.exp(-dt * 2.75)
      }
      const rush = stage.reduced
        ? 0
        : extra / (extra + 12) * settle
      const cruise = stage.reduced
        ? 0
        : 1.22 + lift * 9
      const distance = dt * settle * (cruise + extra)
      travel = (travel + distance) % 120
      clock += dt * settle * cruise
      particles?.update(dt, roll, distance, lift, settle, rush)
      camera.fov = 72 + settle * (lift * 12 + (aspect < 1
        ? 15
        : 0)) + rush * 27
      camera.updateProjectionMatrix()
      const start = height / (2 * Math.tan(Math.PI / 5)) - 5
      const rise = height * 0.23 * Math.sin(Math.PI * smoothstep(intro, 0, 0.67))
      camera.position.set(
        0.52 * Math.sin(clock * 0.31) * settle * (1 - rush),
        lerp(start, -1.54 + lift * 1.4 + rush * 1.25, k) + rise,
        height * 0.13 * Math.sin(k * Math.PI),
      )
      camera.position.applyAxisAngle(axis, roll)
      camera.rotation.set(0, 0, roll + 0.095 * Math.sin(k * Math.PI), 'ZXY')
      camera.rotateY((yaw + 0.12 * Math.cos(clock * 0.24) * (1 - rush)) * settle)
      camera.rotateX(lerp(-quarter, 0.065 + pitch + 0.045 * Math.sin(clock * 0.35), k))
      page?.update(intro)
      sky.lerpColors(paper, horizon, smoothstep(intro, 0.08, 0.76))
      // Portrait screens need a higher starting camera. Keep the ceiling
      // outside its path until the camera has descended into the nave.
      const radius = Math.max(
        5 + (1 - smoothstep(intro, 0.36, 0.96)) * 15,
        Math.abs(camera.position.y) + 3,
        Math.abs(camera.position.x) + 3,
      )
      walls.forEach((wall, side) => {
        const u = wall.material.uniforms
        wall.visible = intro > 0.28
        wall.position.set(radius * Math.sin(side * quarter), -radius * Math.cos(side * quarter), 0)
        u.travel!.value = travel
        u.rush!.value = rush
        u.phase!.value = (intro - 0.28) * 3.1
        u.pulse!.value = stage.reduced ? 0 : lift
        u.focus!.value = lerp(u.focus!.value, Number(side === hovered), follow)
        u.gravity!.value = Math.max(0, Math.cos(roll - side * quarter))
      })
      drive(leaving ? 0 : extra, rush)
    }
    draw(0)
    document.body.append(canvas)
    stage.frame(draw)
    return async (instant) => {
      leaving = true
      release()
      exitTime = performance.now() + intro * 1000 / 1.15
      // Unfold relative to the current floor, even after several full turns.
      if (page) {
        page.group.rotation.z = roll
        page.group.position.applyAxisAngle(axis, roll)
      }
      from = goal = roll
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw))
      lookX = lookY = 0
      if (!instant)
        await stage.wait(intro / 1.15 + 0.04)
    }
  },
}

export default fold
