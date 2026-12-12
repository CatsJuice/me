import type { Stage } from './stage'
import { t } from '../core/i18n'
import './dive.css'

/** Only the first descent needs a choice. The sea stays visible and alive. */
async function confirmDive(signal: AbortSignal) {
  const dialog = document.createElement('dialog')
  dialog.className = 'dive-warning'
  dialog.setAttribute('aria-label', t('diveWarning'))
  dialog.setAttribute('aria-describedby', 'dive-warning-body')
  dialog.innerHTML = `
    <form method="dialog">
      <p id="dive-warning-body">${t('diveWarningBody')}</p>
      <div>
        <button value="stay" autofocus>${t('diveStay')}</button>
        <button value="dive">${t('diveEnter')}</button>
      </div>
    </form>`
  const close = () => dialog.close()
  // A long press on the sea can synthesize a click under the same finger
  // after this dialog has opened. Only accept new presses or keyboard clicks.
  let pressedHere = false
  dialog.addEventListener('pointerdown', () => {
    pressedHere = true
  })
  dialog.addEventListener('click', (e) => {
    if (e.detail && !pressedHere)
      e.preventDefault()
    else if (e.target === dialog)
      close()
    pressedHere = false
  }, { capture: true })
  // Keep Space and Escape native to the dialog, ahead of the egg's scroll lock.
  for (const type of [
    'keydown',
    'wheel',
    'touchmove',
    'pointermove',
  ])
    dialog.addEventListener(type, e => e.stopPropagation())
  document.body.append(dialog)
  signal.addEventListener('abort', close, { once: true })
  try {
    dialog.showModal()
    await new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), { once: true }))
    return dialog.returnValue === 'dive'
  }
  finally {
    signal.removeEventListener('abort', close)
    dialog.remove()
  }
}

/**
 * Use the page's actual exit and sound buttons. The rest of the instruments
 * are local to this visit, including the indicators for recovered projects.
 */
export function helm(stage: Stage, count: number, ping: () => void, mute: () => void) {
  stage.hide('.bar-name, .bar-actions > :not(#egg, #sound)')
  const panel = document.createElement('div')
  panel.className = 'dive-helm'
  panel.inert = true
  panel.innerHTML = `
    <div class="dive-depth">
      <svg viewBox="0 0 44 44" aria-hidden="true" fill="none" stroke="currentColor">
        <circle cx="22" cy="22" r="18" stroke-dasharray="1.1 3.61" stroke-width="4" opacity=".7"/>
        <circle class="dive-mark" cx="22" cy="4" r="3" stroke="none" fill="#ffdb60"/>
        <path d="M12 19q2.5-3 5 0t5 0t5 0t5 0M12 25q2.5-3 5 0t5 0t5 0t5 0" stroke-width="1.6" stroke-linecap="round"/>
      </svg>
      <div><strong></strong><span> m</span><small></small></div>
    </div>
    <div class="dive-find" role="status">
      <div>${'<i></i>'.repeat(count)}</div><span></span>
    </div>
    <div class="dive-tip">${t('diveSink')}<svg viewBox="0 0 24 14" fill="none" stroke="currentColor" stroke-width="2"><path opacity=".55" d="M5 1l7 5 7-5"/><path d="M5 7l7 5 7-5"/></svg></div>
    <button type="button" class="dive-sonar" aria-label="${t('divePing')}" title="${t('divePing')}">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.65">
        <circle cx="16" cy="16" r="2.4" fill="#ffdb60" stroke="none"/>
        <path d="M11 11a7 7 0 0 0 0 10m10-10a7 7 0 0 1 0 10M7.5 7.5a12 12 0 0 0 0 17m17-17a12 12 0 0 1 0 17" stroke-linecap="round"/>
      </svg>
    </button>`
  document.body.append(panel)
  stage.signal.addEventListener('abort', () => panel.remove())
  const reading = panel.querySelector('strong')!
  const region = panel.querySelector('small')!
  const mark = panel.querySelector<SVGCircleElement>('.dive-mark')!
  const tip = panel.querySelector<HTMLElement>('.dive-tip')!
  const slots = panel.querySelectorAll('i')
  const note = panel.querySelector('.dive-find span')!
  const sonar = panel.querySelector('button')!
  sonar.addEventListener('click', ping, { signal: stage.signal })
  let pointer: number | undefined
  let start = 0
  let moved = false
  let downX = 0
  let downY = 0
  let cx = 0
  let cy = 0
  let wheel = 0
  const keys = new Set<string>()
  const input = { x: 0, y: 0, aim: 0 }

  function aim(e: PointerEvent) {
    cx = e.clientX / stage.width * 2 - 1
    cy = e.clientY / stage.height * 2 - 1
    input.aim = cy
  }

  stage.on(window, 'pointerdown', (e) => {
    if (!e.isPrimary || e.button || !(e.target instanceof HTMLCanvasElement))
      return
    pointer = e.pointerId
    start = performance.now()
    downX = e.clientX
    downY = e.clientY
    e.target.setPointerCapture(e.pointerId)
    moved = false
    aim(e)
  })
  stage.on(window, 'pointermove', (e) => {
    if (!e.isPrimary || (pointer !== undefined && pointer !== e.pointerId))
      return
    if (pointer !== undefined && Math.hypot(e.clientX - downX, e.clientY - downY) > 6)
      moved = true
    aim(e)
  })
  stage.on(window, 'pointerup', (e) => {
    if (pointer !== e.pointerId)
      return
    pointer = undefined
    if (e.pointerType === 'touch')
      input.aim = 0
    if (!moved && performance.now() - start < 240)
      ping()
  })
  function reset() {
    pointer = undefined
    input.aim = wheel = 0
    keys.clear()
  }
  function askToDescend() {
    // Drop the gesture that brought us here, but keep new input received
    // between the dialog closing and its asynchronous close event.
    reset()
    return confirmDive(stage.signal)
  }
  stage.on(window, 'blur', reset)
  stage.on(window, 'pointercancel', reset)
  stage.on(document, 'visibilitychange', reset)
  stage.on(window, 'wheel', (e) => {
    if (!e.ctrlKey)
      wheel = Math.max(-1, Math.min(1, wheel + e.deltaY * (e.deltaMode ? 0.25 : 0.005)))
  }, { passive: true })
  stage.on(window, 'keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey)
      return
    if (e.code === 'Space' && !(e.target instanceof Element && e.target.id === 'sound')) {
      e.preventDefault()
      if (!e.repeat)
        ping()
    }
    else if (e.code === 'KeyM' && !e.repeat) {
      mute()
    }
    else if (/^(?:Arrow(?:Up|Down|Left|Right)|Key[WASD])$/.test(e.code)) {
      e.preventDefault()
      if (!e.repeat)
        keys.add(e.code)
    }
  })
  stage.on(window, 'keyup', e => keys.delete(e.code))
  const held = (arrow: string, key: string) => Number(keys.has(`Arrow${arrow}`) || keys.has(`Key${key}`))
  function steer(dt: number) {
    const pressing = pointer !== undefined && (moved || performance.now() - start > 130)
    const factor = pressing ? 1.65 : 0
    input.x = held('Right', 'D') - held('Left', 'A') + (Math.abs(cx) < 0.08
      ? 0
      : cx * factor)
    input.y = held('Down', 'S') - held('Up', 'W') + (Math.abs(cy) < 0.08
      ? 0
      : cy * factor) + wheel
    const length = Math.max(1, Math.hypot(input.x, input.y))
    input.x /= length
    input.y /= length
    wheel *= Math.exp(-dt * 3)
    return input
  }
  let display = -1
  function update(depth: number, visible: boolean, found: number, prompt: string, active: boolean) {
    const meters = Math.round(3 + 2 * depth + 10900 * (depth / 65) ** 3.65)
    if (panel.inert === visible) {
      panel.inert = !visible
      panel.classList.toggle('ready', visible)
    }
    sonar.classList.toggle('active', active)
    if (display !== meters) {
      display = meters
      mark.style.transform = `rotate(${depth * 5.25}deg)`
      reading.textContent = String(meters)
      region.textContent = t(depth < 7
        ? 'diveSun'
        : depth < 20
          ? 'diveReef'
          : depth < 35
            ? 'diveWhale'
            : depth < 54
              ? 'diveNight'
              : 'diveDeep')
      tip.style.opacity = depth < 1
        ? '1'
        : '0'
    }
    for (let i = 0; i < count; i++)
      slots[i]!.classList.toggle('lit', !!(found & (1 << i)))
    if (prompt !== note.textContent)
      note.textContent = prompt
  }
  return { steer, update, askToDescend }
}
