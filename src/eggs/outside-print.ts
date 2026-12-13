import * as T from 'three'

// Small printed surfaces. Draw once at startup, use mipmaps for the flight out.
export function prints(room: T.Group) {
  function plaque(w: number, h: number, x: number, y: number, z: number, paint: (ctx: CanvasRenderingContext2D) => void, pitch = 0, roll = 0) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(400 * w)
    canvas.height = Math.ceil(400 * h)
    const ctx = canvas.getContext('2d')!
    ctx.scale(canvas.width / 400, canvas.height / 400)
    paint(ctx)
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    const plane = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshStandardMaterial({ map, roughness: 0.76, alphaTest: 0.3 }))
    plane.position.set(x, y, z)
    plane.rotation.set(pitch, 0, roll)
    room.add(plane)
  }
  // Three travel prints clipped to the wall.
  for (const [i, x] of [-0.66, -0.07, 0.52].entries()) {
    plaque(0.49, 0.57, x, 0.72, -0.905, (ctx) => {
      ctx.fillStyle = '#f5dec4'
      ctx.fillRect(0, 0, 400, 400)
      ctx.fillStyle = ['#f47a48', '#236987', '#e6a547'][i]!
      ctx.fillRect(20, 20, 360, 305)
      ctx.fillStyle = '#ffedb5'
      ctx.beginPath()
      ctx.arc(145 + 60 * i, 130, 76, 0, Math.PI * 2)
      ctx.fill()
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = [
          '#d8967b',
          '#884b66',
          '#36304b',
          '#161933',
        ][k]!
        ctx.beginPath()
        ctx.moveTo(20, 325)
        for (let u = 20; u <= 380; u += 10)ctx.lineTo(u, 184 + 32 * k + Math.sin(u * 0.024 + i + k) * 36 + Math.cos(u * 0.06 + k) * 11)
        ctx.lineTo(380, 325)
        ctx.fill()
      }
      ctx.fillStyle = '#28223e'
      ctx.font = 'bold 32px monospace'
      ctx.fillText(['01  /  DUSK', '02  /  NIGHT', '03  /  DAWN'][i]!, 25, 375)
    }, 0, (i - 1) * 0.08)
  }
  // A little mechanical keyboard, with a four-ring mark on the spacebar.
  plaque(1.176, 0.42, 0, -0.652, 0.958, (ctx) => {
    ctx.fillStyle = '#1f2244'
    ctx.font = 'bold 19px monospace'
    ctx.textAlign = 'center'
    const rows = [
      '~1234567890-+=',
      ' QWERTYUIOP[]|',
      ' ASDFGHJKL;:  ',
      '  ZXCVBNM,./  ',
      '    ',
    ]
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++)ctx.fillText(row[i]!, 400 * (i + 0.5) / 14, 80 * j + 49)
    })
    ctx.fillText('oooo', 200, 370)
  }, -Math.PI / 2 + 0.059)
  plaque(5.45, 2.29, 0, -0.807, 0.43, (ctx) => {
    ctx.fillStyle = '#894638'
    ctx.fillRect(0, 0, 400, 400)
    for (let i = 0; i < 2400; i++) {
      ctx.strokeStyle = i % 2
        ? '#421f2477'
        : '#ffb66868'
      ctx.lineWidth = 0.18
      ctx.beginPath()
      const y = i / 6
      for (let j = 0; j <= 40; j++)ctx.lineTo(j * 10, y + Math.sin(j * 0.25 + y * 0.1) * 0.8 + Math.sin(i * j) * 0.1)
      ctx.stroke()
    }
  }, -Math.PI / 2)
  plaque(0.62, 0.46, -1.91, -0.732, 1.04, (ctx) => {
    ctx.fillStyle = '#fff1bd'
    ctx.fillRect(0, 0, 400, 400)
    ctx.fillStyle = '#bc5746'
    ctx.font = 'bold 42px monospace'
    ctx.fillText('TO DO', 35, 68)
    ctx.font = '32px monospace'
    ctx.fillStyle = '#343447'
    for (const [i, label] of ['code', 'feed cat', 'sleep'].entries()) {
      ctx.fillText(label, 92, 154 + i * 84)
      ctx.strokeRect(38, 126 + i * 84, 32, 32)
      if (i < 2)
        ctx.fillText('✓', 40, 154 + i * 84)
    }
  }, -Math.PI / 2, -0.18)
}
