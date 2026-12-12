import type { Look } from './cat-draw'
import type { Sfx } from './sfx'
import type { Point } from './shadow-art'
import { clamp, lerp } from '../core/math'
import { BLACK, drawCat, headOf, lookAt } from './cat-draw'
import { smooth as ease, surface } from './shadow-art'

/** Keep the ink, the coat and the shadow on exactly the same walk cycle. */
function sprite(scale: number): CanvasRenderingContext2D {
  const ctx = surface(112, 88, scale)
  ctx.translate(56, 80)
  return ctx
}

/** All coordinates are on the paper, with (0, 0) at the paws of the assembled shadow. */
export function createKitten(sfx: Sfx, reduced: boolean) {
  const fur = sprite(4)
  const ink = sprite(1)
  const pose: Look = {
    sit: 1,
    front: 1,
    walk: 0,
    stride: 0,
    crouch: 0,
    loaf: 0,
    air: 0,
    hunt: 0,
    wiggle: 0,
    groom: 0,
    lick: 0,
    stretch: 0,
    rear: 0,
    yawn: 0,
    paw: 0,
    pawX: 0,
    pawY: 0,
    paw2X: 0,
    paw2Y: 0,
    lookX: 0,
    lookY: 0,
    gaze: 0,
    blink: 0,
    happy: 0,
    sleep: 0,
    mouth: 0,
    tail: 0,
  }
  let time = 0
  let x = -33
  let y = -2
  let scale = 2.24
  let stroke = -10
  let purring = false
  const hello = reduced ? 0.45 : 2.6

  function pet(px: number, py: number): boolean {
    const head = headOf(pose)
    const u = (px - x) / scale
    const v = (py - y) / scale
    if (Math.hypot(u - head.x, v - head.y) >= 23 && Math.hypot(u / 33, (v + 17) / 24) >= 1)
      return false
    stroke = time
    return true
  }

  function move(dt: number, lightX: number, lightY: number): void {
    if (time < hello && time + dt >= hello)
      sfx.meow(1.13, 0.36)
    time += dt
    const petting = time - stroke < 0.9
    if (purring !== (petting && !sfx.muted)) {
      purring = petting && !sfx.muted
      sfx.purr(purring ? 0.85 : 0)
    }
    pose.happy = lerp(pose.happy, Number(petting), 1 - Math.exp(-dt * 12))
    if (!reduced) {
      // Uncurl the tail, plant each foot for half a stride, then sit back down.
      const walk = ease(0.95, 2.27, time)
      const stand = ease(0.66, 1.07, time) - ease(2.14, 2.55, time)
      const nextX = lerp(-33, 98, walk)
      scale = lerp(2.24, 1.84, ease(0.68, 2.15, time))
      pose.walk += (nextX - x) / (8 * scale)
      pose.stride = ease(0.94, 1.18, time) - ease(2.05, 2.3, time)
      pose.sit = 1 - stand
      pose.front = 1 - stand * 0.84
      pose.blink = 1 - Math.min(ease(0.23, 0.5, time), ease(0, 0.12, Math.abs(time % 4.3 - 2.35)))
      pose.tail += dt * (1.8 + pose.happy * 2)
      pose.mouth = ease(hello, hello + 0.08, time) - ease(hello + 0.26, hello + 0.43, time)
      x = nextX
      y = lerp(-2, 8, walk)
    }
    const gaze = lookAt(pose, (lightX - x) / scale, (lightY - y) / scale)
    const follow = ease(hello, hello + 0.5, time)
    const eye = 1 - Math.exp(-dt * 15)
    pose.lookX = lerp(pose.lookX, lerp(1 - pose.sit, gaze.lookX, follow), eye)
    pose.lookY = lerp(pose.lookY, gaze.lookY * follow, eye)
    if (!reduced)
      pose.gaze = lerp(pose.gaze, gaze.gaze * follow * 0.34 - pose.happy * 0.2, 1 - Math.exp(-dt * 8))
  }

  function draw(ctx: CanvasRenderingContext2D, dt: number, lamp: Point, pointer: Point): void {
    move(dt, pointer.x, pointer.y)
    fur.clearRect(-56, -80, 112, 88)
    drawCat(fur, pose, BLACK)
    ink.clearRect(-56, -80, 112, 88)
    ink.drawImage(fur.canvas, -56, -80, 112, 88)
    ink.globalCompositeOperation = 'source-in'
    ink.fillStyle = '#211821'
    ink.fillRect(-56, -80, 112, 88)
    ink.globalCompositeOperation = 'source-over'

    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    const alpha = ctx.globalAlpha * ease(0, 0.42, time)
    const emerge = ease(0.18, 0.72, time)
    // Project away from the lamp. Samples of the bulb converge at the paws
    // and fan out at the ears, so the tips of the shadow are softest.
    const dx = clamp((lamp.x - x) / 380, -0.8, 0.8)
    const dy = clamp((lamp.y - y) / 380, -0.23, 0.8)
    ctx.globalAlpha = alpha * emerge * 0.08
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3
      ctx.save()
      ctx.transform(1, 0, dx + 0.027 * Math.cos(a), dy + 0.027 * Math.sin(a), 0, 0)
      ctx.drawImage(ink.canvas, -56, -80, 112, 88)
      ctx.restore()
    }
    ctx.save()
    ctx.scale(37, 5.5)
    ctx.globalAlpha = alpha * emerge
    const contact = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    contact.addColorStop(0, '#1f1024a0')
    contact.addColorStop(1, '#1f102400')
    ctx.fillStyle = contact
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
    // Let the ink lift off without making the cat translucent in between.
    fur.save()
    fur.globalCompositeOperation = 'source-atop'
    const angle = Math.atan2((lamp.y - y) / scale + 32, (lamp.x - x) / scale)
    const rim = fur.createLinearGradient(0, -32, 43 * Math.cos(angle), -32 + 43 * Math.sin(angle))
    rim.addColorStop(0.35, '#ffcb7800')
    rim.addColorStop(1, '#ffcb7840')
    fur.fillStyle = rim
    fur.fillRect(-56, -80, 112, 88)
    if (emerge < 1) {
      fur.globalAlpha = 1 - emerge
      fur.fillStyle = '#211821'
      fur.fillRect(-56, -80, 112, 88)
    }
    fur.restore()
    ctx.globalAlpha = alpha
    ctx.drawImage(fur.canvas, -56, -80, 112, 88)

    if (time - stroke < 1) {
      const head = headOf(pose)
      const rise = reduced
        ? 0
        : ease(0, 1, time - stroke)
      ctx.translate(head.x - 23, head.y - 15 - 11 * rise)
      ctx.globalAlpha *= pose.happy
      ctx.fillStyle = '#df6955'
      ctx.beginPath()
      ctx.moveTo(0, 5)
      ctx.bezierCurveTo(-13, -3, -3, -9, 0, -4)
      ctx.bezierCurveTo(3, -9, 13, -3, 0, 5)
      ctx.fill()
    }
    ctx.restore()
  }

  return { draw, pet }
}
