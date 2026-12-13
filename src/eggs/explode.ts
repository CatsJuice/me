import type { Egg } from './types'
import { locale } from '../core/i18n'
import { videoExtension } from '../core/video'
import './explode.css'

const layers = [
  'mesh',
  'dom',
  'grid',
  'shadow',
  'plate',
  'video',
  'type',
  'glass',
]
const captions = [
  [
    'Mesh',
    '三角面',
    'Vertices follow each component’s bounds',
    '根据组件边界生成三角面',
  ],
  [
    'DOM',
    '节点树',
    'Elements nested inside each component',
    '组件里实际嵌套的网页元素',
  ],
  [
    'Layout',
    '布局',
    'Measured width and height in CSS pixels',
    '浏览器测出的宽度和高度，单位为 CSS 像素',
  ],
  [
    'Light',
    '光影',
    'Soft shadows tinted by the cover',
    '封面颜色向背面散射形成的柔光阴影',
  ],
  [
    'Color',
    '色块',
    'Seven colors sampled across each cover',
    '沿封面从左到右采样出七种颜色',
  ],
  [
    'Media',
    '影像',
    'Select a card to play its preview',
    '点选卡片查看视频预览',
  ],
  [
    'Type',
    '图文',
    'Original labels, icons and captions',
    '原页面的文字、图标和说明',
  ],
  [
    'Glass',
    '玻璃',
    'Edge highlights shift with the viewing angle',
    '随视角变化的边缘高光与反射',
  ],
] as const
const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v))
function ease(v: number) {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}

function panel(parent: HTMLElement, cls: string) {
  const el = document.createElement('div')
  el.className = cls
  parent.append(el)
  return el
}

// A luminous triangulation following each component's footprint.
function lattice(el: HTMLElement, w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w * 2
  canvas.height = h * 2
  el.append(canvas)
  const ctx = canvas.getContext('2d')!
  ctx.scale(2, 2)
  const cols = Math.ceil(w / 32)
  const rows = Math.ceil(h / 30)
  const point = (i: number, j: number) => [
    (i + (i && i < cols
      ? 0.34 * Math.sin(i * 53 + j * 7)
      : 0)) * w / cols,
    (j + (j && j < rows
      ? 0.34 * Math.cos(i * 11 + j * 47)
      : 0)) * h / rows,
  ] as const
  ctx.beginPath()
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const p = point(i, j)
      for (const q of [
        point(i + 1, j),
        point(i, j + 1),
        point(i + 1, j + 1),
      ]) {
        ctx.moveTo(...p)
        ctx.lineTo(...q)
      }
      ctx.fillStyle = '#dfffff'
      ctx.fillRect(p[0] - 1.6, p[1] - 1.6, 3.2, 3.2)
    }
  }
  ctx.strokeStyle = '#71daff'
  ctx.shadowColor = '#00afff'
  ctx.shadowBlur = 10
  ctx.stroke()
}

// Show the actual subtree, keeping only structural nodes at this scale.
function tree(node: HTMLElement, el: HTMLElement, height: number) {
  const rows = [
    el,
    ...el.querySelectorAll('.toy,.cover,.poster,.toy-meta,.toy-name,.toy-model,.toy-kind,.post-media,.post-info,.post-date,.app-row,.job-head,.job-body'),
  ]
  for (const child of rows.slice(0, Math.max(1, Math.floor((height - 6) / 17)))) {
    let depth = 0
    for (let parent = child; parent !== el && parent.parentElement; parent = parent.parentElement)
      depth++
    const line = document.createElement('span')
    line.style.paddingLeft = `${depth * 13}px`
    line.textContent = (depth ? '└ ' : '') + child.localName
    if (child.classList[0]) {
      const name = document.createElement('b')
      name.textContent = `.${child.classList[0]}`
      line.append(name)
    }
    node.append(line)
  }
}

function pigments(node: HTMLElement, img: HTMLImageElement, strip: boolean, signal: AbortSignal) {
  const canvas = document.createElement('canvas')
  canvas.width = strip ? 7 : 12
  canvas.height = strip ? 1 : 9
  const draw = () => {
    if (img.naturalWidth)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  }
  if (img.complete)
    draw()
  else img.addEventListener('load', draw, { once: true, signal })
  node.append(canvas)
}

const egg: Egg = {
  id: 'explode',
  hint: 'eggHintExplode',
  touchHint: 'eggHintTouchExplode',
  hintDelay: 1.45,
  start(stage) {
    const { width: w, height: h, reduced } = stage
    const zh = locale() === 'zh'
    const main = document.querySelector('main')!
    const root = panel(document.body, 'explode')

    const stack = panel(root, 'ex-stack')
    stack.setAttribute('aria-hidden', 'true')
    const planes = layers.map(layer => panel(stack, `ex-plane-${layer}`))
    const legend = panel(root, 'ex-legend')
    const note = panel(root, 'ex-note')
    let dirty = true
    let active = -1
    let isolate = 0
    let isolated = -1
    const buttons = legend.getElementsByTagName('button')
    function choose(i: number) {
      active = active === i
        ? -1
        : i
      if (active >= 0)
        isolated = active
      Array.from(buttons).forEach((button, j) => button.setAttribute('aria-pressed', String(j === active)))
      note.textContent = captions[active]?.[zh ? 3 : 2] ?? ''
      root.classList.toggle('solo', active >= 0)
      dirty = true
    }
    captions.forEach((caption, i) => {
      const button = document.createElement('button')
      button.textContent = caption[zh ? 1 : 0]
      button.setAttribute('aria-pressed', 'false')
      button.addEventListener('click', () => choose(i))
      legend.append(button)
    })
    const hud = document.createElement('canvas')
    root.append(hud)
    const ctx = hud.getContext('2d')!
    const dpr = Math.min(devicePixelRatio, 2)
    hud.width = w * dpr
    hud.height = h * dpr
    ctx.scale(dpr, dpr)
    const movie = document.createElement('video')
    movie.muted = movie.playsInline = movie.loop = true
    function release() {
      movie.pause()
      movie.removeAttribute('src')
      movie.load()
      movie.remove()
    }
    stage.untilRestored(() => {
      release()
      root.remove()
    })
    stage.on(document, 'visibilitychange', () => {
      if (!movie.isConnected)
        return
      if (document.hidden)
        movie.pause()
      else void movie.play().catch(() => movie.remove())
    })
    const parts = Array.from(main.querySelectorAll<HTMLElement>('.toys > li,.app-item,.job,.label,.post')).flatMap((el) => {
      const box = el.getBoundingClientRect()
      if (box.bottom <= 0 || box.top >= h || !box.width)
        return []
      const cover = el.querySelector<HTMLElement>('.cover,.post-media')
      const area = cover?.getBoundingClientRect() ?? box
      const src = cover && ((stage.dark && cover.dataset.videoDark) || cover.dataset.videoLight || cover.dataset.postVideo)
      const nodes = layers.map((layer, i) => {
        const node = panel(planes[i]!, `ex-${layer}`)
        const b = ['video', 'glass', 'plate', 'shadow'].includes(layer)
          ? area
          : box
        node.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`
        if (layer === 'mesh')
          lattice(node, b.width, b.height)
        if (layer === 'dom')
          tree(node, el, b.height)
        if (layer === 'grid')
          node.textContent = `${Math.round(b.width)} × ${Math.round(b.height)}`
        const img = cover?.querySelector('img')
        if (layer === 'plate' || layer === 'shadow') {
          if (img)
            pigments(node, img, layer === 'plate', stage.signal)
          else node.hidden = true
        }
        if (layer === 'glass')
          node.style.setProperty('--offset', `${(b.left / w - 0.5) * 80}%`)
        if (layer === 'glass' && !cover && !el.matches('.app-item'))
          node.hidden = true
        if (layer === 'type') {
          const copy = el.cloneNode(true) as HTMLElement
          copy.removeAttribute('style')
          copy.removeAttribute('id')
          copy.classList.add('ex-copy')
          copy.querySelectorAll('video,canvas,picture,.post-media > *,.app-stage,.app-veil').forEach(e => e.remove())
          copy.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'))
          copy.inert = true
          node.append(copy)
        }
        if (layer === 'video') {
          if (img) {
            const poster = new Image()
            poster.src = img.currentSrc || img.src
            if (cover?.classList.contains('contain'))
              poster.style.objectFit = 'contain'
            node.append(poster)
          }
          else {
            node.hidden = true
          }
        }
        return node
      })
      return {
        box,
        nodes,
        src,
        title: (el.querySelector('.toy-name,.app-name,.job-company,.post-date') ?? el).textContent.trim().slice(0, 30),
      }
    })
    function available(part?: typeof parts[number]) {
      Array.from(buttons).forEach((button, i) => {
        button.disabled = !(part
          ? [part]
          : parts).some(p => !p.nodes[i]!.hidden)
      })
    }
    available()
    type Part = typeof parts[number]
    let selected: Part | undefined
    let focus = 0
    let inspecting = false
    let yaw = 68
    let pitch = -10
    let gap = 1
    let targetGap = gap
    let intro = reduced ? 1 : 0
    let closing = false
    const pointers = new Map<number, PointerEvent>()
    let hit: Part | undefined
    let moved = 0
    function pinch() {
      const [a, b] = Array.from(pointers.values())
      return a && b
        ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
        : 0
    }
    root.addEventListener('wheel', (e: WheelEvent) => {
      if (active >= 0)
        choose(-1)
      targetGap = clamp(targetGap + e.deltaY * (e.deltaMode ? 0.04 : 0.0015), 0, 1.65)
      dirty = true
    })
    root.addEventListener('pointerdown', (e: PointerEvent) => {
      if (legend.contains(e.target as Node))
        return
      root.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, e)
      moved = pointers.size > 1
        ? 10
        : 0
      hit = parts.find(p => p.nodes.includes(e.target as HTMLDivElement))
    })
    root.addEventListener('pointermove', (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId)
      if (!prev)
        return
      const before = pinch()
      pointers.set(e.pointerId, e)
      const dx = e.clientX - prev.clientX
      const dy = e.clientY - prev.clientY
      moved += Math.hypot(dx, dy)
      if (active >= 0 && moved > 6)
        choose(-1)
      if (pointers.size > 1) {
        targetGap = clamp(targetGap + (pinch() - before) / 180, 0, 1.65)
      }
      else {
        yaw += dx * 0.32
        pitch = clamp(pitch - dy * 0.26, -76, 76)
      }
      dirty = true
    })
    root.addEventListener('pointercancel', (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      moved = 10
    })
    root.addEventListener('pointerup', (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId))
        return
      if (moved > 6 || closing || pointers.size)
        return
      if (active >= 0 && (!hit || inspecting)) {
        choose(-1)
        return
      }
      if (inspecting) {
        inspecting = false
        release()
      }
      else if (hit) {
        selected = hit
        inspecting = true
        if (hit.src && !reduced) {
          movie.src = hit.src + videoExtension()
          movie.poster = hit.nodes[5]!.querySelector('img')?.src ?? ''
          hit.nodes[5]!.append(movie)
          void movie.play().catch(() => movie.remove())
        }
      }
      available(inspecting ? selected : undefined)
      root.classList.toggle('inspecting', inspecting)
      dirty = true
    })

    const page = main.getBoundingClientRect()
    stage.style(main, { 'transform-origin': `${w / 2 - page.left}px ${h / 2 - page.top}px`, 'transform': 'none' })
    // All planes use viewport coordinates. Center and zoom the
    // inspected card, so even a clipped card can be examined in full.
    function render() {
      const tilt = ease(intro / 0.83)
      // The outer plates travel first and lock last, with a short settling stroke.
      const travel = clamp((intro - 0.23) / 0.77)
      const open = ease(travel)
      const stroke = (i: number) => {
        const t = clamp(travel * 1.24 - (3.5 - Math.abs(i - 3.5)) * 0.08)
        return ease(t) + 0.059 * Math.sin(3 * Math.PI * t) * Math.sin(Math.PI * t)
      }
      const detail = ease(focus)
      const box = selected?.box
      const width = w + ((box?.width ?? w) - w) * detail
      const height = h + ((box?.height ?? h) - h) * detail
      const zoom = Math.min(w * (0.51 - detail * 0.095) / width, h * (0.54 - detail * 0.12) / height)
      const solo = ease(isolate)
      const scale = 1 + (zoom * (1.2 + solo * 0.2 - Math.max(0, gap - 1) * 0.36 * (1 - solo)) - 1) * tilt
      const step = w * 0.099 * gap / scale
      const depth = (i: number) => (i - 3.5) * step * stroke(i) * (1 - solo)
      const matrix = new DOMMatrix().rotateAxisAngle(1, 0, 0, pitch * tilt * (1 - solo)).rotateAxisAngle(0, 1, 0, (yaw - solo * (yaw - 360 * Math.round(yaw / 360))) * tilt).scale(scale, scale, scale)
      const perspective = Math.max(w, h) * 2
      const transform = `perspective(${perspective}px) ${matrix}`
      main.style.transform = intro < 0.31
        ? transform
        : 'none'
      stack.style.transform = transform
      root.style.opacity = String(ease((intro - 0.05) / 0.25))
      stack.style.setProperty('--shine', `${50 + 48 * Math.sin(yaw * tilt * Math.PI / 90 + open * 2)}%`)
      for (const [i, plane] of planes.entries()) {
        plane.style.transform = `translateZ(${depth(i)}px)`
        const visible = i === isolated
          ? 1
          : 1 - ease(isolate * 2)
        plane.style.visibility = visible ? 'visible' : 'hidden'
        plane.style.opacity = String(visible * (i === 5 || i === 6
          ? 1
          : ease(intro * 2)))
      }
      for (const part of parts) {
        for (const node of part.nodes) {
          node.style.opacity = String(part === selected
            ? 1
            : 1 - ease(focus * 2))
          node.style.transform = part === selected && box
            ? `translate(${(w / 2 - box.left - box.width / 2) * detail}px,${(h / 2 - box.top - box.height / 2) * detail}px)`
            : ''
        }
      }
      // Project the same anchor points as the CSS camera onto the annotation canvas.
      function project(x: number, y: number, z: number) {
        const p = matrix.transformPoint({ x, y, z })
        const k = perspective / (perspective - p.z)
        return [w / 2 + p.x * k, h / 2 + p.y * k] as const
      }
      ctx.clearRect(0, 0, w, h)
      ctx.globalAlpha = open
      ctx.font = w < 620
        ? '9px monospace'
        : '12px monospace'
      ctx.fillStyle = '#fff'
      ctx.fillText('FIG. 08  /  OOOO.SO', 22, 32)
      ctx.fillStyle = '#ff7842'
      ctx.fillText(active >= 0
        ? (zh ? '再点层名返回' : 'TAP AGAIN TO RETURN')
        : inspecting
          ? selected!.title + (zh ? '  ·  轻点返回' : '  ·  TAP TO RETURN')
          : `ΔZ  ${Math.round(step)} PX`, 22, 50)
      legend.style.opacity = String(open)
      ctx.globalAlpha *= 1 - solo
      ctx.strokeStyle = '#ffffff70'
      ctx.lineWidth = 0.8
      ctx.setLineDash([3, 5])
      for (const x of [-width / 2, width / 2]) {
        for (const y of [-height / 2, height / 2]) {
          ctx.beginPath()
          ctx.moveTo(...project(x, y, -step * 4))
          ctx.lineTo(...project(x, y, step * 4))
          ctx.stroke()
        }
      }
      ctx.setLineDash([])
      ctx.textAlign = 'center'
      const reverse = Math.sin(yaw * Math.PI / 180) < 0
      legend.style.flexDirection = reverse ? 'row-reverse' : 'row'
      layers.forEach((_, i) => {
        const [x, y] = project(0, -height / 2, depth(i))
        const tx = w * (0.5 + ((reverse
          ? 7 - i
          : i) - 3.5) * (w < 700
          ? 0.121
          : 0.1))
        const ty = Math.max(82, h * 0.109)
        ctx.beginPath()
        ctx.moveTo(tx, ty + 7)
        ctx.lineTo(tx, ty + 17)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3)
      })
      ctx.textAlign = 'left'
      // Graduated depth gauge, with a detent at the nominal spacing.
      if (active >= 0)
        return
      ctx.fillStyle = '#89939d'
      for (let i = 0; i <= 33; i++) {
        ctx.fillRect(22 + i * 4, 60, 1, i % 5
          ? 3
          : 7)
      }
      ctx.fillStyle = '#ff7842'
      ctx.fillRect(21 + gap * 80, 59, 3, 9)
    }
    render()
    stage.frame((dt) => {
      if (!dirty)
        return
      intro = clamp(intro + dt * (closing
        ? -1.15
        : 0.68))
      isolate = clamp(isolate + (active >= 0
        ? 1
        : -1) * (reduced
        ? 1
        : dt * 2.8))
      focus = clamp(focus + (reduced
        ? 1
        : dt * 1.8) * (inspecting
        ? 1
        : -1))
      gap += (targetGap - gap) * (reduced
        ? 1
        : 1 - Math.exp(-dt * 12))
      if (Math.abs(gap - targetGap) < 0.001)
        gap = targetGap
      render()
      dirty = isolate !== Number(active >= 0) || closing || intro < 1 || gap !== targetGap || focus !== Number(inspecting)
    })
    return async (instant) => {
      if (instant)
        return
      choose(-1)
      closing = true
      inspecting = false
      yaw %= 360
      if (yaw > 180)
        yaw -= 360
      if (yaw < -180)
        yaw += 360
      dirty = true
      await stage.wait(intro / 1.15 + 0.04)
    }
  },
}
export default egg
