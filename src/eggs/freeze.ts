import type { Egg } from './types'
import * as T from 'three'
import { springAt, springDuration } from '../core/spring'
import { atmosphere, crystal, highlights, lighting, splinter } from './freeze-optics'
import { snapshots } from './snapshot'

const { clamp, smoothstep } = T.MathUtils
const frames = 240
const peak = 156

// Critical damping keeps the timeline monotonic, even during the slow tail.
const burst = { response: 2, damping: 1 }
const restore = { response: 0.76, damping: 1 }
const burstTime = springDuration(burst)
const restoreTime = springDuration(restore)

const freeze: Egg = {
  id: 'freeze',
  hint: 'eggHintFreeze',
  touchHint: 'eggHintTouchFreeze',
  hintDelay: burstTime,
  async start(stage) {
    const { width: w, height: h, reduced } = stage
    const pieces = stage.pieces(['card', 'text'])
    const images = await snapshots(pieces, stage.signal)
    if (stage.ended)
      return
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
    if (!context)
      return stage.end()
    canvas.style.cssText = 'position:fixed;inset:0;z-index:30;touch-action:none;cursor:grab;opacity:0'
    document.body.append(canvas)
    const renderer = new T.WebGLRenderer({ canvas, context })
    renderer.setPixelRatio(Math.min(stage.maxDpr, devicePixelRatio, 1.5))
    renderer.setSize(w, h)
    const frame = new T.WebGLRenderTarget(Math.round(canvas.width * 0.75), Math.round(canvas.height * 0.75))
    const scene = new T.Scene()
    const unit = Math.min(w, h)
    const distance = h * 1.08
    const camera = new T.PerspectiveCamera(2 * Math.atan(h / (2 * distance)) * 180 / Math.PI, w / h, 1, h * 9)
    const bar = document.querySelector<HTMLElement>('.bar')!
    stage.style(bar, { filter: bar.style.filter })
    const textures: T.Texture[] = []
    stage.untilRestored(() => {
      scene.traverse((object) => {
        if (object instanceof T.Mesh || object instanceof T.Points) {
          object.geometry.dispose()
          object.material.dispose()
          if (object instanceof T.InstancedMesh)
            object.dispose()
        }
      })
      textures.forEach(t => t.dispose())
      frame.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    })
    canvas.addEventListener('webglcontextlost', () => stage.end(), { signal: stage.signal })
    const light = lighting()
    scene.add(atmosphere(light))
    let seed = 127
    function random() {
      seed = seed * 16807 % 2147483647
      return seed / 2147483647
    }
    const signed = () => random() * 2 - 1
    const pose: ((time: number) => void)[] = []
    // Pixel coordinates at t=0 project exactly onto the measured DOM boxes.
    pieces.forEach(({ home, el }, i) => {
      const shot = images[i]
      if (!shot)
        return
      const map = new T.CanvasTexture(shot)
      textures.push(map)
      map.colorSpace = T.SRGBColorSpace
      map.anisotropy = 4
      const material = new T.MeshBasicMaterial({
        map,
        side: T.DoubleSide,
        alphaTest: 0.02,
        transparent: true,
      })
      if (!stage.dark) {
        const cover = el.querySelector('.cover')
        const cutoff = cover
          ? 1 - cover.getBoundingClientRect().height / home.h
          : 1
        material.onBeforeCompile = (shader) => {
          shader.uniforms.caption = { value: cutoff }
          shader.fragmentShader = `uniform float caption;\n${shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n if(vMapUv.y < caption) diffuseColor.rgb = vec3(.95);')}`
        }
      }
      const pane = new T.Mesh(new T.PlaneGeometry(home.w, home.h), material)
      scene.add(pane)
      const x = home.x - w / 2
      const y = h / 2 - home.y
      const angle = Math.atan2(y, x)
      const z = (signed() * 0.59 - 0.08) * unit
      const twist = signed() * 0.62
      const tilt = signed() * 0.87
      const radial = (0.11 + random() * 0.13) * unit
      pose.push((t) => {
        pane.position.set(x + radial * Math.cos(angle) * t, y + radial * Math.sin(angle) * t - unit * 0.077 * t * t, z * t)
        pane.rotation.set(tilt * t, -Math.cos(angle) * t * 0.85, twist * t)
      })
    })

    const glass = new T.Group()
    scene.add(glass)
    const lens = crystal(frame, canvas, light)
    const dummy = new T.Object3D()
    const shardCount = 155
    const { stars, tips } = highlights(shardCount, canvas.height / Math.sqrt(renderer.getPixelRatio()), light)
    const tip = new T.Vector3()
    glass.add(stars)
    function spray(geometry: T.BufferGeometry, count: number, water: boolean) {
      const batch = new T.InstancedMesh(geometry, lens, count)
      batch.frustumCulled = false
      glass.add(batch)
      const paths = Array.from({ length: count }, () => {
        const a = random() * Math.PI * 2
        const r = (0.18 + random() ** 1.4 * 1.18) * unit
        const size = unit * (water
          ? 0.003 + random() ** 5 * 0.037
          : 0.012 + random() ** 3 * 0.115)
        return {
          x: Math.cos(a) * r,
          y: Math.sin(a) * r * 0.75,
          z: signed() * unit * 1.14,
          a,
          size,
          spin: signed() * 4,
          twist: signed() * 3,
          stretch: 0.55 + random() * 0.55,
        }
      })
      // The larger drops shed a pair of smaller beads along the same path.
      const parents = water
        ? paths.filter(p => p.size > unit * 0.017)
        : []
      const beads = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), lens, parents.length * 2)
      beads.frustumCulled = false
      glass.add(beads)
      pose.push((t) => {
        paths.forEach(({ x, y, z, a, size, spin, twist, stretch }, i) => {
          dummy.position.set(x * t, y * t - unit * 0.066 * t * t, z * t)
          dummy.rotation.set(t * spin, t * twist, a - Math.PI / 2 + t * twist * 0.32)
          const s = size * Math.min(1, t * 4)
          dummy.scale.set(s * stretch, s, s * stretch)
          dummy.updateMatrix()
          batch.setMatrixAt(i, dummy.matrix)
          if (!water) {
            tip.set(-0.15, 0.99, 0.052).applyMatrix4(dummy.matrix)
            tips.setXYZ(i, tip.x, tip.y, tip.z)
          }
        })
        batch.instanceMatrix.needsUpdate = true
        if (!water) {
          tips.needsUpdate = true
          stars.material.uniforms.intensity!.value = smoothstep(t, 0.12, 0.45)
        }
        parents.forEach(({ x, y, z, size }, i) => {
          for (let j = 0; j < 2; j++) {
            const lag = 1 - size * (1.55 + j * 0.86) / Math.hypot(x, y, z)
            dummy.position.set(x * lag * t, y * lag * t - unit * 0.066 * t * t, z * lag * t)
            dummy.scale.setScalar(size * (0.28 - j * 0.15) * Math.min(1, t * 4))
            dummy.updateMatrix()
            beads.setMatrixAt(i * 2 + j, dummy.matrix)
          }
        })
        beads.instanceMatrix.needsUpdate = true
      })
    }
    spray(splinter(), shardCount, false)
    spray(new T.IcosahedronGeometry(1, 3), 230, true)

    // Dense annular wavefront, with slower dust trailing in radial streamers.
    const offsets: number[] = []
    const colors: number[] = []
    for (let i = 0; i < 10500; i++) {
      const a = random() * Math.PI * 2
      const wave = i < 5000
      const r = wave
        ? 0.43 + signed() ** 3 * 0.055
        : random() ** 0.6 * 1.4
      const y = r * Math.sin(a)
      offsets.push(r * Math.cos(a), y * 0.72, wave
        ? y * 0.7 + signed() ** 3 * 0.034
        : signed() * 1.18)
      const power = random() ** 3
      const tint = random() < 0.28
        ? light.accent.value
        : light.rim.value
      colors.push(tint.r * power, tint.g * power, tint.b * power)
    }
    const dust = new T.Points(new T.BufferGeometry(), new T.PointsMaterial({
      size: 0.0045,
      vertexColors: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }))
    dust.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        float d = length(gl_PointCoord - .5);
        diffuseColor.a *= 1. - smoothstep(.08, .5, d);
      `)
    }
    dust.geometry.setAttribute('position', new T.Float32BufferAttribute(offsets, 3))
    dust.geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    scene.add(dust)
    pose.push((t) => {
      dust.scale.setScalar(unit * t)
      dust.material.size = 0.0045 * unit * t
      dust.rotation.z = t * 0.28
    })

    let yaw = 0
    let pitch = 0
    let travel = 0
    let cursor = reduced ? peak : 0
    let opening = !reduced
    let exiting = false
    let dirty = true
    const keys = new Set<string>()
    function seek(value: number) {
      opening = false
      cursor = clamp(value, 0, frames)
      dirty = true
    }
    stage.on(window, 'wheel', (e: WheelEvent) => {
      if (e.ctrlKey)
        fly(e.deltaY * 0.003)
      else
        seek(cursor + e.deltaY * (e.deltaMode ? 4 : 0.12))
    })
    function fly(delta: number) {
      travel = clamp(travel + delta, -1.1, 1.42)
      dirty = true
    }
    stage.on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey)
        return
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        seek(Math.round(cursor) + (e.code === 'ArrowLeft'
          ? -1
          : 1))
      }
      if (e.code === 'KeyW' || e.code === 'KeyS')
        keys.add(e.code)
    })
    stage.on(window, 'keyup', (e: KeyboardEvent) => keys.delete(e.code))
    const pointers = new Map<number, PointerEvent>()
    function release(e: PointerEvent) {
      pointers.delete(e.pointerId)
      if (!pointers.size)
        canvas.style.cursor = 'grab'
    }
    stage.on(window, 'blur', () => {
      keys.clear()
      pointers.clear()
    })
    canvas.addEventListener('pointerdown', (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, e)
      canvas.style.cursor = 'grabbing'
    }, { signal: stage.signal })
    canvas.addEventListener('lostpointercapture', release, { signal: stage.signal })
    canvas.addEventListener('pointermove', (e: PointerEvent) => {
      const last = pointers.get(e.pointerId)
      if (!last)
        return
      pointers.set(e.pointerId, e)
      const dx = e.clientX - last.clientX
      const dy = e.clientY - last.clientY
      const other = Array.from(pointers.values()).find(p => p.pointerId !== e.pointerId)
      if (other) {
        const gap = (p: PointerEvent) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY)
        fly((gap(e) - gap(last)) / unit * 1.6)
      }
      else {
        if (e.pointerType === 'touch')
          seek(cursor - dy / h * frames * 1.6)
        else if (e.buttons === 2 || e.shiftKey)
          fly(-dy / h * 2)
        else
          pitch = clamp(pitch + dy / h * 3, -1.45, 1.45)
        yaw -= dx / w * Math.PI * 2
      }
      dirty = true
    }, { signal: stage.signal })
    canvas.addEventListener('contextmenu', (e: Event) => e.preventDefault(), { signal: stage.signal })

    function draw(position: number) {
      const t = position / peak
      const mix = smoothstep(t, 0, 0.15)
      canvas.style.opacity = String(mix)
      bar.style.filter = stage.dark || !mix
        ? ''
        : `invert(${mix}) hue-rotate(${180 * mix}deg)`
      if (!mix)
        return
      pose.forEach(fn => fn(t))
      const orbit = smoothstep(t, 0, 1)
      const azimuth = yaw * smoothstep(t, 0, 0.4) + orbit * 0.49
      const elevation = pitch * smoothstep(t, 0, 0.4) + orbit * 0.09
      camera.rotation.set(-elevation, azimuth, -orbit * 0.075, 'YXZ')
      camera.position.set(0, 0, distance * (1 + orbit * 0.23 - travel * smoothstep(t, 0, 0.4))).applyQuaternion(camera.quaternion)
      glass.visible = false
      renderer.setRenderTarget(frame)
      renderer.render(scene, camera)
      glass.visible = true
      renderer.setRenderTarget(null)
      renderer.render(scene, camera)
    }
    let burstElapsed = 0
    stage.frame((dt) => {
      if (exiting)
        return
      if (keys.size)
        fly((Number(keys.has('KeyW')) - Number(keys.has('KeyS'))) * dt)
      if (opening) {
        // Stage caps long frames so shader compilation cannot skip the burst.
        burstElapsed += dt
        opening = burstElapsed < burstTime
        cursor = opening
          ? peak * springAt(burst, burstElapsed)
          : peak
        dirty = true
      }
      if (dirty) {
        draw(cursor)
        dirty = false
      }
    })
    return async (instant) => {
      exiting = true
      if (instant || reduced || !cursor)
        return
      const from = cursor
      const begin = performance.now()
      stage.frame(() => {
        const elapsed = (performance.now() - begin) / 1000
        draw(from * (1 - springAt(restore, elapsed)))
      })
      await stage.wait(restoreTime)
    }
  },
}
export default freeze
