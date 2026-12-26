#!/usr/bin/env node
// Uploads the engine named by engine/lock.json to its GitHub release, for CI and other machines.
import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {cachedArchive, currentLock, main, readJson, RELEASES, sha256} from './engine-bundle.mjs'

const gh = (...args) => spawnSync('gh', args, {encoding: 'utf8'})

await main(() => {
  const lock = currentLock()
  const archive = cachedArchive(lock.hash)
  const tag = `engine-${lock.hash}`
  if (!existsSync(archive) || sha256(archive) !== lock.sha256) {
    throw new Error(`${archive} isn’t the bundle in engine/lock.json. Run \`pnpm engine:build\`.`)
  }
  const existing = gh('release', 'view', tag, '--repo', RELEASES, '--json', 'assets', '--jq', '.assets[].digest')
  if (existing.error) throw existing.error
  if (existing.status === 0) {
    if (existing.stdout.trim() === `sha256:${lock.sha256}`) return console.log(`engine: ${tag} is already published`)
    throw new Error(`release ${tag} exists with different content: ${existing.stdout.trim() || 'no asset'}. ` +
      'A published engine never changes: restore its engine/lock.json from git, or delete a broken release by hand.')
  }
  if (!existing.stderr.includes('release not found')) throw new Error(existing.stderr.trim())

  const {repository, commit} = readJson('engine/upstream.json')
  const created = gh('release', 'create', tag, archive, '--repo', RELEASES, '--latest=false', '--title', `Engine ${lock.hash}`,
    '--notes', `Built by \`pnpm engine:build\` from ${repository} at ${commit}, with the patches in engine/patches. AGPL-3.0-or-later; see engine/README.md.`)
  if (created.status !== 0) throw new Error(created.stderr.trim())
  console.log(`engine: published ${created.stdout.trim()}`)
})
