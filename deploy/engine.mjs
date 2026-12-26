#!/usr/bin/env node
// Downloads the engine that achat asks for, to where scripts/engine-fetch.mjs looks before it
// downloads anything itself. That one checks it. Here because this takes a key, which nothing that
// comes from achat should get to see.
//   node engine.mjs <folder of achat>
import {execFileSync} from 'node:child_process'
import {mkdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {main} from './log.mjs'

await main(async () => {
  const folder = process.argv[2]
  const {hash} = JSON.parse(readFileSync(join(folder, 'engine/lock.json'), 'utf8'))
  if (!/^[0-9a-f]{16}$/.test(hash)) throw new Error('engine/lock.json names no engine')
  const to = join(folder, '.local/engine/bundles', hash)
  mkdirSync(to, {recursive: true})
  execFileSync('gh', ['release', 'download', `engine-${hash}`, '--repo', 'Stvad/achat', '--pattern', `engine-${hash}.tar.gz`, '--dir', to], {stdio: ['ignore', 'ignore', 'ignore']})
})
