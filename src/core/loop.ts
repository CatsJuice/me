/**
 * The single requestAnimationFrame loop. Everything that animates (scroll,
 * pointer smoothing, DOM sync, GL) registers here, ordered, so a frame is one
 * predictable pass. Paused automatically while the tab is hidden.
 */
export type Tick = (time: number, dt: number) => void

interface Entry { fn: Tick, order: number }

let entries: Entry[] = []
let rafId = 0
let last = 0
let wanted = false

function frame(now: number): void {
  rafId = requestAnimationFrame(frame)
  const dt = Math.min(now - last, 100)
  last = now
  for (const entry of entries)
    entry.fn(now, dt)
}

function run(): void {
  if (rafId)
    return
  last = performance.now()
  rafId = requestAnimationFrame(frame)
}

function halt(): void {
  cancelAnimationFrame(rafId)
  rafId = 0
}

/** Lower `order` runs first. Returns an unsubscribe function. */
export function addTick(fn: Tick, order = 0): () => void {
  const entry = { fn, order }
  entries = [...entries, entry].sort((a, b) => a.order - b.order)
  return () => {
    entries = entries.filter(e => e !== entry)
  }
}

export function startLoop(): void {
  wanted = true
  if (!document.hidden)
    run()
}

export function stopLoop(): void {
  wanted = false
  halt()
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden)
    halt()
  else if (wanted)
    run()
})
