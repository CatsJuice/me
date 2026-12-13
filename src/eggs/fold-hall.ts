import type { makeAtlas } from './back-atlas'
import * as THREE from 'three'

const length = 120
const half = Math.PI / 2

// Each gallery is a single instanced draw. Local +Y points into the nave,
// -Z runs down it. Wrap entire bays together, including their shadows.
export function gallery(atlas: ReturnType<typeof makeAtlas>, side: number, texture: THREE.Texture) {
  const geometry = new THREE.BoxGeometry()
  const material = new THREE.ShaderMaterial({
    uniforms: {
      photos: { value: texture },
      travel: { value: 0 },
      focus: { value: 0 },
      gravity: { value: 0 },
      phase: { value: 0 },
      pulse: { value: 0 },
      rush: { value: 0 },
    },
    vertexShader: `
      attribute vec4 tile;
      attribute float bay;
      uniform float travel, phase, pulse;
      varying vec2 photo;
      varying vec3 tint, pos;
      varying float depth, light;
      void main(){
        vec3 p = (instanceMatrix * vec4(position, 1.)).xyz;
        float z = mod(bay + travel + 60., 120.) - 60.;
        float angle = (1. - smoothstep(0., 1., phase + z*.012)) * 1.57;
        angle += pulse * .38 * smoothstep(4., 11., abs(z));
        float c=cos(angle), s=sin(angle);
        p.yz = mat2(c,-s,s,c)*vec2(p.y,p.z-3.) + vec2(0.,3.+z);
        pos = p;
        tint = instanceColor;
        light = dot(normal, vec3(.24,.93,-.28));
        photo = tile.xy + uv*tile.zw;
        if(normal.y < .9) photo.x = -1.;
        vec4 eye = modelViewMatrix * vec4(p,1.);
        depth = -eye.z;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      uniform sampler2D photos;
      uniform float focus, gravity, travel, rush;
      varying vec2 photo;
      varying vec3 tint, pos;
      varying float depth, light;
      void main(){
        float x = abs(pos.x);
        float wash = pow(.5+.5*cos(pos.z*1.0472+pos.x*.6), 3.);
        float rim = exp(-abs(x-3.78)*4.);
        float lane = exp(-abs(x-1.8)*8.);
        vec3 col = tint*(.38+.56*light)*(.64+.36*wash);
        col += vec3(.08,.18,.28)*(.5+.5*light)*(.35+wash);
        col *= .52+.48*smoothstep(0.,.95,pos.y);
        if(photo.x >= 0.){
          vec3 printColor = texture2D(photos, photo).rgb;
          col = printColor*.84 + vec3(.035,.055,.085) + .11*wash;
          col *= .72 + .28*gravity + .15*focus;
        }
        vec3 gold = mix(vec3(1.,.64,.26),vec3(.35,.87,1.),rush);
        float gate = abs(mod(pos.z - travel + 9.,24.) - 12.);
        col *= .68 + .32*smoothstep(0.,1.8,gate);
        float rail = exp(-abs(x-1.19)*32.);
        col += gold*rail*(.12+.65*rush);
        if(tint.b>1.){
          float tick = step(.76,fract(x*8.));
          col = mix(vec3(.075,.12,.17),gold,tick);
        }
        float guide = pow(.5+.5*cos(pos.z*1.0472+travel*1.04719755), 5.);
        col += gold*(rim*.42 + lane*(.36+.52*guide)*gravity + focus*.12);
        if(tint.r>1.) col = gold * (.81+focus+.48*gravity) + .22;
        col += gold * exp(-gate*3.) * (.12+.35*guide);
        float fog = 1.-exp(-.0011*depth*depth);
        vec3 haze = mix(vec3(.54,.76,.87), vec3(1.,.954,.82), smoothstep(14.,61.,depth));
        gl_FragColor = vec4(mix(col,haze,fog),1.);
      }`,
  })
  const matrices: THREE.Matrix4[] = []
  const colors: THREE.Color[] = []
  const tiles: number[] = []
  const bays: number[] = []
  const prints = atlas.tiles.filter(t => t.kind === 'project')
  const steel = 0x8194A4
  const ink = 0x25334A
  const stone = 0xF1E9D5
  const lamp = -1
  const ticks = -2
  for (let i = 0; i < length / 6; i++) {
    function block(x: number, y: number, z: number, w: number, h: number, d: number, color: number, print?: number, angle = 0) {
      matrices.push(new THREE.Matrix4().makeRotationZ(angle).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z))
      colors.push(color === lamp
        ? new THREE.Color(2, 1, 0)
        : color === ticks
          ? new THREE.Color(0, 0, 2)
          : new THREE.Color(color))
      bays.push(-6 * i)
      const t = print === undefined
        ? null
        : prints[print % prints.length]
      tiles.push(...(t
        ? [t.u, t.v, t.du, t.dv]
        : [-1, 0, 0, 0]))
    }
    block(0, -0.18, 0, 10, 0.36, 6, ink)
    block(0, 0.04, 0, 3.54, 0.08, 5.94, steel)
    // Every fourth seam becomes a brass portal. The bevels meet their
    // counterparts on the adjacent face, leaving the flight path clear.
    if (i % 4 === 0) {
      block(0, 0.7, 2.96, 7.6, 0.48, 0.32, ink)
      block(0, 0.88, 2.78, 7.4, 0.09, 0.07, lamp)
      block(0, 0.96, 2.96, 7.4, 0.06, 0.28, 0xC98B54)
      block(0, 0.73, 3.13, 7.4, 0.16, 0.05, ticks)
      block(0, 0.95, 3.15, 7.4, 0.045, 0.04, lamp)
      for (const sign of [-1, 1]) {
        const angle = sign * Math.PI / 4
        block(sign * 2.48, 1.4, 2.96, 1.584, 0.31, 0.38, ink, undefined, angle)
        block(sign * 2.48, 1.4, 3.17, 1.584, 0.2, 0.06, 0xD89857, undefined, angle)
        block(sign * 2.4, 1.48, 3.21, 1.584, 0.055, 0.03, lamp, undefined, angle)
        block(sign * 2.48, 1.4, 2.75, 1.584, 0.065, 0.03, lamp, undefined, angle)
      }
    }
    for (const sign of [-1, 1]) {
      block(sign * 1.19, 0.76, 0, 0.036, 0.05, 6, lamp)
      block(sign * 1.19, 0.68, 0, 0.095, 0.12, 6, ink)
      block(sign * 1.81, 0.09, 0, 0.035, 0.04, 5.9, lamp)
      block(sign * 3.8, 0.24, 0, 0.08, 0.1, 6, lamp)
      block(sign * 4.47, 0.36, 0, 1.08, 0.7, 5.97, steel)
      block(sign * 4.42, 0.81, 0, 0.88, 0.22, 5.97, stone)
      for (let j = 0; j < 6; j++) {
        const height = 1 + ((i * 7 + side * 3 + j * 5) % 9) * 0.14
        block(sign * 4.43, height / 2, j - 2.5, 0.92, height, 0.69, stone)
        block(sign * 3.94, height * 0.52, j - 2.5, 0.07, height * 0.74, 0.28, ink)
        block(sign * 3.9, height * 0.52, j - 2.5, 0.02, height * 0.64, 0.065, lamp)
      }
      block(sign * 3.18, 0.28, 2.91, 1.4, 0.56, 0.14, stone)
      block(sign * 3.35, 0.58, 2.91, 1.06, 0.1, 0.15, lamp)
    }
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) {
        const x = (k - 1) * 2.39
        const z = (j - 1) * 1.87
        const h = k === 1
          ? 0.14
          : 0.32 + 0.18 * ((i + j + side) % 3)
        block(x, h / 2, z, 2.32, h, 1.82, ink)
        block(x, h, z, 2.27, 0.09, 1.75, stone)
        block(x, h + 0.05, z, 2.12, 0.03, 1.59, steel, i * 9 + side * 7 + j * 3 + k)
      }
    }
  }
  geometry.setAttribute('tile', new THREE.InstancedBufferAttribute(new Float32Array(tiles), 4))
  geometry.setAttribute('bay', new THREE.InstancedBufferAttribute(new Float32Array(bays), 1))
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length)
  matrices.forEach((m, i) => {
    mesh.setMatrixAt(i, m)
    mesh.setColorAt(i, colors[i]!)
  })
  mesh.frustumCulled = false
  mesh.rotation.z = side * half
  mesh.position.set(5 * Math.sin(side * half), -5 * Math.cos(side * half), 0)
  return mesh
}

// Dust keeps its momentum through a turn, then falls towards the new floor.
// Wrap the particles in world space so a long flight needs no new allocations.
export function dust() {
  const geometry = new THREE.BufferGeometry()
  const points = new THREE.BufferAttribute(new Float32Array(360 * 3), 3)
  for (let i = 0; i < points.count; i++)
    points.setXYZ(i, Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 36 - 18)
  geometry.setAttribute('position', points)
  const material = new THREE.PointsMaterial({
    color: 0xFFE4AC,
    size: 0.032,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const cloud = new THREE.Group()
  const motes = new THREE.Points(geometry, material)
  motes.frustumCulled = false
  cloud.add(motes)
  const trails = new THREE.BufferGeometry()
  const ends = new THREE.BufferAttribute(new Float32Array(points.count * 6), 3)
  trails.setAttribute('position', ends)
  const glow = new THREE.LineBasicMaterial({
    color: 0xC6F1FF,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const lines = new THREE.LineSegments(trails, glow)
  lines.frustumCulled = false
  cloud.add(lines)
  let vx = 0
  let vy = 0
  const wrap = (x: number, limit: number) => THREE.MathUtils.euclideanModulo(x + limit, 2 * limit) - limit
  function update(dt: number, angle: number, distance: number, lift: number, opacity: number, rush: number) {
    const speed = 0.46 + 2.6 * lift
    const friction = Math.exp(-dt * 3)
    vx = THREE.MathUtils.lerp(Math.sin(angle) * speed, vx, friction)
    vy = THREE.MathUtils.lerp(-Math.cos(angle) * speed, vy, friction)
    lines.visible = rush > 0.01
    for (let i = 0; i < points.count; i++) {
      const step = dt * (0.5 + (i % 11) * 0.1)
      points.setXYZ(i, wrap(points.getX(i) + vx * step, 4), wrap(points.getY(i) + vy * step, 4), wrap(points.getZ(i) + distance, 18))
      if (lines.visible) {
        ends.copyAt(i * 2, points, i)
        ends.setXYZ(i * 2 + 1, points.getX(i), points.getY(i), points.getZ(i) - rush * (1 + i % 6))
      }
    }
    glow.opacity = rush * 0.78
    ends.needsUpdate = lines.visible
    points.needsUpdate = true
    material.opacity = opacity * 0.62
  }
  return {
    cloud,
    update,
    dispose() {
      trails.dispose()
      glow.dispose()
      geometry.dispose()
      material.dispose()
    },
  }
}
