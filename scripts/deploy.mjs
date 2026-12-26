#!/usr/bin/env node
// Publishes the committed code. Phones pick it up the next time the app is opened.
import {execFileSync} from 'node:child_process'
import {cpSync} from 'node:fs'
import {fetchSpeechModel, SPEECH_DIR, SPEECH_PATH} from './speech-fetch.mjs'

const run = (command, ...args) => execFileSync(command, args, {stdio: 'inherit'})
if (execFileSync('git', ['status', '--porcelain'], {encoding: 'utf8'}).trim()) {
  console.error('Commit first: the version shown in the app is the commit it was built from.')
  process.exit(1)
}
run('node', 'scripts/engine-fetch.mjs', '--force') // an engine edited or built here must not go out
run('node', 'scripts/check.mjs') // also leaves a fresh build in dist/
await fetchSpeechModel()
cpSync(SPEECH_DIR, `dist${SPEECH_PATH}`, {recursive: true})
run('pnpm', 'exec', 'wrangler', 'deploy')
