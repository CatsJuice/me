import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import glsl from 'vite-plugin-glsl'
import { renderPartials } from './build/partials.ts'

// Baseline: browsers with WebGL2 + modern CSS (nesting, container queries, :has).
const cssTargets = {
  chrome: 111 << 16,
  safari: (16 << 16) | (4 << 8),
  firefox: 121 << 16,
}

export default defineConfig(({ command }) => ({
  plugins: [
    glsl({
      minify: command === 'build',
      warnDuplicatedImports: false,
      removeDuplicatedImports: true,
    }),
    renderPartials(),
  ],
  css: {
    transformer: 'lightningcss',
    lightningcss: { targets: cssTargets },
  },
  build: {
    target: [
      'es2022',
      'chrome111',
      'safari16.4',
      'firefox121',
    ],
    cssMinify: 'lightningcss',
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        avatar: resolve(import.meta.dirname, 'avatar.html'),
      },
    },
  },
}))
