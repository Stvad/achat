import {execSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {basename, join} from 'node:path'
import {defineConfig, type Plugin} from 'vite'
import {isPacked} from './worker/packed'
// @ts-expect-error A script without types.
import {pack, packedName} from './scripts/packed.mjs'
// @ts-expect-error A script without types.
import {checkSizes} from './scripts/sizes.mjs'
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

/** The licences of what others wrote, and of what that contains, have to come with it. */
const licenses: Plugin = {
  name: 'licenses',
  generateBundle() {
    const source = ['LICENSE', 'THIRD_PARTY_LICENSES'].map(name => readFileSync(`node_modules/parakeet.wgsl/${name}`, 'utf8')).join('\n\n')
    this.emitFile({type: 'asset', fileName: 'licenses/parakeet.wgsl.txt', source})
    this.emitFile({type: 'asset', fileName: 'licenses/mediabunny.txt', source: `Mediabunny, unchanged, from https://github.com/Vanilagy/mediabunny\n\n${readFileSync('node_modules/mediabunny/LICENSE', 'utf8')}`})
    this.emitFile({type: 'asset', fileName: 'licenses/acorn.txt', source: `Acorn, unchanged, from https://github.com/acornjs/acorn\n\n${readFileSync('node_modules/acorn/LICENSE', 'utf8')}`})
    this.emitFile({type: 'asset', fileName: 'licenses/highlight.js.txt', source: `highlight.js, unchanged, from https://github.com/highlightjs/highlight.js\n\n${readFileSync('node_modules/highlight.js/LICENSE', 'utf8')}`})
  },
}

/** Tells the Worker, and whoever deploys, what's live (scripts/upload.mjs). */
const versionFile: Plugin = {
  name: 'version',
  generateBundle() {
    this.emitFile({type: 'asset', fileName: 'version.txt', source: version()})
  },
}

/** Names in the page what a start needs beside what's in there already, so that the service worker can keep all of
 *  it before it relies on the page offline (public/sw.js), and how long versions with older engines may still open. */
const startParts: Plugin = {
  name: 'start-parts',
  enforce: 'post',
  generateBundle(_, bundle) {
    const parts = ['worker', 'sable_wasm_bg', 'searchWorker', 'sable_search_worker_bg'].map(name => {
      const [file, ...others] = Object.keys(bundle).filter(path => new RegExp(`^assets/${name}-[\\w-]{8}\\.\\w+$`).test(path))
      if (!file || others.length) throw new Error(`There must be one ${name} in the build, not ${others.length + (file ? 1 : 0)}`)
      return `/${file}`
    })
    const page = bundle['index.html']
    if (page?.type !== 'asset') throw new Error('The build has no page')
    const {hash, older = {}} = JSON.parse(readFileSync('engine/lock.json', 'utf8')) as {hash: string; older?: Record<string, string>}
    const metas = {'start-parts': parts.join(' '), engine: hash, 'older-engines': Object.entries(older).map(each => each.join('=')).join(' ')}
    page.source = String(page.source).replace('</head>', `${Object.entries(metas).map(([name, content]) => `  <meta name="${name}" content="${content}">\n  `).join('')}</head>`)
  },
}

/** Leaves the engine only compressed in the build, as it's uploaded (docs/decisions/0034-the-engine-compressed.md). */
const packEngine: Plugin = {
  name: 'pack-engine',
  enforce: 'post',
  generateBundle(_, bundle) {
    const engine = Object.values(bundle).find(({fileName}) => isPacked(`/${fileName}`))
    if (engine?.type !== 'asset') throw new Error('The build has no engine')
    delete bundle[engine.fileName]
    this.emitFile({type: 'asset', fileName: packedName(engine.fileName), source: pack(Buffer.from(engine.source))})
  },
}

/** After everything is there, also what's in public/. */
const sizes: Plugin = {
  name: 'sizes',
  enforce: 'post',
  writeBundle({dir}) {
    checkSizes(dir!, (text: string) => console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}${text}`))
  },
}

/** The page on which the owner merges, apart from the app and exactly as it was written (merge/serve.ts). */
const mergePage: Plugin = {
  name: 'merge-page',
  generateBundle() {
    for (const [from, to] of [['index.html', 'page.txt'], ['page.js', 'page.js'], ['page.css', 'page.css']])
      this.emitFile({type: 'asset', fileName: `merge/${to}`, source: readFileSync(`merge/page/${from}`, 'utf8')})
  },
}

export default defineConfig({
  plugins: [react(), speechModel, licenses, versionFile, mergePage, startParts, packEngine, sizes],
  resolve: {alias: {'@': fileURLToPath(new URL('./src', import.meta.url))}},
  define: {__ENGINE_BYTES__: statSync('src/engine/generated/sable_wasm_bg.wasm', {throwIfNoEntry: false})?.size ?? 0, __APP_VERSION__: JSON.stringify(version('--short')), __SPEECH_MODEL__: JSON.stringify(`${SPEECH_PATH}/manifest.json`)},
  // The desktop app assigns PORT. An exact port, because vite would otherwise move to the next
  // free one and leave a session reading another worktree's app.
  server: {port: Number(process.env.PORT) || 5273, strictPort: true},
  // Its workers find their files beside them, which bundling for development breaks.
  optimizeDeps: {exclude: ['parakeet.wgsl']},
  build: {target: 'es2023'},
})
