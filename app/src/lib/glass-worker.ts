/** Compila shaders fora da página. O navegador guarda o resultado, e a página o recebe pronto. */
export interface ShaderJob {
  kind: 'webgl' | 'webgl2'
  /** O terceiro item prende atributos a posições antes de ligar o programa: faz parte da chave do cache. */
  pairs: [vertex: string, fragment: string, bind?: Record<string, number>][]
}

const contexts = new Map<ShaderJob['kind'], WebGLRenderingContext | null>()

function contextOf(kind: ShaderJob['kind']): WebGLRenderingContext | null {
  if (!contexts.has(kind)) {
    const options = { alpha: true, antialias: false, premultipliedAlpha: true, depth: false, stencil: false }
    contexts.set(kind, new OffscreenCanvas(1, 1).getContext(kind, options) as WebGLRenderingContext | null)
  }
  return contexts.get(kind) ?? null
}

const COMPLETION_STATUS_KHR = 0x91b1

async function run({ kind, pairs }: ShaderJob) {
  const gl = contextOf(kind)
  if (!gl) return
  const asks = gl.getExtension('KHR_parallel_shader_compile') !== null
  // Todos são pedidos antes de esperar por qualquer um: a placa os compila lado a lado.
  const programs = pairs.map(([vertex, fragment, bind = {}]) => {
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)
      if (!shader) return program
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    for (const [name, at] of Object.entries(bind)) gl.bindAttribLocation(program, at, name)
    gl.linkProgram(program)
    return program
  })
  for (const program of programs) {
    // Perguntar pelo resultado seguraria a placa, e com ela a página; a extensão só diz se já acabou.
    while (asks && !gl.isContextLost() && !gl.getProgramParameter(program, COMPLETION_STATUS_KHR)) await new Promise((resolve) => setTimeout(resolve, 16))
    gl.getProgramParameter(program, gl.LINK_STATUS)
  }
}

addEventListener('message', async ({ data }: MessageEvent<ShaderJob[]>) => {
  for (const [i, job] of data.entries()) {
    // Depois do primeiro, a página monta o vidro; os demais esperam a placa ficar livre.
    if (i === 1) await new Promise((resolve) => setTimeout(resolve, 1500))
    try {
      await run(job)
    } catch {
      // Sem WebGL aqui, o kit decide sozinho entre o vidro e a versão em CSS.
    }
    postMessage('pronto')
  }
  close()
})
