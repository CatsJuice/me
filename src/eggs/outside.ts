import type { Egg } from './types'
import * as T from 'three'
import { metropolis } from './outside-city'
import { studio } from './outside-room'
import { snapshots } from './snapshot'
import './outside.css'

const { smoothstep, lerp, clamp } = T.MathUtils
const focal = 1.1
const duration = 21

const outside: Egg = {
  id: 'outside',
  hint: 'eggHintOutside',
  touchHint: 'eggHintTouchOutside',
  stillHint: 'eggHintStillOutside',
  async start(stage) {
    const { width, height, reduced } = stage
    const origin = window.scrollY
    stage.untilRestored(() => window.scrollTo(0, origin))
    const aspect = width / height
    const pieces = stage.pieces()
    const avatar = new Image()
    avatar.src = '/imgs/catsjuice-avatar.jpg'
    const [shots] = await Promise.all([
      snapshots(pieces, stage.signal),
      avatar.decode(),
    ])
    if (stage.ended)
      return
    const sheet = document.createElement('canvas')
    sheet.width = width
    sheet.height = height
    const ctx = sheet.getContext('2d')!
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--c-bg')
    ctx.fillRect(0, 0, width, height)
    pieces.forEach(({ home: { x, y, w, h } }, i) => {
      const img = shots[i]
      if (img)
        ctx.drawImage(img, x - w / 2, y - h / 2, w, h)
    })
    const page = new T.CanvasTexture(sheet)
    page.colorSpace = T.SRGBColorSpace
    const face = new T.Texture(avatar)
    face.needsUpdate = true
    const renderer = new T.WebGLRenderer({ antialias: true })
    const canvas = renderer.domElement
    canvas.className = 'outside'
    canvas.setAttribute('aria-hidden', 'true')
    renderer.setPixelRatio(Math.min(stage.maxDpr, devicePixelRatio, 1.5))
    renderer.setSize(width, height)
    const scene = new T.Scene()
    const windowView = new T.WebGLRenderTarget(384, 256, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter })
    const repeat = new T.WebGLRenderTarget(canvas.width, canvas.height, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter })
    stage.untilRestored(() => {
      canvas.remove()
      scene.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Points) {
          o.geometry.dispose()
          if (o.material.map instanceof T.CanvasTexture && o.material.map !== page)
            o.material.map.dispose()
          o.material.dispose()
          if (o instanceof T.InstancedMesh)
            o.dispose()
        }
      })
      for (const resource of [
        windowView,
        repeat,
        page,
        face,
        renderer,
      ]) {
        resource.dispose()
      }
      renderer.forceContextLoss()
    })
    const end = 900 / Math.min(1, aspect)
    const { room, monitor, steam } = studio(aspect, page)
    const { city, uniforms } = metropolis(windowView.texture, face, end)
    scene.add(room, city)
    const camera = new T.PerspectiveCamera(2 * Math.atan(0.5 / focal) * 180 / Math.PI, aspect, 0.015, 8000)
    // Bake the occupied window first. The endpoint is the texture on the
    // next monitor, rendered with exactly the same lens and viewport.
    city.visible = false
    camera.aspect = 1.5
    camera.position.z = 5 + 4 * focal
    camera.updateProjectionMatrix()
    renderer.setRenderTarget(windowView)
    renderer.render(scene, camera)
    city.visible = true
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    const main = document.querySelector('main')!
    const rect = main.getBoundingClientRect()
    stage.style(main, {
      'transform': main.style.transform,
      'opacity': main.style.opacity,
      'transform-origin': `${width / 2 - rect.left}px ${height / 2 - rect.top}px`,
      'clip-path': `inset(${-rect.top}px ${rect.right - width}px ${rect.bottom - height}px ${-rect.left}px)`,
      'background': 'var(--c-bg)',
      'box-shadow': '0 0 0 100vmax var(--c-bg)',
    })
    function travelAt(t: number) {
      return t < 1.8
        ? t * smoothstep(t, 0, 1.8)
        : t > 18
          ? 20 - (20 - t) * smoothstep(20 - t, 0, 2)
          : t
    }
    function draw(travel: number, first: boolean, pageMix = first ? 1 : 0) {
      steam.uniforms.time!.value = reduced ? 0 : travel
      const z = focal * Math.exp(Math.min(travel, 7) * 0.237 + Math.max(0, travel - 7) / 13 * (Math.log(end / focal) - 7 * 0.237))
      const offset = smoothstep(z, 1.13, 1.68) * (1 - smoothstep(z, 3, 8))
      const drift = smoothstep(z, 6, 180) * (1 - smoothstep(z, 180, end))
      const x = -Math.min(0.6, aspect * 0.57) * offset + drift * 68
      const y = 0.41 * offset + drift * 61
      camera.position.set(x, y, z)
      camera.near = Math.max(0.015, z * 0.0006)
      camera.updateProjectionMatrix()
      city.visible = z >= 4.8
      room.visible = z < 90
      uniforms.reveal.value = smoothstep(z, end * 0.52, end * 0.96)
      monitor.material.map = first ? page : repeat.texture
      const scale = focal / z

      main.style.opacity = String(pageMix * (1 - smoothstep(z, 1.45, 2.6)))
      main.style.transform = `translate(${-x * height * scale}px,${y * height * scale}px) scale(${scale})`
      renderer.render(scene, camera)
    }
    renderer.setRenderTarget(repeat)
    draw(20, false)
    renderer.setRenderTarget(null)
    document.body.append(canvas)
    let time = reduced ? 6 : 0
    let goal = time
    let playing = !reduced
    let pointer: number | undefined
    let start = 0
    let moved = false
    const stops = [0, 6, 9, 14, 20]
    function move(delta: number) {
      playing = false
      if (reduced) {
        const i = stops.indexOf(goal)
        goal = stops[(i + Math.sign(delta) + stops.length) % stops.length]!
      }
      else {
        goal = Math.max(0, goal + delta)
      }
    }
    function toggle() {
      if (reduced)
        move(1)
      else playing = !playing
    }
    stage.on(window, 'wheel', (e) => {
      if (e.deltaY)
        move(clamp(e.deltaY * (e.deltaMode ? 16 : 1) * 0.009, -2, 2))
    })
    stage.on(window, 'keydown', (e) => {
      if (e.code === 'Space')
        toggle()
      else if (e.key === 'ArrowDown')
        move(1.2)
      else if (e.key === 'ArrowUp')
        move(-1.2)
      else return
      e.preventDefault()
    })
    stage.on(window, 'pointerdown', (e) => {
      if (e.target !== canvas || pointer !== undefined)
        return
      pointer = e.pointerId
      canvas.setPointerCapture(pointer)
      start = e.clientY
      moved = false
    })
    stage.on(window, 'pointermove', (e) => {
      if (e.pointerId !== pointer)
        return
      const d = start - e.clientY
      if (!moved && Math.abs(d) < 5)
        return
      if (!reduced || !moved)
        move(d * 12 / height)
      start = e.clientY
      moved = true
    })
    stage.on(window, 'pointerup', (e) => {
      if (e.pointerId !== pointer)
        return
      pointer = undefined
      if (!moved)
        toggle()
    })
    stage.on(window, 'pointercancel', () => {
      pointer = undefined
    })
    canvas.addEventListener('webglcontextlost', () => stage.end(), { signal: stage.signal })
    draw(time, true)
    let exiting = false
    stage.pacedFrame((dt) => {
      if (exiting)
        return
      if (playing)
        goal += dt
      if (time === goal)
        return
      time = reduced || Math.abs(goal - time) < 0.001
        ? goal
        : lerp(time, goal, 1 - Math.exp(-dt * 11))
      const phase = time % duration
      // Hold on the baked frame for the last second, then start pulling
      // away from that very same texture on the next monitor.
      if (phase >= 20)
        draw(0, false)
      else
        draw(travelAt(phase), time < duration)
    })
    return async (instant) => {
      if (instant || reduced || stage.skip.aborted)
        return
      exiting = true
      // The held city frame corresponds to the far end of the flight. Only
      // rewind this pass, even when we've already been through several loops.
      const from = travelAt(Math.min(time % duration, 20))
      const seconds = 0.42 + 0.36 * Math.sqrt(from)
      const chrome = document.querySelectorAll<HTMLElement>('.bar-name, .bar-actions > :not(#egg, #sound)')
      for (const el of chrome)
        stage.style(el, { 'visibility': 'visible', 'opacity': '0', 'pointer-events': 'none' })

      await new Promise<void>((resolve) => {
        let elapsed = 0
        stage.skip.addEventListener('abort', () => resolve(), { once: true })
        stage.frame((dt) => {
          elapsed += Math.min(dt, 0.05)
          const progress = smoothstep(elapsed, 0, seconds)
          // Spend more of the return beside the desk, where a small change
          // in distance moves the screen across most of the viewport.
          const travel = 6 * Math.expm1(Math.log1p(from / 6) * (1 - progress))
          const first = time < duration
          draw(travel, first, first
            ? 1
            : smoothstep(progress, 0, 0.85))
          const opacity = String(smoothstep(elapsed, seconds - 0.22, seconds))
          for (const el of chrome)
            el.style.opacity = opacity
          if (elapsed >= seconds)
            resolve()
        })
      })
    }
  },
}
export default outside
