// @vitest-environment node
import {beforeEach, describe, expect, it} from 'vitest'
import {whyCheckAgain} from './already-checked.mjs'

// Main was at `before`. The branch had it, its head passed all checks, and our app merged it as `merged`.
let github
beforeEach(() => {
  github = {
    'git/commits/merged': {message: 'Bigger emoji (#7)\n\nAsked for in the group chat.', tree: {sha: 'tree'}, parents: [{sha: 'before'}]},
    'pulls/7': {number: 7, merged: true, merge_commit_sha: 'merged', created_at: '2026-12-26T07:00:00Z', head: {sha: 'head', repo: {full_name: 'Stvad/achat'}}, base: {ref: 'main'}},
    'git/commits/head': {tree: {sha: 'tree'}},
    'compare/before...head': {status: 'ahead', files: [{filename: 'src/features/emoji.css', status: 'modified'}, {filename: 'scripts/browser/emoji.scenario.mjs', status: 'added'}]},
    'issues/7/events?per_page=100': [{event: 'merged'}],
    'actions/workflows/check.yml/runs?event=pull_request&head_sha=head&per_page=100': {workflow_runs: [run()]},
  }
})
const run = over => ({status: 'completed', conclusion: 'success', created_at: '2026-12-26T07:01:00Z', head_repository: {full_name: 'Stvad/achat'}, ...over})
const RUNS = 'actions/workflows/check.yml/runs?event=pull_request&head_sha=head&per_page=100'
const read = async path => {
  if (!(path in github)) throw new Error(`GitHub answered 404 for ${path}`)
  return github[path]
}
const why = () => whyCheckAgain({before: 'before', merged: 'merged', read})

describe('a deploy checks again', () => {
  it('not when exactly this code has passed', async () => {
    expect(await why()).toBeNull()
  })

  it.each([
    ['something else was merged since the branch took main in', () => (github['compare/before...head'].status = 'diverged')],
    ['merging gave other code than the branch had', () => (github['git/commits/merged'].tree = {sha: 'other'})],
    ['the commit doesn’t follow what was there before', () => (github['git/commits/merged'].parents = [{sha: 'older'}])],
    ['it’s a merge with a history of its own', () => github['git/commits/merged'].parents.push({sha: 'head'})],
    ['the commit names no pull request', () => (github['git/commits/merged'].message = 'Bigger emoji')],
    ['the commit names one that it didn’t come from', () => (github['pulls/7'].merge_commit_sha = 'another')],
    ['the pull request went elsewhere', () => (github['pulls/7'].base = {ref: 'other'})],
    ['it was pointed at another branch once', () => github['issues/7/events?per_page=100'].push({event: 'base_ref_changed'})],
    ['more happened with it than GitHub shows at once', () => (github['issues/7/events?per_page=100'] = Array(100).fill({event: 'labeled'}))],
    ['its branch is in somebody else’s copy', () => (github['pulls/7'].head.repo = {full_name: 'someone/achat'})],
    ['that copy is gone', () => (github['pulls/7'].head.repo = null)],
    ['it was never checked', () => (github[RUNS].workflow_runs = [])],
    ['only an earlier pull request of the same commit was checked', () => (github[RUNS].workflow_runs = [run({created_at: '2026-12-26T06:00:00Z'})])],
    ['its checks failed', () => (github[RUNS].workflow_runs = [run({conclusion: 'failure'})])],
    ['its checks were cancelled', () => (github[RUNS].workflow_runs = [run({conclusion: 'cancelled'})])],
    ['its checks still run', () => (github[RUNS].workflow_runs = [run({status: 'in_progress', conclusion: null})])],
    ['it passed once and failed once', () => github[RUNS].workflow_runs.push(run({conclusion: 'failure'}))],
    ['it changes how checks run', () => github['compare/before...head'].files.push({filename: '.github/workflows/check.yml', status: 'modified'})],
    ['it changes a script that checks', () => github['compare/before...head'].files.push({filename: 'scripts/check.mjs', status: 'modified'})],
    ['it moves such a script away', () => github['compare/before...head'].files.push({filename: 'src/app/x.ts', previous_filename: 'scripts/check.mjs', status: 'renamed'})],
    ['it changes more files than GitHub lists', () => (github['compare/before...head'].files = Array(300).fill({filename: 'src/app/x.ts', status: 'modified'}))],
    ['GitHub doesn’t answer', () => delete github['pulls/7']],
    ['GitHub answers something unexpected', () => (github[RUNS] = {})],
  ])('when %s', async (_, change) => {
    change()
    expect(await why()).toEqual(expect.any(String))
  })
})
