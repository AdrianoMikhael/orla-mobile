import type { Plugin } from 'vite'

/** Constantes de shader que cada arquivo do kit guarda para si. */
const shaders: Record<string, string[]> = {
  'engine.ts': ['VERTEX', 'FRAGMENT', 'MIX'],
  'controls/glass/runtime.ts': ['VERTEX', 'FRAGMENT'],
  'glass-gather.ts': ['VERTEX', 'FRAGMENT'],
  'glass-sweep.ts': ['VERTEX', 'FRAGMENT'],
  'glass-wave-renderer.ts': ['VERT', 'MAIN_FRAG', 'BLUR_FRAG', 'COPY_FRAG', 'DOT_VERT', 'DOT_FRAG'],
}

/**
 * Exporta os shaders do kit de vidro só na montagem, para `glass-ready.ts` compilá-los sem travar a
 * página. Os arquivos em `src/components/liquid-glass` continuam idênticos aos originais.
 */
export function exposeGlassShaders(): Plugin {
  return {
    name: 'compasso:expose-glass-shaders',
    enforce: 'pre',
    transform(code, id) {
      const file = /liquid-glass\/([\w/-]+\.ts)$/.exec(id.replaceAll('\\', '/'))?.[1]
      const names = file && shaders[file]
      if (!names) return null
      const missing = names.filter((name) => !code.includes(`const ${name} = \``))
      if (missing.length) this.error(`O kit de vidro mudou: ${file} não tem ${missing.join(', ')}.`)
      return { code: `${code}\nexport const __shaders = { ${names.join(', ')} }\n`, map: null }
    },
  }
}
