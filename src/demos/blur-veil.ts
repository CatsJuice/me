/**
 * A radial progressive blur behind a card's icon and name, drawn from the scene's own canvas
 * each frame, instead of stacked `backdrop-filter` layers with masks: Chromium drops those masks
 * in some compositing states and blurs the whole box, edge and all.
 *
 * The region under the ellipse is blurred twice (by drawing it down small and back up, which
 * every browser smooths), the softer copy over the whole ellipse and the stronger one at its
 * core, each faded out with a radial alpha, so the blur eases off with no edge.
 */

interface Shape { cx: number, cy: number, rx: number, ry: number }

export interface BlurVeil {
  draw: (source: HTMLCanvasElement, dpr: number) => void
}

interface Pass { small: CanvasRenderingContext2D, layer: CanvasRenderingContext2D }

function context(): CanvasRenderingContext2D | null {
  return document.createElement('canvas').getContext('2d')
}

/** Sizes a scratch canvas, only when it changes: assigning a size reallocates it, even the same. */
function fit(c: CanvasRenderingContext2D, w: number, h: number): void {
  if (c.canvas.width !== w)
    c.canvas.width = w
  if (c.canvas.height !== h)
    c.canvas.height = h
}

export function createBlurVeil(after: Element, shape: Shape): BlurVeil | null {
  const out = document.createElement('canvas')
  const ctx = out.getContext('2d')
  const scratch = [
    context(),
    context(),
    context(),
    context(),
  ]
  if (!ctx || scratch.some(c => !c))
    return null
  const [s0, l0, s1, l1] = scratch as CanvasRenderingContext2D[]
  const soft: Pass = { small: s0!, layer: l0! }
  const strong: Pass = { small: s1!, layer: l1! }
  const W = shape.cx + shape.rx
  const H = shape.cy + shape.ry
  out.setAttribute('aria-hidden', 'true')
  Object.assign(out.style, {
    position: 'absolute',
    inset: '0 auto auto 0',
    width: `${W}px`,
    height: `${H}px`,
    pointerEvents: 'none',
  })
  after.insertAdjacentElement('afterend', out)

  /** `source`'s top-left w×h blurred by about `k` px, faded out from `inner` to `outer` (0–1 of the ellipse). */
  function pass({ small, layer }: Pass, source: HTMLCanvasElement, w: number, h: number, dpr: number, k: number, inner: number, outer: number): void {
    // halve step by step down to the target size, so the result is smooth rather than blocky;
    // each draw replaces what is there ('copy'), so nothing is cleared or left over between frames
    let sw = Math.max(1, Math.ceil(w / 2))
    let sh = Math.max(1, Math.ceil(h / 2))
    fit(small, sw, sh)
    small.globalCompositeOperation = 'copy'
    small.imageSmoothingQuality = 'high'
    small.drawImage(source, 0, 0, w, h, 0, 0, sw, sh)
    const target = Math.max(1, (k * dpr) / 2)
    for (let s = 2; s < target; s *= 2) {
      const nw = Math.max(1, Math.ceil(sw / 2))
      const nh = Math.max(1, Math.ceil(sh / 2))
      small.drawImage(small.canvas, 0, 0, sw, sh, 0, 0, nw, nh)
      sw = nw
      sh = nh
    }
    fit(layer, w, h)
    layer.globalCompositeOperation = 'copy'
    layer.imageSmoothingQuality = 'high'
    layer.drawImage(small.canvas, 0, 0, sw, sh, 0, 0, w, h)
    // fade it out radially
    layer.globalCompositeOperation = 'destination-in'
    layer.save()
    layer.scale(dpr, dpr)
    layer.translate(shape.cx, shape.cy)
    layer.scale(shape.rx, shape.ry)
    const g = layer.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, '#000')
    g.addColorStop(inner, '#000')
    g.addColorStop(inner + (outer - inner) * 0.5, 'rgba(0,0,0,0.5)')
    g.addColorStop(outer, 'rgba(0,0,0,0)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    layer.fillStyle = g
    layer.fillRect(-shape.cx / shape.rx, -shape.cy / shape.ry, W / shape.rx, H / shape.ry)
    layer.restore()
    ctx!.drawImage(layer.canvas, 0, 0)
  }

  return {
    draw(source, dpr) {
      const w = Math.round(W * dpr)
      const h = Math.round(H * dpr)
      if (out.width !== w || out.height !== h) {
        out.width = w
        out.height = h
      }
      ctx.clearRect(0, 0, w, h)
      if (!source.width || !source.height)
        return
      pass(soft, source, w, h, dpr, 4, 0.55, 1)
      pass(strong, source, w, h, dpr, 12, 0.35, 0.8)
    },
  }
}
