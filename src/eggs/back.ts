import type { WindowPane } from './back-lattice'
import type { Stage } from './stage'
import type { Egg } from './types'
import * as THREE from 'three'
import { locale } from '../core/i18n'
import { videoExtension } from '../core/video'
import { makeAtlas } from './back-atlas'
import { period, wrap } from './back-lattice'
import { space } from './back-space'
import './back.css'

const { clamp, euclideanModulo, lerp, smoothstep } = THREE.MathUtils

function panel(className: string, parent = document.body): HTMLDivElement {
  const div = document.createElement('div')
  div.className = className
  parent.append(div)
  return div
}

/**
 * The live page and the space are the two sides of the same panel.
 * Rotate the visible portion of main about the viewport, even halfway down a long page.
 */
function flip(stage: Stage, space: HTMLElement): (instant: boolean) => Promise<void> {
  const front = panel('back-sheet')
  const page = document.querySelector<HTMLElement>('main')!
  const rect = page.getBoundingClientRect()
  stage.style(page, {
    'position': 'relative',
    'z-index': '2',
    'backface-visibility': 'hidden',
    'transform-origin': `${stage.width / 2 - rect.left}px ${stage.height / 2 - rect.top}px`,
    'clip-path': `inset(${Math.max(0, -rect.top)}px 0 ${Math.max(0, rect.bottom - stage.height)}px 0)`,
  })
  const turns: Animation[] = []
  stage.untilRestored(() => {
    for (const anim of turns)
      anim.cancel()
    front.remove()
  })
  if (!stage.reduced) {
    for (const el of [front, page, space]) {
      const frames = [0, 0.5, 1].map((k) => {
        const tilt = k === 0.5
          ? 1
          : 0
        const angle = (el === space
          ? 180
          : 0) - 180 * k
        return { transform: `perspective(${stage.width * 1.75}px) scale(${1 - 0.22 * tilt}) rotateZ(${-3 * tilt}deg) rotateY(${angle}deg)` }
      })
      turns.push(el.animate(frames, { duration: 1000, fill: 'both', easing: 'cubic-bezier(0.77, 0, 0.175, 1)' }))
    }
  }
  return async (instant) => {
    if (instant || !turns.length || Number(turns[0]!.currentTime) === 0)
      return
    for (const anim of turns)
      anim.updatePlaybackRate(-1.5)
    for (const anim of turns)
      anim.play()
    await Promise.race([
      stage.wait(0.7),
      turns[0]!.finished.catch(() => {}),
    ])
  }
}

type Scene = NonNullable<ReturnType<typeof space>>

// Intersect the three families of axis-aligned panes without allocating a
// matrix or testing individual triangles for each instance.
function pick({ panes, camera, uniforms, blocked }: Scene, ray: THREE.Ray): WindowPane | null {
  const d = ray.direction
  let nearest = 24
  let hit: WindowPane | null = null
  for (const pane of panes) {
    const { center, right, up } = pane
    const z = wrap(center.z + uniforms.travel.value)
    if (Math.abs(z) > nearest + 3)
      continue
    const x = center.x - camera.position.x
    const y = center.y - camera.position.y
    const t = right.z
      ? x / d.x
      : up.z
        ? y / d.y
        : z / d.z
    if (!(t > 0 && t < nearest))
      continue
    const dz = t * d.z - z
    if (Math.abs((t * d.x - x) * right.x + dz * right.z) > right.lengthSq() / 2
      || Math.abs((t * d.y - y) * up.y + dz * up.z) > up.lengthSq() / 2) {
      continue
    }
    nearest = t
    hit = pane
  }
  return hit && !blocked(ray, uniforms.travel.value, nearest)
    ? hit
    : null
}

// Lift a window out of the lattice in world space. Retain the poster if the
// project movie is unavailable. Only the selected window owns a decoder.
function inspect(stage: Stage, scene: Scene, pane: WindowPane, caption: HTMLElement) {
  const { camera, uniforms: u } = scene
  const { tile } = pane
  const from = pane.center.clone()
  from.z = wrap(from.z + u.travel.value)
  const to = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).add(camera.position)
  const right = pane.right.clone().normalize()
  const up = pane.up.clone().normalize()
  const normal = new THREE.Vector3().crossVectors(right, up)
  if (normal.dot(camera.position.clone().sub(from)) < 0) {
    normal.negate()
    right.negate()
  }
  const start = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, normal))
  const width = Math.min(camera.aspect * 0.88, 0.98) * 2 * Math.tan(camera.fov * Math.PI / 360)
  const center = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  let progress = 0
  let closing = false
  u.selected.value = pane.id
  u.hover.value = -1
  caption.textContent = tile.name + (locale() === 'zh'
    ? '　·　轻点返回'
    : '   ·   Tap to return')
  const cover = tile.kind === 'project'
    ? tile.el.querySelector<HTMLElement>('.cover')
    : null
  const src = cover && ((stage.dark && cover.dataset.videoDark) || cover.dataset.videoLight)
  const movie = src && !stage.reduced
    ? document.createElement('video')
    : null
  if (movie) {
    movie.crossOrigin = 'anonymous'
    movie.loop = movie.muted = movie.playsInline = true
    // Use the CORS cache key shared with the claw machine's screen.
    movie.src = src + videoExtension() + (src?.startsWith('http')
      ? '?gl'
      : '')
    u.detail.value = new THREE.VideoTexture(movie)
    syncVideo()
    document.addEventListener('visibilitychange', syncVideo)
  }
  else {
    u.detail.value = new THREE.CanvasTexture(tile.detail())
  }
  function syncVideo(): void {
    if (closing || !movie)
      return
    if (document.hidden)
      movie.pause()
    else
      void movie.play().catch(() => {})
  }
  function dispose(): void {
    if (movie) {
      movie.pause()
      document.removeEventListener('visibilitychange', syncVideo)
      movie.removeAttribute('src')
      movie.load()
    }
    u.detail.value?.dispose()
    u.detail.value = null
    u.showDetail.value = u.focus.value = 0
    u.selected.value = -1
    caption.hidden = true
  }
  return {
    get settled() { return progress === 1 && !closing },
    get playing() { return movie && !movie.paused && !movie.error },
    close() {
      closing = true
      movie?.pause()
    },
    update(dt: number): boolean {
      progress = clamp(progress + (closing
        ? -1
        : 1) * (stage.reduced
        ? 1
        : dt * 1.65), 0, 1)
      if (!progress && closing) {
        dispose()
        return false
      }
      const k = smoothstep(progress, 0, 1)
      const w = lerp(pane.right.length(), width, k)
      u.lift.value.compose(center.lerpVectors(from, to, k), rotation.slerpQuaternions(start, camera.quaternion, k), scale.set(w, w * 0.75, 1))
      u.focus.value = k
      u.showDetail.value = Number((!movie || movie.readyState >= 2) && k > 0.96)
      caption.hidden = k < 0.96
      return true
    },
    dispose,
  }
}

const back: Egg = {
  id: 'back',
  hint: 'eggHintBack',
  touchHint: 'eggHintTouchBack',
  start(stage) {
    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer back-space'
    canvas.setAttribute('aria-hidden', 'true')
    document.body.append(canvas)
    stage.untilRestored(() => canvas.remove())
    const atlas = makeAtlas(stage)
    const scene = space(stage, canvas, atlas)
    if (!scene)
      return stage.end()
    const { camera, uniforms: u, render } = scene
    const yawRange = camera.aspect < 1
      ? 0.14
      : 0.32
    const caption = panel('back-caption')
    caption.hidden = true
    const sound = stage.sfx()
    let selection: ReturnType<typeof inspect> | null = null
    let leaving = false
    let paused = stage.reduced
    let dirty = true
    let distance = 0
    let impulse = 0
    let yaw = 0
    let pitch = 0
    let turn = 0
    let tilt = 0
    let drift = 0
    let hovering = false
    let drag: { id: number, x: number, y: number, moved: boolean } | null = null
    const pointer = new THREE.Vector2()
    const ray = new THREE.Raycaster()
    stage.untilRestored(() => {
      selection?.dispose()
      scene.dispose()
      caption.remove()
    })
    canvas.addEventListener('webglcontextlost', () => stage.end(), { signal: stage.signal })
    void atlas.ready.then(() => {
      if (!stage.ended) {
        scene.texture.needsUpdate = true
        dirty = true
      }
    })
    function aim(e: PointerEvent): void {
      pointer.set(e.clientX * 2 / stage.width - 1, 1 - e.clientY * 2 / stage.height)
    }
    const target = (): WindowPane | null => {
      ray.setFromCamera(pointer, camera)
      return pick(scene, ray.ray)
    }
    function move(amount: number): void {
      if (selection)
        selection.close()
      else if (stage.reduced)
        distance += amount
      else
        impulse = clamp(impulse + amount, -12, 12)
      dirty = true
    }
    stage.on(window, 'wheel', (e) => {
      if (!leaving && !e.ctrlKey)
        move(clamp(e.deltaY * (e.deltaMode ? 0.4 : 0.018), -5, 5))
    }, { passive: true })
    stage.on(window, 'pointerdown', (e) => {
      if (e.target !== canvas || leaving || !e.isPrimary || e.button)
        return
      canvas.setPointerCapture(e.pointerId)
      drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        moved: false,
      }
    })
    stage.on(window, 'pointermove', (e) => {
      if (leaving || !e.isPrimary)
        return
      hovering = e.pointerType === 'mouse' && e.target === canvas
      dirty = true
      aim(e)
      if (selection || !drag || drag.id !== e.pointerId)
        return
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 5)
        return
      drag.moved = true
      drag.x = e.clientX
      drag.y = e.clientY
      yaw = clamp(yaw + dx * 3 / stage.width, -1.12, 1.52)
      if (e.pointerType === 'touch')
        move(-dy * 18 / stage.height)
      else
        pitch = clamp(pitch + dy * 2.3 / stage.height, -1.29, 1.04)
    })
    stage.on(window, 'pointerup', (e) => {
      if (leaving || drag?.id !== e.pointerId)
        return
      const tap = !drag.moved
      drag = null
      dirty = true
      if (selection) {
        selection.close()
        return
      }
      if (tap) {
        aim(e)
        const pane = target()
        if (pane) {
          impulse = 0
          selection = inspect(stage, scene, pane, caption)
          sound.spacePing()
        }
      }
    })
    const release = (): void => {
      drag = null
      hovering = false
      dirty = true
    }
    stage.on(window, 'pointercancel', release)
    stage.on(window, 'blur', release)
    stage.on(window, 'keydown', (e) => {
      if (leaving || e.altKey || e.ctrlKey || e.metaKey)
        return
      switch (e.code) {
        case 'ArrowUp':
        case 'KeyW':
          move(2.7)
          break
        case 'ArrowDown':
        case 'KeyS':
          move(-2.7)
          break
        case 'ArrowLeft':
        case 'KeyA':
          yaw = Math.min(1.52, yaw + 0.16)
          break
        case 'ArrowRight':
        case 'KeyD':
          yaw = Math.max(-1.12, yaw - 0.16)
          break
        case 'Space':
          if (e.target instanceof HTMLButtonElement && e.target.id === 'sound')
            return
          if (!e.repeat && !stage.reduced)
            paused = !paused
          break
        default: return
      }
      dirty = true
      e.preventDefault()
    })

    function draw(dt: number): void {
      if (leaving || (!dirty && (stage.reduced || (selection?.settled && !selection.playing))))
        return
      dirty = false
      u.time.value += stage.reduced ? 0 : dt
      if (selection) {
        if (!selection.update(dt))
          selection = null
      }
      else {
        const follow = stage.reduced
          ? 1
          : 1 - Math.exp(-7 * dt)
        const step = impulse * (1 - Math.exp(-4.6 * dt))
        impulse -= step
        if (!paused && !drag)
          drift += dt
        distance += step + (!paused && !drag
          ? dt * 0.82
          : 0)
        const parallax = hovering && !drag && !stage.reduced
          ? 1
          : 0
        turn = lerp(turn, yaw - pointer.x * 0.105 * parallax, follow)
        tilt = lerp(tilt, pitch + pointer.y * 0.095 * parallax, follow)
        const motion = clamp(Math.abs(impulse) / 6, 0, 1)
        u.speed.value = motion
        u.travel.value = euclideanModulo(distance, period)
        camera.position.set(0.26 + 0.48 * Math.sin(drift * 0.31) - 0.5 * turn, -0.4 * Math.cos(drift * 0.43) + 0.46 * tilt, 0)
        camera.rotation.set(0.14 * Math.cos(drift * 0.31) + tilt, -yawRange * Math.cos(drift * 0.24) + turn, 0.24 * Math.cos(drift * 0.19), 'YXZ')
        camera.updateMatrixWorld()
        u.hover.value = hovering && !drag
          ? target()?.id ?? -1
          : -1
      }
      const cursor = drag?.moved
        ? 'grabbing'
        : selection
          ? 'zoom-out'
          : u.hover.value >= 0
            ? 'zoom-in'
            : 'grab'
      if (canvas.style.cursor !== cursor)
        canvas.style.cursor = cursor
      sound.space(selection ? 0 : u.speed.value, distance)
      render()
      if (canvas.hidden)
        canvas.hidden = false
    }
    if (stage.reduced)
      canvas.hidden = true
    const reverse = flip(stage, canvas)
    sound.swish()
    // Avoid drawing the back for the first half turn. Compile and upload
    // separately so first use doesn't stall the click or the flip.
    scene.prepare()
    let elapsed = 0
    stage.pacedFrame((dt) => {
      elapsed += dt
      if (stage.reduced || elapsed >= 0.44)
        draw(dt)
      else if (elapsed >= 0.18 && dirty)
        draw(0)
    }, () => stage.maxDpr === 1 || selection?.settled
      ? 30
      : 60)
    return async (instant) => {
      leaving = true
      caption.hidden = true
      if (!instant)
        sound.swish()
      await reverse(instant)
    }
  },
}

export default back
