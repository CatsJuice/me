import type { Pen, Point } from './shadow-art'
import { clamp, lerp } from '../core/math'
import { brass, disc, halo, paperGrain, penumbra, smooth, stripe, surface, walnut } from './shadow-art'
import { eyes } from './shadow-puppets'
import { createCurtain, drawTheatre } from './shadow-theatre'

interface Photo { img: HTMLImageElement, name: string, home: DOMRect | null }

/** Pull the Polaroids from the actual project tiles, favouring the ones on screen. */
export async function photos(): Promise<{ cards: Photo[], avatar: HTMLImageElement }> {
  const candidates = Array.from(document.querySelectorAll<HTMLImageElement>('.toys .poster img'))
    .filter(img => img.src.startsWith(`${location.origin}/media/`))
    .map((img) => {
      const rect = img.getBoundingClientRect()
      const visible = rect.bottom > 0 && rect.top < innerHeight && img.naturalWidth
      const name = img.closest('.toy')?.querySelector('.toy-name')?.textContent ?? ''
      return {
        img,
        name,
        home: visible ? rect : null,
      }
    })
    .sort((a, b) => Number(!!b.home) - Number(!!a.home))
  const avatar = new Image()
  avatar.src = '/imgs/catsjuice-avatar.jpg'
  const cards = candidates.slice(0, 4).map(({ img, name, home }) => {
    if (!img.naturalWidth) {
      const loading = new Image()
      loading.src = img.currentSrc || img.src
      img = loading
    }
    return { img, name, home }
  })
  await Promise.allSettled([
    avatar.decode(),
    ...cards.map(({ img }) => img.decode()),
  ])
  return {
    avatar,
    cards: cards.filter(({ img }) => img.naturalWidth),
  }
}

function print(c: Pen, photo: Photo): void {
  c.fillStyle = '#947756'
  c.fillRect(-85, -80, 170, 160)
  c.fillStyle = '#fff2d5'
  c.fillRect(-85, -80, 170, 157)
  c.fillStyle = '#614332'
  c.fillRect(-76, -72, 152, 114)
  c.drawImage(photo.img, -75, -71, 150, 112)
  const glass = c.createLinearGradient(0, 0, 32, 55)
  glass.addColorStop(0, '#fff4d42d')
  glass.addColorStop(0.2, '#fff4d40a')
  glass.addColorStop(1, '#51251a30')
  c.fillStyle = glass
  c.fillRect(-75, -71, 150, 112)
  c.fillStyle = '#392837'
  c.font = 'italic 16px Georgia, serif'
  c.textAlign = 'center'
  c.fillText(photo.name, 0, 64, 150)
}

function medallion(c: Pen, avatar: HTMLImageElement): void {
  disc(c, 0, 0, 46, '#632d17')
  disc(c, 0, -3, 46, brass(c, -46, 46))
  disc(c, 0, -3, 42, '#643b17')
  disc(c, 0, -3, 41, brass(c, 40, -40))
  disc(c, 0, -3, 38, '#4f2915')
  disc(c, 0, -3, 36, '#fff4dc')
  if (avatar.naturalWidth) {
    c.clip()
    c.drawImage(avatar, -36, -39, 72, 72)
    halo(c, 11, -19, 42, '#fffdea66')
  }
}

/**
 * A contact patch and a stack of projected slices from the foot to the top.
 * Use a sharper inner slice so the penumbra only spreads out at the far edge.
 */
function solid(w: number, h: number, shape: number | Path2D, height: number, paint: (c: Pen) => void, res: number, grain: CanvasPattern) {
  const face = surface(w, h, res)
  face.translate(w / 2, h / 2)
  const path = typeof shape === 'number'
    ? new Path2D()
    : shape
  if (typeof shape === 'number')
    path.roundRect(-w / 2, -h / 2, w, h, shape)
  face.clip(path)
  face.save()
  paint(face)
  face.restore()
  face.globalCompositeOperation = 'soft-light'
  face.fillStyle = grain
  face.fillRect(-w / 2, -h / 2, w, h)
  const sw = w + 56
  const sh = h + 56
  const near = penumbra(path, sw, sh, 3)
  const far = penumbra(path, sw, sh, 6 + height * 0.55)
  return (c: Pen, light: Point, x: number, y: number, angle: number, runaway = 0, ears = 0) => {
    c.save()
    c.translate(x, y)
    const dx = x - light.x
    const dy = y - light.y
    const reach = Math.hypot(dx, dy)
    const slices = height > 10
      ? 4
      : 2
    const spread = smooth(15, 530, reach)
    for (let i = slices; i >= 0; i--) {
      const fraction = i / slices
      const z = height * fraction
      const q = z / (265 - z)
      c.save()
      c.translate(dx * q - runaway * 41 * fraction, dy * q + runaway * 39 * fraction)
      c.scale(1 + q, 1 + q)
      c.rotate(angle + runaway * 0.26 * fraction)
      const alpha = c.globalAlpha
      const blur = fraction * (0.34 + spread * 0.66)
      if (blur > 0) {
        c.globalAlpha = alpha * 0.61 * blur
        c.drawImage(far, -sw / 2, -sh / 2)
      }
      c.globalAlpha = alpha * (i === 0
        ? 0.88
        : 0.62 * (1 - blur))
      c.drawImage(near, -sw / 2, -sh / 2)
      if (ears > 0 && i === slices) {
        c.translate(0, -18)
        c.scale(1, ears)
        c.globalAlpha = alpha * 0.95
        c.fillStyle = '#140f1b'
        c.fill(new Path2D('M-38 1L-35 -49 Q-33 -52 -8 -24H8Q33 -52 35 -49L38 1Z'))
      }
      c.restore()
    }
    c.rotate(angle)
    c.drawImage(face.canvas, -w / 2, -h / 2, w, h)
    // Only the edge facing the bulb catches its specular reflection.
    const a = Math.atan2(-dy, -dx) - angle
    const rim = c.createLinearGradient(-w * Math.cos(a) / 2, -h * Math.sin(a) / 2, w * Math.cos(a) / 2, h * Math.sin(a) / 2)
    rim.addColorStop(0, '#28131c80')
    rim.addColorStop(1, '#ffeda270')
    c.strokeStyle = rim
    c.lineWidth = 1.4
    c.stroke(path)
    c.restore()
  }
}

function pencil(c: Pen): void {
  c.rotate(Math.PI / 2)
  c.fillStyle = stripe(c, -8, 8, '#622b13', '#dd7523', '#ffdb64', '#ffe692', '#a7531b')
  c.fillRect(-8, -85, 16, 160)
  c.fillStyle = '#dfb976'
  c.fill(new Path2D('M-8 -85 L0 -110 L8 -85 Q4 -79 0 -85 Q-4 -79 -8 -85'))
  c.fillStyle = '#302429'
  c.fill(new Path2D('M-3 -101 L0 -110 L3 -101Z'))
  c.fillStyle = stripe(c, -8, 8, '#632a1a', '#fa8174', '#9a3240')
  c.fillRect(-8, 90, 16, 18)
  c.fillStyle = brass(c, -8, 8)
  c.fillRect(-8, 75, 16, 16)
  c.fillStyle = '#4f211ab3'
  for (let i = 76; i <= 90; i += 4)
    c.fillRect(-8, i, 16, 1.5)
}

export interface View {
  half: number
  top: number
  bottom: number
  res: number
}

export function createDesk(ctx: Pen, view: View, images: Awaited<ReturnType<typeof photos>>, title: string) {
  const { half, top, bottom, res } = view
  const world = 2 * half / innerWidth
  const wood = walnut(ctx)
  const grain = paperGrain(ctx)
  const curtain = createCurtain(res)
  const theatre = solid(600, 370, 12, 17, (c) => {
    c.translate(0, 89)
    drawTheatre(c, title)
  }, res, grain)
  const cards = images.cards.map(photo => solid(170, 160, 2, 6, c => print(c, photo), res, grain))
  const coin = solid(92, 92, 46, 11, c => medallion(c, images.avatar), res, grain)
  const pencilShape = new Path2D('M-104 -8 H85 L110 0 L85 8 H-104 Q-108 8 -108 4 V-4 Q-108 -8 -104 -8Z')
  const drawPencil = solid(220, 16, pencilShape, 6, pencil, res, grain)
  const side = clamp(half - 90, 385, 450)
  const overhead = -top - 274
  const tall = overhead > 110
  const compact = !tall && half < 450
  const topRow = -274 - overhead * 0.45
  const size = tall
    ? clamp((overhead - 20) / 190, 0.63, 1)
    : compact ? 0.74 : 1
  const positions: [number, number, number][] = tall
    ? [
        [-187, topRow - 8, -0.19],
        [0, topRow + 12, 0.1],
        [187, topRow, 0.21],
        [-170, bottom - 137, -0.14],
      ]
    : compact
      ? [
          [-half + 76, 207, -0.18],
          [half - 62, 177, 0.16],
        ]
      : [
          [-side, -133, -0.18],
          [-side + 7, 88, 0.11],
          [side - 3, 95, -0.12],
          [side, -155, 0.19],
        ]
  const badge = {
    x: compact
      ? -119
      : -198,
    y: tall
      ? 215
      : compact ? 176 : 191,
  }
  const flecks = Array.from({ length: 100 }, () => ({
    x: (Math.random() - 0.5) * half * 2,
    y: top + Math.random() * (bottom - top),
    r: 0.3 + Math.random(),
  }))

  function drawCards(light: Point, time: number, reduced: boolean, reveal: number): void {
    const [cx, cy] = positions[0]!
    const curious = smooth(260, 115, Math.hypot(light.x - cx, light.y - cy))
    const runaway = reduced
      ? 0
      : Math.max(curious, smooth(0.82, 1, Math.sin(time * 1.25 - 2)))
    positions.forEach(([x, y, angle], i) => {
      const card = cards[i]
      if (!card || (tall && i === 3 && bottom < 545))
        return
      // Start on the actual tile, so the pictures carry through lights-out.
      const home = images.cards[i]?.home
      const travel = smooth(0.16 + i * 0.028, 0.55 + i * 0.028, reveal)
      const shift = home
        ? 1 - travel
        : 0
      const lift = Math.sin(shift * Math.PI)
      const scale = home
        ? lerp(size, home.width * world / 150, shift)
        : size
      if (home && shift) {
        x = lerp(x, (home.left + home.width / 2) * world - half, shift)
        y = lerp(y, (home.top + home.height / 2) * world + top + scale * 15, shift)
      }
      ctx.save()
      ctx.globalAlpha = home ? 1 : travel
      const raised = scale * (1 + 0.08 * lift)
      ctx.scale(raised, raised)
      const tilt = angle * (1 - shift) + Math.sign(angle) * lift * 0.08
      card(ctx, { x: light.x / raised, y: light.y / raised }, x / raised, (y - lift * (34 + i * 9)) / raised, tilt, i === 0
        ? runaway * travel
        : 0)
      ctx.restore()
    })
  }

  function draw(light: Point, time: number, reduced: boolean, awake: boolean, reveal: number): void {
    ctx.fillStyle = wood
    ctx.fillRect(-half, top, 2 * half, bottom - top)
    const far = Math.hypot(light.x - badge.x, light.y - badge.y)
    const settle = smooth(0.18, 0.54, reveal)
    ctx.save()
    ctx.globalAlpha = smooth(0.12, 0.32, reveal)
    ctx.translate(0, (1 - settle) * 90)
    drawPencil(ctx, light, compact
      ? -42
      : -66, tall
      ? 292
      : compact ? 263 : 232, tall
      ? -0.51
      : -0.29)
    coin(ctx, light, badge.x, badge.y, -0.16, 0, smooth(305, 115, far))
    ctx.restore()

    // The proscenium hinges up from its footboard. Keep the curtain on that
    // same plane until it stands upright, then let the actors walk behind it.
    const rise = smooth(0.22, 0.61, reveal)
    if (rise > 0) {
      ctx.save()
      ctx.globalAlpha = smooth(0.22, 0.36, reveal)
      ctx.translate(0, 88)
      ctx.scale(0.94 + rise * 0.06, 0.24 + rise * 0.76)
      ctx.translate(0, -88)
      theatre(ctx, light, 0, -89, 0)
      if (rise < 1)
        curtain(ctx, 0)
      ctx.restore()
    }
    if (!awake && rise === 1) {
      const blink = reduced
        ? 1
        : smooth(0.03, 0.17, Math.abs(time % 4.2 - 3.2)) * smooth(1.3, 1.7, time)
      eyes(ctx, -159, 69, 0.72, blink * smooth(170, 300, Math.hypot(light.x + 159, light.y - 69)), light)
    }
  }

  function closeCurtain(reveal: number): void {
    if (reveal >= 0.61 && reveal < 1)
      curtain(ctx, smooth(0.61, 1, reveal))
  }

  function illuminate(light: Point, time: number, reduced: boolean, reveal: number): void {
    // A warm, directional pool of light between the shade and the proscenium.
    const x = light.x * 0.55
    const y = light.y * 0.55 - 38
    ctx.save()
    ctx.globalAlpha = smooth(0.17, 0.6, reveal)
    const g = ctx.createRadialGradient(x, y, 25, x, y, 622)
    g.addColorStop(0, '#fff5d8')
    g.addColorStop(0.32, '#ffedcf')
    g.addColorStop(0.50, '#cb9069')
    g.addColorStop(0.72, '#624144')
    g.addColorStop(1, '#2d223c')
    ctx.globalCompositeOperation = 'multiply'
    ctx.fillStyle = g
    ctx.fillRect(-half, top, 2 * half, bottom - top)
    ctx.globalCompositeOperation = 'screen'
    ctx.fillStyle = '#080e20'
    ctx.fillRect(-half, top, 2 * half, bottom - top)
    halo(ctx, light.x, light.y, 178, '#ffab3959')
    if (!reduced) {
      for (const { x, y, r } of flecks) {
        const v = top + (y - top + time * r * 6) % (bottom - top)
        const u = x + 6 * Math.sin(time * r + y)
        ctx.globalAlpha = smooth(280, 32, Math.hypot(u - light.x, v - light.y)) * 0.73
        if (ctx.globalAlpha > 0.01)
          disc(ctx, u, v, r, '#ffe8a3')
      }
    }
    ctx.restore()
    // The room light fades as the shade swings in. Keep the travelling
    // cards readable through the hand-off, even on a light page.
    if (reveal < 0.85) {
      ctx.save()
      ctx.globalAlpha = 0.44 * smooth(0, 0.32, reveal) * (1 - smooth(0.42, 0.85, reveal))
      ctx.fillStyle = '#0d0a1b'
      ctx.fillRect(-half, top, 2 * half, bottom - top)
      ctx.restore()
    }
  }
  return {
    draw,
    closeCurtain,
    drawCards,
    illuminate,
  }
}
