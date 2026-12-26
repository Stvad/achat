#!/usr/bin/env node
// Checks the committed code and leaves everything a deploy uploads: `pnpm release`. Both ways of
// deploying start with this, by hand (scripts/deploy.mjs) and by itself (.github/workflows/deploy.yml), so whatever a
// release needs belongs here.
//   dist/                the app
//   out/index.js         the Worker
//   out/downloads.json   files too large to pass along, which scripts/upload.mjs adds by itself
import {execFileSync} from 'node:child_process'
import {rmSync, writeFileSync} from 'node:fs'
import {listSpeechModel} from './speech-fetch.mjs'

const run = (command, ...args) => execFileSync(command, args, {stdio: 'inherit'})
run('node', 'scripts/engine-fetch.mjs', '--force') // an engine edited or built here must not go out
run('node', 'scripts/check.mjs') // also leaves a fresh build in dist/
rmSync('out', {recursive: true, force: true})
run('node_modules/.bin/wrangler', 'deploy', '--dry-run', '--outdir', 'out')
writeFileSync('out/downloads.json', JSON.stringify(await listSpeechModel(), null, 2))
