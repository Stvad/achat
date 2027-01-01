// A next version with another engine, made of the one in dist. As in a real release, whatever names the engine changes, and so does its name.
import {readdirSync, readFileSync} from 'node:fs'
import {packedIn, readPacked} from '../packed.mjs'

const files = readdirSync('dist/assets')
const read = file => readFileSync(`dist/assets/${file}`)
export const entry = files.find(file => /^index-.+\.js$/.test(file))
export const [engine] = packedIn('dist')
export const engineBytes = readPacked('dist', engine)
const renamed = new Map([[engine, 'sable_wasm_bg-nextnext.wasm'], [entry, 'index-nextnext.js']])
const scripts = files.filter(file => file.endsWith('.js')).map(file => [file, read(file).toString()])
const namesOne = ([file, text]) => !renamed.has(file) && [...renamed.keys()].some(name => text.includes(name))
for (let found; (found = scripts.find(namesOne));) renamed.set(found[0], found[0].replace(/-[\w-]+\.js$/, '-nextnext.js'))
export const [nextEntry, nextEngine] = [renamed.get(entry), renamed.get(engine)]
const inNext = text => [...renamed].reduce((all, [name, next]) => all.replaceAll(name, next), text)

/** `until` is the last day on which the version before may still open. */
export const nextPage = until => inNext(readFileSync('dist/index.html', 'utf8'))
  .replace(/<meta name="engine" content="(\w+)">\s*<meta name="older-engines" content="/, `<meta name="engine" content="next"><meta name="older-engines" content="$1=${until} `)
/** All but the page. */
export const serveNext = answers => {
  for (const [name, next] of renamed) {
    const [type, body] = name === engine ? ['application/wasm', engineBytes] : ['text/javascript', inNext(read(name).toString())]
    answers.set(`/assets/${next}`, response => response.writeHead(200, {'content-type': type}).end(body))
  }
}
