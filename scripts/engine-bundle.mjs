// What the engine scripts share: how a bundle is named, stored and put in place.
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'

export const LOCK = 'engine/lock.json'
export const PATCHES = 'engine/patches'
export const LIBRARY_PATCHES = 'engine/patches/matrix-rust-sdk'
export const LOCAL = '.local/engine'
export const GENERATED = 'src/engine/generated'
export const RELEASES = 'Stvad/achat'
const IN_PLACE = join(GENERATED, '.bundle')

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
export const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Git doesn't keep a folder whose last patch is gone. */
export const patchFiles = dir =>
  (existsSync(dir) ? readdirSync(dir) : []).filter(name => name.endsWith('.patch')).sort().map(name => join(dir, name))

/** Names a bundle by what we put into it. The C compiler isn't in it, so the lock also has the archive's checksum. */
export const inputsHash = () => {
  const hash = createHash('sha256')
  for (const path of ['engine/upstream.json', 'scripts/engine-build.mjs', ...patchFiles(PATCHES), ...patchFiles(LIBRARY_PATCHES)]) {
    hash.update(`${path}\0`).update(readFileSync(path)).update('\0')
  }
  return hash.digest('hex').slice(0, 16)
}

/** The locked bundle, if it was built from the inputs in this checkout. */
export const currentLock = () => {
  const lock = existsSync(LOCK) ? readJson(LOCK) : undefined
  const hash = inputsHash()
  if (lock?.hash === hash) return lock
  throw new Error(`${LOCK} is for engine ${lock?.hash ?? '(none)'}, but engine/ and scripts/engine-build.mjs now describe ${hash}. ` +
    'Run `pnpm engine:build`, then `pnpm engine:publish`, and commit the lock.')
}

const OLDER_FOR_DAYS = 10
/** The lock of a new engine, with those before it and until when each may still open (engine/README.md). The one that's
 *  live gets its day, and the others keep theirs. */
export const withOlder = (lock, live, now) => (live.hash === lock.hash || lock.older?.[live.hash] ? lock
  : {...lock, older: {...live.older, [live.hash]: new Date(now + OLDER_FOR_DAYS * 24 * 60 * 60_000).toISOString().slice(0, 10)}})

export const assetName = hash => `engine-${hash}.tar.gz`
export const cachedArchive = hash => join(LOCAL, 'bundles', hash, assetName(hash))

export const isInPlace = ({sha256}) => existsSync(IN_PLACE) && readFileSync(IN_PLACE, 'utf8') === sha256

/** Swaps the whole folder, so an interrupted run never leaves half a bundle. */
export const putInPlace = (id, fill) => {
  mkdirSync('src/engine', {recursive: true})
  const staging = mkdtempSync('src/engine/generated-')
  try {
    fill(staging)
    writeFileSync(join(staging, '.bundle'), id)
    rmSync(GENERATED, {recursive: true, force: true})
    renameSync(staging, GENERATED)
  } finally {
    rmSync(staging, {recursive: true, force: true})
  }
}

/** What a bundle has (`FILES` in engine-build.mjs). Tests and tools run some of it outside of the browser, and whoever builds
 *  one runs others' code. So nothing else may get in: a test, for one, would run by being there. */
const FILES = ['LICENSE', 'protocol.ts', ...['sable_wasm', 'sable_search_worker'].flatMap(name => [`${name}.d.ts`, `${name}.js`, `${name}_bg.wasm`])]
const BLOCK = 512

/** The files of a bundle by name. Not with `tar`, which also makes links and folders, and of which each kind reads odd archives
 *  in its own way. */
export const readArchive = path => {
  const refuse = why => { throw new Error(`${path} isn’t a bundle of the engine: ${why}. Not using it.`) }
  const tar = gunzipSync(readFileSync(path), {maxOutputLength: 200_000_000})
  const files = new Map()
  let at = 0
  while (at < tar.length && tar[at] !== 0) {
    const header = tar.subarray(at, at + BLOCK)
    const textAt = (from, length) => header.toString('latin1', from, from + length).replace(/\0.*$/s, '')
    const [name, size, type, prefix] = [textAt(0, 100), textAt(124, 12).trim(), textAt(156, 1), textAt(345, 155)]
    if (prefix || !FILES.includes(name) || files.has(name)) refuse(`it has ${JSON.stringify(prefix ? `${prefix}/${name}` : name)}${files.has(name) ? ' twice' : ''}`)
    if (type !== '0' || !/^[0-7]+$/.test(size)) refuse(`${name} isn’t a plain file`)
    const from = at + BLOCK
    const end = from + parseInt(size, 8)
    if (end > tar.length) refuse(`${name} isn’t all there`)
    files.set(name, tar.subarray(from, end))
    at = from + Math.ceil((end - from) / BLOCK) * BLOCK
  }
  if (tar.subarray(at).some(byte => byte !== 0)) refuse('something comes after its end')
  const missing = FILES.filter(name => !files.has(name))
  if (missing.length) refuse(`it has no ${missing.join(', ')}`)
  return files
}

export const putArchiveInPlace = ({hash, sha256}, archive = cachedArchive(hash)) => {
  const files = readArchive(archive)
  putInPlace(sha256, staging => files.forEach((content, name) => writeFileSync(join(staging, name), content)))
}

/** Runs a script's main function, reporting a failure as one line. */
export const main = async run => {
  try {
    await run()
  } catch (error) {
    console.error(`engine: ${error.message}`)
    process.exitCode = 1
  }
}
