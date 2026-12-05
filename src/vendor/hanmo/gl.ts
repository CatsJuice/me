// Small WebGL2 helpers shared by the renderers.
//
// Texture convention: a texel's row index is its y in "sheet" / "view" space, which runs
// downwards. Off-screen passes therefore never flip; only passes that draw into a canvas turn
// gl_FragCoord.y around (see `VIEW_Y` in the shaders).

export type GL = WebGL2RenderingContext;

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUV;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUV = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export function createContext(canvas: HTMLCanvasElement | OffscreenCanvas, opts: WebGLContextAttributes = {}): GL {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    ...opts,
  }) as GL | null;
  if (!gl) throw new Error('WebGL2 is not available');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float is not available');
  return gl;
}

function shader(gl: GL, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return s;
}

interface Linked {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

// Programs are kept for as long as their context: a sheet or a bowl made again (every time the
// desk opens) finds its shaders already built. Whoever uses a program sets every uniform it reads.
const linked = new WeakMap<GL, Map<string, Linked>>();

function link(gl: GL, vs: string, fs: string): Linked {
  let known = linked.get(gl);
  if (!known) linked.set(gl, (known = new Map()));
  const key = `${vs}\u0000${fs}`;
  const had = known.get(key);
  if (had) return had;
  const p = gl.createProgram()!;
  const parts: [WebGLShader, string][] = [
    [shader(gl, gl.VERTEX_SHADER, vs), vs],
    [shader(gl, gl.FRAGMENT_SHADER, fs), fs],
  ];
  for (const [s] of parts) gl.attachShader(p, s);
  gl.linkProgram(p);
  // One question for the whole program: every answer makes the page wait for the GPU process
  // (most of all in Safari), so the shaders are asked only when the link has failed.
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    for (const [s, src] of parts) {
      if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) continue;
      const numbered = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
      throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}\n${numbered}`);
    }
    throw new Error(`Program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  for (const [s] of parts) gl.deleteShader(s);
  const made = { program: p, uniforms: new Map<string, WebGLUniformLocation | null>() };
  known.set(key, made);
  return made;
}

export class Program {
  readonly program: WebGLProgram;
  private uniforms: Map<string, WebGLUniformLocation | null>;

  constructor(readonly gl: GL, vs: string, fs: string) {
    const made = link(gl, vs, fs);
    this.program = made.program;
    this.uniforms = made.uniforms;
  }

  use() {
    this.gl.useProgram(this.program);
    return this;
  }

  loc(name: string) {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    return this.uniforms.get(name)!;
  }

  f1(name: string, v: number) {
    this.gl.uniform1f(this.loc(name), v);
    return this;
  }
  f2(name: string, x: number, y: number) {
    this.gl.uniform2f(this.loc(name), x, y);
    return this;
  }
  f3(name: string, x: number, y: number, z: number) {
    this.gl.uniform3f(this.loc(name), x, y, z);
    return this;
  }
  f4(name: string, v: ArrayLike<number>) {
    this.gl.uniform4f(this.loc(name), v[0]!, v[1]!, v[2]!, v[3]!);
    return this;
  }
  /** Binds `tex` to texture unit `unit` and points the sampler uniform at it. */
  tex(name: string, unit: number, tex: WebGLTexture) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.loc(name), unit);
    return this;
  }
}

export function drawFullscreen(gl: GL) {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
