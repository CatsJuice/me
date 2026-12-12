export type UniformValue = number | boolean | ArrayLike<number>

interface UniformInfo {
  location: WebGLUniformLocation
  type: number
  size: number
}

/**
 * A linked shader program with typed-by-reflection uniform setters.
 *
 * Compilation is started in the constructor but never waited on synchronously:
 * `ready()` polls `KHR_parallel_shader_compile` so the driver can compile off
 * the main thread instead of stalling the first frame.
 */
export class Program {
  readonly handle: WebGLProgram
  private readonly shaders: WebGLShader[]
  private readonly uniforms = new Map<string, UniformInfo>()
  private readonly warned = new Set<string>()

  constructor(
    private readonly gl: WebGL2RenderingContext,
    vertex: string,
    fragment: string,
    readonly label = 'program',
  ) {
    this.shaders = [
      createShader(gl, gl.VERTEX_SHADER, vertex),
      createShader(gl, gl.FRAGMENT_SHADER, fragment),
    ]
    this.handle = gl.createProgram()
    for (const shader of this.shaders)
      gl.attachShader(this.handle, shader)
    gl.linkProgram(this.handle)
  }

  async ready(signal?: AbortSignal): Promise<this> {
    const { gl, handle } = this
    const parallel = gl.getExtension('KHR_parallel_shader_compile')
    if (parallel) {
      while (!gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR)) {
        await new Promise(requestAnimationFrame)
        // The owner may have released the program while the driver was compiling it.
        signal?.throwIfAborted()
        if (gl.isContextLost())
          throw new Error(`[gl] ${this.label}: context lost during compilation`)
      }
    }

    if (!gl.getProgramParameter(handle, gl.LINK_STATUS))
      throw new Error(this.describeFailure())

    for (const shader of this.shaders) {
      gl.detachShader(handle, shader)
      gl.deleteShader(shader)
    }
    this.shaders.length = 0
    this.reflect()
    return this
  }

  use(): void {
    this.gl.useProgram(this.handle)
  }

  /** Sets a uniform on the currently bound program. Unknown names are ignored (they may be optimized out). */
  set(name: string, value: UniformValue): void {
    const info = this.uniforms.get(name)
    if (!info) {
      if (import.meta.env.DEV && !this.warned.has(name)) {
        this.warned.add(name)
        console.warn(`[gl] ${this.label}: uniform "${name}" is not active`)
      }
      return
    }

    const { gl } = this
    const { location, type } = info
    const scalar = typeof value === 'number' || typeof value === 'boolean'
    switch (type) {
      case gl.FLOAT:
        scalar
          ? gl.uniform1f(location, Number(value))
          : gl.uniform1fv(location, value as Float32List)
        break
      case gl.FLOAT_VEC2:
        gl.uniform2fv(location, value as Float32List)
        break
      case gl.FLOAT_VEC3:
        gl.uniform3fv(location, value as Float32List)
        break
      case gl.FLOAT_VEC4:
        gl.uniform4fv(location, value as Float32List)
        break
      case gl.INT:
      case gl.BOOL:
      case gl.SAMPLER_2D:
        scalar
          ? gl.uniform1i(location, Number(value))
          : gl.uniform1iv(location, value as Int32List)
        break
      default:
        throw new Error(`[gl] ${this.label}: unsupported uniform type 0x${type.toString(16)} for "${name}"`)
    }
  }

  dispose(): void {
    for (const shader of this.shaders)
      this.gl.deleteShader(shader)
    this.shaders.length = 0
    this.gl.deleteProgram(this.handle)
  }

  private reflect(): void {
    const { gl, handle } = this
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < count; i++) {
      const active = gl.getActiveUniform(handle, i)
      if (!active)
        continue
      const location = gl.getUniformLocation(handle, active.name)
      if (location)
        this.uniforms.set(active.name.replace(/\[0\]$/, ''), { location, type: active.type, size: active.size })
    }
  }

  private describeFailure(): string {
    const { gl } = this
    const parts = [`[gl] ${this.label}: link failed`, gl.getProgramInfoLog(this.handle) ?? '']
    for (const shader of this.shaders) {
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        parts.push(gl.getShaderInfoLog(shader) ?? '', numbered(gl.getShaderSource(shader) ?? ''))
    }
    return parts.filter(Boolean).join('\n')
  }
}

function createShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader)
    throw new Error('[gl] createShader failed (context lost?)')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return shader
}

function numbered(source: string): string {
  return source.split('\n').map((line, i) => `${String(i + 1).padStart(4)} | ${line}`).join('\n')
}
