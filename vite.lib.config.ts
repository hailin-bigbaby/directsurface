import { markComponentDefinitions } from './scripts/component-purity.mjs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    name: 'ds-ui-component-purity',
    enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('.ts') || !id.startsWith(resolve(__dirname, 'src').replaceAll('\\', '/') + '/')) return
      const code = markComponentDefinitions(source, id)
      if (code !== source) return code
    },
  }],
  build: {
    outDir: 'dist-lib',
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: resolve(__dirname, 'src/index.ts'), formats: ['es'], fileName: () => 'index.mjs' },
  },
})
