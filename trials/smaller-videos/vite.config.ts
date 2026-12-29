import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {defineConfig} from 'vitest/config'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  root: here('.'),
  publicDir: here('public'),
  resolve: {alias: {'@': here('../../src')}},
  worker: {format: 'es'},
  plugins: [{
    name: 'licence', // which has to come along
    generateBundle() {
      this.emitFile({type: 'asset', fileName: 'licenses/mediabunny.txt', source: readFileSync(here('node_modules/mediabunny/LICENSE'), 'utf8')})
    },
  }],
  build: {target: 'es2022', outDir: here('dist'), emptyOutDir: true, assetsInlineLimit: 0},
  test: {include: ['src/**/*.test.ts']},
})
