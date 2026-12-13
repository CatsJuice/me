import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { prints } from './outside-print'

// Screen heights are world units. Batch static props by finish so the keyboard,
// bookshelf and hair cost the same number of draws as the large furniture.
export function studio(aspect: number, page: T.Texture) {
  const room = new T.Group()
  const batches = new Map<string, T.BufferGeometry[]>()
  function prop(g: T.BufferGeometry, color: string, x: number, y: number, z: number, roll = 0, pitch = 0) {
    g.rotateX(pitch).rotateZ(roll).translate(x, y, z)
    const batch = batches.get(color) ?? []
    batch.push(g)
    batches.set(color, batch)
  }
  function box(c: string, x: number, y: number, z: number, w: number, h: number, d: number, r = 0, roll = 0) {
    prop(r
      ? new RoundedBoxGeometry(w, h, d, 2, r)
      : new T.BoxGeometry(w, h, d).toNonIndexed(), c, x, y, z, roll)
  }
  function ball(c: string, x: number, y: number, z: number, w: number, h: number, d: number, roll = 0) {
    prop(new T.SphereGeometry(1, 24, 16).scale(w, h, d).toNonIndexed(), c, x, y, z, roll)
  }
  function tube(c: string, x: number, y: number, z: number, r: number, h: number, top = r, roll = 0) {
    prop(new T.CylinderGeometry(top, r, h, 32).toNonIndexed(), c, x, y, z, roll)
  }
  function wire(color: string, r: number, ...points: [number, number, number][]) {
    const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)))
    prop(new T.TubeGeometry(path, 32, r, 7, false).toNonIndexed(), color, 0, 0, 0)
  }
  prints(room)
  const ink = '#161729'
  const wood = '#874439'
  const brass = '#e89957'
  const ivory = '#ffdfbf'
  const teal = '#237677'
  const hot = '!#ffd58c'
  const led = '!#64f5ff'
  const side = Math.max(0.96, aspect / 2 + 0.41)
  box('#373250', 0, 0, -1.04, 9, 7, 0.12)
  for (const sign of [-1, 1]) {
    box('#302741', sign * 3.12, 0, 2, 0.15, 5, 6)
    box('#33263a', 0, sign * 2.21, 2, 6.3, 0.2, 6)
    // Gathered curtains. Leave the middle clear for the camera.
    for (let j = 0; j < 9; j++) {
      const fabric = new T.PlaneGeometry(0.13, 4.05, 8, 22)
      const pos = fabric.attributes.position!
      for (let k = 0; k < pos.count; k++) {
        const u = pos.getX(k)
        const v = pos.getY(k)
        const gather = Math.exp(-((v + 0.65) ** 2) * 2.3)
        pos.setXYZ(k, u + sign * (2.026 + j * 0.117 + gather * (9 - j) * 0.066), v, 0.058 * Math.cos(u * 51) + 0.09 * Math.sin(v * 2 + j * 0.24))
      }
      fabric.computeVertexNormals()
      prop(fabric.toNonIndexed(), '#524568', 0, 0, 4.56)
      fabric.dispose()
    }
    box(brass, sign * 2.795, -0.65, 4.745, 0.46, 0.065, 0.027, 0.013)
    box(ink, sign * 2.93, 0, 5, 0.14, 4, 0.32)
    box(ink, 0, sign * 1.93, 5, 6, 0.14, 0.32)
    box('#686488', sign * 2.88, 0, 5.17, 0.022, 4, 0.025)
    box('#746887', 0, sign * 1.89, 5.17, 6, 0.022, 0.025)
  }
  for (let j = 0; j < 4; j++)box('#454461', 0, 1.76 - 0.106 * j, 4.82, 5.74, 0.049, 0.165, 0.014)
  for (const sign of [-1, 1])box(brass, sign * 1.88, 1.63, 4.916, 0.013, 0.471, 0.012)
  box('#393455', 0, -1.967, 5.173, 6.5, 0.135, 0.64, 0.025)
  box(wood, 0, -0.89, 0.43, 5.6, 0.16, 2.4, 0.05)
  box(ink, 0, -0.799, 0.81, 2.74, 0.025, 1.31, 0.01)
  for (const x of [-2.4, 2.4]) box(ink, x, -1.6, 0.5, 0.16, 1.4, 2)
  box(ink, 0, 0, -0.09, aspect + 0.09, 1.1, 0.16, 0.045)
  box('#777891', 0, -0.65, -0.13, 0.2, 0.32, 0.12)
  box('#777891', 0, -0.79, -0.02, 0.78, 0.055, 0.5, 0.022)
  box(led, aspect * 0.45, -0.525, 0, 0.036, 0.008, 0.01)
  const monitor = new T.Mesh(new T.PlaneGeometry(aspect, 1), new T.MeshBasicMaterial({ map: page }))
  room.add(monitor)
  box('#605479', 0, -0.74, 0.96, 1.23, 0.08, 0.48, 0.035)
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < 14; i++) {
      if (j === 4 && i >= 4 && i <= 9 && i !== 4)
        continue
      const space = j === 4 && i === 4
      box((!i && !j) || (i === 13 && j === 2)
        ? '#ff714b'
        : i < 2 || i > 11
          ? '#7791b9'
          : ivory, space
        ? 0
        : (i - 6.5) * 0.084, -0.676 - j * 0.005, 0.79 + j * 0.084, space ? 0.49 : 0.076, 0.062, 0.075, 0.012)
    }
  }
  ball(ivory, 0.94, -0.73, 1, 0.125, 0.095, 0.2)
  tube('#cf5330', -0.99, -0.615, 1.04, 0.14, 0.36, 0.16)
  tube(ink, -0.99, -0.43, 1.04, 0.144, 0.01)
  prop(new T.TorusGeometry(0.103, 0.025, 10, 24).toNonIndexed(), '#cf5330', -1.15, -0.61, 1.04)
  // Coffee, coaster and a four-ring maker's stamp.
  tube('#834831', -0.99, -0.774, 1.04, 0.195, 0.025)
  prop(new T.TorusGeometry(0.155, 0.009, 8, 40).toNonIndexed(), ivory, -0.99, -0.435, 1.04, 0, Math.PI / 2)
  for (let i = 0; i < 4; i++) {
    const dx = (i - 1.5) * 0.038
    prop(new T.TorusGeometry(0.016, 0.0038, 6, 16).toNonIndexed(), ivory, -0.99 + dx, -0.609, 1.192 - 3 * dx * dx)
  }
  box('#4c2934', -1.91, -0.775, 1.04, 0.72, 0.06, 0.59, 0.019)
  box(ivory, -1.91, -0.746, 1.04, 0.695, 0.023, 0.57, 0.008)
  wire(ink, 0.022, [-1.61, -0.714, 1.35], [-1.55, -0.714, 1.1], [-1.49, -0.714, 0.85])
  wire(ink, 0.018, [-0.14, -0.692, 0.75], [-0.22, -0.77, 0.55], [-0.7, -0.773, 0.51], [-0.83, -0.78, 0.02], [-0.5, -0.78, -0.62])
  // Articulated task lamp
  tube(ink, -side, -0.76, 0.13, 0.26, 0.08)
  tube(brass, -side - 0.15, -0.28, 0.13, 0.026, 1, 0.026, 0.32)
  tube(brass, -side - 0.16, 0.48, 0.13, 0.026, 0.7, 0.026, -0.45)
  ball(ink, -side - 0.31, 0.2, 0.13, 0.078, 0.078, 0.078)
  tube(ink, -side - 0.226, -0.284, 0.13, 0.014, 1, 0.014, 0.32)
  tube(ink, -side - 0.236, 0.48, 0.13, 0.014, 0.7, 0.014, -0.45)
  tube('#bd522b', -side - 0.046, 0.861, 0.14, 0.096, 0.17, 0.091, 0.38)
  ball(brass, -side - 0.31, 0.2, 0.197, 0.042, 0.042, 0.02)
  wire(ink, 0.012, [-side - 0.06, 0.94, 0.14], [-side - 0.25, 0.95, 0.14], [-side - 0.46, 0.28, 0.14], [-side - 0.32, -0.34, 0.14], [-side - 0.29, -0.78, -0.13])
  tube('#eb6429', -side + 0.04, 0.66, 0.14, 0.34, 0.32, 0.135, 0.38)
  prop(new T.TorusGeometry(0.337, 0.013, 8, 48).toNonIndexed(), brass, -side + 0.1, 0.51, 0.14, 0.38, Math.PI / 2)
  for (let i = 0; i < 9; i++) {
    const angle = (i - 4) * 0.31
    const dx = 0.094 * Math.sin(angle)
    ball(ink, -side - 0.04 + dx * Math.cos(0.38), 0.846 + dx * Math.sin(0.38), 0.14 + 0.094 * Math.cos(angle), 0.006, 0.022, 0.008, 0.38)
  }
  ball(hot, -side + 0.102, 0.51, 0.14, 0.315, 0.046, 0.315, 0.38)
  tube('#f7bb76', side + 0.1, -0.59, -0.25, 0.21, 0.42, 0.27)
  for (let i = 0; i < 17; i++) {
    const angle = i * 2.4
    ball(teal, side + 0.1 + 0.22 * Math.cos(angle), -0.19 + i * 0.022, -0.25 + 0.21 * Math.sin(angle), 0.085, 0.32, 0.084, -Math.cos(angle) * 0.98)
  }
  for (const y of [1.12, -0.32]) {
    box(wood, 0, y, -0.7, 6.1, 0.09, 0.48)
    for (let i = 0; i < 40; i++) {
      const x = (i - 20) * 0.145
      if (y < 0 && Math.abs(x) < 1.72)
        continue
      if ((y > 0 && x > -0.95 && x < 0.98) || (y < 0 && x < -1.8 && x > -2.58))
        continue
      const h = 0.45 + 0.29 * Math.sin(i * 15) ** 2
      const c = [
        teal,
        wood,
        ivory,
        ink,
        brass,
        '#ad4540',
      ][i % 6]!
      box(c, x, y + 0.05 + h / 2, -0.68, 0.14, h, 0.37, 0.009)
      const foil = c === ivory || c === brass
        ? ink
        : ivory
      for (let j = 0; j < 2 + i % 4; j++)box(foil, x, y + h - 0.034 - j * 0.033, -0.49, 0.047 + 0.038 * Math.cos(j * i) ** 2, 0.012, 0.01)
      box(foil, x, y + 0.117, -0.49, 0.104, 0.007, 0.01)
      box(brass, x, y + 0.18, -0.49, 0.118, 0.025, 0.01)
    }
    box(hot, 0, y - 0.05, -0.5, 5.95, 0.014, 0.02)
  }
  // A sleeping cat on a stack of sketchbooks, and a little analog clock.
  for (let i = 0; i < 3; i++) {
    box([teal, wood, ink][i]!, -0.5, 1.219 + i * 0.106, -0.69, 0.75 - i * 0.047, 0.105, 0.42, 0.014)
    box(ivory, -0.5, 1.219 + i * 0.106, -0.477, 0.69 - i * 0.047, 0.068, 0.01)
  }
  ball(ivory, -0.52, 1.594, -0.62, 0.276, 0.15, 0.192)
  ball(ivory, -0.326, 1.609, -0.484, 0.153, 0.135, 0.115)
  for (const sign of [-1, 1]) {
    tube(ivory, -0.326 + sign * 0.094, 1.726, -0.48, 0.062, 0.135, 0.006, -sign * 0.22)
    wire(ink, 0.007, [-0.326 + sign * 0.029, 1.61, -0.37], [-0.326 + sign * 0.058, 1.6, -0.373], [-0.326 + sign * 0.086, 1.61, -0.384])
  }
  ball(wood, -0.326, 1.582, -0.369, 0.014, 0.01, 0.01)
  wire(ivory, 0.042, [-0.69, 1.6, -0.55], [-0.81, 1.57, -0.42], [-0.75, 1.36, -0.4], [-0.78, 1.28, -0.4])
  ball(ink, 0.466, 1.47, -0.62, 0.31, 0.31, 0.077)
  ball(ivory, 0.466, 1.47, -0.557, 0.275, 0.275, 0.026)
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6
    box(ink, 0.466 + 0.234 * Math.sin(a), 1.47 + 0.234 * Math.cos(a), -0.522, 0.012, 0.044, 0.012, 0, -a)
  }
  wire(ink, 0.013, [0.35, 1.55, -0.51], [0.466, 1.47, -0.51], [0.57, 1.636, -0.51])
  ball(wood, 0.466, 1.47, -0.49, 0.028, 0.028, 0.016)
  // Compact speaker with two concentric drivers.
  box(ink, -2.175, 0.036, -0.61, 0.512, 0.618, 0.36, 0.04)
  for (const [y, r] of [
    [-0.05, 0.154],
    [0.208, 0.074],
  ] as const) {
    ball('#4f5263', -2.175, y, -0.43, r, r, 0.025)
    ball(ink, -2.175, y, -0.404, r * 0.55, r * 0.55, 0.028)
    prop(new T.TorusGeometry(r, 0.008, 8, 30).toNonIndexed(), brass, -2.175, y, -0.405)
  }
  const sag = (x: number) => 0.89 + 0.17 * (x / 2.85) ** 2 + 0.036 * Math.sin(x * 4)
  wire(ink, 0.009, ...Array.from({ length: 25 }, (_, i): [number, number, number] => [
    (i - 12) * 0.24,
    sag((i - 12) * 0.24),
    -0.393,
  ]))
  for (let i = -9; i <= 9; i++) {
    const xx = i * 0.302
    const yy = sag(xx)
    box(ink, xx, yy - 0.018, -0.39, 0.031, 0.065, 0.034)
    ball(i % 3
      ? hot
      : '!#ff9862', xx, yy - 0.065, -0.39, 0.029, 0.042, 0.029)
    halo(xx, yy - 0.065, -0.35, 0.39, 0.39, true)
  }
  // Seated listener, folded hood, headphones and an asymmetric fringe
  const x = 0.56
  ball('#374065', x, -0.96, 1.83, 0.78, 0.86, 0.45)
  ball('#485682', x, -0.58, 1.9, 0.62, 0.32, 0.47)
  for (const s of [-1, 1]) {
    ball('#394468', x + s * 0.62, -0.97, 1.58, 0.22, 0.56, 0.27, s * 0.32)
    ball('#495677', x + s * 0.57, -0.89, 1.24, 0.21, 0.19, 0.42)
  }
  tube('#ae5743', x, -0.32, 1.76, 0.195, 0.46)
  ball('#b66247', x, 0.046, 1.74, 0.37, 0.44, 0.385)
  const hair = '#321e32'
  ball(hair, x, 0.18, 1.78, 0.416, 0.425, 0.43)
  ball(hair, x, 0.036, 1.806, 0.405, 0.379, 0.411)
  // Sweep tapering locks from the crown, following the curvature of the skull.
  for (let i = 0; i < 56; i++) {
    const theta = i * 2.39996
    const length = 1.98 + 0.49 * Math.sin(i * 1.7) ** 2
    const strand = new T.PlaneGeometry(1, 1, 6, 16)
    const pos = strand.attributes.position!
    for (let j = 0; j < pos.count; j++) {
      const v = 0.5 - pos.getY(j)
      const u = 2 * pos.getX(j)
      const t = 0.13 + length * v
      const a = theta + 0.37 * Math.sin(3 * v + i * 0.18) + u * 0.194 * (1 - v ** 8)
      const r = 0.427 + 0.012 * Math.sin(i * 1.4) + 0.022 * (1 - u * u) + 0.069 * v ** 6
      pos.setXYZ(j, r * Math.sin(t) * Math.sin(a), 0.459 * Math.cos(t) - 0.123 * v * v, r * Math.sin(t) * Math.cos(a))
    }
    strand.computeVertexNormals()
    prop(strand.toNonIndexed(), [hair, '#3b243a', '#42283b', '#2c1b30'][i % 4]!, x, 0.146, 1.8)
    strand.dispose()
  }
  wire(hair, 0.019, [x - 0.14, 0.533, 1.84], [x - 0.097, 0.653, 1.81], [x + 0.043, 0.709, 1.78], [x + 0.118, 0.676, 1.76])
  wire(hair, 0.012, [x - 0.14, 0.532, 1.82], [x - 0.14, 0.659, 1.81], [x - 0.205, 0.701, 1.81])
  wire(ink, 0.013, [x - 0.51, 0.024, 1.76], [x - 0.575, -0.31, 1.7], [x - 0.712, -0.52, 1.54], [x - 0.753, -0.75, 1.213])
  prop(new T.TorusGeometry(0.492, 0.013, 8, 56, Math.PI).scale(1, 1.24, 1.75).toNonIndexed(), brass, x, 0.096, 1.77)
  prop(new T.TorusGeometry(0.46, 0.045, 12, 48, Math.PI).scale(1, 1.24, 1.75).toNonIndexed(), ink, x, 0.096, 1.77)
  for (const s of [-1, 1]) {
    ball(ink, x + s * 0.428, 0.049, 1.77, 0.127, 0.208, 0.192)
    ball(led, x + s * 0.469, 0.049, 1.77, 0.087, 0.19, 0.182)
    ball('#42415c', x + s * 0.49, 0.049, 1.77, 0.086, 0.185, 0.176)
  }
  for (let i = 0; i < 2; i++) {
    wire(i ? ink : '#656990', i ? 0.01 : 0.016, [x - 0.563, -0.523, 2.008], [x - 0.324, -0.624 - i * 0.037, 2.279], [x, -0.701 - i * 0.037, 2.355], [x + 0.323, -0.619 - i * 0.037, 2.287], [x + 0.558, -0.51, 2.004])
  }
  box(ink, x, -1.36, 2.31, 1.26, 1.54, 0.27, 0.13)
  box('#393456', x, -0.93, 2.44, 1.12, 0.49, 0.084, 0.04)
  for (let i = 0; i < 4; i++) ball(brass, x + (i - 1.5) * 0.078, -0.92, 2.49, 0.028, 0.028, 0.01)

  // Soft pools of shade anchor the objects without six shadow passes per bulb.
  function halo(x: number, y: number, z: number, w: number, h: number, glow = false) {
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: glow ? T.AdditiveBlending : T.NormalBlending,
      vertexShader: `varying vec2 p;
        void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;
        void main(){gl_FragColor=vec4(${glow ? '1.,.44,.12,.39' : '0.,0.,.03,.86'}*pow(max(0.,1.-length(p)*2.),2.));}`,
    })
    const patch = new T.Mesh(new T.PlaneGeometry(w, h), material)
    patch.position.set(x, y, z)
    if (!glow)
      patch.rotation.x = -Math.PI / 2
    room.add(patch)
  }
  halo(-side + 0.11, 0.49, 0.48, 1.58, 1.58, true)
  halo(-1.91, -0.805, 1.05, 1.44, 1.2)
  halo(-2.17, -0.273, -0.639, 0.92, 0.79)
  halo(0.465, 1.169, -0.61, 0.91, 0.63)
  halo(-0.51, 1.169, -0.62, 1.52, 0.88)
  halo(-0.99, -0.782, 1.04, 0.94, 0.69)
  halo(-side, -0.801, 0.13, 1.31, 1.32)
  halo(0.03, -0.782, 0.99, 2.1, 1.1)
  halo(x, -2.101, 2.1, 3.8, 3.5)
  tube(ink, x, -1.95, 2.05, 0.105, 0.35)
  tube(ink, x, -2.06, 2.05, 0.54, 0.08)
  for (const [color, parts] of batches) {
    const material = color.startsWith('!')
      ? new T.MeshBasicMaterial({
          color: color.slice(1),
        })
      : new T.MeshStandardMaterial({ color, roughness: 0.66 })
    room.add(new T.Mesh(mergeGeometries(parts), material))
    parts.forEach(p => p.dispose())
  }
  function light(c: string, power: number, x: number, y: number, z: number) {
    const l = new T.PointLight(c, power, 5)
    l.position.set(x, y, z)
    room.add(l)
  }
  light('#ff9741', 3.9, -side + 0.14, 0.35, 0.27)
  light('#86dfff', 3, 0, 0.04, 0.53)
  light('#8078ff', 6, 1.8, 1.2, 2.5)
  light('#ffa264', 1.6, -0.43, 1.24, 0.083)
  light('#ff8449', 2.6, -0.55, 0.92, 1.88)
  room.add(new T.HemisphereLight(0xBFCAFF, 0x59436A, 0.68))
  const steam = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: {
      time: { value: 0 },
    },
    vertexShader: `varying vec2 p;
      void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform float time;
      varying vec2 p;
      void main(){
        float y=p.y;
        float haze=0.;
        for(int i=0;i<3;i++){
          float f=float(i);
          float wave=sin(y*11.+f*3.-time*2.)*.083+sin(6.*y+time+f)*.047;
          float dx=(p.x-.32-f*.18-wave)/(.028+.081*y);
          haze+=exp(-dx*dx)*(.52+.48*sin(y*8.-time*2.+f));
        }
        gl_FragColor=vec4(.99,.83,.73,haze*.19*smoothstep(0.,.18,y)*(1.-y));
      }`,
  })
  const vapor = new T.Mesh(new T.PlaneGeometry(0.37, 0.64), steam)
  vapor.position.set(-0.99, -0.11, 1.042)
  room.add(vapor)
  return { room, monitor, steam }
}
