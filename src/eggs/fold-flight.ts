import type { Stage } from './stage'
import * as THREE from 'three'

// Integrate the view along the projected flight vector. Unlike a fixed
// centre zoom this also works when looking sideways or flying backwards.
export function flight(stage: Stage, renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const meter = document.createElement('div')
  meter.className = 'fold-speed'
  meter.hidden = true
  meter.setAttribute('aria-hidden', 'true')
  document.body.append(meter)
  const target = new THREE.WebGLRenderTarget(renderer.domElement.width, renderer.domElement.height)
  const direction = new THREE.Vector3()
  const material = new THREE.ShaderMaterial({
    uniforms: {
      frame: { value: target.texture },
      velocity: { value: direction },
      strength: { value: 0 },
    },
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = vec4(position.xy,0.,1.);
      }`,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D frame;
      uniform vec3 velocity;
      uniform float strength;
      void main() {
        vec2 flow = (velocity.xy + (coord-.5)*velocity.z) * strength;
        // Stagger taps across neighbouring pixels to soften repeated edges.
        float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        vec3 color = vec3(0.);
        for (int i=0; i<12; i++) {
          float t = (float(i)+jitter)/12.;
          color += texture2D(frame, coord + flow*t).rgb * (1.5-float(i)/11.);
        }
        color /= 12.;
        color += vec3(.09,.14,.18) * strength * length(flow);
        gl_FragColor = vec4(color,1.);
      }`,
    depthTest: false,
    depthWrite: false,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  stage.untilRestored(() => {
    meter.remove()
    quad.geometry.dispose()
    material.dispose()
    target.dispose()
  })
  return (extra: number, rush: number) => {
    meter.hidden = extra < 0.1
    if (!meter.hidden) {
      const label = `${(1 + extra / 1.22).toFixed(1)}×`
      if (meter.textContent !== label)
        meter.textContent = label
    }
    if (rush < 0.01) {
      renderer.render(scene, camera)
      return
    }
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    direction.set(0, 0, -1).transformDirection(camera.matrixWorldInverse)
    direction.x *= camera.projectionMatrix.elements[0]! / 2
    direction.y *= camera.projectionMatrix.elements[5]! / 2
    material.uniforms.strength!.value = rush * rush * 0.52
    renderer.render(quad, camera)
  }
}
