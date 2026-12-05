import type { Spring } from './core/spring'
import type { Wave } from './core/wave'
import { prepareReveal } from './core/reveal'
import { defaultSpring, openSpring, saveSpring, springAt, springDuration } from './core/spring'
import { defaultWave, saveWave, wave } from './core/wave'

/** Loaded only with ?debug=true (see main.ts). Tunes the open/close spring and the theme wave live; values persist. */

const CSS = `
.debug-panel {
  position: fixed;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom));
  z-index: 1000;
  width: 248px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 12px;
  border: 1px solid var(--c-line);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--c-card) 88%, transparent);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  box-shadow: 0 8px 32px rgb(0 0 0 / 0.18);
  color: var(--c-fg);
  font: 12px/1.4 var(--font-mono);

  section + section { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--c-line); }
  section.collapsed > :not(header) { display: none; }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
  }
  section.collapsed header { margin-bottom: 0; }

  label {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px;
    margin-bottom: 10px;
    color: var(--c-muted);
  }
  output { color: var(--c-fg); }
  small { grid-column: 1 / -1; font-size: 11px; opacity: 0.8; }
  input[type=range] { grid-column: 1 / -1; width: 100%; accent-color: currentColor; }

  svg {
    display: block;
    width: 100%;
    height: 72px;
    margin-bottom: 8px;
    overflow: visible;
  }
  .grid { stroke: var(--c-line); fill: none; }
  .curve { stroke: currentColor; stroke-width: 1.5; fill: none; }

  .meta { margin-bottom: 10px; color: var(--c-muted); }

  .actions { display: flex; gap: 6px; }
  button {
    flex: 1;
    padding: 5px 0;
    border: 1px solid var(--c-line);
    border-radius: calc(6px * var(--corner-k));
    background: var(--c-hover);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
}
`

interface Field<T> { key: keyof T & string, label: string, hint?: string, min: number, max: number, step: number, unit: string }

interface Group<T extends object> {
  id: string
  title: string
  fields: Field<T>[]
  value: T
  defaults: T
  save: (next: T) => void
  /** Extra markup before the actions, and how to redraw it. */
  extra?: string
  render?: (root: HTMLElement) => void
  /** An extra action button. */
  action?: { label: string, run: () => void }
}

const springGroup: Group<Spring> = {
  id: 'spring',
  title: 'Open spring',
  fields: [
    {
      key: 'response',
      label: 'response',
      min: 0.1,
      max: 1.5,
      step: 0.01,
      unit: 's',
    },
    {
      key: 'damping',
      label: 'damping ratio',
      min: 0.2,
      max: 2,
      step: 0.01,
      unit: '',
    },
  ],
  value: openSpring,
  defaults: defaultSpring,
  save: saveSpring,
  extra: `<svg viewBox="0 0 200 72" preserveAspectRatio="none" aria-hidden="true">
      <path class="grid" d="M0 60H200M0 12H200" vector-effect="non-scaling-stroke"/>
      <path class="curve" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="meta"></div>`,
  render(root) {
    // Progress over the settle time: 0 at y=60, 1 at y=12, so overshoot shows above the top line.
    const seconds = springDuration(openSpring)
    const d: string[] = []
    for (let i = 0; i <= 100; i++) {
      const v = springAt(openSpring, (seconds * i) / 100)
      d.push(`${i ? 'L' : 'M'}${i * 2} ${(60 - v * 48).toFixed(2)}`)
    }
    root.querySelector('.curve')!.setAttribute('d', d.join(''))
    let peak = 0
    for (let t = 0; t < seconds; t += 1 / 240)
      peak = Math.max(peak, springAt(openSpring, t))
    root.querySelector('.meta')!.textContent = `duration ${Math.round(seconds * 1000)}ms · overshoot ${Math.max(0, (peak - 1) * 100).toFixed(1)}%`
  },
}

let redraw: ReturnType<typeof setTimeout> | undefined

const waveGroup: Group<Wave> = {
  id: 'wave',
  title: '主题切换波纹',
  fields: [
    {
      key: 'amplitude',
      label: '振幅',
      hint: '页面最多被推开多远',
      min: 0,
      max: 80,
      step: 1,
      unit: 'px',
    },
    {
      key: 'decay',
      label: '衰减时间',
      hint: '每个位置被波扫过后，晃多久才平静',
      min: 50,
      max: 3000,
      step: 10,
      unit: 'ms',
    },
    {
      key: 'period',
      label: '起伏周期',
      hint: '每个位置一起一落要多久（越大越慢）',
      min: 60,
      max: 1000,
      step: 10,
      unit: 'ms',
    },
    {
      key: 'speed',
      label: '扩散速度',
      hint: '波从按钮往外跑的速度',
      min: 200,
      max: 4000,
      step: 50,
      unit: 'px/s',
    },
    {
      key: 'dispersion',
      label: '色散',
      hint: '红蓝分离的程度',
      min: 0,
      max: 1,
      step: 0.01,
      unit: '',
    },
  ],
  value: wave,
  defaults: defaultWave,
  save(next) {
    saveWave(next)
    // The maps are drawn for the ripple's shape: redraw them once the slider settles, so Play doesn't wait.
    clearTimeout(redraw)
    redraw = setTimeout(prepareReveal, 250)
  },
  action: {
    label: 'Play',
    run: () => document.querySelector<HTMLElement>('#theme')?.click(),
  },
}

function mountGroup<T extends object>(panel: HTMLElement, group: Group<T>): void {
  const values = group.value as Record<string, number>
  const section = document.createElement('section')
  section.innerHTML = `
    <header><span>${group.title}</span><span class="toggle">–</span></header>
    ${group.fields.map(f => `<label>${f.label}<output data-out="${f.key}"></output>${f.hint
      ? `<small>${f.hint}</small>`
      : ''}`
      + `<input type="range" data-key="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}"></label>`).join('')}
    ${group.extra ?? ''}
    <div class="actions">${group.action
      ? `<button type="button" data-act="action">${group.action.label}</button>`
      : ''}<button type="button" data-act="reset">Reset</button><button type="button" data-act="copy">Copy</button></div>`
  panel.append(section)

  const decimals = (step: number): number => (String(step).split('.')[1] ?? '').length
  const render = (): void => {
    for (const f of group.fields) {
      section.querySelector<HTMLInputElement>(`input[data-key="${f.key}"]`)!.value = String(values[f.key])
      section.querySelector(`[data-out="${f.key}"]`)!.textContent = `${values[f.key]!.toFixed(decimals(f.step))}${f.unit}`
    }
    group.render?.(section)
  }

  section.addEventListener('input', (e) => {
    const key = (e.target as HTMLInputElement).dataset.key
    if (!key)
      return
    group.save({
      ...group.value,
      [key]: Number((e.target as HTMLInputElement).value),
    })
    render()
  })
  section.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    if (target.closest('header')) {
      const collapsed = section.classList.toggle('collapsed')
      section.querySelector('.toggle')!.textContent = collapsed ? '+' : '–'
      return
    }
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act
    if (act === 'reset') {
      group.save({ ...group.defaults })
      render()
    }
    else if (act === 'copy') {
      void navigator.clipboard?.writeText(JSON.stringify(group.value))
    }
    else if (act === 'action') {
      group.action?.run()
    }
  })
  render()
}

export function mountDebugPanel(): void {
  const style = document.createElement('style')
  style.textContent = CSS
  document.head.append(style)

  const panel = document.createElement('div')
  panel.className = 'debug-panel'
  panel.setAttribute('role', 'region')
  panel.setAttribute('aria-label', 'Debug')
  document.body.append(panel)
  mountGroup(panel, springGroup)
  mountGroup(panel, waveGroup)

  // Keep page scrolling (Lenis) and the viewer's click-outside from reacting to the panel.
  panel.addEventListener('wheel', e => e.stopPropagation())
  panel.addEventListener('click', e => e.stopPropagation())
}
