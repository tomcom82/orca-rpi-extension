import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { aliases, jsx } from './web/vite.config.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    // Mirrors "paths" in the tsconfigs: the API contract and workflows live in the plugin.
    alias: aliases,
  },
  oxc: { jsx },
  test: {
    // Only galaxy's own tests; the plugin's tests run under `orca plugin test`.
    root: here('.'),
    dir: here('.'),
    passWithNoTests: false,
    projects: [
      {
        extends: true,
        test: { name: 'server', include: ['server/test/**/*.test.ts'], environment: 'node' },
      },
      {
        extends: true,
        test: { name: 'web', include: ['web/test/**/*.test.{ts,tsx}'], environment: 'jsdom' },
      },
      {
        extends: true,
        test: { name: 'docs', include: ['docs/test/**/*.test.ts'], environment: 'node' },
      },
    ],
  },
})
