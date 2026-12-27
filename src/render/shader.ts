const types = ['float', 'vec2', 'vec3', 'vec4', 'mat2', 'mat3', 'mat4']
const functions = [
  ...types,
  ...'radians degrees sin cos tan asin acos atan pow exp log exp2 log2 sqrt inversesqrt'.split(' '),
  ...'abs sign floor ceil fract mod min max clamp mix step smoothstep length distance dot cross'.split(' '),
  ...'normalize faceforward reflect refract matrixCompMult texture2D'.split(' '),
]

// Only allow initialized locals, assignments and a final return. WebGL checks
// expression syntax and types, but never receives arbitrary control flow.
export function validateShader(source: string) {
  if (typeof source !== 'string' || source.length > 2048)
    throw new Error('GLSL 必须是最多 2048 个字符的字符串')
  if (/[^\w \t\r\n.,();+*/=\-]|\/[/\*]|\+\+|--/.test(source)) {
    throw new Error('GLSL 只允许直线运算，不支持注释、宏、数组或控制流')
  }
  const statements = source.trim().split(';')
  if (statements.pop() !== '') throw new Error('GLSL 语句必须以分号结束')
  const names = new Set(['color', 'uv', 'u_scene', 'u_resolution'])
  let count = 0
  let samples = 0
  for (const [index, statement] of statements.entries()) {
    const tokens = statement.match(/[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+*/-]=|\S/g)
    if (!tokens?.[0]) throw new Error('GLSL 不允许空语句')
    count += tokens.length + 1
    if (count > 256) throw new Error('GLSL 最多允许 256 个词法单元')
    let start = 1
    let local: string | undefined
    if (index === statements.length - 1) {
      if (tokens[0] !== 'return') throw new Error('GLSL 必须以 return vec4 表达式结束')
    } else if (types.includes(tokens[0])) {
      local = tokens[1]
      if (
        !/^[A-Za-z_]\w*$/.test(local) ||
        names.has(local) ||
        functions.includes(local) ||
        tokens[2] !== '='
      ) {
        throw new Error('GLSL 每条声明只能初始化一个新变量')
      }
      start = 3
    } else {
      if (!names.has(tokens[0])) throw new Error('GLSL 只支持变量声明、赋值和最后的 return')
      if (tokens[1] === '.' && /^[rgbaxyzwstpq]{1,4}$/.test(tokens[2])) start = 3
      if (!/^[+*/-]?=$/.test(tokens[start++])) throw new Error('GLSL 赋值语句无效')
    }
    if (start >= tokens.length) throw new Error('GLSL 缺少表达式')
    let depth = 0
    for (let i = start; i < tokens.length; i++) {
      const token = tokens[i]
      if (token === '(') {
        if (++depth > 16) throw new Error('GLSL 括号嵌套最多 16 层')
      } else if (token === ')') {
        if (--depth < 0) throw new Error('GLSL 括号不匹配')
      } else if (token.includes('=') || (token === ',' && !depth)) {
        throw new Error('GLSL 表达式不能包含赋值或多条语句')
      } else if (/^[A-Za-z_]/.test(token)) {
        if (tokens[i + 1] === '(') {
          if (!functions.includes(token)) throw new Error(`GLSL 不支持函数 ${token}`)
          if (token === 'texture2D' && ++samples > 8) throw new Error('GLSL 最多允许 8 次纹理采样')
        } else if (tokens[i - 1] === '.' ? !/^[rgbaxyzwstpq]{1,4}$/.test(token) : !names.has(token)) {
          throw new Error(`GLSL 不支持标识符 ${token}`)
        }
      }
    }
    if (depth) throw new Error('GLSL 括号不匹配')
    if (local) names.add(local)
  }
  if (!statements.length) throw new Error('GLSL 不能为空')
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建 WebGL 着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`GLSL 编译失败：${log || '请检查语法与类型'}`)
  }
  return shader
}

interface Renderer {
  gl: WebGLRenderingContext
  canvas: HTMLCanvasElement
  vertex: WebGLShader
  buffer: WebGLBuffer
  texture: WebGLTexture
  maxSize: number
}

function createRenderer(): Renderer {
  const canvas = document.createElement('canvas')
  const options: WebGLContextAttributes = { alpha: true, premultipliedAlpha: false, antialias: false, depth: false }
  const gl = canvas.getContext('webgl', options)
  if (!gl) throw new Error('当前环境不支持 WebGL，请检查硬件加速设置')
  const vertex = compile(
    gl,
    gl.VERTEX_SHADER,
    `
    attribute vec2 position;
    void main() { gl_Position = vec4(position, 0.0, 1.0); }
  `,
  )
  const buffer = gl.createBuffer()
  const texture = gl.createTexture()
  if (!buffer || !texture) throw new Error('无法创建 WebGL 缓冲区或纹理')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.disable(gl.DITHER)
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  return { gl, canvas, vertex, buffer, texture, maxSize }
}

export class CanvasShader {
  private renderer?: Renderer
  private program?: WebGLProgram
  private resolution: WebGLUniformLocation | null = null

  set(source: string): void {
    validateShader(source)
    const { gl, vertex } = (this.renderer ??= createRenderer())
    if (gl.isContextLost()) throw new Error('WebGL 上下文已丢失，请关闭滤镜后重试')
    const fragment = compile(
      gl,
      gl.FRAGMENT_SHADER,
      `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      uniform sampler2D u_scene;
      uniform vec2 u_resolution;
      vec4 filterPixel(vec4 color, vec2 uv) {
        #line 1
        ${source}
      }
      void main() {
        vec2 uv = gl_FragCoord.xy / u_resolution;
        vec4 original = texture2D(u_scene, uv);
        gl_FragColor = vec4(filterPixel(original, uv).rgb, original.a);
      }
    `,
    )
    const program = gl.createProgram()
    if (!program) {
      gl.deleteShader(fragment)
      throw new Error('无法创建 WebGL 程序')
    }
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.bindAttribLocation(program, 0, 'position')
    gl.linkProgram(program)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      throw new Error(`GLSL 链接失败：${log || '请简化着色器'}`)
    }
    gl.useProgram(program)
    if (this.program) gl.deleteProgram(this.program)
    this.program = program
    this.resolution = gl.getUniformLocation(program, 'u_resolution')
  }

  draw(image: ImageData, destination: CanvasRenderingContext2D): void {
    if (!this.renderer || !this.program) throw new Error('请先设置 GLSL 滤镜')
    const { gl, canvas, maxSize } = this.renderer
    const { width, height } = image
    if (gl.isContextLost()) throw new Error('WebGL 上下文已丢失，请关闭滤镜后重试')
    if (width > maxSize || height > maxSize) throw new Error(`WebGL 纹理边长不能超过 ${maxSize} 像素`)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
      throw new Error('WebGL 无法分配指定大小的画布，请降低分辨率')
    }
    gl.viewport(0, 0, width, height)
    gl.uniform2f(this.resolution, width, height)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const error = gl.getError()
    if (error !== gl.NO_ERROR) throw new Error(`WebGL 滤镜渲染失败（0x${error.toString(16)}）`)
    destination.save()
    try {
      destination.resetTransform()
      destination.globalAlpha = 1
      destination.globalCompositeOperation = 'copy'
      destination.filter = 'none'
      destination.shadowColor = 'transparent'
      destination.drawImage(canvas, 0, 0)
    } finally {
      destination.restore()
    }
  }

  dispose(): void {
    if (!this.renderer) return
    const { gl, vertex, buffer, texture } = this.renderer
    gl.useProgram(null)
    if (this.program) gl.deleteProgram(this.program)
    gl.deleteShader(vertex)
    gl.deleteBuffer(buffer)
    gl.deleteTexture(texture)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    this.renderer = undefined
    this.program = undefined
    this.resolution = null
  }
}
