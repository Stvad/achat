// What the engine scripts share: how a bundle is named, stored and put in place.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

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

/** With current times (-m): the archive's are all the same, and a dev server compares times to spot changes. */
export const putArchiveInPlace = ({hash, sha256}) =>
  putInPlace(sha256, staging => execFileSync('tar', ['-xzmf', cachedArchive(hash), '-C', staging], {stdio: 'inherit'}))

/** Runs a script's main function, reporting a failure as one line. */
export const main = async run => {
  try {
    await run()
  } catch (error) {
    console.error(`engine: ${error.message}`)
    process.exitCode = 1
  }
}
