import type Lenis from 'lenis'
import { setLabel } from './core/i18n'
import { media as queries } from './core/media'
import { springTiming } from './core/spring'

export interface Theater {
  readonly isOpen: boolean
  toggle: () => void
  close: () => void
}

/** Room between the video and the window's edges, CSS px. */
const MARGIN = 40
const MARGIN_NARROW = 12

type Movable = Element & { moveBefore?: (node: Node, child: Node | null) => void }

/**
 * Moves `node` into `parent` before `before`. With `moveBefore` a playing video keeps playing;
 * a plain move takes it out of the document, which pauses it, so it's started again.
 */
export function move(parent: Element, node: HTMLElement, before: Node | null): void {
  const target = parent as Movable
  if (target.moveBefore) {
    target.moveBefore(node, before)
    return
  }
  const video = node.querySelector('video')
  const playing = !!video && !video.paused
  parent.insertBefore(node, before)
  if (playing)
    void video.play().catch(() => {})
}

/**
 * The player's "full screen": the card grows into the middle of the window over the dimmed,
 * blurred page, and shrinks back into its place. The card is lifted into a fixed layer (the
 * masonry moves cards with transforms, and position: fixed inside one would not be fixed); a
 * placeholder keeps its place in the layout. Both ways it's a FLIP: the card is given its final
 * size at once and a transform takes it from where it was, so only transform and opacity animate
 * and the player lays out once, not every frame.
 */
export function createTheater(card: HTMLElement, { lenis, onChange }: {
  lenis: Lenis | null
  onChange: (open: boolean) => void
}): Theater {
  let open = false
  let placeholder: HTMLElement | undefined
  let layer: HTMLElement | undefined
  let backdrop: HTMLElement | undefined
  let settle: ReturnType<typeof setTimeout> | undefined

  const ratio = (): number => {
    const [w = 16, h = 9] = card.style.aspectRatio.split('/').map(Number)
    return w / h
  }

  /** Where the card sits when open: as large as fits, in the middle of the window. */
  const stage = (): DOMRect => {
    const m = innerWidth < 640
      ? MARGIN_NARROW
      : MARGIN
    const r = ratio()
    let w = innerWidth - 2 * m
    let h = w / r
    if (h > innerHeight - 2 * m) {
      h = innerHeight - 2 * m
      w = h * r
    }
    return new DOMRect((innerWidth - w) / 2, (innerHeight - h) / 2, w, h)
  }

  const place = (rect: DOMRect): void => {
    Object.assign(card.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    })
  }

  /** Animates the card from `from` to where it is now. */
  const flip = (from: DOMRect, done?: () => void): void => {
    clearTimeout(settle)
    const to = card.getBoundingClientRect()
    if (queries.reducedMotion.matches || !to.width) {
      card.style.transform = ''
      done?.()
      return
    }
    card.style.transition = 'none'
    card.style.transformOrigin = '0 0'
    card.style.transform = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`
    void card.offsetWidth
    const { duration, easing } = springTiming()
    card.style.transition = `transform ${duration}ms ${easing}, border-radius ${duration}ms ${easing}`
    card.style.transform = ''
    settle = setTimeout(() => {
      card.style.transition = ''
      done?.()
    }, duration)
  }

  const onResize = (): void => place(stage())
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }
  /** The page behind stays put: wheel and touch scrolling stop at the layer. */
  const hold = (e: Event): void => {
    e.preventDefault()
    e.stopPropagation()
  }

  function show(): void {
    if (open)
      return
    open = true
    const from = card.getBoundingClientRect()

    placeholder = document.createElement('div')
    placeholder.className = 'post-media-placeholder'
    placeholder.style.aspectRatio = card.style.aspectRatio
    card.before(placeholder)

    backdrop = document.createElement('div')
    backdrop.className = 'theater-backdrop'
    layer = document.createElement('div')
    layer.className = 'theater'
    layer.setAttribute('role', 'dialog')
    layer.setAttribute('aria-modal', 'true')
    setLabel(layer, 'video')
    layer.addEventListener('click', (e) => {
      if (e.target === layer)
        close()
    })
    layer.addEventListener('wheel', hold, { passive: false })
    layer.addEventListener('touchmove', hold, { passive: false })
    document.body.append(backdrop, layer)
    move(layer, card, null)

    card.classList.add('in-theater')
    place(stage())
    flip(from)
    requestAnimationFrame(() => backdrop?.classList.add('shown'))

    lenis?.stop()
    addEventListener('resize', onResize)
    document.addEventListener('keydown', onKey)
    card.focus({ preventScroll: true })
    onChange(true)
  }

  function close(): void {
    if (!open || !placeholder || !layer || !backdrop)
      return
    open = false
    const from = card.getBoundingClientRect()
    const home = placeholder.getBoundingClientRect()
    const [p, l, b] = [placeholder, layer, backdrop]
    placeholder = layer = backdrop = undefined

    place(home)
    card.classList.add('leaving')
    b.classList.remove('shown')
    removeEventListener('resize', onResize)
    document.removeEventListener('keydown', onKey)
    onChange(false)

    flip(from, () => {
      card.classList.remove('in-theater', 'leaving')
      Object.assign(card.style, {
        left: '',
        top: '',
        width: '',
        height: '',
        transformOrigin: '',
      })
      move(p.parentElement!, card, p)
      p.remove()
      l.remove()
      b.remove()
      lenis?.start()
      card.focus({ preventScroll: true })
    })
  }

  return {
    get isOpen() {
      return open
    },
    toggle: () => open
      ? close()
      : show(),
    close,
  }
}
