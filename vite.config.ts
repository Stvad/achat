/// <reference types="vitest/config" />
import {execSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import {createReadStream, existsSync, readFileSync} from 'node:fs'
import {basename, join} from 'node:path'
import {defineConfig, type Plugin} from 'vite'
import {configDefaults} from 'vitest/config'
// @ts-expect-error A script without types.
import {SPEECH_DIR, SPEECH_PATH} from './scripts/speech-fetch.mjs'

const version = (options = '') => {
  try {
    return execSync(`git rev-parse ${options} HEAD`, {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim()
  } catch {
    return 'dev'
  }
}

/** A deploy puts these files beside the app (scripts/upload.mjs). They're too large for every build. */
const speechModel: Plugin = {
  name: 'speech-model',
  configureServer: server => {
    server.middlewares.use(SPEECH_PATH, (request, response, next) => {
      const file = join(SPEECH_DIR, basename(request.url ?? ''))
      if (existsSync(file)) createReadStream(file).pipe(response)
      else next()
    })
  },
}

/** Its licence, and those of what it contains, have to come with it. */
const licenses: Plugin = {
  name: 'licenses',
  generateBundle() {
    const source = ['LICENSE', 'THIRD_PARTY_LICENSES'].map(name => readFileSync(`node_modules/parakeet.wgsl/${name}`, 'utf8')).join('\n\n')
    this.emitFile({type: 'asset', fileName: 'licenses/parakeet.wgsl.txt', source})
  },
}

/** Tells the Worker, and whoever deploys, what's live (scripts/upload.mjs). */
const versionFile: Plugin = {
  name: 'version',
  generateBundle() {
    this.emitFile({type: 'asset', fileName: 'version.txt', source: version()})
  },
}

export default defineConfig({
  plugins: [react(), speechModel, licenses, versionFile],
  resolve: {alias: {'@': fileURLToPath(new URL('./src', import.meta.url))}},
  define: {__APP_VERSION__: JSON.stringify(version('--short')), __SPEECH_MODEL__: JSON.stringify(`${SPEECH_PATH}/manifest.json`)},
  // The desktop app assigns PORT. An exact port, because vite would otherwise move to the next
  // free one and leave a session reading another worktree's app.
  server: {port: Number(process.env.PORT) || 5273, strictPort: true},
  // Its workers find their files beside them, which bundling for development breaks.
  optimizeDeps: {exclude: ['parakeet.wgsl']},
  build: {target: 'es2023'},
  test: {
    environment: 'happy-dom',
    testTimeout: 30_000, // only for what hangs: with other checks running, starting a process can take seconds
    include: ['{src,worker,scripts}/**/*.test.{ts,tsx,mjs}'],
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/.github/**'], // read by tests, not imported
    // Only what's written here: the facets are Knowledge Medium's, the generated part the engine's.
    coverage: {include: ['{src,worker}/**/*.{ts,tsx}'], exclude: ['src/facets/**', 'src/engine/generated/**', '**/*.test.{ts,tsx,mjs}', '**/*.testing.{ts,tsx}']},
  },
})
