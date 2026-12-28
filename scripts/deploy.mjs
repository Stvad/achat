#!/usr/bin/env node
// Puts the committed code live by hand. Phones pick it up the next time the app is opened.
import {execFileSync} from 'node:child_process'
import {upload} from './upload.mjs'

const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim()
const stop = why => {
  console.error(why)
  process.exit(1)
}
if (git('status', '--porcelain')) stop('Commit first: the version shown in the app is the commit it was built from.')
const MAIN = 'refs/remotes/origin/main'
git('fetch', '--quiet', 'origin', `+refs/heads/main:${MAIN}`)
// Changes get into main without us, and may be live already.
if (git('merge-base', 'HEAD', MAIN) !== git('rev-parse', MAIN)) stop('Merge the newest main first: this would take away what it has and you don’t.')

// Nothing else belongs here: a step only this way of deploying has is missing from the other. The engine
// first, because the checks should run with the one that goes out, not with one built or edited here.
execFileSync('node', ['scripts/engine-fetch.mjs', '--force'], {stdio: 'inherit'})
execFileSync('node', ['scripts/check.mjs'], {stdio: 'inherit'})
execFileSync('node', ['scripts/release.mjs'], {stdio: 'inherit'})
await upload()
