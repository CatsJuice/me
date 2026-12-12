import { stripe, surface } from './shadow-art'

type Paint = string | CanvasGradient

/** A toy proscenium, painted once. The origin is the mark for the kitten's feet. */
export function drawTheatre(ctx: CanvasRenderingContext2D, title: string): void {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  function paint(shape: Path2D | string, fill: Paint | null, edge?: Paint, width = 1): void {
    const path = typeof shape === 'string'
      ? new Path2D(shape)
      : shape
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(path)
    }
    if (edge) {
      ctx.strokeStyle = edge
      ctx.lineWidth = width
      ctx.stroke(path)
    }
  }

  function box(x: number, y: number, w: number, h: number, r: number, fill: Paint, edge?: Paint): void {
    const path = new Path2D()
    path.roundRect(x, y, w, h, r)
    paint(path, fill, edge)
  }

  function ramp(x: number, y: number, dx: number, dy: number, ...colors: string[]): CanvasGradient {
    const g = ctx.createLinearGradient(x, y, x + dx, y + dy)
    colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v))
    return g
  }

  function star(x: number, y: number, r: number, fill: Paint): void {
    const p = new Path2D()
    p.moveTo(x, y - r)
    for (const s of [1, -1]) {
      p.quadraticCurveTo(x + s * r * 0.1, y - s * r * 0.1, x + s * r * 0.78, y)
      p.quadraticCurveTo(x + s * r * 0.1, y + s * r * 0.1, x, y + s * r)
    }
    paint(p, fill)
  }

  const gold = ramp(-285, 0, 570, 0, '#ae6222', '#ffe9a0', '#c67c31', '#ffdf87', '#d69644', '#fff2b3', '#b9772b')
  const mahogany = ramp(0, -274, 0, 354, '#d38a4a', '#7b301f', '#451622', '#88331e', '#4a1c20')
  box(-300, -274, 600, 370, 12, '#341721')
  box(-299, -273, 598, 361, 11, mahogany, '#55222a')
  box(-295, -269, 590, 350, 8, '#57201d', gold)
  box(-291, -265, 582, 342, 5, '#300f1b', '#a35234')

  const aperture = new Path2D()
  aperture.roundRect(-282, -254, 564, 310, 3)
  ctx.save()
  ctx.clip(aperture)

  // A translucent sheet stretched over the recess. Leave the centre bare for the shadows.
  const paper = ctx.createRadialGradient(0, -61, 46, 0, -61, 287)
  paper.addColorStop(0, '#fff9dc')
  paper.addColorStop(0.58, '#ffedbc')
  paper.addColorStop(0.85, '#edb779')
  paper.addColorStop(1, '#9c6155')
  paint(aperture, paper)

  // Three cut-paper silhouettes, with little lit dormers and chimney pots.
  paint('M-263 -46 L-201 -39 -191 -50 -178 -37 V-14 H-173 V14 Q-108 12 -67 25 T64 24 Q114 13 171 12 V-26 H176 L182 -46 189 -26 H194 V-12 H202 V-55 L215 -65 225 -55 H276 V58 H-263 Z', '#cc8c6b77')
  paint('M-261 -66 H-206 V-49 H-201 V-58 H-194 V-46 L-178 -34 V-16 H-170 V19 H-167 V15 L-152 7 -136 15 V22 H-127 V13 H-121 V22 L-99 22 -91 15 -78 24 V31 Q-5 17 76 30 L91 27 V21 L108 12 117 21 V12 H123 V23 H143 V10 L158 1 174 10 V-20 H181 V-12 H197 V-37 H254 V58 H-261 Z', '#876273')
  paint('M-255 -63 L-224 -56 -206 -33 V-39 H-201 V-21 H-190 V-11 H-173 V10 H-170 V2 H-165 V11 L-145 22 H-113 V17 H-108 V25 L-94 32 -75 28 -65 32 V35 H-52 V39 H55 V32 H71 V29 L84 20 97 29 H113 V21 H139 V12 L153 5 164 12 H170 V-3 H177 V4 L194 2 V-34 H202 V-23 L222 -45 251 -21 V58 H-255 Z', ramp(0, -20, 0, 70, '#3f3b58', '#192644'))
  for (const [x, y, n] of [
    [-198, -12, 2],
    [-161, 21, 2],
    [-115, 27, 2],
    [82, 29, 1],
    [119, 26, 2],
    [148, 15, 3],
    [182, 10, 2],
  ] as const) {
    for (let i = 0; i < n; i++) {
      box(x + i * 6, y, 2.6, 5, 1, '#ffdb8e')
      box(x + i * 6, y + 9, 2.6, 4, 0, '#f2aa5c')
    }
  }
  paint('M-201 38 Q-98 24 -50 38 T204 29 V59 H-201 Z', '#142034')

  const sky = '#ba772c'
  paint('M-171 -212 V-109 M173 -212 V-106', null, sky, 0.8)
  paint('M-170 -113 A14 14 0 1 0 -161 -92 A16 16 0 0 1 -170 -113', sky)
  for (const [x, y, r] of [
    [-194, -76, 4],
    [-173, -75, 2],
    [194, -83, 5],
    [186, -67, 3],
    [195, -145, 2],
    [-81, -183, 3],
    [67, -186, 4],
  ] as const)
    star(x, y, r, sky)
  star(173, -101, 12, sky)

  // Each pleat follows a curved seam to the tieback. A stack of tapered bands
  // lets the highlight narrow at the waist and open out again along the hem.
  function drape(): void {
    const silk = [
      '#39091e',
      '#580b21',
      '#7a102a',
      '#9d112a',
      '#b6192e',
      '#cc2335',
      '#de3440',
      '#e64447',
      '#d9313f',
      '#bc1d33',
      '#93122c',
      '#6c0d24',
      '#4f081b',
    ]
    function seam(t: number): string {
      return `M${-286 + t * 153} -254 C${-285 + t * 117} -171 ${-280 + t * 94} -91 ${-281 + t * 41} -52 Q${-278 + t * 69} 0 ${-284 + t * 87} 57`
    }
    ctx.save()
    ctx.translate(6, 2)
    paint(`${seam(1)} H-285 V-254 Z`, '#6d231832')
    ctx.restore()
    for (let i = silk.length * 5; i >= 0; i--)
      paint(`${seam(i / (silk.length * 5))} H-287 V-254 Z`, silk[i % silk.length]!)
    paint(seam(1), null, gold, 2)
    paint(seam(0.97), null, '#f9b650', 0.8)
    paint('M-286 -57 Q-254 -46 -240 -58 L-237 -50 Q-252 -41 -286 -49Z', ramp(-282, 0, 44, 0, '#945711', '#fff6ab', '#b66a1f', '#ffda65'), '#653420')
    paint('M-240 -53 Q-228 -48 -231 -33 M-240 -53 Q-243 -43 -244 -25', null, '#ffdf83', 1.7)
    for (const [x, y] of [
      [-231, -33],
      [-244, -25],
    ] as const) {
      const thread = ramp(x - 5, y, 10, 0, '#94591e', '#fff493', '#b36e23')
      paint(`M${x} ${y} l5 15 q-5 3 -10 0Z`, thread, '#814122')
      box(x - 3, y - 2, 6, 6, 3, thread, '#995721')
    }
  }

  /** The valance is stitched in rising arcs, with a gold cord on the last fold. */
  function swag(left: number, right: number, depth: number): void {
    const arc = (h: number): string => `M${left} -260 c${(right - left) * 0.13} ${h} ${(right - left) * 0.74} ${h} ${right - left} 0`
    paint(arc(depth + 7), '#67231844')
    const fold = ramp(left, 0, right - left, 0, '#4e071b', '#99142a', '#f04b49', '#b4182b', '#4e071b')
    for (let i = 0; i < 4; i++) {
      const h = depth - i * 17
      paint(arc(h), fold)
      for (let j = 3; j <= 15; j += 2)
        paint(arc(h - j), 'rgba(46, 2, 24, 0.2)')
    }
    paint(arc(depth), null, gold, 2.2)
    paint(arc(depth - 5), null, '#ffd588', 0.8)
  }

  for (const side of [1, -1]) {
    ctx.save()
    ctx.scale(side, 1)
    drape()
    swag(-326, -148, 126)
    swag(-275, 12, 88)
    ctx.restore()
  }
  ctx.restore()

  // Turned pillars, brass rails and a raised footboard.
  const bronze = [
    '#6e3b23',
    '#d89346',
    '#ffed9c',
    '#ce7d32',
    '#713623',
  ]
  for (const side of [1, -1]) {
    ctx.save()
    ctx.scale(side, 1)
    box(-291, -257, 13, 317, 3, ramp(-291, 0, 13, 0, ...bronze), '#47181d')
    for (const y of [-255, 42])
      box(-293, y, 17, 11, 2, ramp(0, y, 0, 11, ...bronze), '#602413')
    ctx.restore()
  }
  box(-296, 53, 592, 32, 5, ramp(0, 53, 0, 32, '#d38140', '#64231e', '#45151d', '#903d21', '#45131a'), '#391217')
  box(-295, 54, 590, 6, 2, ramp(0, 54, 0, 6, ...bronze))
  paint('M-287 78 H287 M-279 81 H279', null, gold, 0.9)
  // A narrow slot under the stage. Something lives in there.
  box(-189, 61, 60, 16, 8, '#260e17', '#ab6131')
  box(-187, 62, 56, 14, 7, '#100a14')
  for (const x of [-274, -263, -252, 252, 263, 274]) {
    star(x, 69, Math.abs(x) === 263
      ? 7
      : 3, gold)
  }

  // Enamel cartouche and its inlaid lettering.
  const sign = 'M-140 -234 q16 -2 20 -19 H-59 Q0 -275 59 -253 H120 q4 17 20 19 q-16 2 -20 19 H59 Q0 -193 -59 -215 H-120 q-4 -17 -20 -19Z'
  ctx.save()
  ctx.translate(0, 4)
  paint(sign, '#360f15')
  ctx.restore()
  paint(sign, ramp(0, -265, 0, 61, '#13243d', '#34455c', '#10213a', '#18253c'), gold, 3)
  ctx.save()
  ctx.translate(0, -234 * 0.17)
  ctx.scale(0.94, 0.83)
  paint(sign, null, '#edba6b', 0.8)
  ctx.restore()
  for (const x of [-108, 108])
    star(x, -234, 7, gold)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 24px Georgia, "Songti SC", serif'
  ctx.fillStyle = '#050f22'
  ctx.fillText(title, 0, -231, 188)
  ctx.fillStyle = ramp(0, -246, 0, 23, '#fff8c5', '#ffeb9d', '#efad5a')
  ctx.fillText(title, 0, -233, 188)
  ctx.restore()
}

/** A second pair of curtains on a rail behind the tied-back ones. */
export function createCurtain(res: number): (ctx: CanvasRenderingContext2D, open: number) => void {
  // Trace half the opening, just inside the swag, tie cord and sill. The two
  // clips overlap under the centre seam so no light leaks through at low DPR.
  const opening = new Path2D('M4 -203 Q-26 -203 -53 -212 C-86 -198 -122 -192 -156 -193 C-178 -134 -199 -81 -237 -53 Q-228 -47 -228 -34 L-228 -31 Q-207 9 -197 53 H4Z')
  const cloth = surface(280, 278, res)
  cloth.translate(260, 222)
  // Slightly unequal widths keep the folds from reading as parallel stripes.
  let x = -260
  for (const width of [42, 36, 45, 41, 48, 36, 32]) {
    cloth.fillStyle = stripe(cloth, x, x + width, '#31041b', '#640921', '#ba1835', '#e73944', '#b81730', '#710924', '#460521', '#31041b')
    cloth.fillRect(x - 0.5, -222, width + 1, 278)
    cloth.fillStyle = stripe(cloth, x, x + width, '#9f501a', '#fff3a2', '#c38334', '#773212')
    cloth.fillRect(x - 0.5, 40, width + 1, 1)
    cloth.fillRect(x - 0.5, 44, width + 1, 2.5)
    x += width
  }
  const shade = cloth.createLinearGradient(0, -214, 0, 55)
  shade.addColorStop(0, '#1f001af0')
  shade.addColorStop(0.26, '#2d001f33')
  shade.addColorStop(0.68, '#ff7d5712')
  shade.addColorStop(1, '#29051c66')
  cloth.fillStyle = shade
  cloth.fillRect(-260, -222, 280, 278)

  return (ctx, open) => {
    if (open >= 1)
      return
    // The rail leads, the heavy hem trails. At rest both edges hang straight.
    const pull = 4 * open * (1 - open)
    const edge = new Path2D()
    edge.moveTo(0, -218)
    edge.bezierCurveTo(-7 * pull, -144, 22 * pull, -54, 0, 56)
    const panel = new Path2D(edge)
    panel.lineTo(-280, 56)
    panel.lineTo(-280, -218)
    const gather = 1 - 0.65 * open
    for (const sign of [1, -1]) {
      ctx.save()
      ctx.scale(sign, 1)
      ctx.clip(opening)
      ctx.transform(1, 0, 0.16 * pull, 1, 1.5 - 258 * open + 11 * pull, 0)
      ctx.strokeStyle = '#2d0c211f'
      for (const width of [16, 12, 8, 5, 3]) {
        ctx.lineWidth = width
        ctx.stroke(edge)
      }
      ctx.clip(panel)
      ctx.drawImage(cloth.canvas, -260 * gather, -222, 280 * gather, 278)
      ctx.translate(-5, 0)
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#ffcc73'
      ctx.stroke(edge)
      ctx.translate(-4, 0)
      ctx.lineWidth = 0.9
      ctx.strokeStyle = '#f3ae54'
      ctx.stroke(edge)
      ctx.restore()
    }
  }
}
