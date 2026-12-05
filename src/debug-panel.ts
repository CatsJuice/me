import type { Spring } from './core/spring'
import { defaultSpring, openSpring, saveSpring, springAt, springDuration } from './core/spring'

/** Loaded only with ?debug=true (see main.ts). Tunes the open/close spring live; values persist. */

const CSS = `
.debug-panel {
  position: fixed;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom));
  z-index: 1000;
  width: 248px;
  padding: 12px;
  border: 1px solid var(--c-line);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--c-card) 88%, transparent);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  box-shadow: 0 8px 32px rgb(0 0 0 / 0.18);
  color: var(--c-fg);
  font: 12px/1.4 var(--font-mono);

  &.collapsed > :not(header) { display: none; }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
  }
  &.collapsed header { margin-bottom: 0; }

  label {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px;
    margin-bottom: 10px;
    color: var(--c-muted);
  }
  output { color: var(--c-fg); }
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

const fields: { key: keyof Spring, label: string, min: number, max: number, step: number, unit: string }[] = [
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
]

export function mountDebugPanel(): void {
  const style = document.createElement('style')
  style.textContent = CSS
  document.head.append(style)

  const panel = document.createElement('section')
  panel.className = 'debug-panel'
  panel.setAttribute('aria-label', 'Debug')
  panel.innerHTML = `
    <header><span>Open spring</span><span class="toggle">–</span></header>
    ${fields.map(f => `<label>${f.label}<output data-out="${f.key}"></output>`
      + `<input type="range" data-key="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}"></label>`).join('')}
    <svg viewBox="0 0 200 72" preserveAspectRatio="none" aria-hidden="true">
      <path class="grid" d="M0 60H200M0 12H200" vector-effect="non-scaling-stroke"/>
      <path class="curve" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="meta"></div>
    <div class="actions"><button type="button" data-act="reset">Reset</button><button type="button" data-act="copy">Copy</button></div>`
  document.body.append(panel)

  const inputs = [
    ...panel.querySelectorAll<HTMLInputElement>('input[data-key]'),
  ]
  const curve = panel.querySelector<SVGPathElement>('.curve')!
  const meta = panel.querySelector<HTMLElement>('.meta')!

  const render = (): void => {
    for (const input of inputs) {
      const key = input.dataset.key as keyof Spring
      const field = fields.find(f => f.key === key)!
      input.value = String(openSpring[key])
      panel.querySelector(`[data-out="${key}"]`)!.textContent = `${openSpring[key].toFixed(2)}${field.unit}`
    }
    // Progress over the settle time: 0 at y=60, 1 at y=12, so overshoot shows above the top line.
    const seconds = springDuration(openSpring)
    const d: string[] = []
    for (let i = 0; i <= 100; i++) {
      const v = springAt(openSpring, (seconds * i) / 100)
      d.push(`${i ? 'L' : 'M'}${i * 2} ${(60 - v * 48).toFixed(2)}`)
    }
    curve.setAttribute('d', d.join(''))
    let peak = 0
    for (let t = 0; t < seconds; t += 1 / 240)
      peak = Math.max(peak, springAt(openSpring, t))
    meta.textContent = `duration ${Math.round(seconds * 1000)}ms · overshoot ${Math.max(0, (peak - 1) * 100).toFixed(1)}%`
  }

  panel.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement
    const key = input.dataset.key as keyof Spring | undefined
    if (!key)
      return
    saveSpring({
      ...openSpring,
      [key]: Number(input.value),
    })
    render()
  })
  panel.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    if (target.closest('header')) {
      const collapsed = panel.classList.toggle('collapsed')
      panel.querySelector('.toggle')!.textContent = collapsed
        ? '+'
        : '–'
      return
    }
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act
    if (act === 'reset') {
      saveSpring({ ...defaultSpring })
      render()
    }
    else if (act === 'copy') {
      void navigator.clipboard?.writeText(JSON.stringify(openSpring))
    }
  })
  // Keep page scrolling (Lenis) and the viewer's click-outside from reacting to the panel.
  panel.addEventListener('wheel', e => e.stopPropagation())
  panel.addEventListener('click', e => e.stopPropagation())

  render()
}
