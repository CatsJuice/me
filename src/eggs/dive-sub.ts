import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const halfPi = Math.PI / 2
const yellow = 0xFFBE08
const coral = 0xFF5427
const ivory = 0xFFF5CA
const brass = 0xFFAC48
const steel = 0x769BAC
const rubber = 0x183041

// One finish per part. The two moving assemblies share a shader so even the
// tiny rivets, skids and lenses cost just two draw calls together.
const paint = 0
const hull = 1
const glass = 2
const bulb = 3
const beacon = 4

function enamel() {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      dark: { value: 0 },
      peek: { value: 0 },
    },
    vertexShader: `
      attribute vec4 coat;
      varying vec4 finish;
      varying vec3 axis, eye, local;
      void main() {
        finish = coat;
        axis = normalMatrix * normal;
        local = position;
        vec4 view = modelViewMatrix * vec4(position, 1.);
        eye = -view.xyz;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      uniform float time, dark, peek;
      varying vec4 finish;
      varying vec3 axis, eye, local;

      void main() {
        vec3 n = normalize(axis);
        vec3 v = normalize(eye);
        vec3 r = reflect(-v, n);
        float rim = pow(1. - clamp(dot(n, v), 0., 1.), 3.);
        float key = dot(n, vec3(-.36,.81,.46)) * .5 + .5;
        vec3 albedo = finish.rgb;
        if (finish.a > .5 && finish.a < 1.5) {
          // Two-tone enamel and contact shadows at the porthole seats.
          albedo = mix(vec3(.9,.93,.89), albedo, smoothstep(-.39,-.38,local.y));
          albedo *= .68 + .32 * smoothstep(.0,.018,abs(local.y+.385));
          float gap = min(length(local.xy - vec2(.58,.04)) - .384,
                          length(local.xy - vec2(-.18,.04)) - .227);
          albedo *= mix(.42, 1., smoothstep(-.025,.09,gap));
          albedo *= .67 + .33 * smoothstep(.0,.075,abs(local.x+.76));
        }
        vec3 col = albedo * mix(vec3(.22,.1,.12), vec3(1.32,1.3,1.18), key * key);
        col += albedo * vec3(.0,.1,.23) * max(0.,-n.y);
        col *= mix(vec3(1.), vec3(.46,.44,.61), dark);
        if (finish.a > 1.5) {
          // A dark, convex optical port reflects the surface overhead and
          // catches turquoise instrument light along its lower edge.
          float depth = smoothstep(.03,1.,-r.y);
          col = vec3(.002,.016,.052) + vec3(.018,.5,.63) * depth;
          col += vec3(.01,.27,.37) * smoothstep(.15,.95,r.y - .2 * r.x * r.x);
          col += vec3(.0,.18,.3) * dark * (.15 + depth);
          // A sonar pulse wakes the stowaway behind the larger viewport.
          if (finish.a < 2.5 && local.x > .28 && peek > .0) {
            vec2 q = (local.xy-vec2(.615,-.022))*4.;
            q.y += 1.8*(1.-peek);
            q.x += .07*sin(time*3.);
            vec2 ear = vec2(abs(q.x)-.48,q.y-.49);
            float cat = min(length(q*vec2(.92,1.16))-.68,
                            max(abs(ear.x-.19*ear.y)+.58*ear.y-.18, .11-q.y));
            vec3 fur = vec3(.005,.009,.03)+vec3(.02,.06,.107)*smoothstep(.12,.58,q.y);
            vec2 eyes = vec2(abs(q.x)-.28,q.y-.078);
            fur += vec3(1.,.82,.24)*(1.-smoothstep(.081,.136,length(eyes*vec2(1.,.75))));
            col=mix(col,fur,1.-smoothstep(-.03,.03,cat));
          }
          col += vec3(.43,.82,1.) * smoothstep(.99,1.,dot(r,normalize(vec3(-.13,.96,.26))));
          if (finish.a > 2.5)
            col = albedo * (finish.a < 3.5 ? 1.6 : .9 + .9 * pow(max(0.,sin(time*3.)),6.));
        }
        float shine = max(0., dot(r, normalize(vec3(-.42,.85,.31))));
        col += vec3(.79,.97,1.) * (.32 * pow(shine, 8.) + 1.2 * pow(shine, 78.)) * (1. - dark*.65);
        col += vec3(.19,.69,.88) * rim * (.55 + .45 * n.y);
        gl_FragColor = vec4(col, 1.);
        #include <colorspace_fragment>
      }
    `,
  })
}

function ball(w: number, h: number, d: number, sides = 16) {
  return new THREE.SphereGeometry(1, sides, sides / 2).scale(w, h, d)
}

function barrel(r: number, length: number, base = r) {
  return new THREE.CylinderGeometry(r, base, length, 28).rotateZ(-halfPi)
}

export function createSub() {
  const root = new THREE.Group()
  const material = enamel()
  const parts: THREE.BufferGeometry[] = []
  function add(g: THREE.BufferGeometry, color: number, x: number, y = 0, z = 0, finish = paint) {
    g.translate(x, y, z)
    g.deleteAttribute('uv')
    const rgb = new THREE.Color(color)
    const coat = new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 4), 4)
    for (let i = 0; i < coat.count; i++)
      coat.setXYZW(i, rgb.r, rgb.g, rgb.b, finish)
    g.setAttribute('coat', coat)
    parts.push(g)
  }
  function assemble() {
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, material)
    root.add(mesh)
    parts.length = 0
    return mesh
  }

  // Rounded pressure vessel, broad at the bow and tapered to the screw.
  const profile = [
    [-1.24, 0],
    [-1.24, 0.16],
    [-1.16, 0.245],
    [-0.94, 0.38],
    [-0.72, 0.49],
    [-0.5, 0.57],
    [-0.28, 0.625],
    [0, 0.66],
    [0.3, 0.675],
    [0.55, 0.66],
    [0.76, 0.613],
    [0.94, 0.54],
    [1.08, 0.44],
    [1.19, 0.305],
    [1.25, 0.16],
    [1.27, 0],
  ] as const
  const curve = new THREE.SplineCurve(profile.map(([x, r]) => new THREE.Vector2(r, x)))
  add(new THREE.LatheGeometry(curve.getPoints(30), 40).rotateZ(-halfPi), yellow, 0, 0, 0, hull)
  add(barrel(0.5, 0.092, 0.457), ivory, -0.766)
  add(barrel(0.451, 0.046, 0.427), coral, -0.86)
  add(barrel(0.264, 0.16, 0.188), rubber, -1.225)
  add(barrel(0.235, 0.05, 0.218), steel, -1.268)
  add(barrel(0.095, 0.23), brass, -1.4)

  // Swept rudder and diving planes.
  for (const side of [-1, 1]) {
    add(ball(0.14, 0.293, 0.06).rotateZ(0.53 * side), coral, -1.088, 0.335 * side)
    add(ball(0.22, 0.047, 0.29).rotateY(-0.31 * side), yellow, -1.04, 0, 0.37 * side)
    for (let i = 0; i < 3; i++)
      add(ball(0.023, 0.105, 0.038, 10).rotateZ(-0.18), rubber, -0.63 + i * 0.069, 0.044, (0.53 + i * 0.022) * side)

    // Pressure windows, each set into a flared socket with a gasket, a lip
    // and captive fasteners. Tilt toward the bow to follow the hull.
    function port(x: number, z: number, radius: number, angle: number) {
      function part(g: THREE.BufferGeometry, color: number, depth: number, finish = paint) {
        g.translate(0, 0, depth).scale(radius, radius, radius).rotateY(angle)
        add(g, color, x, 0.04, side * z, finish)
      }
      const sides = radius > 0.3
        ? 32
        : 22
      part(new THREE.CylinderGeometry(0.98, 1.06, 0.5, sides).rotateX(halfPi), rubber, -0.25)
      part(new THREE.TorusGeometry(0.84, 0.147, 8, sides), ivory, 0)
      part(new THREE.TorusGeometry(0.726, 0.065, 6, sides), rubber, 0.047)
      part(ball(0.7, 0.7, 0.41, sides), 0, 0.035, glass)
      for (let i = 0; i < 8; i++) {
        const a = Math.PI * i / 4
        part(ball(0.058, 0.058, 0.042, 8).translate(0.853 * Math.cos(a), 0.853 * Math.sin(a), 0), steel, 0.14)
      }
    }
    const yaw = side > 0
      ? 0
      : Math.PI
    port(0.585, 0.684, 0.366, yaw + side * 0.19)
    port(-0.18, 0.68, 0.21, yaw - side * 0.14)

    // Twin landing skids, with angled struts and turned-up tips.
    const z = 0.31 * side
    for (const x of [-0.32, 0.61])
      add(new THREE.CylinderGeometry(0.045, 0.045, 0.29, 10).rotateZ(x * 0.49), steel, x, -0.625, z)
    add(barrel(0.048, 1.44), rubber, 0.15, -0.758, z)
    add(ball(0.111, 0.049, 0.049).rotateZ(0.4), rubber, 0.916, -0.731, z)
    add(ball(0.05, 0.049, 0.049, 10), rubber, -0.565, -0.758, z)
  }

  // Raised hatch, navigation beacon and bent periscope.
  add(ball(0.429, 0.138, 0.325), rubber, 0.014, 0.605)
  add(ball(0.385, 0.166, 0.29), yellow, 0.014, 0.65)
  add(new THREE.CylinderGeometry(0.101, 0.13, 0.105, 18), steel, 0.105, 0.812)
  add(new THREE.CylinderGeometry(0.073, 0.073, 0.186, 18), yellow, 0.105, 0.934)
  add(new THREE.TorusGeometry(0.12, 0.073, 10, 14, halfPi).rotateZ(halfPi), yellow, 0.225, 1.026)
  add(barrel(0.112, 0.155, 0.082), coral, 0.292, 1.146)
  add(barrel(0.117, 0.042), rubber, 0.381, 1.146)
  add(ball(0.029, 0.082, 0.082), steel, 0.406, 1.146, 0, glass)
  add(new THREE.CylinderGeometry(0.076, 0.089, 0.068, 14), rubber, -0.201, 0.798)
  add(ball(0.059, 0.081, 0.059), 0xFF3822, -0.201, 0.85, 0, beacon)

  // Brass-rimmed lamp and the two anchors used by the water simulation.
  add(barrel(0.206, 0.172, 0.247), rubber, 1.235, -0.13)
  add(barrel(0.185, 0.1, 0.212), brass, 1.362, -0.13)
  add(new THREE.TorusGeometry(0.161, 0.032, 10, 28).rotateY(halfPi), steel, 1.417, -0.13)
  add(ball(0.065, 0.146, 0.146, 24), 0xFFEFAD, 1.423, -0.13, 0, bulb)
  assemble()
  const lamp = new THREE.Object3D()
  const exhaust = new THREE.Object3D()
  lamp.position.set(1.49, -0.13, 0)
  exhaust.position.set(-1.65, 0, 0)
  root.add(lamp, exhaust)

  // Each blade has pitch as well as sweep. Integrate angular speed to keep
  // the screw continuous when the throttle or frame rate changes.
  for (let i = 0; i < 3; i++)
    add(ball(0.054, 0.202, 0.092).rotateY(0.66).rotateX(0.34).translate(0, 0.176, 0.064).rotateX(i * Math.PI * 2 / 3), coral, 0)
  add(ball(0.139, 0.107, 0.107), brass, -0.028)
  const screw = assemble()
  screw.position.x = -1.478
  let last = 0
  function update(time: number, speed: number, dark: number, ping: number) {
    screw.rotation.x += (time - last) * (3 + speed * 19)
    last = time
    material.uniforms.time!.value = time
    material.uniforms.dark!.value = dark
    material.uniforms.peek!.value = THREE.MathUtils.smoothstep(ping, 0.08, 0.48) * (1 - THREE.MathUtils.smoothstep(ping, 1.84, 2.22))
  }
  return { root, update, lamp, exhaust }
}
