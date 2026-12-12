import * as THREE from 'three'
import tide from './dive-tide.frag'
import water from './dive-water.frag'

const screenVertex = `
  varying vec2 screen;
  void main() {
    screen = uv;
    gl_Position = vec4(position.xy, 1., 1.);
  }`

/** One tile of independent, filtered noise channels drives the waves, caustics and seabed. */
function noiseTile() {
  const data = new Uint8Array(256 * 256 * 4)
  for (let i = 0; i < data.length; i++)
    data[i] = Math.random() * 256
  const map = new THREE.DataTexture(data, 256, 256)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = map.needsUpdate = true
  return map
}

export function ocean(aspect: number) {
  const uniforms = {
    field: {
      value: noiseTile(),
    },
    aspect: { value: aspect },
    clockTime: { value: 0 },
    depth: { value: 0 },
    pan: { value: 0 },
    level: { value: 1 },
    seal: { value: 0 },
    immersion: { value: 0 },
  }
  const geometry = new THREE.PlaneGeometry(2, 2)
  const backdrop = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: screenVertex,
    fragmentShader: water,
    depthWrite: false,
    depthTest: false,
  }))
  backdrop.frustumCulled = false
  backdrop.renderOrder = -100

  // While filling, draw directly onto a clear canvas over the page. Once the
  // surface is above the lens the water becomes opaque and the ocean can join it.
  const edge = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: screenVertex,
    fragmentShader: tide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  }))
  edge.frustumCulled = false
  edge.renderOrder = 1000

  // Project the same moving interference pattern over every solid in the reef,
  // including the tilted wreck. Filtering keeps the distant ridges from glittering.
  function caustics(root: THREE.Object3D) {
    const seen = new Set<THREE.Material>()
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh))
        return
      const materials = Array.isArray(obj.material)
        ? obj.material
        : [obj.material]
      for (const m of materials) {
        if (seen.has(m) || !(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhongMaterial || m instanceof THREE.MeshLambertMaterial))
          continue
        seen.add(m)
        m.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, uniforms)
          shader.vertexShader = `varying vec3 seabed;\n${shader.vertexShader}`.replace('#include <project_vertex>', `
            #include <project_vertex>
            seabed = (vec4(mvPosition.xyz,0.) * viewMatrix).xyz + cameraPosition;
          `)
          shader.fragmentShader = `varying vec3 seabed;
            uniform float clockTime;
            uniform sampler2D field;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', `
              vec2 q = (seabed.xz + seabed.y * vec2(-.29,.61)) * .0049;
              vec2 warp = texture2D(field,q*.66+clockTime*.0007).rg - .5;
              vec2 c = texture2D(field,q*1.6 + warp*.003 - clockTime*.0005).gb;
              float ripple = 1. - smoothstep(.0,.125,abs(c.x-.48));
              ripple *= (.20 + .95*c.y) * smoothstep(-15.,-5.,seabed.z);
              vec2 stone=texture2D(field,(seabed.xy+.34*seabed.z)*.075).rb;
              outgoingLight *= .79+.25*stone.r+.09*stone.y;
              outgoingLight *= 1. + vec3(.88,1.23,1.15) * ripple * smoothstep(-20.,-3.,seabed.y);
              #include <opaque_fragment>
            `)
        }
      }
    })
  }

  function update(time: number, depth: number, pan: number, level: number, immersion: number) {
    uniforms.clockTime.value = time
    uniforms.depth.value = depth
    uniforms.pan.value = pan
    uniforms.level.value = level
    uniforms.seal.value = THREE.MathUtils.smoothstep(-level, -0.068, 0.073)
    uniforms.immersion.value = immersion
    edge.visible = immersion < 1
  }
  return {
    backdrop,
    edge,
    caustics,
    update,
    field: uniforms.field,
  }
}
