#!/usr/bin/env node
// Publishes the committed code by hand. Phones pick it up the next time the app is opened.
import {execFileSync} from 'node:child_process'
import {upload} from '../deploy/upload.mjs'

if (execFileSync('git', ['status', '--porcelain'], {encoding: 'utf8'}).trim()) {
  console.error('Commit first: the version shown in the app is the commit it was built from.')
  process.exit(1)
}
// Nothing else belongs here: a step only this way of deploying has is missing from the other.
execFileSync('node', ['scripts/release.mjs'], {stdio: 'inherit'})
await upload('node_modules/.bin/wrangler', 'https://achat.vlad-ccc.workers.dev')
