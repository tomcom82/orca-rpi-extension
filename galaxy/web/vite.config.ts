// The galaxy website. `vite` serves it on :5173 and proxies /api (including the SSE stream) to the
// galaxy server on :8787, and /docs to the docs dev server on :5174; `vite build` writes dist/, which the server serves on its own origin.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** The API contract and the workflow definitions live in the plugin, beside RPI Runner. */
export const aliases = {
  '@protocol': here('../../plugin/src/galaxy-protocol.ts'),
  '@workflows': here('../../plugin/src/workflows.ts'),
}

/** Preact's automatic JSX runtime, for Vite and for the web tests under the root Vitest config. */
export const jsx = { runtime: 'automatic', importSource: 'preact' } as const

export default defineConfig({
  root: here('.'),
  resolve: { alias: aliases },
  oxc: { jsx },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8787', changeOrigin: true },
      // The docs' own dev server (`npm run docs`), so /docs works here as it does in the image.
      '/docs': { target: 'http://localhost:5174', changeOrigin: true, ws: true },
    },
    // The aliased files sit outside galaxy/, which Vite would otherwise refuse to serve.
    fs: { allow: [here('..'), here('../../plugin/src')] },
  },
  build: {
    outDir: here('dist'),
    emptyOutDir: true,
    // three.js alone is ~700 kB; one chunk is fine for a page served from localhost.
    chunkSizeWarningLimit: 1500,
  },
})
