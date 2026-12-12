import type { Stage } from './stage'
import { site } from '../data/site'

type Draw = (ctx: CanvasRenderingContext2D) => void

export interface AtlasTile {
  detail: () => HTMLCanvasElement
  name: string
  el: HTMLElement
  u: number
  v: number
  du: number
  dv: number
  kind: 'project' | 'text'
}

const width = 320
const height = 240
const columns = 6
const gutter = 8
const ink = '#0c1016'
const paper = '#fff5db'
const copper = '#edb779'
const mono = 'ui-monospace, Menlo, monospace'

function text(el: Element, selector: string): string {
  return el.querySelector(selector)?.textContent?.trim() ?? ''
}

/**
 * A contact print made from the actual page, including projects below the fold.
 * The atlas is upright in canvas space. Three uploads it with flipY enabled.
 */
export function makeAtlas(stage: Stage) {
  const root = document.querySelector<HTMLElement>('main')!
  const projects = Array.from(root.querySelectorAll<HTMLElement>('.toy')).slice(0, 29)
  const groups = Array.from(root.querySelectorAll<HTMLElement>('.toy-group')).slice(0, 2)
  const jobs = Array.from(root.querySelectorAll<HTMLElement>('.job'))
  const apps = Array.from(root.querySelectorAll<HTMLElement>('.app-item'))
  const title = document.querySelector<HTMLElement>('.bar-name')!
  const work = root.querySelector<HTMLElement>('#work-title')!
  const indie = root.querySelector<HTMLElement>('#indie-title')!
  const posts = root.querySelector<HTMLElement>('.posts-section')
  const brand = title.textContent!.trim()
  const canvas = document.createElement('canvas')
  const scale = stage.maxDpr >= 2
    ? 1
    : 0.7
  const w = width * scale
  const h = height * scale
  const strideX = w + 2 * gutter
  const strideY = h + 2 * gutter
  canvas.width = columns * strideX
  canvas.height = columns * strideY
  const c = canvas.getContext('2d', { alpha: false })!
  c.fillStyle = ink
  c.fillRect(0, 0, canvas.width, canvas.height)
  const tiles: AtlasTile[] = []
  const photos = new Map<Element, HTMLImageElement>()
  const pending: Promise<void>[] = []
  const originX = (i: number) => (i % columns) * strideX + gutter
  const originY = (i: number) => Math.floor(i / columns) * strideY + gutter

  function paint(i: number, draw: Draw): void {
    c.save()
    c.translate(originX(i), originY(i))
    c.scale(scale, scale)
    c.beginPath()
    c.rect(0, 0, width, height)
    c.clip()
    c.fillStyle = ink
    c.fillRect(0, 0, width, height)
    draw(c)
    c.restore()
  }

  function tile(el: HTMLElement, name: string, kind: AtlasTile['kind'], draw: Draw): void {
    const i = tiles.length
    tiles.push({
      el,
      name,
      kind,
      u: originX(i) / canvas.width,
      v: 1 - (originY(i) + h) / canvas.height,
      du: w / canvas.width,
      dv: h / canvas.height,
      // Rasterise type again only when this pane is brought up close.
      detail() {
        const page = document.createElement('canvas')
        const zoom = stage.width < 700
          ? 2
          : 4
        page.width = width * zoom
        page.height = height * zoom
        const ctx = page.getContext('2d', { alpha: false })!
        ctx.scale(zoom, zoom)
        ctx.fillStyle = ink
        ctx.fillRect(0, 0, width, height)
        draw(ctx)
        return page
      },
    })
    paint(i, draw)
  }

  function line(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, max = 280, color = paper, family = 'system-ui'): void {
    ctx.font = `600 ${size}px ${family}, "PingFang SC", sans-serif`
    ctx.fillStyle = color
    ctx.fillText(value, x, y, max)
  }

  const dark = stage.dark
  const fade = c.createLinearGradient(0, 153, 0, height)
  fade.addColorStop(0, '#08091000')
  fade.addColorStop(0.6, '#08091083')
  fade.addColorStop(1, '#080910e8')
  projects.forEach((el, index) => {
    const name = text(el, '.toy-name')
    const num = String(index + 1).padStart(2, '0')
    const poster = el.querySelector<HTMLImageElement>('.poster img')!
    const alternative = dark && el.querySelector<HTMLSourceElement>('source[data-theme]')?.srcset
    const url = new URL(alternative || poster.src, location.href)
    const local = url.origin === location.origin
    const loaded = local && poster.currentSrc === url.href && poster.complete && poster.naturalWidth
    const contain = !!el.querySelector('.cover.contain')
    const project = (ctx: CanvasRenderingContext2D, image?: HTMLImageElement): void => {
      if (image?.naturalWidth) {
        const fit = (contain ? Math.min : Math.max)(width / image.naturalWidth, height / image.naturalHeight)
        const dx = image.naturalWidth * fit
        const dy = image.naturalHeight * fit
        if (contain && !dark) {
          ctx.fillStyle = '#e5e0d3'
          ctx.fillRect(0, 0, width, height)
        }
        ctx.drawImage(image, (width - dx) / 2, (height - dy) / 2, dx, dy)
        ctx.fillStyle = '#efbb6e0a'
        ctx.fillRect(0, 0, width, height)
      }
      else {
        line(ctx, brand, 17, 128, 42)
      }
      ctx.fillStyle = fade
      ctx.fillRect(0, 153, width, height - 153)
      line(ctx, name, 15, 224, 17, 244)
      line(ctx, num, 282, 224, 15, 26, copper, mono)
    }
    if (loaded)
      photos.set(el, poster)
    tile(el, name, 'project', ctx => project(ctx, photos.get(el)))
    if (!loaded && local && !stage.ended) {
      // Do not modify the page's lazy images or sample cross-origin video.
      const img = new Image()
      const abort = (): void => img.removeAttribute('src')
      stage.signal.addEventListener('abort', abort, { once: true })
      img.crossOrigin = 'anonymous'
      img.src = url.href
      pending.push(img.decode().then(() => {
        if (!stage.ended) {
          photos.set(el, img)
          paint(index, ctx => project(ctx, img))
        }
      }, () => {}).finally(() => stage.signal.removeEventListener('abort', abort)))
    }
  })

  // Draw from the original photos. Drawing the canvas back into itself forces
  // a full texture copy on each thumbnail in GPU-backed 2D contexts.
  function grid(ctx: CanvasRenderingContext2D, group: HTMLElement, x: number, y: number, size: number, cols: number): void {
    const groupItems = group.querySelectorAll('.toy')
    for (let k = 0; k < Math.min(groupItems.length, cols * 2); k++) {
      const photo = photos.get(groupItems[k]!)
      if (!photo)
        continue
      const ix = x + k % cols * (size + 5)
      const iy = y + Math.floor(k / cols) * (size * 0.75 + 5)
      ctx.drawImage(photo, ix, iy, size, size * 0.75)
    }
  }

  const miniatures: Array<() => void> = []
  function miniature(el: HTMLElement, name: string, draw: Draw): void {
    const i = tiles.length
    tile(el, name, 'text', draw)
    miniatures.push(() => paint(i, draw))
  }

  miniature(root, brand, (ctx) => {
    line(ctx, brand, 12, 25, 16)
    line(ctx, work.textContent!, 12, 48, 9, 75, copper)
    jobs.forEach((job, i) => line(ctx, text(job, '.job-company'), 12, 66 + i * 17, 10, 75))
    line(ctx, indie.textContent!, 12, 126, 9, 75, copper)
    apps.forEach((app, i) => line(ctx, text(app, '.app-name'), 12, 145 + 17 * i, 10, 75))
    groups.forEach((group, i) => {
      line(ctx, text(group, '.label'), 99, 45 + 99 * i, 9, 195, copper)
      grid(ctx, group, 99, 51 + 99 * i, 48, 4)
    })
  })
  tile(title, brand, 'text', (ctx) => {
    line(ctx, brand, 17, 138, 63, 286)
    line(ctx, new URL(site.url).hostname, 21, 175, 17, 260, copper, mono)
  })
  tile(work, work.textContent!, 'text', (ctx) => {
    line(ctx, work.textContent!, 20, 39, 16, 280, copper, mono)
    jobs.forEach((job, i) => {
      const y = 95 + 75 * i
      line(ctx, text(job, '.job-company'), 20, y, 26, 172)
      line(ctx, text(job, '.job-years'), 200, y, 14, 101, copper, mono)
      line(ctx, Array.from(job.querySelectorAll('.job-project'), e => e.textContent).join('   '), 20, y + 24, 15)
    })
  })
  tile(indie, indie.textContent!, 'text', (ctx) => {
    line(ctx, indie.textContent!, 20, 39, 16, 280, copper, mono)
    apps.forEach((app, i) => {
      line(ctx, text(app, '.app-name'), 20, 92 + 51 * i, 24, 164)
      line(ctx, text(app, '.app-platform'), 190, 92 + 51 * i, 13, 111, copper, mono)
    })
  })
  for (const group of groups) {
    const name = text(group, '.label')
    miniature(group, name, (ctx) => {
      line(ctx, name, 20, 54, 25)
      grid(ctx, group, 20, 79, 90, 3)
    })
  }
  if (posts) {
    const name = text(posts, '.label')
    tile(posts, name, 'text', (ctx) => {
      line(ctx, name, 20, 39, 16, 280, copper, mono)
      Array.from(posts.querySelectorAll('.post')).slice(0, 3).forEach((post, i) => {
        line(ctx, text(post, '.post-date'), 20, 78 + i * 54, 12, 150, copper, mono)
        const first = text(post, '.post-text').split('\n')[0]!
        line(ctx, first.length > 16
          ? `${first.slice(0, 16)}…`
          : first, 20, 101 + i * 54, 16)
      })
    })
  }
  const ready = Promise.all(pending).then(() => {
    if (pending.length && !stage.ended)
      miniatures.forEach(repaint => repaint())
  })
  return { canvas, tiles, ready }
}
