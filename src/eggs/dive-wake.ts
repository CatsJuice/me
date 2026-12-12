import * as THREE from 'three'

/** A single batch for near-lens bokeh, marine snow and the trail of air behind the screw. */
export function createWake(low: boolean, reduced: boolean) {
  const root = new THREE.Group()
  const air = reduced ? 30 : 132
  const count = air + (low || reduced
    ? 3500
    : 8500)
  const points = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const geometry = new THREE.BufferGeometry()
  const position = new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', position)
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))
  for (let i = 0; i < count; i++) {
    sizes[i] = Math.random()
    points[i * 3] = THREE.MathUtils.randFloat(-21, 21)
    points[i * 3 + 1] = i < air
      ? 99
      : THREE.MathUtils.randFloat(-85, 12)
    points[i * 3 + 2] = THREE.MathUtils.randFloat(-10, 9.9)
  }
  const uniforms = {
    clockTime: { value: 0 },
    dark: { value: 0 },
    side: { value: 1 },
    px: { value: 0 },
    lamp: {
      value: new THREE.Vector3(),
    },
    aim: {
      value: new THREE.Vector2(),
    },
  }
  const snow = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float clockTime, px, dark;
      uniform vec3 lamp;
      uniform vec2 aim;
      attribute float size;
      varying float weight, blur, bubble;
      void main() {
        vec3 p = position;
        bubble = float(gl_VertexID < ${air});
        float r = .012 + size * size * .031;
        if (bubble < .5) {
          p.x += sin(clockTime*.44+p.y*4.35)*.26;
          p.y += sin(clockTime*.75+p.z*7.)*.13;
          p.y = mod(p.y+85. - clockTime*(.1 + size*.21),97.)-85.;
        } else {
          r = .044 + size*size*.118;
        }
        vec2 dir = p.xy - lamp.xy;
        float dist = max(0.,dot(dir,aim));
        float beam = length(vec2(dot(dir,vec2(aim.y,-aim.x)),p.z+dist*.28));
        float lit = (1.-smoothstep(0.,.15+.27*dist,beam)) * (1.-smoothstep(2.,9.,dist));
        blur = smoothstep(4.6,9.9,p.z) * (1.-bubble);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
        gl_PointSize = clamp((r+blur*.20) * px / gl_Position.w,1.,180.);
        weight = mix(.49,.31,dark)*(.64+.65*size)+lit*.93;
        weight *= smoothstep(-11.,-.5,p.z);
        if(bubble>.5) weight = .74-.31*dark;
      }`,
    fragmentShader: `
      varying float weight, blur, bubble;
      void main(){
        vec2 p = gl_PointCoord*2.-1.;
        float r = length(p);
        if(r > 1.) discard;
        float a = mix(1.-smoothstep(.0,.95,r), .054*(1.-smoothstep(.3,1.,r)), blur);
        if(bubble>.5) {
          a = .064 + .45*exp(-abs(r-.72)*9.);
          a += .75*exp(-length(p+vec2(.36,.4))*5.);
        }
        gl_FragColor=vec4(.70,.94,1.,a*weight);
      }`,
  }))
  snow.frustumCulled = false
  snow.renderOrder = 3
  root.add(snow)

  const beam = new THREE.Mesh(new THREE.PlaneGeometry(10, 6).translate(5, 0, 0), new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 q;
      void main(){
        q=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 q;
      uniform float dark,clockTime,side;
      void main(){
        float t=q.x;
        float a=q.y/(.13+.28*t);
        float k=abs(a);
        float streak=sin(a*13.+clockTime*.35)+.4*sin(a*40.-clockTime*.52);
        float haze=exp(-k*k*1.85)*.41+.13*(1.-smoothstep(.49,.92,k));
        haze*=side*exp(-t*.225)*(1.-smoothstep(5.,10.,t));
        gl_FragColor=vec4(.78,.91,1.,haze*(.17+dark*.8)*(1.+.036*streak));
      }`,
  }))
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 q;
      void main(){
        q=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 q;
      uniform float dark;
      void main(){
        float r = length(q);
        gl_FragColor=vec4(.88,.95,1.,(1.-smoothstep(.48,.88,r))*(.36+.64*dark)*(exp(-r*4.5)+.55*exp(-r*r*50.)));
      }`,
  }))
  const light = new THREE.SpotLight(0xC1F5FF, 0, 12, 0.39, 0.76, 1.45)
  root.add(beam, halo, light, light.target)

  const ring = new THREE.RingGeometry(0.992, 1, 180)
  const pulses = [0, 1].map(() => {
    const pulse = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0x6AFCFE,
    }))
    pulse.visible = false
    root.add(pulse)
    return pulse
  })
  const tail = new THREE.Vector3()
  const velocities = new Float32Array(air)
  let last = 0
  let pending = 0
  function update(time: number, dt: number, speed: number, dark: number, pixels: number, angle: number, sub: { root: THREE.Group, lamp: THREE.Object3D, exhaust: THREE.Object3D }, ping: number, origin: THREE.Vector3) {
    pulses.forEach((pulse, i) => {
      const age = ping - i * 0.18
      pulse.visible = age > 0 && age < 1.5
      if (!pulse.visible)
        return
      pulse.material.opacity = (1 - age / 1.5) ** 2 * (reduced ? 0.28 : 0.6)
      pulse.position.copy(origin)
      pulse.scale.setScalar(1 + 7 * age)
    })
    uniforms.clockTime.value = time
    uniforms.dark.value = dark
    uniforms.px.value = pixels
    const aim = uniforms.aim.value.set(Math.cos(angle), Math.sin(angle))
    const lamp = sub.lamp.getWorldPosition(uniforms.lamp.value)
    uniforms.side.value = THREE.MathUtils.smoothstep(Math.abs(lamp.x - sub.root.position.x), 0, 0.84)
    halo.position.copy(lamp)
    halo.position.z += 0.19
    beam.position.copy(lamp)
    beam.rotation.set(0, 0.10, angle, 'ZYX')
    light.position.copy(lamp)
    light.target.position.set(lamp.x + aim.x, lamp.y + aim.y, lamp.z - 0.44)
    light.intensity = (1.5 + dark * 26) * uniforms.side.value
    sub.exhaust.getWorldPosition(tail)
    pending += dt * (7 + speed * 26)
    while (pending >= 1) {
      pending--
      const j = last * 3
      points[j] = tail.x
      points[j + 1] = tail.y + THREE.MathUtils.randFloatSpread(0.22)
      points[j + 2] = tail.z + THREE.MathUtils.randFloatSpread(0.25)
      velocities[last] = (tail.x - sub.root.position.x) * (0.36 + Math.random() * 0.6 + speed * 1.32)
      last = (last + 1) % air
    }
    for (let i = 0; i < air; i++) {
      const j = i * 3
      points[j] = points[j]! + dt * (velocities[i]! + 0.19 * Math.sin(i + time * 4))
      points[j + 1] = points[j + 1]! + dt * (0.51 + sizes[i]! * 1.76)
      velocities[i] = velocities[i]! * Math.exp(-dt * 1.65)
    }
    position.addUpdateRange(0, air * 3)
    position.needsUpdate = true
  }
  return { root, update }
}
