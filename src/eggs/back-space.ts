import type { makeAtlas } from './back-atlas'
import type { Stage } from './stage'
import * as THREE from 'three'
import { behind, lattice, period } from './back-lattice'

const depth = `
  uniform float travel;
  uniform float repeatZ;
  uniform float time;
  vec3 positionAt(vec3 p) {
    p.z = mod(p.z + travel - ${behind}., repeatZ) - repeatZ + ${behind}.;
    return p;
  }
`

// Colour is authored directly in display space throughout these passes.
const air = `
  uniform float time;
  uniform float range;
  uniform float focus;
  varying vec3 vWorld;

  vec3 sky(vec3 ray) {
    vec3 a = normalize(vec3(0.04, 0.07, -1.0));
    float shaft = max(0., dot(a, ray));
    float other = abs(dot(ray, normalize(vec3(0.86, 0.25, -0.18))));
    return vec3(0.04, 0.055, 0.082)
         + vec3(.132, .17, .195) * pow(shaft, 5.)
         + vec3(.16, .195, .226) * pow(shaft, 48.)
         + vec3(.42, .32, .24) * pow(shaft, 650.)
         + vec3(.57, .37, .22) * pow(max(0., dot(ray, normalize(vec3(.63,.58,-.52)))), 15.)
         + vec3(0.38, 0.27, 0.18) * pow(other, 18.);
  }
  vec3 mist(vec3 rgb) {
    vec3 v = vWorld - cameraPosition;
    float t = length(vec3(v.xy, v.z * range / 72.)) / range;
    float fog = smoothstep(0., 1., t) * .78 + .22 * smoothstep(0., .32, t);
    fog = max(fog, smoothstep(4., 8., v.z));
    return mix(rgb, sky(normalize(v)), fog) * (1. - focus * .80);
  }
`

const rodsVertex = `${depth}
  attribute vec3 origin, extent;
  attribute vec2 style;
  varying vec3 vWorld, vNormal;
  varying vec3 vRidge;
  varying vec2 vStyle;
  void main() {
    vec3 p = positionAt(origin) + position * extent;
    vec3 mask = step(vec3(0.88), extent);
    vec3 across = vec3(1.) - mask - abs(normal);
    vec3 local = origin + position * extent;
    vRidge = vec3(dot(local, mask), dot(local, across), dot(position, across));
    vStyle = style;
    vNormal = normal;
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }
`

const rodsFragment = `${air}
  varying vec3 vNormal;
  varying vec3 vRidge;
  varying vec2 vStyle;
  float hash(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    return fract(p * (p + p));
  }
  void main() {
    vec3 view = normalize(cameraPosition - vWorld);
    float facing = abs(dot(view, vNormal));
    float side = dot(vNormal, vec3(-.43, -.83, .32)) * .5 + .5;
    float width = max(fwidth(vRidge.z), .0002);
    float edge = 1. - smoothstep(.001, .012 + width, .5 - abs(vRidge.z));
    float key = vRidge.y * 43. + vStyle.x * 77.;
    float thread = hash(floor(key));
    float fine = 1. - smoothstep(.20, 1.25, fwidth(key));
    float scoring = mix(.45, thread * (.75 + .25 * sin(key * 6.283)), fine);
    float brushed = .76 + .24 * fine * sin(vRidge.y * 170. + vStyle.x * 5.);
    float brass = smoothstep(.35, .97, hash(vStyle.x * 31.));
    float sweep = .5 + .5 * cos(vRidge.x * .74 - time * .24 + vStyle.x * 40.);
    float hot = pow(sweep, 6.);
    vec3 tint = mix(vec3(.59, .73, .89), vec3(1., .69, .40), brass);
    vec3 base = vec3(.018,.024,.037) + tint * (.04 + .19 * side * side) * (.28 + scoring * .84);
    base += tint * (.04 + .18 * hot) * (1. - facing) * brushed;
    float glow = (edge / (1. + width * 19.)) * (.075 + .28 * side + .37 * hot);
    glow += pow(thread, 9.) * fine * (.26 + 1.1 * hot);
    glow += vStyle.y * (.3 + .68 * hot);
    vec3 light = mix(vec3(0.75, .86, 1.), vec3(1., .74, .46), .28 + .72 * brass);
    gl_FragColor = vec4(mist(base * .78 + light * glow), 1.);
  }
`

const paneVertex = `${depth}
  attribute vec3 origin, across, above;
  attribute vec4 rect;
  uniform float selected, hover;
  uniform mat4 lift;
  varying vec3 vWorld;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec2 vActive;
  void main() {
    float id = float(gl_InstanceID);
    vActive = vec2(float(id == selected), float(id == hover));
    vUv = uv;
    vRect = rect;
    vec3 p = positionAt(origin) + across * position.x + above * position.y;
    vWorld = p;
    if (vActive.x > .5) p = (lift * vec4(position, 1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }
`

const paneFragment = `${air}
  uniform sampler2D atlas;
  uniform sampler2D detail;
  uniform float showDetail;
  varying vec2 vUv;
  varying vec4 vRect;
  varying vec2 vActive;
  void main() {
    vec2 uv = vUv;
    if (!gl_FrontFacing) uv.x = 1. - uv.x;
    vec3 pic = texture2D(atlas, vRect.xy + uv * vRect.zw).rgb;
    if (showDetail > .5 && vActive.x > .5) pic = texture2D(detail, uv).rgb;
    vec2 edge = min(uv, 1. - uv);
    float rim = min(edge.x, edge.y);
    float y = dot(pic, vec3(.26, .62, .12));
    float fade = smoothstep(0., .17, rim);
    float lum = smoothstep(.07, .89, y);
    vec3 tint = mix(vec3(.23, .37, .54), vec3(1., .79, .53), smoothstep(.14, .7, y));
    vec3 col = mix(tint * y, pic, .43) * (.45 + .25 * fade);
    col += vec3(.066, .053, .037) * lum;
    float light = pow(max(0., 1. - abs(uv.x + .3 * uv.y - .15)), 11.);
    col += vec3(1., .77, .45) * (.27 * light + .08 * pow(1.- fade, 6.));
    col *= (gl_FrontFacing ? 1. : .67) + .56 * vActive.y;
    col += vec3(1., .83, .64) * (1.-smoothstep(0., .007 + fwidth(rim), rim)) * (.42 + .48 * vActive.y);
    gl_FragColor = vec4(mix(mist(col), pic, vActive.x * focus), 1.);
  }
`

const fibreVertex = `${depth}
  attribute vec3 origin, span;
  attribute float seed;
  varying vec3 vWorld;
  varying vec2 vLine;
  void main() {
    vec3 offset = span * position.x;
    vWorld = positionAt(origin) + offset;
    vLine = vec2(dot(origin + offset, normalize(span)), seed);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`
const fibreFragment = `
  uniform float time, speed, focus;
  varying vec3 vWorld;
  varying vec2 vLine;
  void main() {
    float d = length(vWorld - cameraPosition);
    float phase = vLine.y;
    float wave = fract((vLine.x + time * 2.7) * .078125 + phase);
    float point = abs(wave - .5);
    float glint = 1. - smoothstep(0., .011 + .5 * fwidth(wave), point);
    float pulse = pow(max(1. - point * 2., 0.), 14.);
    float fade = (1. - smoothstep(4., 27., d)) * (1. - smoothstep(4., 8., vWorld.z));
    vec3 tint = mix(vec3(.47,.76,1.), vec3(1.,.67,.34), smoothstep(.14, .43, fract(phase * 7.)));
    float energy = .20 + .33 * sin(phase * 37.) * sin(phase * 37.);
    float light = energy * (.48 + .45 * speed + .81 * pulse + 2.3 * glint);
    gl_FragColor = vec4(tint + glint * .55, light * fade * (1. - focus));
  }
`

const particlesVertex = `${depth}
  uniform float displayHeight;
  varying float light;
  void main() {
    vec3 p = positionAt(position);
    p.x += .21 * sin(p.y * 5. + time * .11);
    p.y += .15 * cos(p.x * 11. + time * .18);
    vec4 view = viewMatrix * vec4(p, 1.);
    gl_Position = projectionMatrix * view;
    float d = -view.z;
    float size = fract(position.z * 427.);
    gl_PointSize = clamp(displayHeight * (.009 + .047 * pow(size, 9.)) / max(d, .15), 1., 16.);
    light = (.39 + .64 * size) * smoothstep(.14, 1., d) * (1. - smoothstep(6., 28., d)) * (.73 + .27 * sin(time + position.x * 35.));
  }
`

const particlesFragment = `
  varying float light;
  uniform float focus;
  void main() {
    float r = length(gl_PointCoord - vec2(.5));
    float alpha = light * (1. - focus) * (1. - smoothstep(.06, .5, r));
    gl_FragColor = vec4(1., .86, .66, alpha);
  }
`

const screenVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`

const blur = `
  varying vec2 vUv;
  uniform sampler2D source;
  uniform vec2 stepSize;
  uniform float threshold;
  void main() {
    vec3 sum = vec3(0.);
    for (int i=-1; i<=1; i++) {
      for(int j=-1; j<=1; j++) {
        vec3 c = texture2D(source, vUv + vec2(float(i),float(j)) * stepSize).rgb;
        sum += c * mix(1., smoothstep(.26, .84, dot(c, vec3(.29, .62, .09))), threshold);
      }
    }
    gl_FragColor = vec4(sum / 9., 1.);
  }
`

const develop = `
  varying vec2 vUv;
  uniform sampler2D source, halo, wide;
  uniform float focus, speed;
  void main() {
    vec2 p = vUv - .5;
    float r = dot(p,p);
    vec2 shift = p * r * (.004 + speed * .012) * (1. - focus);
    vec3 c = texture2D(source, vUv).rgb;
    c.r = texture2D(source, vUv + shift).r;
    c.b = texture2D(source, vUv - shift).b;
    vec3 haze = texture2D(halo, vUv).rgb * .36 + texture2D(wide, vUv).rgb * .81;
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    vec3 lit = (c + haze * vec3(1., .96, .92)) * (1.05 - r * 1.24);
    lit = (lit - .07) * 1.13 + .065;
    gl_FragColor = vec4(mix(lit, c, focus) + (grain - .5) * .026, 1.);
  }
`

export function space(stage: Stage, canvas: HTMLCanvasElement, atlas: ReturnType<typeof makeAtlas>) {
  const low = stage.maxDpr <= 1
  const context = canvas.getContext('webgl2', { powerPreference: 'high-performance', alpha: false })
  if (!context)
    return null
  const renderer = new THREE.WebGLRenderer({ canvas, context })
  const world = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(stage.width < stage.height
    ? 100
    : 82, stage.width / stage.height, 0.04, 80)
  const { glass, rods, dust, panes, fibres, blocked } = lattice(atlas.tiles, low)
  const texture = new THREE.CanvasTexture(atlas.canvas)
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
  const uniforms = {
    atlas: { value: texture },
    detail: { value: null as THREE.Texture | null },
    showDetail: { value: 0 },
    travel: { value: 0 },
    range: {
      value: low ? 23 : 34,
    },
    speed: { value: 0 },
    time: { value: 0 },
    repeatZ: { value: period },
    hover: { value: -1 },
    selected: { value: -1 },
    lift: {
      value: new THREE.Matrix4(),
    },
    focus: { value: 0 },
    displayHeight: { value: 1 },
  }
  const sky = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `varying vec3 vWorld;
    void main() {
      vWorld = position;
      gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
    }`,
    fragmentShader: `${air}
    void main() {
      gl_FragColor = vec4(sky(normalize(vWorld - cameraPosition)) * (1. - focus * .80), 1.);
    }`,
  })
  const horizon = new THREE.Mesh(new THREE.SphereGeometry(78, 32, 16), sky)
  horizon.renderOrder = -1
  world.add(horizon)
  const beams = new THREE.Mesh(rods, new THREE.ShaderMaterial({ uniforms, vertexShader: rodsVertex, fragmentShader: rodsFragment }))
  const windows = new THREE.Mesh(glass, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: paneVertex,
    fragmentShader: paneFragment,
    side: THREE.DoubleSide,
  }))
  const rays = new THREE.LineSegments(fibres, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: fibreVertex,
    fragmentShader: fibreFragment,
    depthWrite: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
  }))
  const snow = new THREE.Points(dust, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: particlesVertex,
    fragmentShader: particlesFragment,
    depthWrite: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
  }))
  beams.frustumCulled = windows.frustumCulled = snow.frustumCulled = rays.frustumCulled = false
  world.add(beams, windows, snow, rays)

  // Quarter and eighth resolution light spill, then one lens pass. No full
  // resolution HDR chain and no extra downloads for post-processing.
  const frame = new THREE.WebGLRenderTarget(1, 1, {
    samples: low ? 0 : 2,
  })
  const halo = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const wide = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const post = new THREE.Scene()
  const options = { depthTest: false, depthWrite: false, vertexShader: screenVertex }
  const scatter = new THREE.ShaderMaterial({
    ...options,
    fragmentShader: blur,
    uniforms: {
      source: { value: frame.texture },
      stepSize: {
        value: new THREE.Vector2(),
      },
      threshold: { value: 1 },
    },
  })
  const lens = new THREE.ShaderMaterial({
    ...options,
    fragmentShader: develop,
    uniforms: {
      source: { value: frame.texture },
      halo: { value: halo.texture },
      wide: { value: wide.texture },
      speed: uniforms.speed,
      focus: uniforms.focus,
    },
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), scatter)
  quad.frustumCulled = false
  post.add(quad)
  const dpr = Math.min(devicePixelRatio, stage.maxDpr, Math.sqrt((low ? 1.1e6 : 2.15e6) / (stage.width * stage.height)))
  renderer.setPixelRatio(dpr)
  renderer.setSize(stage.width, stage.height, false)
  const { width: w, height: h } = canvas
  frame.setSize(w, h)
  halo.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
  wide.setSize(Math.max(1, w >> 3), Math.max(1, h >> 3))
  uniforms.displayHeight.value = h

  // Start the driver's shader jobs while the canvas is still facing away.
  function prepare(): void {
    renderer.setRenderTarget(frame)
    renderer.compile(world, camera)
    renderer.compile(post, camera)
    renderer.setRenderTarget(null)
    quad.material = lens
    renderer.compile(post, camera)
  }

  function spread(input: THREE.WebGLRenderTarget, output: THREE.WebGLRenderTarget, small: boolean): void {
    scatter.uniforms.source!.value = input.texture
    scatter.uniforms.threshold!.value = Number(small)
    scatter.uniforms.stepSize!.value.set((small ? 1.4 : 3) / input.width, (small ? 1.4 : 3) / input.height)
    renderer.setRenderTarget(output)
    renderer.render(post, camera)
  }

  function render(): void {
    renderer.setRenderTarget(frame)
    renderer.render(world, camera)
    quad.material = scatter
    spread(frame, halo, true)
    spread(halo, wide, false)
    quad.material = lens
    renderer.setRenderTarget(null)
    renderer.render(post, camera)
  }

  function dispose(): void {
    for (const mesh of [beams, windows, snow, rays, horizon]) {
      mesh.material.dispose()
      mesh.geometry.dispose()
    }
    quad.geometry.dispose()
    lens.dispose()
    scatter.dispose()
    texture.dispose()
    uniforms.detail.value?.dispose()
    for (const target of [frame, halo, wide])
      target.dispose()
    renderer.dispose()
    if (!renderer.getContext().isContextLost())
      renderer.forceContextLoss()
  }
  return {
    camera,
    panes,
    prepare,
    uniforms,
    render,
    dispose,
    texture,
    blocked,
  }
}
