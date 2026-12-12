import type { Ctx } from '../paint'
import type { View } from './render'
import type { Sticker } from './stock'
import { random, sprite } from '../paint'
import { HEIGHT, PAGE } from './stock'

const red = '#ef5839'
const blue = '#29385a'

function gradient(ctx: Ctx, x: number, y: number, dx: number, dy: number, colors: string[]) {
  const g = ctx.createLinearGradient(x, y, x + dx, y + dy)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}

function rounded(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fillStyle = fill
  ctx.fill()
}

function binding(ctx: Ctx, single: boolean) {
  const scale = Math.hypot(ctx.getTransform().a, ctx.getTransform().b)
  ctx.save()
  ctx.lineCap = 'round'
  for (let i = 0; i < 12; i++) {
    const y = 35 + i * 50
    for (const x of single
      ? [17]
      : [-17, 17]) {
      rounded(ctx, x - 6.5, y - 6, 13, 17, 6, '#fffefa')
      rounded(ctx, x - 6.5, y - 7, 13, 16.5, 6, '#877c69')
      rounded(ctx, x - 6.5, y - 7, 13, 15, 6, '#332d2a')
    }
    for (const d of [-3, 4]) {
      const line = new Path2D()
      line.moveTo(-17, d + y)
      line.bezierCurveTo(-15, y + d - 6, 15, y + d - 6, 17, y + d)
      ctx.save()
      ctx.shadowColor = '#241800bd'
      ctx.shadowBlur = scale * 3
      ctx.shadowOffsetY = scale * 3.5
      ctx.lineWidth = 5.5
      ctx.strokeStyle = '#3e3931'
      ctx.stroke(line)
      ctx.restore()
      ctx.lineWidth = 4.3
      ctx.strokeStyle = gradient(ctx, -18, 0, 36, 0, [
        '#383534',
        '#f9f7ef',
        '#908e84',
        '#f1f1ed',
        '#aaa69c',
        '#6b6563',
        '#fffae3',
        '#383534',
      ])
      ctx.stroke(line)
      ctx.translate(0, -1)
      ctx.strokeStyle = '#ffffffad'
      ctx.lineWidth = 1.1
      ctx.stroke(line)
      ctx.translate(0, 1)
    }
  }
  ctx.restore()
}

function tape(ctx: Ctx, x: number, y: number, rotation: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.beginPath()
  for (let i = 0; i <= 10; i++)
    ctx.lineTo(-56 + i % 2 * 3, -13 + i * 2.6)
  for (let i = 10; i >= 0; i--)
    ctx.lineTo(56 - i % 2 * 3, -13 + i * 2.6)
  ctx.closePath()
  ctx.clip()
  ctx.fillStyle = '#ffdb8ce0'
  ctx.fillRect(-56, -13, 112, 26)
  ctx.rotate(0.68)
  ctx.fillStyle = '#f298269c'
  for (let i = -60; i < 60; i += 13)
    ctx.fillRect(i, -64, 6, 128)
  ctx.restore()
}

function cat(ctx: Ctx, x: number, y: number, size: number, wink = false) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 2.6
  ctx.stroke(new Path2D('M-18 -2L-17 -17L-7 -10Q0 -12 7 -10L16 -17L18 -2C27 17 -24 20 -18 -2ZM-3 4Q-1 7 0 3Q1 7 4 4M-8 -1v2M-15 3l-8 -1m8 4-7 2M15 3l8 -1m-8 4 7 2'))
  ctx.stroke(new Path2D(wink ? 'M11 -2L7 0L11 1' : 'M8 -1v2'))
  ctx.restore()
}

function stamp(ctx: Ctx, x: number, y: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(0.21)
  ctx.globalAlpha = 0.82
  ctx.strokeStyle = ctx.fillStyle = '#df4329'
  ctx.lineWidth = 2.4
  for (const radius of [49, 45, 29]) {
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.stroke()
    ctx.lineWidth = 1.3
  }
  cat(ctx, 0, 2, 1.04, true)
  ctx.textAlign = 'center'
  ctx.font = '900 11px ui-monospace, monospace'
  for (const [i, str] of ['CATSJUICE', '★ OOOO.SO ★'].entries()) {
    for (let j = 0; j < str.length; j++) {
      ctx.save()
      ctx.rotate((j - (str.length - 1) / 2) * 0.245 * (i
        ? -1
        : 1))
      ctx.fillText(str[j]!, 0, i
        ? 41
        : -33)
      ctx.restore()
    }
  }
  for (let i = 0; i < 4; i++) {
    ctx.beginPath()
    ctx.moveTo(-109, i * 7)
    ctx.bezierCurveTo(-93, i * 7 - 14, -73, i * 7 + 12, -52, i * 7 - 4)
    ctx.stroke()
  }
  ctx.restore()
}

function pageArt(ctx: Ctx, right: boolean, title: HTMLImageElement) {
  ctx.save()
  ctx.lineWidth = 3.25
  ctx.lineJoin = ctx.lineCap = 'round'
  if (right) {
    stamp(ctx, 386, 78)
    ctx.strokeStyle = blue
    ctx.setLineDash([4, 6])
    ctx.lineWidth = 2.1
    ctx.stroke(new Path2D('M226 408q23-69 55-57c48 18-30 45-9-10Q284 309 317 323'))
    ctx.setLineDash([])
    ctx.stroke(new Path2D('M309 313L319 323L304 328'))
    ctx.strokeStyle = red
    ctx.lineWidth = 3.6
    ctx.stroke(new Path2D('M396 533l20-14-7 17 23-14-14 23 24-10'))
  }
  else {
    ctx.translate(38, 29)
    ctx.rotate(-0.042)
    ctx.drawImage(title, 0, 0, 285, 67)
    ctx.rotate(0.042)
    ctx.translate(-38, -29)
    ctx.strokeStyle = red
    ctx.stroke(new Path2D('M270 192C316 231 239 249 258 217C278 188 291 236 277 268L271 253M277 268L290 257'))
    ctx.strokeStyle = blue
    ctx.stroke(new Path2D('M53 534C33 514 18 550 62 563C84 525 61 517 53 534Z'))
    ctx.strokeStyle = '#4d79ac'
    ctx.stroke(new Path2D('M378 418q8-11 17-1t17-2t17-1M385 430q7-9 16-1t17-2'))
  }
  const stars = right
    ? [
        [289, 180, 9],
        [52, 231, 11],
        [69, 243, 5],
        [73, 528, 13],
        [418, 312, 6],
      ]
    : [
        [350, 57, 11],
        [370, 42, 5],
        [53, 313, 7],
        [202, 426, 10],
        [127, 555, 8],
      ]
  for (const [x, y, r] of stars as [number, number, number][]) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(0.17)
    ctx.scale(r / 10, r / 10)
    ctx.fillStyle = r > 8
      ? '#f5a81c'
      : red
    ctx.fill(new Path2D('M0 -13Q1 -2 10 0Q1 2 0 13Q-1 2-10 0Q-1 -2 0 -13'))
    ctx.restore()
  }
  ctx.restore()
}

/** Print a clean sheet for the poster too, without the cover, wire or hidden prizes. */
export function paper(ctx: Ctx, title: HTMLImageElement, single: boolean, favorites: boolean, offset: number, poster = false) {
  const width = !single
    ? 2 * PAGE
    : PAGE
  if (!poster) {
    const dpr = Math.hypot(ctx.getTransform().a, ctx.getTransform().b)
    ctx.save()
    for (const depth of [24, 6]) {
      ctx.shadowColor = '#061312aa'
      ctx.shadowBlur = dpr * depth
      ctx.shadowOffsetX = dpr * depth * 0.26
      ctx.shadowOffsetY = dpr * depth * 0.72
      rounded(ctx, -11, -8, width + 22, HEIGHT + 21, 21, '#202944')
    }
    ctx.restore()
    rounded(ctx, -11, -10, width + 22, HEIGHT + 20, 21, '#455478')
    rounded(ctx, -11, -8, width + 21, HEIGHT + 18, 21, '#283452')
    for (let j = 5; j > 0; j--) {
      rounded(ctx, -j, j * 0.9, width + j * 2, HEIGHT + 2, 15, j % 2
        ? '#afa99a'
        : '#e3dcc9')
    }
  }
  const texture = sprite(128, 128, 1)
  const rand = random(13)
  const pixels = texture.ctx.createImageData(128, 128)
  for (let i = 3; i < pixels.data.length; i += 4)
    pixels.data[i] = rand() * 11
  texture.ctx.putImageData(pixels, 0, 0)
  for (let x = 0; x < width; x += PAGE) {
    ctx.save()
    ctx.translate(x, 0)
    const right = x > 0
    rounded(ctx, 0, 0, PAGE, HEIGHT, poster ? 0 : 13, gradient(ctx, 0, 0, PAGE, HEIGHT, ['#fffef6', '#faf8ed', '#f9f4e5']))
    ctx.clip()
    ctx.fillStyle = '#51618239'
    for (let j = 14; j < HEIGHT; j += 16) {
      for (let i = 8; i < PAGE; i += 16)
        ctx.fillRect(i, j, 1.3, 1.3)
    }
    if (!favorites) {
      pageArt(ctx, right, title)
    }
    else {
      ctx.drawImage(title, 91, 25, 235, 56)
      ctx.save()
      ctx.translate(408, 58)
      ctx.scale(0.68, 0.68)
      stamp(ctx, 0, 0)
      ctx.restore()
      ctx.strokeStyle = red
      ctx.lineWidth = 3
      ctx.stroke(new Path2D('M63 51C45 34 36 63 66 74C88 49 72 39 63 51Z'))
      ctx.fillStyle = '#f2a619'
      ctx.fill(new Path2D('M411 508Q414 522 426 523Q412 526 411 539Q408 525 398 523Q409 522 411 508M76 387Q77 398 86 398Q77 399 76 410Q74 399 66 398Q74 397 76 387'))
    }
    ctx.font = 'bold 11px ui-monospace, monospace'
    ctx.fillStyle = '#716e64'
    ctx.textAlign = 'center'
    ctx.fillText(favorites
      ? '♥    F A V O R I T E S    ♥'
      : `—  ${String(offset + 1 + x / PAGE).padStart(2, '0')}  —`, 240, 602)
    if (!poster) {
      const left = x === 0 && !single
      ctx.fillStyle = gradient(ctx, left ? PAGE : 0, 0, left
        ? -48
        : 48, 0, [
        '#43321a44',
        '#5b492623',
        '#65583e0a',
        '#fff0',
      ])
      ctx.fillRect(0, 0, PAGE, HEIGHT)
    }
    ctx.fillStyle = ctx.createPattern(texture.canvas, 'repeat')!
    ctx.fillRect(0, 0, PAGE, HEIGHT)
    ctx.restore()
  }
  if (!poster) {
    ctx.save()
    ctx.translate(!single
      ? PAGE
      : 0, 0)
    binding(ctx, single)
    ctx.restore()
    tape(ctx, width - 27, HEIGHT - 22, -0.75)
  }
}

const greetings: Record<string, [string, string]> = {
  'Astro Shot': ['wish!', '许个愿！'],
  'Sticker Forge': ['meow!', '喵！'],
  'Car Wash': ['squeak!', '洗香香！'],
  'Covelet': ['aloha!', '度假咯！'],
  'Racing Pro': ['vroom!', '冲鸭！'],
  'Sticky Note': ['psst!', '记住啦！'],
  'KeyPop': ['♪ ♫ ♪', '♪ ♫ ♪'],
  'Medal Forge': ['MVP!', '冠军！'],
  'Nerina': ['blub!', '咕噜！'],
  'Random City': ['beep!', '嘀嘀！'],
  'iPad Cursor': ['click!', '点到啦！'],
  'Masonry Flow': ['stack!', '叠叠乐！'],
  'Dockbar': ['boing!', '弹一下！'],
  'Contribution Image': ['+1', '又绿了！'],
  'SVG Drawing': ['doodle!', '画只猫！'],
  'Noise Generator': ['shhh…', '沙沙沙…'],
  'Clock Clock': ['tick tock', '滴答！'],
  'Curve Paper': ['whoosh!', '翻一页！'],
  'Leopold FC750R': ['clack!', '咔哒！'],
  'Text Morph': ['Aa!', '变！'],
  'Canvas Calendar': ['today!', '就是今天！'],
  '田子坊': ['ni hao!', '侬好！'],
  'Starfall Parking': ['parked!', '停好啦！'],
  'Velvet River Hold\'em': ['all in!', '全押！'],
  'Terra Works': ['grow!', '发芽了！'],
  'Photo Parallax': ['cheese!', '茄子！'],
}

export function secrets(ctx: Ctx, view: View, pieces: Sticker[], zh: boolean, peeling?: Sticker) {
  ctx.save()
  ctx.translate(view.x, view.y)
  ctx.scale(view.scale, view.scale)
  for (const s of pieces) {
    if (s !== peeling && Math.hypot(s.x - s.home.x, s.y - s.home.y) < 25)
      continue
    ctx.save()
    ctx.translate(s.home.x, s.home.y)
    ctx.rotate(-s.home.angle)
    ctx.fillStyle = ctx.strokeStyle = s.id % 2
      ? '#e55c47'
      : '#326b9b'
    ctx.globalAlpha = 0.8
    cat(ctx, 0, -5, 0.98, s.id % 3 > 0)
    ctx.font = 'bold 11px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.fillText(s.name, 0, 25, 126)
    ctx.font = 'bold 13px system-ui'
    ctx.fillText(greetings[s.name]?.[zh ? 1 : 0] ?? '♥', 35, -28)
    ctx.restore()
  }
  ctx.restore()
}
