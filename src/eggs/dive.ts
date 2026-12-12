import type { Egg } from './types'
import * as THREE from 'three'
import { giant } from './dive-giant'
import { helm } from './dive-helm'
import { createLife } from './dive-life'
import { ocean } from './dive-ocean'
import { createReef } from './dive-reef'
import { salvage } from './dive-salvage'
import { createSub } from './dive-sub'
import { drainSeconds, floatCards, floodSeconds, waterLevel } from './dive-tide'
import { createWake } from './dive-wake'

const { clamp, damp, smoothstep } = THREE.MathUtils

/**
 * One continuous world. The sub moves in the z = 0 plane, with the lens 12 units
 * out in front. All tangential movement is real parallax, including the snow.
 */
const dive: Egg = {
  id: 'dive',
  hint: 'eggHintDive',
  hintDelay: floodSeconds * 0.9,
  touchHint: 'eggHintTouchDive',
  async start(stage) {
    const { width, height, reduced, signal } = stage
    const aspect = width / height
    const narrow = aspect < 1
    const low = stage.maxDpr <= 1
    const span = Math.min(18, Math.max(10, 7.5 / aspect))
    const canvas = document.createElement('canvas')
    canvas.className = 'egg-layer'
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = 'position:fixed;inset:0;z-index:70;width:100%;height:100%;touch-action:none;user-select:none;'
    // Stage.layerGL is depthless. This scene needs a depth buffer and owns
    // its renderer, including cleanup if preparation is interrupted.
    const context = canvas.getContext('webgl2', { alpha: true, antialias: !low })
    if (!context) {
      stage.end()
      return
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true })
    const ratio = Math.min(devicePixelRatio, stage.maxDpr, Math.sqrt(2400000 / (width * height)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height, false)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(360 / Math.PI * Math.atan(span / 24), aspect, 0.1, 72)
    camera.position.z = 12
    const fog = scene.fog = new THREE.Fog(0x198CA7, 13, 36)
    const sky = new THREE.HemisphereLight(0xD5FCFF, 0x367098, 1.85)
    const sun = new THREE.DirectionalLight(0xFFF4D4, 2.1)
    sun.position.set(-5, 9, 4)
    scene.add(sky, sun)
    const sea = ocean(aspect)
    const underwater = new THREE.Group()
    scene.add(underwater, sea.edge)
    const sfx = stage.sfx()
    signal.addEventListener('abort', () => {
      canvas.remove()
      const materials = new Set<THREE.Material>()
      const shapes = new Set<THREE.BufferGeometry>()
      scene.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh)
          obj.dispose()
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          shapes.add(obj.geometry)
          for (const m of Array.isArray(obj.material)
            ? obj.material
            : [obj.material])
            materials.add(m)
        }
      })
      for (const g of shapes)
        g.dispose()
      for (const m of materials) {
        if ('map' in m && m.map instanceof THREE.Texture)
          m.map.dispose()
        m.dispose()
      }
      sea.field.value.dispose()
      renderer.dispose()
      if (!context.isContextLost())
        context.getExtension('WEBGL_lose_context')?.loseContext()
    }, { once: true })
    document.body.append(canvas)
    canvas.addEventListener('webglcontextlost', () => stage.end(), { signal })
    const sub = createSub()
    const wake = createWake(low, reduced)
    const reef = createReef(narrow, low, span * aspect)
    const life = createLife(narrow, low)
    const animal = giant(narrow, sea.field)
    const cargo = salvage(stage, narrow)
    sea.caustics(reef.root)
    underwater.add(sea.backdrop, sub.root, wake.root, reef.root, life.root, animal.root, cargo.root)
    const origin = new THREE.Vector3()
    let ping = 100
    let leaving = false
    let tide = reduced ? 1 : 0
    let fillRate = 1 / floodSeconds
    let drained: (() => void) | undefined
    const controls = helm(stage, cargo.count, () => {
      if (tide < 0.94 || ping < 0.65 || leaving || stage.ended)
        return
      origin.copy(sub.root.position)
      ping = 0
      sfx.divePing(cargo.ping(origin))
    }, () => sfx.toggle())
    await renderer.compileAsync(scene, camera)
    if (stage.ended)
      return
    sfx.seaBed(0.75)
    if (!reduced)
      sfx.wave(floodSeconds * 0.31, 0.65)
    const cards = reduced
      ? null
      : floatCards(stage)
    let time = 0
    let followY = 0
    let x = 0
    let depth = 0
    let deciding = false
    let cleared = false
    let vx = 0
    let vy = 0
    let facing = 1
    let yaw = -0.39
    let pitch = 0
    let tilt = 0
    let nextBubble = 0.4
    let nextCall = 0
    let nextGiant = 0
    let slow = 0
    const shallow = new THREE.Color(0x148EA7)
    const blue = new THREE.Color(0x06274F)
    const midnight = new THREE.Color(0x040A23)
    const trench = new THREE.Color(0x01040A)
    stage.pacedFrame((dt) => {
      const tick = reduced
        ? dt * 0.26
        : dt
      time += tick
      ping += dt
      // Bleed off the upward velocity if Esc arrives in the middle of a wave.
      if (leaving)
        fillRate = damp(fillRate, -1 / drainSeconds, 21, dt)
      tide = clamp(tide + dt * fillRate, 0, 1)
      const level = waterLevel(tide)
      const immersion = smoothstep(tide, 0.745, 1)
      underwater.visible = immersion > 0
      if (cards && tide < 1) {
        cards.canvas.style.opacity = String(1 - smoothstep(tide, 0.67, 0.76))
        if (!underwater.visible)
          cards.update(level, time)
      }
      const ready = !leaving && tide >= 0.94
      const input = controls.steer(dt)
      const power = !ready || deciding
        ? 0
        : reduced ? 3.4 : 5.6
      vx = damp(vx, input.x * power, reduced ? 14 : 5, dt)
      vy = damp(vy, input.y * power, reduced ? 14 : 5, dt)
      x = clamp(x + vx * dt, -7, 7)
      depth = clamp(depth + vy * dt, 0, 65)
      // Two world units below the starting point is 7 m on the gauge.
      // Let the pilot actually descend before asking, still in the sunlight.
      if (ready && !cleared && !deciding && depth >= 2 && vy > 0) {
        deciding = true
        const descent = vy
        depth = 2
        vx = vy = 0
        void controls.askToDescend().then((accepted) => {
          deciding = false
          if (stage.ended || leaving)
            return
          cleared = accepted
          vy = accepted
            ? descent
            : -2
        })
      }
      if (Math.abs(x) === 7)
        vx = 0
      if (depth === 0 || depth === 65)
        vy = 0
      const dark = smoothstep(depth, 4, 48)
      const speed = Math.min(1, Math.hypot(vx, vy) / 5.6)
      const bob = reduced
        ? 0
        : Math.sin(time * 1.42) * 0.082
      if (Math.abs(vx) > 0.54)
        facing = Math.sign(vx)
      yaw = damp(yaw, facing === 1
        ? -0.39
        : -Math.PI + 0.39, 6, dt)
      pitch = damp(pitch, -vy * 0.078 + bob * 0.35, 6, dt)
      tilt = damp(tilt, -0.08 + pitch - input.aim * 0.44, 7, dt)
      sub.root.rotation.set(0.075 - vx * 0.024, yaw, pitch, 'YXZ')
      sub.root.position.set(x, -depth + bob, 0)
      // Let the camera take in the scale of the whales and abyss.
      sub.root.scale.setScalar(1 - 0.14 * smoothstep(depth, 15, 24) - 0.09 * smoothstep(depth, 50, 61))
      sub.update(time, speed, dark, ping)
      const look = facing * (narrow ? 0.36 : 0.95)
      camera.position.x = damp(camera.position.x, x + look, 8, dt)
      followY = damp(followY, -Math.min(narrow ? 62.6 : 64, depth + Math.max(0, vy) * 0.22), 8, dt)
      // Slip below the floating cards, then catch up to the sub from above.
      camera.position.y = followY + (1 - immersion) * span * 0.56
      sky.intensity = 1.92 - 1.72 * dark
      sun.intensity = 2.14 - dark * 2
      fog.color.copy(shallow).lerp(blue, smoothstep(depth, 1, 26)).lerp(midnight, smoothstep(depth, 24, 42)).lerp(trench, smoothstep(depth, 44, 58))
      sea.update(time, depth, camera.position.x, level, immersion)
      const angle = Math.atan2(Math.sin(tilt), Math.cos(tilt) * Math.cos(yaw))
      wake.update(time, tick, speed, dark, canvas.height * 12 / span, angle, sub, ping, origin)
      reef.update(time, depth)
      life.update(time, tick, depth, sub.root.position, ping)
      const { found, prompt } = cargo.update(time, dt, sub.root.position)
      animal.update(time, dt, depth, sub.root.position, sub.lamp, angle, ping, found === (1 << cargo.count) - 1)
      controls.update(depth, ready, found, prompt, ping < 0.42)
      sfx.purr((0.08 + 0.43 * speed) * immersion)
      if (time > nextBubble) {
        sfx.bubbles(speed)
        nextBubble = time + 0.55 + Math.random() * 1.34 + (1 - speed) * 1.4
      }
      if (time > nextCall && depth > 22 && depth < 32) {
        sfx.diveCall(false)
        nextCall = time + 10
      }
      if (time > nextGiant && depth > 59) {
        sfx.diveCall(true)
        nextGiant = time + 12
      }
      // Ignore the first paint and occasional uploads. Reduce pixel cost only
      // after consistently missing the frame budget.
      if (tide === 1 && renderer.getPixelRatio() > 0.8) {
        slow = Math.max(0, slow + (dt > 0.035
          ? 1
          : -1))
        if (slow >= 24) {
          slow = 0
          renderer.setPixelRatio(Math.max(0.8, renderer.getPixelRatio() * 0.8))
        }
      }
      renderer.render(scene, camera)
      if (leaving && tide === 0)
        drained?.()
    }, () => reduced || low
      ? 30
      : 60)
    return async (instant) => {
      leaving = true
      if (instant || !tide || stage.skip.aborted)
        return
      if (tide > 0.55)
        sfx.wave(Math.max(0.5, drainSeconds * 0.27), 0.5)
      await new Promise<void>((resolve) => {
        drained = resolve
        stage.skip.addEventListener('abort', () => resolve(), { once: true, signal })
      })
    }
  },
}
export default dive
