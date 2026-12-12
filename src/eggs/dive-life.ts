import * as THREE from 'three'

const { PI, cos, sin } = Math
const tau = 2 * PI

/** Cross sections along a spine. All parts of an animal share one indexed mesh. */
class Skin {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private tint = new THREE.Color()

  rings(n: number, sides: number, sample: (i: number, angle: number) => [number, number, number, number]): void {
    const start = this.positions.length / 3
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j < sides; j++) {
        const [x, y, z, tint] = sample(i, j * tau / sides)
        this.positions.push(x, y, z)
        this.tint.setHex(tint)
        this.colors.push(this.tint.r, this.tint.g, this.tint.b)
        if (i === n)
          continue
        const a = start + i * sides + j
        const b = start + i * sides + (j + 1) % sides
        this.indices.push(a, b, a + sides, b, b + sides, a + sides)
      }
    }
  }

  spot(x: number, y: number, z: number, r: number, tint: number): void {
    this.rings(4, 6, (i, a) => {
      const p = (i / 4 - 0.5) * PI
      return [
        x + r * sin(p),
        y + r * cos(a) * cos(p),
        z + r * sin(a) * cos(p),
        tint,
      ]
    })
  }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geo.setIndex(this.indices)
    geo.computeVertexNormals()
    return geo
  }
}

function fishBody(tall: boolean, distant = false): THREE.BufferGeometry {
  const skin = new Skin()
  const h = tall ? 0.215 : 0.116
  const rows = distant ? 6 : 12
  skin.rings(rows, distant ? 6 : 10, (i, a) => {
    const t = i / rows
    const r = Math.sqrt(1 - (2 * t - 1) ** 2) * (0.51 + 0.64 * t) + 0.24 * (1 - t) ** 6
    const y = cos(a)
    const tint = y < -0.5
      ? 0xFFFCF4
      : y > 0.7
        ? 0xA7ACBC
        : 0xFFFFFF
    return [
      0.82 * t - 0.32,
      y * h * r,
      sin(a) * 0.1 * r,
      tint,
    ]
  })

  for (const side of [-1, 1]) {
    // Two distinct forked lobes, a dorsal/anal fin and a pectoral fin on each flank.
    const lobes = distant ? 2 : 4
    skin.rings(lobes, distant ? 3 : 5, (i, a) => {
      const t = i / lobes
      return [
        -0.29 - t * 0.21,
        side * t * (tall ? 0.156 : 0.128) + cos(a) * (1 - t) * 0.067,
        0.028 * sin(a) * (1 - t),
        0xFFE890,
      ]
    })
    if (distant)
      continue
    skin.rings(4, 5, (i, a) => {
      const t = i / 4
      return [
        0.045 - t * 0.23 + 0.23 * (1 - t) * cos(a),
        side * h * (0.55 + t * 0.79),
        0.022 * sin(a) * (1 - t),
        0xFFECA0,
      ]
    })
    skin.rings(3, 4, (i, a) => [
      0.175 - i * 0.074,
      0.021 * cos(a) * (3 - i) - 0.015 * i,
      side * (0.078 + i * 0.026 + 0.009 * sin(a)),
      0xFFDEA6,
    ])
    skin.spot(0.346, h * 0.23, 0.071 * side, 0.035, 0x122137)
  }
  return skin.geometry()
}

/** A humpback, from tail stock to rostrum. Upper and lower jaw meet in an arched seam. */
function humpback(): THREE.BufferGeometry {
  const skin = new Skin()
  // x, seam height, back height, belly depth, half width
  const profile = [
    [-7.3, 0.15, 0.16, 0.16, 0.45],
    [-6.7, 0.14, 0.3, 0.32, 0.25],
    [-5.8, 0.04, 0.45, 0.48, 0.3],
    [-4.6, 0.00, 0.69, 0.72, 0.44],
    [-3.3, 0.10, 0.89, 1.02, 0.65],
    [-2, 0.12, 1.12, 1.3, 0.93],
    [-0.5, 0.08, 1.38, 1.55, 1.26],
    [1, 0, 1.58, 1.69, 1.49],
    [2.6, -0.04, 1.62, 1.66, 1.59],
    [3.6, -0.08, 1.54, 1.53, 1.54],
    [4.3, -0.04, 1.36, 1.41, 1.45],
    [5.2, 0.09, 1, 1.36, 1.33],
    [6, 0.27, 0.73, 1.23, 1.21],
    [6.75, 0.43, 0.51, 0.99, 0.98],
    [7.2, 0.52, 0.34, 0.77, 0.7],
    [7.48, 0.55, 0.22, 0.45, 0.39],
    [7.65, 0.52, 0.01, 0.01, 0.01],
  ] as const
  skin.rings(profile.length - 1, 80, (i, a) => {
    const [x, y, upper, lower, width] = profile[i]!
    const vertical = cos(a)
    const groove = vertical < 0 && x > -1 && Math.round(a * 80 / tau) % 2 === 1
    const radius = groove ? 0.984 : 1
    const light = vertical < -0.33 + 0.11 * sin(x * 3 + a) && x > -2.1
    const tint = light
      ? (groove ? 0x214764 : 0x3E6480)
      : 0x0A233D
    return [
      x,
      y + radius * (vertical > 0
        ? upper
        : lower) * vertical,
      radius * width * sin(a),
      tint,
    ]
  })
  for (const side of [-1, 1]) {
    skin.rings(7, 8, (i, a) => {
      const [x, y, , , width] = profile[i + 9]!
      return [
        x,
        y + 0.036 * cos(a),
        side * (width + 0.02 * sin(a)),
        0x031325,
      ]
    })
    skin.spot(3.85, -0.044, 1.5 * side, 0.115, 0x030B13)
    skin.spot(3.875, -0.007, 1.599 * side, 0.031, 0xA5E5FE)
    for (let i = 10; i <= 15; i++) {
      const [x, y, h, , w] = profile[i]!
      skin.spot(x, y + h * 0.65, w * 0.75 * side, 0.091, 0x15334D)
    }
    // Crescent flukes and long, scalloped pectoral fins.
    skin.rings(20, 10, (i, a) => {
      const t = i / 20
      const taper = (1 - t ** 1.4) ** 0.74
      return [
        -7.39 + 0.15 * t - 1.8 * t ** 3 + (0.53 + 0.44 * sin(PI * t)) * taper * cos(a),
        0.16 + 0.55 * t ** 2 + 0.185 * sin(a) * taper,
        3.2 * t * side,
        0x102C48,
      ]
    })
    skin.rings(36, 8, (i, a) => {
      const t = i / 36
      const span = (0.51 + 0.32 * sin(PI * t) + 0.041 * sin(i * 1.7)) * (1 - t ** 2) ** 0.7
      const tint = cos(a) > 0.5 || t > 0.81 || sin(a) < -0.1
        ? 0x5C8196
        : 0x112D46
      return [
        2.63 - 3.74 * t + span * cos(a),
        -0.44 - 2.86 * t + 0.38 * t ** 3 + sin(a) * 0.26 * (1 - t),
        side * (1.16 + 3.06 * t),
        tint,
      ]
    })
  }
  skin.rings(8, 8, (i, a) => {
    const t = i / 8
    return [
      -2.73 - 0.85 * t ** 1.4 + 1.04 * (1 - t) ** 2 * cos(a),
      0.81 + 0.61 * t,
      0.19 * (1 - t) * sin(a),
      0x0A233D,
    ]
  })
  return skin.geometry()
}

/** Tail beats run along the spine, laterally in fish and vertically in whales. */
function swimming(clock: { value: number }, kind: 'whale' | 'tang' | 'minnow' | 'angler'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      clock,
    },
    defines: { [kind.toUpperCase()]: 1 },
    fog: true,
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform float clock;
      varying vec3 albedo, N, view;
      void main() {
        vec3 p = position;
        vec3 n = normal;
        albedo = color;
        #ifdef WHALE
          float stroke = clock * 1.2 * inversesqrt(length(modelMatrix[0].xyz)) + p.x * .52;
          float tail = max(0., (.8 - p.x) * .107);
          p.y += 1.52 * tail * tail * sin(stroke);
          p.y += .058 * p.z * p.z * sin(clock * .85) * smoothstep(-6., 0., p.x);
          n.x -= .72 * tail * tail * cos(stroke) * n.y;
        #elif defined(ANGLER)
          float tail = max(.0, -.17 - p.x);
          p.z += .21 * tail * tail * sin(clock * 6. + p.x * 4.);
          p.y += .027 * tail * sin(clock * 3. + p.x * 3.);
        #else
          float beat = clock * (10. + fract(float(gl_InstanceID) * .63) * 4.) + p.x * 8. + float(gl_InstanceID);
          float tail = max(.0, .33 - p.x);
          p.z += .24 * tail * tail * sin(beat);
          n.x -= tail * tail * (1.8 * cos(beat) - .6 * sin(beat)) * n.z;
          albedo *= instanceColor;
          #ifdef TANG
            float bar = smoothstep(.48, .89, cos(32. * p.x - .94 * p.y));
            if (p.x > -.17 && p.x < .28)
              albedo *= mix(vec3(1.), vec3(.10,.33,.42), bar);
          #else
            albedo = mix(albedo, vec3(.96,.97,1.), smoothstep(.03,.085,-p.y) * .55);
          #endif
          p = (instanceMatrix * vec4(p, 1.)).xyz;
          albedo *= mix(vec3(1.),vec3(.12,.24,.37),smoothstep(12.,28.,-p.y));
          n = mat3(instanceMatrix) * n;
        #endif
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.);
        N = normalize(normalMatrix * n);
        view = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      varying vec3 albedo, N, view;
      void main() {
        vec3 v = normalize(view);
        vec3 n = normalize(N) * (gl_FrontFacing ? 1. : -1.);
        vec3 light = normalize(vec3(-.4,1.,.46));
        float edge = pow(max(0.,1. - abs(dot(v,n))), 3.);
        float shine = pow(max(0.,dot(n,normalize(v + light))), 22.);
        vec3 rgb = albedo * (.45 + .82 * max(0., dot(n,light)));
        #ifdef WHALE
          rgb += vec3(.006,.068,.106) * (edge * smoothstep(-.25,1.,n.y) + shine * .13);
        #elif defined(ANGLER)
          rgb += vec3(.021,.126,.162) * (edge * .82 + shine * .33);
          rgb += albedo * smoothstep(.27,.74,albedo.g);
        #else
          rgb += vec3(.67,.94,1.) * (edge * .14 + shine * .46);
        #endif
        gl_FragColor = vec4(rgb,1.);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
}

function anglerfish(root: THREE.Group, clock: { value: number }, narrow: boolean) {
  const skin = new Skin()
  const dark = 0x242247
  const glow = 0x6EFAEE
  skin.rings(24, 24, (i, a) => {
    const t = i / 24
    const r = (0.19 + 1.19 * t) * Math.sqrt(1 - (2 * t - 1) ** 2) + 0.14 * (1 - t) ** 6
    return [
      1.54 * t - 0.86 - 0.23 * t ** 6 * cos(a),
      cos(a) * r * 0.58,
      sin(a) * r * 0.48,
      cos(a) < -0.53
        ? 0x573767
        : dark,
    ]
  })
  skin.rings(10, 12, (i, a) => {
    const t = i / 10
    return [
      -0.83 - 0.41 * t + 0.15 * cos(a) ** 2 * t,
      (0.036 + 0.29 * t) * cos(a),
      0.043 * sin(a),
      i > 8
        ? 0x29919E
        : 0x3B3977,
    ]
  })
  for (const side of [-1, 1]) {
    skin.spot(0.346, 0.18, side * 0.341, 0.146, glow)
    skin.spot(0.395, 0.176, side * 0.398, 0.109, 0x081126)
    skin.spot(0.43, 0.21, side * 0.486, 0.025, 0xCCFFFF)
    skin.rings(8, 6, (i, a) => {
      const t = i / 8
      return [
        0.02 - 0.46 * t,
        -0.08 - 0.15 * t + 0.13 * cos(a) * sin(t * PI),
        side * (0.32 + 0.31 * t + 0.045 * sin(a)),
        i === 7
          ? 0x2DAFBD
          : 0x293663,
      ]
    })
    for (let i = 0; i < 6; i++) {
      const t = i / 6
      skin.spot(-0.7 + t * 0.73, 0.053 + 0.22 * t, side * (0.105 + 0.274 * t), 0.027, glow)
    }
  }
  skin.rings(22, 6, (i, a) => {
    const b = PI * (i / 19 - 0.11)
    return [
      0.602 - 0.457 * cos(b) + 0.02 * cos(a) * cos(b),
      0.59 + 0.429 * sin(b) - 0.02 * cos(a) * sin(b),
      0.02 * sin(a),
      0x6487B9,
    ]
  })
  skin.spot(1.051, 0.52, 0, 0.117, glow)
  const body = new THREE.Mesh(skin.geometry(), swimming(clock, 'angler'))
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.71, 16, 12), new THREE.ShaderMaterial({
    uniforms: { clock },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `
      varying float light;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position,1.);
        light = abs(dot(normalize(normalMatrix * normal),normalize(mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float clock;
      varying float light;
      void main() {
        gl_FragColor = vec4(.29,1.,.88,pow(light,7.) * (.55 + .19 * sin(clock*4.)));
      }`,
  }))
  bulb.position.set(1.051, 0.52, 0)
  body.add(bulb)
  body.scale.setScalar(1.26)
  root.add(body)
  return () => {
    const t = clock.value * 0.36
    body.position.set((narrow ? 2.14 : 4.1) * sin(t), -51.49 + 1.02 * cos(t * 2.1), -2.2 - 1.27 * cos(t))
    body.rotation.set(0.19 * sin(t), -t, -0.32 * sin(t * 2.1), 'YZX')
  }
}

function schools(root: THREE.Group, clock: { value: number }, narrow: boolean, low: boolean) {
  const tang = swimming(clock, 'tang')
  const minnow = swimming(clock, 'minnow')
  const round = fishBody(true)
  const slender = fishBody(false)
  const distant = fishBody(false, true)
  const aim = new THREE.Vector3()
  const delta = new THREE.Vector3()
  const rotation = new THREE.Euler(0, 0, 0, 'YZX')
  const matrix = new THREE.Matrix4()
  const spread = narrow ? 0.71 : 1
  const gold = [0xFF813C, 0xFFBA3C, 0xF96F43, 0xFFCD58]
  const blue = [0x38B4E9, 0x6BE0EE, 0xFFE87C]
  const silver = [0x599CAE, 0x83BCD4, 0x5599C7]

  // Each school follows an elliptical current. Each individual chases a different
  // point on that path and steers around its immediate neighbours and the pilot.
  function school(count: number, y: number, z: number, size: number, phase: number, palette: number[], escort = false) {
    const tall = palette === blue
    const far = palette === silver
    const n = Math.ceil(count * (low ? 0.58 : 1))
    const geometry = far
      ? distant
      : tall ? round : slender
    const mesh = new THREE.InstancedMesh(geometry, tall ? tang : minnow, n)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.frustumCulled = false
    root.add(mesh)
    const fish = Array.from({ length: n }, (_, i) => {
      mesh.setColorAt(i, new THREE.Color(palette[i % palette.length]!))
      return {
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        size: size * (0.78 + 0.22 * cos(4.31 * i)),
        phase: phase + (i / n - 0.5) * (far && !escort
          ? 1.48
          : 1.02),
        dy: (far && !escort
          ? 1.15
          : 0.76) * sin(i * 2.4),
        dz: cos(i * 3.89) * 0.83,
      }
    })
    let active = false
    return (dt: number, depth: number, sub: THREE.Vector3, ping: number, origin: THREE.Vector3, course: number) => {
      mesh.visible = Math.abs(depth + y) < (narrow ? 13 : 9) * (1 - z / 12) + 4
      if (!mesh.visible) {
        active = false
        return
      }
      const t = clock.value
      const radius = (escort
        ? 10.2
        : far ? 11 : 6.9) * spread
      const frequency = escort
        ? 0.12
        : (0.217 + 0.049 * sin(phase)) / spread
      const width = escort ? 4.5 : 1.53
      for (const [i, f] of fish.entries()) {
        const a = (escort
          ? course
          : t * frequency) + f.phase
        const { p, v } = f
        aim.set(
          radius * sin(a) + 0.33 * sin(2.88 * i),
          y + f.dy + 0.54 * sin(a * 2.13) + 0.12 * sin(t * 2 + i),
          z + f.dz + width * cos(a),
        )
        if (!active) {
          p.copy(aim)
          v.set(radius * cos(a) * frequency, 0, -width * sin(a) * frequency)
        }
        aim.sub(p).multiplyScalar(2.3)
        aim.x += radius * cos(a) * frequency
        aim.z -= width * sin(a) * frequency
        const clearance = 0.88 * size
        for (let k = 0; k < n; k++) {
          if (i === k)
            continue
          delta.subVectors(p, fish[k]!.p)
          const d2 = delta.lengthSq()
          if (d2 < clearance ** 2)
            aim.addScaledVector(delta, 6 * (clearance / Math.sqrt(d2 + 0.001) - 1))
        }
        delta.subVectors(p, sub)
        const d = delta.length()
        const flee = 4.5 * Math.max(0, 2.68 - d)
        aim.addScaledVector(delta, flee / Math.max(0.1, d))
        if (ping < 1.5) {
          delta.subVectors(p, origin)
          const radius = delta.length()
          const pulse = Math.max(0, 1 - Math.abs(radius - 1 - ping * 7) / 2.8)
          aim.addScaledVector(delta, pulse * 9 / Math.max(0.1, radius))
        }
        v.lerp(aim, 1 - Math.exp(-dt * 5))
        p.addScaledVector(v, dt)
        rotation.set(0.21 * sin(a * 3), -Math.atan2(v.z, v.x), Math.atan2(v.y, 0.26 + Math.hypot(v.x, v.z)))
        matrix.makeRotationFromEuler(rotation).scale(delta.setScalar(f.size)).setPosition(p)
        mesh.setMatrixAt(i, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
      active = true
    }
  }
  return [
    school(42, 2.5, -10, 0.48, -0.92, silver),
    school(15, 1.86, -1.75, 0.71, 0.14, gold),
    school(7, -1.49, 0.47, 0.83, 3.32, blue),
    school(19, -5.8, -4.3, 0.6, 2.42, gold),
    school(8, -9.6, -0.42, 0.88, 1.95, blue),
    school(17, -14.61, 0.28, 0.62, 0.74, gold),
    school(36, -19.3, -8.2, 0.56, -0.3, silver),
    school(31, -29.88, -10.3, 0.61, -0.85, silver, true),
    school(19, -25.19, -12.84, 0.56, 1.09, silver, true),
  ]
}

/**
 * A single instanced mesh, including an outer shell for light scattered into the
 * water. The three colour channels tag bell, oral arms and fishing tentacles.
 */
function medusae(root: THREE.Group, clock: { value: number }, narrow: boolean, low: boolean) {
  const skin = new Skin()
  const rows = low ? 9 : 14
  skin.rings(rows, low ? 40 : 48, (i, a) => {
    const t = i / rows
    const b = t * 1.96
    const lobe = sin(a * 16)
    const radius = 0.92 * sin(b) * (1 + 0.052 * lobe * t ** 3)
    return [
      radius * cos(a),
      0.78 * cos(b) + 0.1 + lobe * t ** 5 * 0.064,
      radius * sin(a),
      0xFF0000,
    ]
  })
  for (let k = 0; k < (low ? 10 : 15); k++) {
    const inner = k < 4
    const angle = inner
      ? k * PI / 2
      : k * 2.4
    const length = inner
      ? 1.58 + 0.24 * sin(k)
      : 2.55 + 0.81 * cos(k * 4.1)
    const sections = low ? 13 : 21
    skin.rings(sections, inner ? 5 : 3, (i, a) => {
      const t = i / sections
      const angleAt = angle + (inner
        ? t * 5.5
        : 0.13 * sin(t * 8 + k))
      const offset = inner
        ? 0.181 + 0.05 * sin(t * 8)
        : 0.674 - t * 0.3
      const width = (inner
        ? 0.13 + 0.048 * sin(t * 39)
        : 0.014) * (1 - t ** 2)
      const x = offset * cos(angleAt) + width * cos(a)
      const z = offset * sin(angleAt) + width * sin(a)
      return [
        x,
        0.087 - length * t,
        z,
        inner ? 0x00FF00 : 0x0000FF,
      ]
    })
  }
  skin.rings(10, 14, (i, a) => [
    cos(a) * sin(i * PI / 10) * 2.9,
    0.21 + cos(i * PI / 10) * 2.9,
    sin(a) * sin(i * PI / 10) * 2.9,
    0,
  ])
  const pilot = new THREE.Vector3()
  const pulse = { value: 100 }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      clock,
      pilot: { value: pilot },
      pulse,
    },
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexColors: true,
    vertexShader: /* glsl */ `
      uniform vec3 pilot;
      uniform float clock, pulse;
      varying vec3 local, tint, part;
      varying float rim, light;
      void main() {
        local = position;
        part = color;
        vec3 p = position;
        mat4 model = modelMatrix * instanceMatrix;
        float time = clock * 2.35 + length(instanceMatrix[0].xyz) * 22.;
        float pump = sin(time) + .24 * sin(2.*time);
        float down = max(.0, -p.y);
        p.xz *= 1. - .11*pump*exp(-down*1.6);
        p.y += max(.0, p.y) * .135 * pump;
        p.x += down * (.19*sin(.72 * time - down * 1.83) + .11);
        p.z += down * .097 * cos(time - 3.*down);
        vec4 mv = viewMatrix * model * vec4(p,1.);
        vec3 n = normalize(mat3(viewMatrix * model) * normal);
        float d = length(model[3].xyz - pilot);
        float flash = max(0.,1. - abs(d - 1. - pulse * 7.) / 3.) * (1.-smoothstep(1.,1.5,pulse));
        light = (1.+.12*pump+.72*flash)*clamp(1.+.058*model[3].z,.18,1.);
        light *= 1.-smoothstep(54.,62.,-cameraPosition.y);
        rim = min(1.,abs(dot(n, normalize(mv.xyz))));
        tint = instanceColor;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 local, tint, part;
      varying float rim, light;
      void main() {
        vec3 shade = tint;
        float strength;
        if (part.r > .5) {
          float angle = atan(local.z, local.x);
          float ribs = pow(.5+.5*sin(16.*angle),8.);
          float spots = pow(.5+.5*sin(32.*angle),6.) * exp(-95. * abs(local.y+.01));
          float hem = 1. - smoothstep(-.21,-.11,local.y);
          float edge = pow(1.-rim, 2.8);
          strength = .081 + .165*ribs + .43*edge + .62*hem + spots + .16*max(local.y,.0);
          shade += vec3(.41,.34,.29) * (ribs + edge + spots);
        } else if (part.g > .5) {
          shade = mix(shade, vec3(.94,.51,.91),.42);
          strength = (.087 + .185 * rim) * smoothstep(-1.9,-.18,local.y);
        } else if (part.b > .5) {
          strength = .38 * smoothstep(-3.2,-.57,local.y);
        } else {
          strength = .089 * pow(rim, 6.);
        }
        gl_FragColor = vec4(shade, light*strength);
      }`,
  })
  const colors = [0x68F9FF, 0xEB77FF, 0x48DDFF, 0xA995FF].map(c => new THREE.Color(c))
  // Closer individuals cross the sightline at different heights, with a
  // second, more distant group visible through the bells.
  const cluster: [number, number, number, number][] = [
    [-3.3, 38.3, -2.1, 1.18],
    [2.64, 39.2, -1, 0.84],
    [-0.83, 41.53, -4.4, 0.61],
    [5.82, 42.14, -0.88, 0.98],
    [2.83, 44.15, -0.76, 1.27],
    [-2.57, 44.88, -0.9, 0.82],
    [-6.85, 46.2, 0.25, 1.03],
    [-2.12, 48.83, -2.9, 0.98],
    [4.01, 49.52, -0.26, 0.71],
    [1.3, 52.85, -1.32, 0.56],
  ]
  const n = low ? 20 : 36
  for (let i = cluster.length; i < n; i++) {
    cluster.push([
      cos(i * 2.41) * 11,
      44 + 7.72 * sin(i * 2.19),
      -9 + 4 * sin(i),
      0.64 + 0.29 * sin(2.4 * i),
    ])
  }
  const swarm = new THREE.InstancedMesh(skin.geometry(), material, n)
  swarm.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  swarm.frustumCulled = false
  const transform = new THREE.Object3D()
  swarm.setColorAt(0, colors[0]!)
  swarm.instanceColor!.setUsage(THREE.DynamicDrawUsage)
  root.add(swarm)
  return (depth: number, sub: THREE.Vector3, ping: number) => {
    pilot.copy(sub)
    pulse.value = ping
    const t = clock.value
    swarm.count = 0
    for (let i = 0; i < n; i++) {
      const [x, y, z, s] = cluster[i]!
      if (Math.abs(depth - y) > (narrow ? 10 : 5.5) * (1 - z / 12) + 4 * s + 1.4)
        continue
      transform.position.set(
        x * (narrow ? 0.7 : 1) + 0.71 * sin(t * 0.41 + i),
        -y + 0.79 * sin(t * 0.37 + i * 3.76) - 0.107 * cos(t * 2.35 + s * 22),
        z + 0.57 * cos(t * 0.5 + i),
      )
      transform.rotation.set(0.22 * cos(i), 0.18 * sin(i + t * 0.34), 0.35 * sin(t * 0.63 + i * 2.6))
      transform.scale.setScalar(s)
      transform.updateMatrix()
      swarm.setColorAt(swarm.count, colors[i % colors.length]!)
      swarm.setMatrixAt(swarm.count++, transform.matrix)
    }
    swarm.visible = swarm.count > 0
    swarm.instanceColor!.needsUpdate = swarm.instanceMatrix.needsUpdate = true
  }
}

export function createLife(narrow: boolean, low: boolean) {
  const root = new THREE.Group()
  const clock = { value: 0 }
  const fish = schools(root, clock, narrow, low)
  const jellies = medusae(root, clock, narrow, low)
  const angler = anglerfish(root, clock, narrow)
  const whale = new THREE.Mesh(humpback(), swimming(clock, 'whale'))
  const calf = whale.clone()
  const far = whale.clone()
  root.add(whale, calf, far)
  whale.scale.setScalar(narrow ? 0.82 : 1.09)
  calf.scale.setScalar(narrow ? 0.41 : 0.51)
  far.scale.setScalar(0.86)
  // Leave room for the broad flukes to swing past the sub on the near turn.
  const radius = narrow ? 7.24 : 10.2
  const center = narrow
    ? -10.9
    : -13.2
  const width = narrow ? 4.5 : 5
  // A tilted elliptical migration loop lets a second whale pass in the
  // background while the mother and calf bank through a turn.
  let course = -0.39
  function cruise(body: THREE.Mesh, angle: number, radius: number, y: number, z: number, width: number, roll: number, pitch: number) {
    const heading = Math.atan2(width * sin(angle), radius * cos(angle))
    body.position.set(radius * sin(angle), y, z + width * cos(angle))
    body.rotation.set(roll, heading, pitch, 'YZX')
  }
  const origin = new THREE.Vector3()
  let lastPing = Infinity
  function update(time: number, dt: number, depth: number, sub: THREE.Vector3, ping: number) {
    if (ping < lastPing)
      origin.copy(sub)
    lastPing = ping
    clock.value = time
    if (depth > 5 && depth < 48)
      course += dt * 0.12
    for (const swim of fish)
      swim(dt, depth, sub, ping, origin, course)
    cruise(whale, course, radius, -27.36 + 1.1 * sin(time * 0.21), center, width, 0.37 + 0.15 * sin(time * 0.49), 0.19 * cos(time * 0.21))
    cruise(calf, course - 0.31, radius * 0.94, -31.42 + 0.72 * sin(time * 0.47), -7.9, 3.8, -0.31, 0.28 * cos(time * 0.47))
    cruise(far, course + 1.82, radius * 0.82, -23.68 + 1.02 * cos(time * 0.27), -15.86, 2.62, 0.4, 0.21 * sin(time * 0.27))
    jellies(depth, origin, ping)
    angler()
  }
  return { root, update }
}
