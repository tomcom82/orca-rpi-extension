// The docs site. `vitepress dev` serves it on :5174 (the galaxy's Vite dev server proxies /docs to
// it); `vitepress build` writes dist/, which the galaxy server serves at /docs. The build fails on a
// dead link, so it doubles as the link check.
import { defineConfig } from 'vitepress'
import { createRequire } from 'node:module'
import { withMermaid } from 'vitepress-plugin-mermaid'

const require = createRequire(import.meta.url)

export default withMermaid(
  defineConfig({
    title: 'RPI Galaxy docs',
    description: 'RPI Runner, its workflows, and the galaxy that shows every task.',
    base: '/docs/',
    // The website's icon, served from the root of the same origin.
    head: [['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }]],
    srcDir: 'src',
    outDir: 'dist',
    // Links end in .html and match the files on disk, which the server serves as they are.
    cleanUrls: false,
    // The galaxy has one dark look; so do its docs.
    appearance: 'force-dark',
    lastUpdated: false,
    vite: {
      resolve: {
        // npm hoists VitePress to galaxy/node_modules but keeps the Mermaid plugin (and its Mermaid 11,
        // beside the website's Mermaid 13) in docs/node_modules, where VitePress cannot see it.
        alias: { 'vitepress-plugin-mermaid/Mermaid.vue': require.resolve('vitepress-plugin-mermaid/Mermaid.vue') },
      },
      server: {
        // The workflow tables import plugin/src/workflows.ts, outside galaxy/.
        fs: { allow: ['../..'] },
      },
    },
    mermaid: { theme: 'dark', securityLevel: 'strict' },
    themeConfig: {
      search: { provider: 'local' },
      nav: [{ text: 'Open the galaxy', link: 'https://galaxy.artifact-foundry.nl/', target: '_self' }],
      sidebar: [
        {
          text: 'Getting started',
          items: [
            { text: 'Home', link: '/' },
            { text: 'Getting started', link: '/getting-started.html' },
          ],
        },
        {
          text: 'RPI Runner',
          items: [
            { text: 'How it works', link: '/runner/' },
            { text: 'The panel', link: '/runner/panel.html' },
            { text: 'Status bar and shortcut', link: '/runner/status-bar.html' },
            { text: 'Task directories', link: '/runner/task-directories.html' },
            { text: 'Auto-advance', link: '/runner/auto-advance.html' },
            { text: 'Galaxy sync', link: '/runner/galaxy-sync.html' },
          ],
        },
        {
          text: 'Workflows',
          items: [
            { text: 'The four workflows', link: '/workflows/' },
            { text: 'Adding a workflow', link: '/workflows/adding-a-workflow.html' },
          ],
        },
        {
          text: 'Galaxy',
          items: [
            { text: 'Finding your way', link: '/galaxy/' },
            { text: 'Planets', link: '/galaxy/planets.html' },
            { text: 'Reader and reviews', link: '/galaxy/reader-and-reviews.html' },
            { text: 'Starting phases', link: '/galaxy/starting-phases.html' },
          ],
        },
        {
          text: 'Run a galaxy',
          items: [
            { text: 'Local demo', link: '/hosting/local.html' },
            { text: 'Host on Scaleway', link: '/hosting/scaleway.html' },
            { text: 'Keys and sessions', link: '/hosting/keys.html' },
            { text: 'Storage', link: '/hosting/storage.html' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'Settings and capabilities', link: '/reference/settings.html' },
            { text: 'API', link: '/reference/api.html' },
            { text: 'File names', link: '/reference/file-names.html' },
          ],
        },
      ],
      outline: { level: [2, 3] },
    },
  }),
)
