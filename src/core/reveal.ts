import { media } from './media'
import { wave } from './wave'

/** Half the width of the soft seam between the old page and the new, px. */
const FEATHER = 12
/** How far either side of the crest the ring is drawn, in band units (exp(-2·2.5²) ≈ 0). */
const BANDS = 2.5
/** Side of each map image, px. */
const SIZE = 512
/** Radii the maps are drawn for, px: from `FIRST`, each `STEP` × the last, until past the window. */
const FIRST = 24
const STEP = 1.22

const FILTER_ID = 'reveal-wave'
const NS = 'http://www.w3.org/2000/svg'

/**
 * The ripple, from the wave's settings: its width (half a wavelength: one rise and fall at a spot
 * takes `period` while the wave moves `speed`), px; over how many widths behind the crest it dies
 * away to 1/e (a spot passes that many in `decay`); and how far behind it is still drawn (1/e³).
 */
function shape(): { width: number, decay: number, trail: number } {
  const width = (wave.speed * wave.period) / 2000
  const decay = (2 * wave.decay) / wave.period
  return { width, decay, trail: 3 * decay }
}

/**
 * The push across the ring, at `band` widths from its crest: ahead of it, ScreenCam's click wave
 * (sin(band·π) under a Gaussian); behind, the water keeps rising and falling, dying away over
 * `decay` widths, so each spot sways for a while instead of jolting once.
 */
function push(band: number, decay: number): number {
  return Math.sin(band * Math.PI) * (band > 0
    ? Math.exp(-2 * band * band)
    : Math.exp(band / decay))
}
/** Its largest size, so a map can use its full range. */
function peak({ decay, trail }: ReturnType<typeof shape>): number {
  let max = 0
  for (let band = -trail; band < BANDS; band += 0.01)
    max = Math.max(max, Math.abs(push(band, decay)))
  return max
}

/**
 * No cross-fade between the root snapshots: the new one is masked to a circle with a soft edge, the
 * mask's box growing from the origin (its size and position are animated). The lens element's own
 * snapshot is hidden: its group covers the window and bends what's behind it (both pages) through
 * the SVG filter.
 */
const BASE_CSS = `
::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
::view-transition-group(reveal-lens),::view-transition-new(reveal-lens),::view-transition-old(reveal-lens){animation:none}
::view-transition-new(reveal-lens){opacity:0}
::view-transition-group(reveal-lens){backdrop-filter:url(#${FILTER_ID})}
.reveal-lens{position:fixed;inset:0;pointer-events:none;view-transition-name:reveal-lens}
`

interface Map {
  /** The radius it's drawn for, and the half-size of the square it covers then, px. */
  radius: number
  half: number
  image: SVGFEImageElement
}

/**
 * A displacement map for a ring of radius `radius` and width `width`, px, centred in a square
 * of half-size `half`: R and G are 0.5 + 0.5 × the push (relative to its peak) times the unit
 * vector from the centre.
 */
function drawMap(radius: number, half: number, { width, decay, trail }: ReturnType<typeof shape>, max: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(SIZE, SIZE)
  const { data } = image
  const unit = (2 * half) / SIZE
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (x + 0.5) * unit - half
      const dy = (y + 0.5) * unit - half
      const d = Math.hypot(dx, dy) || 1
      const band = (d - radius) / width
      const p = band > -trail && band < BANDS
        ? push(band, decay) / max
        : 0
      const i = (y * SIZE + x) * 4
      data[i] = Math.round(127.5 + 127.5 * p * (dx / d))
      data[i + 1] = Math.round(127.5 + 127.5 * p * (dy / d))
      data[i + 2] = 0
      data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

interface Filter {
  /** The window size and ring width it was drawn for. */
  key: string
  region: SVGFilterElement
  maps: Map[]
  passes: SVGFEDisplacementMapElement[]
}

let filter: Filter | undefined

function keyOf(): string {
  const { width, decay } = shape()
  return `${innerWidth}x${innerHeight}:${width.toFixed(1)}:${decay.toFixed(2)}`
}

/**
 * A ring that grows must stay the same width, which no single image scaled up can do, and a new
 * image every frame is far too slow (each is drawn, decoded and uploaded). So the maps are drawn
 * once, for radii a step apart, all of the same width; each frame takes the one nearest the
 * wave's radius and stretches it the rest of the way (at most ±10%, which doesn't show). Changing
 * which map, and where, is only attributes. Three passes displace the page by the same map, red
 * a little further and blue a little less than green, and are put back together.
 */
function ensureFilter(): Filter {
  const key = keyOf()
  if (filter?.key === key)
    return filter
  filter?.region.ownerSVGElement?.remove()

  const ripple = shape()
  const { width } = ripple
  const max = peak(ripple)
  const corner = Math.hypot(innerWidth, innerHeight)
  const radii: number[] = []
  for (let r = FIRST; r < corner * STEP; r *= STEP)
    radii.push(r)

  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.style.position = 'absolute'
  const keep = {
    r: '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0',
    g: '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0',
    b: '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0',
  }
  const images = radii.map((r, i) =>
    `<feImage href="${drawMap(r, r + BANDS * width + 4, ripple, max)}" preserveAspectRatio="none" x="0" y="0" width="0" height="0" result="m${i}"/>`,
  ).join('')
  const passes = (['r', 'g', 'b'] as const).map(c =>
    `<feDisplacementMap in="SourceGraphic" in2="m0" scale="0" xChannelSelector="R" yChannelSelector="G"/>`
    + `<feColorMatrix type="matrix" values="${keep[c]} 0 0 0 1 0" result="${c}"/>`,
  ).join('')
  svg.innerHTML = `<filter id="${FILTER_ID}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${
    images
  }${passes}`
  + `<feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/>`
  + `<feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1"/>`
  + `</filter>`
  document.body.append(svg)
  const elements = [
    ...svg.querySelectorAll<SVGFEImageElement>('feImage'),
  ]
  filter = {
    key,
    region: svg.querySelector('filter')!,
    maps: radii.map((radius, i) => ({ radius, half: radius + BANDS * width + 4, image: elements[i]! })),
    passes: [
      ...svg.querySelectorAll('feDisplacementMap'),
    ],
  }
  return filter
}

/** Draws the maps ahead of the first switch, when the page is idle. */
export function prepareReveal(): void {
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 200))
  idle(() => ensureFilter())
}

let running = false

/**
 * Switches the page with the new one spreading out from `origin` behind a wave, as ScreenCam
 * draws a click: a thin ring that bends the pages under it out and back and fringes them red and
 * blue, the seam between old and new riding its crest. A view transition does the switch; the
 * wave is a transition group over the window with an SVG backdrop filter. Where SVG backdrop
 * filters aren't supported the seam is a plain soft circle. Without view transitions or with
 * reduced motion, `update` just runs.
 */
export function reveal(origin: { x: number, y: number }, update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>, finished: Promise<void> } }
  if (running)
    return
  if (!doc.startViewTransition || media.reducedMotion.matches) {
    update()
    return
  }
  running = true

  const { x: cx, y: cy } = origin
  const ripple = shape()
  const { width } = ripple
  const max = peak(ripple)
  const corner = Math.max(
    Math.hypot(cx, cy),
    Math.hypot(innerWidth - cx, cy),
    Math.hypot(cx, innerHeight - cy),
    Math.hypot(innerWidth - cx, innerHeight - cy),
  )
  // The crest crosses the window (and the seam with it), then the spots it reached last sway on
  // a while longer before the wave fades out over the last `decay`.
  const cross = ((corner + BANDS * width + FEATHER) / wave.speed) * 1000
  const duration = cross + 2 * wave.decay
  const reach = (wave.speed * duration) / 1000

  /** The crest's radius at progress `t`: steady, like a wave on water. */
  const front = (t: number): number => reach * t
  /** The wave's strength: quick to rise (as ScreenCam's), fading out over the last `decay`. */
  const fade = (t: number): number => {
    const ms = t * duration
    const rise = Math.min(1, ms / 120)
    const end = Math.min(1, Math.max(0, (ms - (duration - wave.decay)) / wave.decay))
    return rise * rise * (3 - 2 * rise) * (1 - end * end * (3 - 2 * end))
  }

  const { region, maps, passes } = ensureFilter()
  let shown: Map | undefined

  /** The wave at progress `t`: the nearest map, stretched to the radius; its strength; its box. */
  const frame = (t: number): void => {
    const r = Math.max(FIRST, front(t))
    const map = maps.reduce((a, b) => Math.abs(Math.log(b.radius / r)) < Math.abs(Math.log(a.radius / r))
      ? b
      : a)
    const half = map.half * (r / map.radius)
    const { image } = map
    image.setAttribute('x', (cx - half).toFixed(1))
    image.setAttribute('y', (cy - half).toFixed(1))
    image.setAttribute('width', (2 * half).toFixed(1))
    image.setAttribute('height', (2 * half).toFixed(1))
    if (map !== shown) {
      for (const pass of passes)
        pass.setAttribute('in2', image.getAttribute('result')!)
      shown = map
    }
    // A map's full swing is 2 × the peak push.
    const swing = 2 * max * wave.amplitude * fade(t)
    passes[0]!.setAttribute('scale', (swing * (1 + wave.dispersion)).toFixed(2))
    passes[1]!.setAttribute('scale', swing.toFixed(2))
    passes[2]!.setAttribute('scale', (swing * (1 - wave.dispersion)).toFixed(2))
    // Filter only the map's square (fractions of the window): nothing moves outside it, and inside
    // it every pixel has a map (outside an feImage is transparent, which would throw pixels far off).
    const x0 = Math.max(0, (cx - half) / innerWidth)
    const y0 = Math.max(0, (cy - half) / innerHeight)
    const x1 = Math.min(1, (cx + half) / innerWidth)
    const y1 = Math.min(1, (cy + half) / innerHeight)
    region.setAttribute('x', x0.toFixed(4))
    region.setAttribute('y', y0.toFixed(4))
    region.setAttribute('width', Math.max(0, x1 - x0).toFixed(4))
    region.setAttribute('height', Math.max(0, y1 - y0).toFixed(4))
  }
  frame(0)

  // Written once: the seam is animated by the Web Animations API below, not by rewriting styles.
  // The circle fills the mask's box and fades over its outer 2 × FEATHER px, so its middle is
  // FEATHER px inside the box's edge; outside the box, nothing shows.
  const style = document.createElement('style')
  style.textContent = `${BASE_CSS}::view-transition-new(root){`
    + `mask-image:radial-gradient(closest-side,#000 calc(100% - ${2 * FEATHER}px),transparent 100%);`
    + `mask-repeat:no-repeat;mask-size:${2 * FEATHER}px ${2 * FEATHER}px;mask-position:${cx - FEATHER}px ${cy - FEATHER}px}`
  document.head.append(style)

  const lens = document.createElement('div')
  lens.className = 'reveal-lens'
  lens.setAttribute('aria-hidden', 'true')

  const transition = doc.startViewTransition(() => {
    update()
    // In the new page only: its group is the lens, above both root snapshots.
    document.body.append(lens)
  })

  let raf = 0
  let seam: Animation | undefined
  const tick = (): void => {
    // Progress straight from the seam's animation, so the wave never drifts from it.
    const t = Math.min(1, Number(seam?.currentTime ?? 0) / duration)
    frame(t)
    if (t < 1)
      raf = requestAnimationFrame(tick)
  }

  const cleanup = (): void => {
    cancelAnimationFrame(raf)
    // Filled forwards, it would outlive the transition and pin the next one's mask.
    seam?.cancel()
    lens.remove()
    style.remove()
    running = false
  }

  transition.ready.then(() => {
    // The seam runs on its own and holds the transition open while it does. Its box, centred on
    // the origin, has half-size FEATHER + front: linear, as `front` is. It's what the wave's
    // progress is read from, so the two never drift apart.
    const box = (half: number): { size: string, position: string } => ({
      size: `${2 * half}px ${2 * half}px`,
      position: `${cx - half}px ${cy - half}px`,
    })
    const [from, to] = [
      box(FEATHER),
      box(FEATHER + reach),
    ]
    seam = document.documentElement.animate({
      maskSize: [from.size, to.size],
      maskPosition: [from.position, to.position],
    }, {
      duration,
      easing: 'linear',
      fill: 'forwards',
      pseudoElement: '::view-transition-new(root)',
    })
    raf = requestAnimationFrame(tick)
  }, cleanup)
  transition.finished.then(cleanup, cleanup)
}
