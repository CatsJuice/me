/**
 * Fireballs, ray-marched in a shader: each is a ball whose surface is churned by 3D noise. Along
 * every pixel's line of sight the shader gathers how dense the cloud is and how hot: white-hot at
 * the heart, yellow, orange, deep red, cooling to black smoke that the fire glows through. Each
 * blast swells fast, then rises, spreads and thins away over a few seconds.
 */

export const MAX_BLASTS = 4
/** How long a fireball lasts, s. */
export const LIFE = 6.5

const FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uDpr;
// Each blast: centre (px), age (s), size (px, its full radius).
uniform vec4 uBlast[${MAX_BLASTS}];
uniform float uSeed[${MAX_BLASTS}];
uniform int uCount;
// Smoke reads as grey on a dark page, sooty on a light one.
uniform float uDark;
out vec4 o;

float hash(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), u.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), u.x), u.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), u.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), u.x), u.y),
    u.z);
}
float fbm(vec3 p) {
  float s = 0., a = .5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.02 + vec3(1.7, 9.2, 3.1); a *= .5; }
  return s / .9375;
}

// Fire's colour by temperature (0 → 1): dark red, orange, yellow, white.
vec3 blackbody(float t) {
  return vec3(
    smoothstep(.0, .35, t),
    smoothstep(.2, .7, t) * .85,
    smoothstep(.55, 1., t) * .8
  );
}

vec4 blast(vec2 p, vec4 b, float seed) {
  float age = b.z;
  // Swells fast, then keeps spreading slowly; rises as it goes, faster as it cools.
  float R = b.w * (1. - exp(-age * 6.)) * (1. + age * .12);
  vec2 c = b.xy + vec2(0., -(age * 26. + age * age * 7.));
  vec2 q = (p - c) / R;
  if (dot(q, q) > 2.6) return vec4(0.);
  // A little taller than wide as it rises.
  q.y *= 1. - min(age, 4.) * .04;

  float heat0 = exp(-age * .72);                  // how hot the whole thing still is
  float thin = smoothstep(1.8, LIFE_, age);        // it thins away at the end
  vec3 col = vec3(0.);
  float T = 1.;                                    // light still getting through
  const int STEPS = 26;
  float dz = 2.6 / float(STEPS);
  float z = -1.3 + dz * hash(vec3(p, seed));       // jittered start: no banding
  for (int i = 0; i < STEPS; i++) {
    vec3 pos = vec3(q, z);
    float r = length(pos);
    if (r < 1.55) {
      // Billows: churning outward while young, rolling upward later.
      vec3 np = pos * 2.1 + vec3(seed * 7.1, seed * 3.3 + age * .55, age * .35);
      np += pos * age * .25;
      float n = fbm(np);
      float d = (1. - r) * 1.3 + (n - .5) * 1.4 - thin * 1.2;
      if (d > 0.) {
        float dens = min(d * 4.5, 1.);
        // Hotter deeper in and where the noise is thick; it all cools with time.
        float heat = clamp((1.2 - r) * 1.15 + (n - .5) * .9, 0., 1.) * heat0;
        vec3 fire = blackbody(heat) * (heat * heat * 5. + heat * .6);
        // Smoke: sooty, lit a little from above, warmed from inside while there's fire.
        vec3 smoke = mix(mix(vec3(.1, .09, .08), vec3(.44, .41, .38), n), mix(vec3(.2, .19, .18), vec3(.56, .54, .52), n), uDark) * (.78 - pos.y * .32);
        smoke += vec3(.6, .25, .06) * heat0 * (1. - r) * .5;
        float a = 1. - exp(-dens * dz * 7.);
        col += T * a * (smoke + fire);
        T *= 1. - a;
        if (T < .02) break;
      }
    }
    z += dz;
  }
  return vec4(col, 1. - T);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  vec4 acc = vec4(0.);
  for (int i = 0; i < ${MAX_BLASTS}; i++) {
    if (i >= uCount) break;
    vec4 b = blast(p, uBlast[i], uSeed[i]);
    // Later blasts over earlier ones (premultiplied 'over').
    acc = b + acc * (1. - b.a);
  }
  o = acc;
}
`.replace('LIFE_', `${LIFE.toFixed(2)}`)

const VERT = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

export interface Blast { x: number, y: number, age: number, size: number, seed: number }

/** Sets up the shader on a WebGL2 canvas; returns a draw function, or null if it won't compile. */
export function fireballs(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, dpr: number, signal: AbortSignal): ((blasts: Blast[], dark: boolean) => void) | null {
  const program = link(gl, VERT, FRAG)
  if (!program)
    return null
  const vao = gl.createVertexArray()
  signal.addEventListener('abort', () => {
    gl.bindVertexArray(null)
    gl.useProgram(null)
    gl.deleteVertexArray(vao)
    gl.deleteProgram(program)
  }, { once: true })
  const u = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(program, n)
  const loc = {
    res: u('uRes'),
    dpr: u('uDpr'),
    blast: u('uBlast'),
    seed: u('uSeed'),
    count: u('uCount'),
    dark: u('uDark'),
  }
  const data = new Float32Array(MAX_BLASTS * 4)
  const seeds = new Float32Array(MAX_BLASTS)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  let drawn = false
  return (blasts, dark) => {
    if (!blasts.length && !drawn)
      return
    drawn = !!blasts.length
    const live = blasts.slice(-MAX_BLASTS)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (!live.length) {
      return
    }
    live.forEach((b, i) => {
      data.set([b.x, b.y, b.age, b.size], i * 4)
      seeds[i] = b.seed
    })
    gl.useProgram(program)
    gl.uniform2f(loc.res, canvas.width, canvas.height)
    gl.uniform1f(loc.dpr, dpr)
    gl.uniform4fv(loc.blast, data)
    gl.uniform1fv(loc.seed, seeds)
    gl.uniform1i(loc.count, live.length)
    gl.uniform1f(loc.dark, dark ? 1 : 0)
    gl.bindVertexArray(vao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const program = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('[boom] shader', gl.getShaderInfoLog(shader))
      gl.deleteShader(shader)
      gl.deleteProgram(program)
      return null
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('[boom] link', gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return null
  }
  return program
}
