import * as T from 'three'

const palettes = [
  {
    // 赤金
    night: '#170409',
    mist: '#a41224',
    core: '#ff4825',
    rim: '#ff6656',
    accent: '#ffbd5e',
  },
  {
    // 冰蓝
    night: '#070d1e',
    mist: '#1d5b76',
    core: '#38a6c5',
    rim: '#8be7ff',
    accent: '#ffb865',
  },
  {
    // 极光
    night: '#021512',
    mist: '#057360',
    core: '#29d987',
    rim: '#71ffd2',
    accent: '#eaff81',
  },
]

export function lighting() {
  const palette = palettes[Math.floor(Math.random() * palettes.length)]!
  return {
    night: {
      value: new T.Color(palette.night),
    },
    mist: {
      value: new T.Color(palette.mist),
    },
    core: {
      value: new T.Color(palette.core),
    },
    rim: {
      value: new T.Color(palette.rim),
    },
    accent: {
      value: new T.Color(palette.accent),
    },
  }
}

type Lighting = ReturnType<typeof lighting>

// A distant, backlit mist. Keep the light behind the impact as the eye orbits.
export function atmosphere(light: Lighting) {
  const sky = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms: light,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec2 p;
      void main(){
        p = position.xy * vec2(projectionMatrix[1][1]/projectionMatrix[0][0],1.);
        gl_Position = vec4(position.xy,1.,1.);
      }`,
    fragmentShader: `
      uniform vec3 night, mist, core, accent;
      varying vec2 p;
      void main(){
        float d = length(p);
        float a = atan(p.y,p.x);
        float rays = .84+.08*sin(a*21.)+.04*sin(a*63.+d)+.04*cos(117.*a);
        vec3 c = night + mist*exp(-1.6*d)*rays;
        c += core*exp(-5.*d)*rays;
        c += mix(accent,vec3(1.),.22)*exp(-14.*d);
        c += accent*.58*exp(-abs(p.y+.06*p.x)*110.-abs(p.x)*3.);
        gl_FragColor = vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -10
  return sky
}

// Read the opaque pass through each lens. Disperse wavelengths separately;
// narrow studio lights trace the bevels even against a dark part of the page.
export function crystal(frame: T.WebGLRenderTarget, canvas: HTMLCanvasElement, light: Lighting) {
  return new T.ShaderMaterial({
    uniforms: {
      ...light,
      image: { value: frame.texture },
      resolution: {
        value: new T.Vector2(canvas.width, canvas.height),
      },
    },
    vertexShader: `
      varying vec3 N,V;
      varying float radius;
      void main(){
        vec4 v = modelViewMatrix * instanceMatrix * vec4(position,1.);
        V = -v.xyz;
        mat3 m = mat3(instanceMatrix);
        N = normalMatrix * m * (normal / vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));
        radius = min(.22,length(m[0])*projectionMatrix[1][1]/max(1.,-v.z));
        gl_Position = projectionMatrix*v;
      }`,
    fragmentShader: `
      uniform vec3 mist, rim, accent;
      uniform sampler2D image;
      uniform vec2 resolution;
      varying vec3 N,V;
      varying float radius;
      void main(){
        vec3 n = normalize(N), v = normalize(V);
        vec3 r = reflect(-v,n);
        float edge = pow(1.-abs(dot(n,v)),2.);
        vec2 uv = gl_FragCoord.xy/resolution;
        vec2 offset = (refract(-v,n,.69)+v).xy * radius * vec2(resolution.y/resolution.x,1.);
        vec3 c = vec3(texture2D(image,uv+offset*1.16).r,texture2D(image,uv+offset).g,texture2D(image,uv+offset*.84).b);
        c = c*mix(vec3(1.),rim,.36) + mist*.45*(.7+r.y*.6);
        c += rim*(edge*.85 + .8*pow(abs(r.y),14.) + .34*pow(abs(r.x),32.));
        c += accent*pow(max(0.,dot(r,normalize(vec3(-.8,.4,.2)))),12.)*2.;
        c += vec3(2.)*pow(max(0.,dot(r,normalize(vec3(.4,.75,.5)))),42.);
        gl_FragColor = vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  })
}

export function splinter() {
  const shape = new T.Shape()
  shape.moveTo(-0.34, -0.92)
  shape.lineTo(0.39, -0.23)
  shape.lineTo(0.24, 0.57)
  shape.lineTo(-0.12, 1)
  shape.closePath()
  return new T.ExtrudeGeometry(shape, {
    depth: 0.061,
    bevelSize: 0.025,
    bevelThickness: 0.023,
    bevelSegments: 2,
  }).center()
}

// Small diffraction stars anchored to actual shard tips. Their brightness
// depends on the viewing angle, so they hold perfectly still at rest.
export function highlights(count: number, height: number, light: Lighting) {
  const geometry = new T.BufferGeometry()
  const tips = new T.BufferAttribute(new Float32Array(count * 3), 3)
  geometry.setAttribute('position', tips)
  const stars = new T.Points(geometry, new T.ShaderMaterial({
    uniforms: {
      rim: light.rim,
      height: { value: height },
      intensity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      uniform float height, intensity;
      varying float glow;
      void main(){
        vec4 eye = modelViewMatrix * vec4(position,1.);
        vec3 v = normalize(-eye.xyz);
        float phase = float(gl_VertexID)*2.4 + dot(v,vec3(4.,6.,2.));
        glow = intensity * pow(.5+.5*cos(phase),4.);
        gl_PointSize = clamp(height*height*.09/max(1.,-eye.z)*glow,1.,150.);
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: `
      uniform vec3 rim;
      varying float glow;
      void main(){
        vec2 p = gl_PointCoord*2.-1.;
        float d = length(p);
        float ray = exp(-55.*abs(p.y)-3.*abs(p.x)) + exp(-63.*abs(p.x)-6.*abs(p.y));
        float light = (.5*exp(-5.*d)+ray)*(1.-smoothstep(.6,1.,d));
        gl_FragColor = vec4(mix(rim,vec3(1.),.55),light*glow);
      }`,
  }))
  stars.frustumCulled = false
  return { stars, tips }
}
