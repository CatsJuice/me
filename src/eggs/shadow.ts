import type { MessageKey } from '../data/i18n'
import type { Point } from './shadow-art'
import type { Egg } from './types'
import { t } from '../core/i18n'
import { clamp, damp, lerp } from '../core/math'
import { drawLamp, lampHead, smooth } from './shadow-art'
import { createKitten } from './shadow-cat'
import { createDesk, photos } from './shadow-desk'
import { createPuppets, eyes, paw } from './shadow-puppets'

const shadow: Egg = {
  id: 'shadow',
  hint: 'eggHintShadow',
  touchHint: 'eggHintTouchShadow',
  async start(stage) {
    const { width, height, reduced } = stage
    // Occupy the locale toggle's slot while it fades away. Adding the sound
    // button mustn't shift the egg out from under a second click.
    const sound = document.querySelector<HTMLElement>('#sound')
    if (sound) {
      stage.style(sound, {
        'margin-right': '-44px',
        'animation': 'none',
        'opacity': '0',
        'color': '#ffe8bd',
      })
    }
    for (const edge of document.querySelectorAll<HTMLElement>('.edge-blur'))
      stage.style(edge, { visibility: 'hidden' })
    const sfx = stage.sfx()
    sfx.flick(false)
    const pictures = await photos()
    if (stage.ended)
      return

    const bar = document.querySelector<HTMLElement>('.bar')
    if (bar)
      stage.style(bar, { 'z-index': '75' })
    // Drive the header and canvas from one playhead. Stage still owns rollback
    // but doesn't append a second fade after the photographs have landed.
    const chrome = document.querySelectorAll<HTMLElement>('.bar-name, .bar-actions > :not(#egg, #sound)')
    for (const el of chrome) {
      stage.disable(el)
      stage.style(el, { opacity: el.style.opacity })
    }
    stage.style(document.body, { cursor: 'crosshair' })
    const layer = stage.layer2d({
      fade: reduced ? 160 : 0,
      maxDpr: Math.min(2, Math.sqrt(2600000 / (width * height))),
    })
    const { ctx, dpr, canvas } = layer
    // The theatre and its paper always stay together. On a narrow desk the
    // photographs move above and below, and the lamp gets a longer throw.
    const unit = Math.min(width / 642, height / 680)
    const half = width / (2 * unit)
    const top = -height * 0.474 / unit
    const bottom = top + height / unit
    const res = Math.ceil(clamp(unit * dpr, 1, 3))
    ctx.scale(unit, unit)
    ctx.translate(half, -top)
    const desk = createDesk(ctx, { half, top, bottom, res }, pictures, t('shadowTitle'))
    const goal = { x: 162, y: 258 + clamp((bottom - 365) * 0.38, 0, 145) }
    const puppets = createPuppets(goal)
    const shade = lampHead()
    const lamp = { x: 92, y: goal.y - 16 }
    const aim = { ...lamp }
    const focus = { ...lamp }
    let reveal = reduced ? 1 : 0
    let finish: (() => void) | undefined
    let closing = false
    function blendPage(): void {
      const k = smooth(0, 0.23, reveal)
      if (!reduced)
        canvas.style.opacity = String(k)
      for (const el of chrome)
        el.style.opacity = String(1 - k)
      if (sound)
        sound.style.opacity = String(k)
    }
    blendPage()
    const caption = document.createElement('div')
    caption.className = 'egg-hint'
    caption.setAttribute('role', 'status')
    caption.style.color = '#ffe5b4'
    caption.style.background = 'rgba(19, 12, 17, 0.82)'
    stage.signal.addEventListener('abort', () => caption.remove(), { once: true })

    let note: MessageKey | null = null
    function say(next: MessageKey | null): void {
      if (next === note)
        return
      if (!caption.isConnected)
        document.body.append(caption)
      note = next
      caption.classList.toggle('is-visible', !!note)
      if (note)
        caption.textContent = t(note)
    }

    let time = 0
    let idle = 0
    let hold = 0
    let solved = 0
    let kitten: ReturnType<typeof createKitten> | undefined
    let touched = false
    let played = false
    let stroked = false

    function move(p: Point): void {
      aim.x = clamp(p.x, -half, half)
      aim.y = clamp(p.y, top, bottom)
      idle = 0
      played = true
    }
    function point(e: PointerEvent): void {
      if (closing || !e.isPrimary || (e.target instanceof Element && e.target.closest('#egg, #sound')))
        return
      const p = { x: e.clientX / unit - half, y: e.clientY / unit + top }
      touched = e.pointerType === 'touch'
      if (kitten && e.buttons && kitten.pet(p.x, p.y))
        stroked = true
      move(p)
    }
    stage.on(window, 'pointermove', point)
    stage.on(window, 'pointerdown', point)
    stage.on(window, 'keydown', (e) => {
      if (closing || e.altKey || e.metaKey || e.ctrlKey)
        return
      if (e.key.toLowerCase() === 'm' && !e.repeat)
        sfx.toggle()
      const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
      const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
      if (dx || dy) {
        e.preventDefault()
        move({ x: aim.x + 15 * dx, y: aim.y + 15 * dy })
      }
    })

    function paint(dt: number): void {
      if (closing || reveal < 1) {
        // The loop's first delta can include decoding and building the desk.
        // Don't charge that time to the opening, or to the first frame of
        // an exit requested while we were rendering at the idle rate.
        const first = closing
          ? reveal === 1
          : reveal === 0
        const step = first
          ? Math.min(dt, 1 / 60)
          : dt
        const before = reveal
        reveal = clamp(reveal + (closing
          ? -step / 0.88
          : step / 1.22), 0, 1)
        if (Math.min(before, reveal) < 0.23)
          blendPage()
        if (closing && reveal === 0) {
          finish?.()
          return
        }
      }
      time += dt
      idle += dt
      // The bulb settles into a shallow detent. Fast passes through the mark
      // don't count; the projected edges have to stay registered for a beat.
      const distance = Math.hypot(aim.x - goal.x, aim.y - goal.y)
      const snap = touched
        ? Math.max(34, 21 / unit)
        : 23
      const align = kitten
        ? 1 - smooth(0.7, 1.4, solved)
        : smooth(snap * 1.85, snap, distance)
      const x = aim.x + align * (goal.x - aim.x)
      // After the reveal keep the shade below the footlights so the hand is
      // free to pet the kitten. It follows the hand, its shadow follows the bulb.
      const targetY = kitten
        ? Math.max(aim.y, goal.y - 48)
        : aim.y
      const y = targetY + align * (goal.y - targetY)
      if (!closing) {
        focus.x = reduced
          ? x
          : damp(focus.x, x, 0.024, dt * 1000)
        focus.y = reduced
          ? y
          : damp(focus.y, y, 0.024, dt * 1000)
      }
      // Swing the neck up from the table edge, lighting the very same
      // geometry on the way out, even if interrupted before the curtains open.
      const swing = smooth(0.34, 0.84, reveal)
      lamp.x = lerp(278, focus.x, swing) - 46 * Math.sin(Math.PI * swing)
      lamp.y = lerp(bottom + 65, focus.y, swing)
      const offset = Math.hypot(lamp.x - goal.x, lamp.y - goal.y)
      if (!kitten && !closing && reveal === 1) {
        if (played && offset < 1.4 && distance <= snap + 2) {
          if (!hold)
            sfx.tick()
          hold = Math.min(1, hold + dt / 0.92)
          if (hold === 1) {
            sfx.snap()
            kitten = createKitten(sfx, reduced)
            stage.style(document.body, { cursor: 'default' })
          }
        }
        else {
          hold = 0
        }
        if (time > 3.35) {
          say(hold
            ? 'shadowHold'
            : time > 7.5
              ? 'shadowSeek'
              : null)
        }
      }
      if (kitten && !closing) {
        solved += dt
        say(!stroked && solved > 2.7 && solved < 6.8
          ? 'shadowPet'
          : null)
      }

      // In reduced motion the desk is still. Let hint timers run without
      // repainting the canvas once the reveal and any petting have settled.
      if (reduced && idle > 1.8 && (!hold || solved > 1.8))
        return
      desk.draw(lamp, time, reduced, hold > 0.32, reveal)
      desk.drawCards(lamp, time, reduced, reveal)
      if (reveal >= 0.61) {
        const show = 1 - smooth(0.12, 0.7, solved)
        const light = smooth(0.62, 0.81, reveal)
        if (show > 0) {
          puppets.cast(ctx, kitten ? goal : lamp, show * light, kitten ? 1 : align)
          eyes(ctx, 0, -108, 1, smooth(0.36, 0.7, hold) * (1 - smooth(0.05, 0.32, solved)), lamp)
        }
        // Once the living shadow steps out, only a faint penumbra is left.
        else if (offset > snap) {
          puppets.cast(ctx, lamp, 0.32 * smooth(snap, 115, offset) * light, 1)
        }
        kitten?.draw(ctx, closing ? 0 : dt, lamp, aim)
        desk.closeCurtain(reveal)
      }
      puppets.draw(ctx, lamp, reveal)
      desk.illuminate(lamp, time, reduced, reveal)
      if (!kitten && reveal > 0.8)
        paw(ctx, goal, reduced ? 8 : time, distance, hold, smooth(0.8, 1, reveal))
      if (swing > 0) {
        const angle = -Math.atan2(lamp.x, lamp.y + 84)
        drawLamp(ctx, shade, lamp, bottom, angle)
      }
    }
    paint(0)
    stage.pacedFrame(paint, () => closing || reveal < 1 || idle < 0.3 || (hold && solved < 3)
      ? 60
      : kitten ? 30 : 18)

    return (instant) => {
      if (instant || stage.skip.aborted || reveal === 0)
        return
      closing = true
      say(null)
      sfx.purr(0)
      if (reveal > 0.61)
        sfx.flick(true)
      return new Promise<void>((resolve) => {
        const done = () => {
          stage.skip.removeEventListener('abort', done)
          resolve()
        }
        finish = done
        stage.skip.addEventListener('abort', done, { once: true })
      })
    }
  },
}

export default shadow
