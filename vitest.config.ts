import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'scripts/component-purity.test.mjs', 'examples/basic-app/**/*.test.ts'] },
})
