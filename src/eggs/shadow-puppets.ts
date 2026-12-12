import type { Pen, Point } from './shadow-art'
import { brass, disc, halo, penumbra, smooth, stripe, surface } from './shadow-art'

/**
 * The cut edges, in screen coordinates at registration. Each does double
 * duty as the outline of a real object and as the mask blocking the light.
 */
function cutouts() {
  const bell = new Path2D('M-39 -3 C-44 -12 -34 -16 -34 -29 Q-33 -58 -23 -77 Q0 -104 23 -77 C36 -60 34 -34 37 -22 Q48 -3 36 0 Q9 3 -20 1 Q-37 2 -39 -3Z')
  const watch = new Path2D()
  watch.ellipse(0, -106, 43, 33, 0, 0, Math.PI * 2)
  const boat = new Path2D('M-36 -152 Q-35 -156 -30 -152 L0 -130 L31 -152 Q36 -155 36 -150 L35 -116 L19 -102 H-21 L-36 -118Z')
  const cane = new Path2D('M-27 -17 C-58 -1 -83 -12 -80 -36 C-79 -50 -95 -52 -97 -38 C-105 8 -59 9 -25 -1Z')
  return [
    {
      path: cane,
      z: 0.21,
      pin: { x: -65, y: -5 },
      decorate(c: Pen) {
        c.fillStyle = '#fff6cc'
        c.fill(cane)
        c.strokeStyle = '#c32532'
        c.lineWidth = 8
        c.stroke(new Path2D('M-79 -47 L-101 -37 M-78 -30 L-97 -23 M-71 -19 L-92 -5 M-59 -13 L-71 10 M-42 -12 L-53 5 M-27 -24 L-37 8'))
        c.strokeStyle = '#fff8'
        c.lineWidth = 3
        c.stroke(new Path2D('M-87 -41 Q-90 -1 -30 -12'))
      },
    },
    {
      path: bell,
      z: 0.32,
      pin: { x: 0, y: -4 },
      decorate(c: Pen) {
        c.fillStyle = brass(c, -43, 43)
        c.fill(bell)
        c.fillStyle = '#39190d66'
        c.fill(new Path2D('M-42 -18Q0 -8 44 -18V-8Q0 0 -44 -8Z'))
        c.strokeStyle = '#ffec99'
        c.lineWidth = 1.7
        c.stroke(new Path2D('M-43 -19Q0 -8 43 -19 M-43 -26Q0 -16 43 -26 M-38 -67Q0 -53 38 -67'))
        c.fillStyle = '#713011'
        c.fill(new Path2D('M0 -58Q2 -44 13 -42Q2 -40 0 -26Q-2 -40 -13 -42Q-2 -44 0 -58'))
        disc(c, 0, -42, 4, '#ffda89')
      },
    },
    {
      path: watch,
      z: 0.566,
      pin: { x: 0, y: -85 },
      decorate(c: Pen) {
        c.translate(0, -106)
        c.scale(1, 33 / 43)
        disc(c, 0, 0, 43, brass(c, -43, 43))
        disc(c, 0, 0, 38, '#402318')
        disc(c, 0, 0, 35, '#ffebbd')
        c.fillStyle = '#38251d'
        for (let i = 0; i < 12; i++) {
          c.fillRect(-1.6, -31, 3.2, 6)
          c.rotate(Math.PI / 6)
        }
        c.strokeStyle = '#10212a'
        c.lineWidth = 4
        c.lineCap = 'round'
        c.stroke(new Path2D('M-12 -12 L0 0 18 -16'))
        disc(c, 0, 0, 4.5, '#bb2437')
      },
    },
    {
      path: boat,
      z: 0.697,
      pin: { x: 0, y: -108 },
      decorate(c: Pen) {
        c.fillStyle = stripe(c, -34, 36, '#124263', '#40b6ca', '#267997')
        c.fill(boat)
        c.fillStyle = '#9aeced'
        c.fill(new Path2D('M-37 -155L0 -130L-37 -115Z M37 -155L0 -130L37 -115Z'))
        c.fillStyle = '#24758c'
        c.fill(new Path2D('M-36 -116L21 -102L-36 -102Z'))
        c.fillStyle = '#55c7c3'
        c.fill(new Path2D('M36 -116L-19 -102L36 -102Z'))
        c.fillStyle = '#fbefc3'
        c.fill(new Path2D('M-38 -117 L0 -130 L38 -117 L0 -119Z'))
      },
    },
  ]
}

export function createPuppets(goal: Point) {
  const guide = surface(236, 196, 2)
  guide.translate(135, 173)
  guide.setLineDash([3, 4.5])
  guide.strokeStyle = '#925022'
  guide.lineWidth = 2.8
  // z is height as a fraction of bulb height. Back-project each cutout toward
  // the *same* point light. No interpolation between puzzle/solved artwork.
  const props = cutouts().map(({ path, z, pin, decorate }) => {
    const k = 1 - z
    const q = z / k
    const c = surface(236, 196, 2)
    c.translate(135, 173)
    c.save()
    c.clip(path)
    decorate(c)
    c.restore()
    c.lineWidth = 2.5
    c.strokeStyle = '#713b20'
    c.stroke(path)
    c.strokeStyle = '#fff4bf'
    c.lineWidth = 1
    c.stroke(path)
    guide.stroke(path)
    const maskPath = new Path2D()
    maskPath.addPath(path, new DOMMatrix().translate(17, 75))
    const mask = penumbra(maskPath, 236, 196, 1.2 + 2.1 * q)
    const contact = penumbra(maskPath, 236, 196, 12 + z * 12)
    return {
      k,
      q,
      path,
      mask,
      contact,
      pin,
      face: c.canvas,
    }
  })
  guide.globalCompositeOperation = 'destination-out'
  for (const { path } of props)
    guide.fill(path)

  function cast(c: Pen, lamp: Point, show: number, aligned: number): void {
    c.save()
    c.globalAlpha = show * (0.51 - 0.5 * aligned)
    c.drawImage(guide.canvas, -135, -173, 236, 196)
    for (const { q, mask } of props) {
      // Plane intersection P' = P + (P - L) z / (1 - z).
      const dx = (goal.x - lamp.x) * q
      const dy = (goal.y - lamp.y) * q
      c.globalAlpha = show
      c.drawImage(mask, dx - 135, dy - 173)
    }
    c.restore()
  }

  function draw(c: Pen, lamp: Point, reveal: number): void {
    for (const [i, { k, face, path, contact, pin }] of props.entries()) {
      const rise = smooth(0.39 + i * 0.04, 0.6 + i * 0.04, reveal)
      if (rise === 0)
        continue
      c.save()
      c.translate(goal.x * (1 - k), goal.y * (1 - k))
      // Pivot each charm about its brass base, a couple of frames apart.
      const base = pin.y * k + 15
      c.translate(0, base)
      c.scale(1, 0.2 + rise * 0.8)
      c.translate(0, -base)
      c.globalAlpha = smooth(0, 0.45, rise)
      const x = (lamp.x - goal.x * (1 - k)) / k
      const y = (lamp.y - goal.y * (1 - k)) / k
      const a = Math.atan2(y - pin.y, x - pin.x)
      const u = Math.cos(a)
      const v = Math.sin(a)
      c.save()
      c.translate(-4 * u, 4 - 4 * v)
      c.scale(k, k)
      c.globalAlpha *= 0.84
      c.drawImage(contact, -135, -173)
      c.restore()
      // The cutouts sit on short clear pins over turned brass feet.
      c.save()
      c.translate(pin.x * k, pin.y * k + 15)
      const radius = 10 + 7 * k
      c.save()
      c.scale(1, 0.48)
      halo(c, -4 * u, 3 - 4 * v, radius * 2, '#160b14ee')
      disc(c, 0, 0, radius, '#261118')
      disc(c, 0, -4, radius, brass(c, -radius, radius))
      disc(c, 0, -5, radius - 2.5, '#5e3719')
      c.restore()
      c.fillStyle = stripe(c, -4, 4, '#2b1713', '#ffe499', '#91541e', '#68391f')
      c.fillRect(-4, -15, 8, 13)
      c.restore()
      c.scale(k, k)
      // The little bevel stays attached to the base of the charm.
      c.fillStyle = '#301410'
      for (let j = 4; j > 0; j--) {
        c.save()
        c.translate(0, j / k)
        c.fill(path)
        c.restore()
      }
      c.drawImage(face, -135, -173, 236, 196)
      const glint = c.createLinearGradient(pin.x, pin.y - 25, pin.x + 55 * u, pin.y - 25 + 55 * v)
      glint.addColorStop(0, '#ffe99000')
      glint.addColorStop(1, '#ffefb7bc')
      c.fillStyle = glint
      c.fill(path)
      c.restore()
    }
  }
  return { cast, draw }
}

/** The eyes in the dark and the pair that open in the assembled silhouette. */
export function eyes(c: Pen, x: number, y: number, size: number, open: number, lamp: Point): void {
  if (open <= 0)
    return
  c.save()
  c.translate(x, y)
  c.scale(size, size * open)
  const a = Math.atan2(lamp.y - y, lamp.x - x)
  for (const u of [-15, 15]) {
    halo(c, u, 0, 17, '#ffc12850')
    disc(c, u, 0, 7, '#ffcc48')
    disc(c, u, -0.7, 6, '#fff39e')
    c.fillStyle = '#1a101c'
    c.beginPath()
    c.ellipse(u + 2.2 * Math.cos(a), Math.sin(a), 3.2, 5.8, 0, 0, Math.PI * 2)
    c.fill()
    disc(c, u - 1.5, -2.5, 1.3, '#fff')
  }
  c.restore()
}

export function paw(c: Pen, at: Point, time: number, distance: number, hold: number, opacity: number): void {
  c.save()
  c.translate(at.x, at.y)
  const cue = smooth(3, 7, time)
  c.globalAlpha = opacity * Math.max(0.18 + cue * 0.82, smooth(62, 28, distance))
  halo(c, 0, 0, 68, '#ffd27960')
  const r = 31 + cue * Math.sin(time * 4) * 2
  c.strokeStyle = '#ffe5a3'
  c.lineWidth = 1.5
  c.setLineDash([1.5, 4])
  c.beginPath()
  c.arc(0, 0, r, 0, 2 * Math.PI)
  c.stroke()
  c.setLineDash([])
  c.fillStyle = '#ffe7a1'
  c.fill(new Path2D('M-9 2 Q0 -12 9 2 C18 13 8 14 2 12 C-6 10 -21 17 -9 2'))
  for (const i of [-1.5, -0.5, 0.5, 1.5])
    disc(c, 9 * i, -14 + i * i * 4, 4, '#ffe7a1')
  c.beginPath()
  c.lineWidth = 2.4
  c.arc(0, 0, r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (hold || 0.85 * smooth(260, 20, distance)))
  c.stroke()
  c.restore()
}
