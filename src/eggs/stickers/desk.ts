import type { Ctx } from '../paint'
import { random, sprite } from '../paint'

/** A tile of finely grained vinyl. The desk is painted only when the book opens or the light changes. */
function grain(ctx: Ctx): CanvasPattern {
  const { canvas, ctx: tile } = sprite(128, 128, 1)
  const rand = random(5177)
  const pixels = tile.createImageData(128, 128)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data.fill(Math.round(rand()) * 255, i, i + 3)
    pixels.data[i + 3] = rand() * 10
  }
  tile.putImageData(pixels, 0, 0)
  return ctx.createPattern(canvas, 'repeat')!
}

// Along the Y axis, across a hexagonal pencil.
function band(ctx: Ctx, ...colors: string[]): CanvasGradient {
  const fill = ctx.createLinearGradient(0, -10, 0, 10)
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color))
  return fill
}

function pencil(ctx: Ctx, grain: CanvasPattern): void {
  const shape = new Path2D('M4 -10H388L434 -1Q436 0 434 1L388 10H4Q0 10 0 6V-6Q0 -10 4 -10')
  const dpr = Math.hypot(ctx.getTransform().a, ctx.getTransform().b)
  ctx.save()
  ctx.fillStyle = '#58360e'
  ctx.shadowColor = '#001d1abb'
  for (const size of [7, 2]) {
    ctx.shadowBlur = size * dpr
    ctx.shadowOffsetX = size * 0.6 * dpr
    ctx.shadowOffsetY = size * dpr
    ctx.fill(shape)
  }
  ctx.restore()
  ctx.clip(shape)
  ctx.fillStyle = band(ctx, '#d05f57', '#ffb69d', '#f88270', '#bb4245', '#832d38')
  ctx.fillRect(0, -10, 26, 20)
  ctx.fillStyle = band(ctx, '#fff8d4', '#f4c485', '#d79159', '#905436')
  ctx.fillRect(380, -10, 58, 20)
  ctx.fillStyle = band(ctx, '#9f725c', '#464550', '#18202b', '#161521')
  ctx.fillRect(422, -10, 14, 20)
  ctx.fillStyle = '#ffcb22'
  ctx.fill(new Path2D('M48 -10H388Q375 -8 387 -5Q373 0 387 5Q375 8 388 10H48Z'))
  ctx.fillStyle = '#fff07c'
  ctx.fill(new Path2D('M48 -10H388Q375 -8 387 -5H48Z'))
  ctx.fillStyle = '#d07a0c'
  ctx.fill(new Path2D('M48 5H387Q375 8 388 10H48Z'))
  ctx.fillStyle = '#8b480b'
  ctx.font = 'bold 7px monospace'
  ctx.fillText('C A T S J U I C E     •     HB', 85, 2.5)
  ctx.fillStyle = grain
  ctx.fillRect(0, -10, 436, 20)
  ctx.fillStyle = band(ctx, '#605951', '#faf5dd', '#b9b8ac', '#e8e5d8', '#75746b', '#423d37', '#94897d')
  ctx.fillRect(22, -10, 34, 20)
  for (const x of [22, 25, 28, 47, 50, 53]) {
    ctx.fillStyle = '#24160177'
    ctx.fillRect(x, -10, 1.6, 20)
    ctx.fillStyle = '#fff8dc88'
    ctx.fillRect(x + 1.6, -10, 1, 20)
  }
}

function clip(ctx: Ctx, x: number, y: number, angle: number, color: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  const wire = new Path2D('M14 17V-29A14 14 0 0 0 -14 -29V31A12 12 0 0 0 10 31V-25A7.5 7.5 0 0 0 -5 -25V18')
  ctx.lineCap = 'round'
  const dpr = Math.hypot(ctx.getTransform().a, ctx.getTransform().b)
  ctx.save()
  ctx.shadowColor = '#001e1dcc'
  ctx.shadowBlur = dpr * 3
  ctx.shadowOffsetX = dpr * 1.5
  ctx.shadowOffsetY = dpr * 2.5
  ctx.strokeStyle = '#162221'
  ctx.lineWidth = 4.5
  ctx.stroke(wire)
  ctx.restore()
  ctx.translate(-0.25, -0.35)
  ctx.lineWidth = 3.7
  ctx.strokeStyle = color
  ctx.stroke(wire)
  ctx.translate(-0.65, -0.65)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#ffffffaa'
  ctx.stroke(wire)
  ctx.restore()
}

export function drawDesk(ctx: Ctx, width: number, height: number, bookWidth: number, dark: boolean): void {
  ctx.save()
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.hypot(width, height))
  light.addColorStop(0, dark ? '#21514b' : '#347e74')
  light.addColorStop(0.55, dark ? '#123531' : '#205d56')
  light.addColorStop(1, dark ? '#0b2323' : '#153f3d')
  ctx.fillStyle = light
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#c1ffdf22'
  for (let x = 13; x < width; x += 28)
    ctx.fillRect(x, 0, 0.75, height)
  for (let y = 13; y < height; y += 28)
    ctx.fillRect(0, y, width, 0.75)
  ctx.fillStyle = '#c1ffdf45'
  for (let x = 13; x < width; x += 28) {
    for (let y = 13; y < height; y += 140)
      ctx.fillRect(x, y - 3, 0.9, 6)
  }
  for (let x = 13; x < width; x += 140) {
    for (let y = 13; y < height; y += 28)
      ctx.fillRect(x - 3, y, 6, 0.9)
  }
  const texture = grain(ctx)
  ctx.fillStyle = texture
  ctx.fillRect(0, 0, width, height)
  const gap = (width - bookWidth) / 2
  if (gap > 100 && height > 450) {
    const scale = Math.min((height - 185) / 436, 1.18)
    const angle = Math.asin(Math.min((gap - 53) / (436 * scale), 0.46))
    clip(ctx, width - gap * 0.56, height * 0.56, 0.42, '#ff5e47')
    clip(ctx, width - Math.min(19, gap * 0.12), height * 0.7, -0.65, '#ffc34a')
    ctx.translate(gap / 2, height * 0.49)
    ctx.rotate(angle - Math.PI / 2)
    ctx.scale(scale, scale)
    ctx.translate(-218, 0)
    pencil(ctx, texture)
  }
  ctx.restore()
}
