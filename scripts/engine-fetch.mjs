#!/usr/bin/env node
// Puts the engine named by engine/lock.json in src/engine/generated/: from the local cache,
// or from its GitHub release. Does nothing when it's already there, unless given --force: only
// unpacking the checked archive again proves that nobody edited the files since.
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, renameSync, rmSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {assetName, cachedArchive, currentLock, isInPlace, LOCAL, main, putArchiveInPlace, RELEASES, sha256} from './engine-bundle.mjs'

const check = (path, lock) => {
  const actual = sha256(path)
  if (actual !== lock.sha256) throw new Error(`${path} has sha256 ${actual}, but engine/lock.json says ${lock.sha256}. Not using it.`)
}

const download = lock => {
  const tag = `engine-${lock.hash}`
  mkdirSync(LOCAL, {recursive: true})
  const dir = mkdtempSync(join(LOCAL, 'download-'))
  try {
    const gh = spawnSync('gh', ['release', 'download', tag, '--repo', RELEASES, '--pattern', assetName(lock.hash), '--dir', dir], {encoding: 'utf8'})
    if (gh.error) throw new Error(`the engine isn’t cached here, and downloading it needs the GitHub CLI (${gh.error.message}).`)
    if (gh.status !== 0) {
      throw new Error(`couldn’t download release ${tag} from ${RELEASES}: ${gh.stderr.trim()}\n` +
        'It needs `gh auth login` with access to the repo (GH_TOKEN in CI), and a published release (`pnpm engine:publish`).')
    }
    const downloaded = join(dir, assetName(lock.hash))
    check(downloaded, lock)
    mkdirSync(dirname(cachedArchive(lock.hash)), {recursive: true})
    renameSync(downloaded, cachedArchive(lock.hash))
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

await main(() => {
  const lock = currentLock()
  if (isInPlace(lock) && !process.argv.includes('--force')) return
  // An interrupted build can leave a damaged one.
  const cached = existsSync(cachedArchive(lock.hash)) && sha256(cachedArchive(lock.hash)) === lock.sha256
  if (!cached) download(lock)
  putArchiveInPlace(lock)
  console.log(`engine: ${lock.hash} in place, from ${cached ? 'the local cache' : 'its release'}`)
})
