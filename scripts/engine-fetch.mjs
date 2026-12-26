#!/usr/bin/env node
// Puts the engine named by engine/lock.json in src/engine/generated/: from the local cache,
// or from its GitHub release. Does nothing when it's already there, unless given --force: only
// unpacking the checked archive again proves that nobody edited the files since.
import {spawnSync} from 'node:child_process'
import {closeSync, existsSync, mkdirSync, mkdtempSync, openSync, renameSync, rmSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {assetName, cachedArchive, currentLock, isInPlace, LOCAL, main, putArchiveInPlace, RELEASES, sha256} from './engine-bundle.mjs'

const check = (path, lock) => {
  const actual = sha256(path)
  if (actual !== lock.sha256) throw new Error(`${path} has sha256 ${actual}, but engine/lock.json says ${lock.sha256}. Not using it.`)
}

/** Not `gh release download`, which a cloud session isn't allowed. */
const gh = (args, stdout = 'pipe') => {
  const {error, status, stdout: answer, stderr} = spawnSync('gh', ['api', ...args], {encoding: 'utf8', stdio: ['ignore', stdout, 'pipe']})
  if (error) throw new Error(`the engine isn’t cached here, and downloading it needs the GitHub CLI (${error.message}).`)
  if (status !== 0) {
    throw new Error(`couldn’t download the engine from ${RELEASES}: ${stderr.trim()}\n` +
      'It needs `gh auth login` with access to the repo (GH_TOKEN in CI), and a published release (`pnpm engine:publish`).')
  }
  return answer
}

const download = lock => {
  const tag = `engine-${lock.hash}`
  mkdirSync(LOCAL, {recursive: true})
  const dir = mkdtempSync(join(LOCAL, 'download-'))
  try {
    const asset = JSON.parse(gh([`repos/${RELEASES}/releases/tags/${tag}`])).assets.find(({name}) => name === assetName(lock.hash))
    if (!asset) throw new Error(`the release ${tag} has no ${assetName(lock.hash)}. \`pnpm engine:publish\` adds it.`)
    const downloaded = join(dir, assetName(lock.hash))
    const file = openSync(downloaded, 'w')
    try {
      gh(['-H', 'Accept: application/octet-stream', asset.url], file)
    } finally {
      closeSync(file)
    }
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
