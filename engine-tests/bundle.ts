// achat's page and the worker with its engine, each as one script that runs in a world of its own (world.ts).
import {statSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath, pathToFileURL} from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GENERATED = `${ROOT}src/engine/generated/`
/** Where the scripts take themselves to be from. */
export const ORIGIN = 'http://achat.test'

const bundle = async (input: string): Promise<string> => {
  const {rolldown} = await import(pathToFileURL(createRequire(createRequire(import.meta.url).resolve('vite')).resolve('rolldown')).href)
  const made = await rolldown({input: ROOT + input, platform: 'browser', logLevel: 'silent', resolve: {alias: {'@': `${ROOT}src`}},
    transform: {define: {'import.meta.url': JSON.stringify(`${ORIGIN}/`), __ENGINE_BYTES__: String(statSync(`${GENERATED}sable_wasm_bg.wasm`).size), __APP_VERSION__: '"test"'}}})
  const {output: [{code}]} = await made.generate({format: 'iife', name: 'achat'})
  await made.close()
  return code
}

export interface Bundles {page: string; worker: string; searchWorker: string}
export const makeBundles = async (): Promise<Bundles> => {
  const [page, worker, searchWorker] = await Promise.all(['engine-tests/page.ts', 'src/engine/worker.ts', 'src/engine/searchWorker.ts'].map(bundle))
  return {page: page!, worker: worker!, searchWorker: searchWorker!}
}
const compiled = new Map<string, Promise<WebAssembly.Module>>()
/** The engine's, or that of its search index, by the address that the scripts have for it. Compiled once for all devices here, each of which makes an engine of its own from it. */
export const moduleAt = (url: string) => {
  const name = url.split('/').at(-1)!
  const module = compiled.get(name) ?? readFile(GENERATED + name).then(bytes => WebAssembly.compile(bytes))
  compiled.set(name, module)
  return module
}
