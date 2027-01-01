// @vitest-environment node
import {spawn} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {beforeEach, describe, expect, it} from 'vitest'
import {whyCheckAgain} from './already-checked.mjs'

// Main was at `before`, which is live. The branch had it, its head passed all checks, and our app merged it as `merged`.
let github, live
beforeEach(() => {
  live = LIVE
  github = {
    [`compare/${LIVE}...merged`]: {status: 'ahead', files: [{filename: 'src/features/emoji.css', status: 'modified'}, {filename: 'scripts/browser/emoji.scenario.mjs', status: 'added'}]},
    'actions/workflows/check.yml/runs?head_sha=merged&per_page=100': list(),
    'git/commits/merged': {message: 'Bigger emoji (#7)\n\nAsked for in the group chat.', tree: {sha: 'tree'}, parents: [{sha: 'before'}]},
    'pulls/7': {number: 7, merge_commit_sha: 'merged', head: {sha: 'head', ref: 'claude/emoji', repo: {full_name: 'Stvad/achat'}}, base: {ref: 'main'}},
    'git/commits/head': {tree: {sha: 'tree'}},
    'compare/before...head': {status: 'ahead'},
    'issues/7/events?per_page=100': [{event: 'merged'}],
    'pulls?state=all&head=Stvad:claude%2Femoji&per_page=100': [{number: 7}],
    'actions/workflows/check.yml/runs?event=pull_request&head_sha=head&per_page=100': list(run()),
  }
})
const LIVE = 'c'.repeat(40)
const SINCE = 'd'.repeat(40)
const run = over => ({display_title: 'Bigger emoji · all', run_attempt: 1, event: 'pull_request', conclusion: 'success', head_branch: 'claude/emoji', head_repository: {full_name: 'Stvad/achat'}, ...over})
const list = (...runs) => ({total_count: runs.length, workflow_runs: runs})
const RUNS = 'actions/workflows/check.yml/runs?event=pull_request&head_sha=head&per_page=100'
const read = async path => {
  if (!(path in github)) throw new Error(`GitHub answered 404 for ${path}`)
  return github[path]
}
const why = () => whyCheckAgain({before: 'before', merged: 'merged', read, readLive: async () => live})
const CHANGES = `compare/${LIVE}...merged`
const OWN = 'actions/workflows/check.yml/runs?head_sha=merged&per_page=100'

describe('a deploy checks again', () => {
  it('not when exactly this code has passed', async () => {
    expect(await why()).toBeNull()
  })

  it('nor when it was merged from the Mac, with a commit that keeps its history', async () => {
    github['git/commits/merged'].parents.push({sha: 'head'})
    expect(await why()).toBeNull()
  })

  it('nor when it was a draft before, for which nothing of this is run', async () => {
    github[RUNS] = list(run({conclusion: 'skipped'}), run())
    expect(await why()).toBeNull()
  })

  it('nor when browser tests were left out that nothing touches since something that’s live', async () => {
    for (const status of ['ahead', 'identical']) {
      github[RUNS] = list(run({display_title: `Bigger emoji · since ${SINCE}`}))
      github[`compare/${SINCE}...${LIVE}`] = {status}
      expect(await why()).toBeNull()
    }
  })

  it.each([
    ['browser tests were left out that nothing touches since something that isn’t live yet, and may have failed', () => {
      github[RUNS] = list(run({display_title: `Bigger emoji · since ${SINCE}`}))
      github[`compare/${SINCE}...${LIVE}`] = {status: 'behind'}
    }],
    ['its run doesn’t say whether any were left out', () => (github[RUNS] = list(run({display_title: 'Bigger emoji · all right'})))],
    ['only the title of the pull request says that none were', () => {
      github[RUNS] = list(run({display_title: `Emoji · all · since ${SINCE}`}))
      github[`compare/${SINCE}...${LIVE}`] = {status: 'diverged'}
    }],
    ['it was only ever a draft', () => (github[RUNS] = list(run({conclusion: 'skipped'})))],
    ['something else was merged since the branch took main in', () => (github['compare/before...head'].status = 'diverged')],
    ['merging gave other code than the branch had', () => (github['git/commits/merged'].tree = {sha: 'other'})],
    ['the commit doesn’t follow what was there before', () => (github['git/commits/merged'].parents = [{sha: 'older'}])],
    ['the commit names no pull request', () => (github['git/commits/merged'].message = 'Bigger emoji')],
    ['the commit names one that it didn’t come from', () => (github['pulls/7'].merge_commit_sha = 'another')],
    ['the pull request went elsewhere', () => (github['pulls/7'].base = {ref: 'other'})],
    ['it was pointed at another branch once', () => github['issues/7/events?per_page=100'].push({event: 'base_ref_changed'})],
    ['more happened with it than GitHub shows at once', () => (github['issues/7/events?per_page=100'] = Array(100).fill({event: 'labeled'}))],
    ['its branch is in somebody else’s copy', () => (github['pulls/7'].head.repo = {full_name: 'someone/achat'})],
    ['that copy is gone', () => (github['pulls/7'].head.repo = null)],
    ['it was never checked', () => (github[RUNS] = list())],
    ['GitHub pointed it at another branch by itself', () => github['issues/7/events?per_page=100'].push({event: 'automatic_base_change_succeeded'})],
    ['its branch had another pull request too', () => github['pulls?state=all&head=Stvad:claude%2Femoji&per_page=100'].push({number: 8})],
    ['the commit was checked for another branch too', () => (github[RUNS] = list(run(), run({head_branch: 'claude/other'})))],
    ['the commit was checked for somebody else’s copy too', () => (github[RUNS] = list(run(), run({head_repository: {full_name: 'someone/achat'}})))],
    ['there are more runs than GitHub shows at once', () => (github[RUNS].total_count = 101)],
    ['its checks failed', () => (github[RUNS] = list(run({conclusion: 'failure'})))],
    ['its checks were cancelled', () => (github[RUNS] = list(run({conclusion: 'cancelled'})))],
    ['its checks still run', () => (github[RUNS] = list(run({conclusion: null})))],
    ['it passed once and failed once', () => (github[RUNS] = list(run(), run({conclusion: 'failure'})))],
    ['they passed only when they were repeated', () => (github[RUNS] = list(run({run_attempt: 2})))],
    ['GitHub doesn’t answer', () => delete github['pulls/7']],
    ['GitHub answers something unexpected', () => (github[RUNS] = {})],
  ])('when %s', async (_, change) => {
    change()
    expect(await why()).toEqual(expect.any(String))
  })
})

/** Somebody checked several changes together on a branch, and then put that very commit on main. */
const checkedItself = (...runs) => {
  github = {[CHANGES]: github[CHANGES], [OWN]: list(...runs.length ? runs : [run({event: 'workflow_dispatch', head_branch: 'claude/some-merges'})])}
}

describe('a commit that was checked itself', () => {
  it('isn’t checked again, whatever it says and wherever it comes from', async () => {
    checkedItself()
    expect(await why()).toBeNull()
  })

  it('nor if it was checked for a pull request as well', async () => {
    checkedItself(run(), run({event: 'workflow_dispatch'}))
    expect(await why()).toBeNull()
  })

  it.each([
    ['that failed', run({event: 'workflow_dispatch', conclusion: 'failure'})],
    ['it was only checked together with something else', run()],
  ])('is checked again if %s', async (_, only) => {
    checkedItself(only)
    expect(await why()).toEqual(expect.any(String))
  })
})

describe('a commit, however it was checked,', () => {
  beforeEach(() => checkedItself())

  it.each(['.github/workflows/check.yml', '.github/workflows/deploy.yml', '.github/actions/setup/action.yml', 'scripts/already-checked.mjs'])('is checked again if %s isn’t as it is live', async filename => {
    github[CHANGES].files.push({filename, status: 'modified'})
    expect(await why()).toContain(filename)
  })

  it('is checked again for each file of ours that these two workflows start', async () => {
    const started = ['check', 'deploy'].flatMap(name => [...readFileSync(`.github/workflows/${name}.yml`, 'utf8').matchAll(/uses: \.\/(\S+)/g)].map(([, path]) => path))
    expect(started).toContain('.github/actions/setup')
    for (const path of started) {
      const filename = /\.ya?ml$/.test(path) ? path : `${path}/action.yml`
      github[CHANGES].files = [{filename, status: 'modified'}]
      expect(await why()).toContain(filename)
    }
  })

  it.each([
    ['moves such a file away', () => github[CHANGES].files.push({filename: 'docs/x.yml', previous_filename: '.github/workflows/check.yml', status: 'renamed'})],
    ['changes more files than GitHub lists', () => (github[CHANGES].files = Array(300).fill({filename: 'src/app/x.ts', status: 'modified'}))],
    ['doesn’t have all that’s live', () => (github[CHANGES].status = 'diverged')],
    ['is compared with something that isn’t a version', () => {
      live = 'main'
      github['compare/main...merged'] = github[CHANGES]
    }],
  ])('is checked again if it %s', async (_, change) => {
    change()
    expect(await why()).toEqual(expect.any(String))
  })

  // A second run would take the same files, so it would say the same.
  it.each(['src/app/x.test.ts', 'scripts/claude-test.mjs', 'scripts/browser/fixture.mjs', 'scripts/check.mjs', 'scripts/tasks.mjs', 'scripts/browser-test.mjs', 'scripts/browser/selection.mjs', 'scripts/browser/touched.json',
    'vite.config.ts', 'vitest.config.ts', 'engine-tests/vitest.config.ts', 'eslint.config.js', 'eslint-rules/layers.js', 'tsconfig.json', 'package.json', 'pnpm-lock.yaml', '.npmrc', '.github/workflows/draft.yml',
    'docs/.github/workflows/check.yml', 'scripts/already-checked.test.mjs'])('isn’t checked again because of %s', async filename => {
    github[CHANGES].files.push({filename, status: 'modified'}, {filename: 'docs/x', previous_filename: filename, status: 'renamed'})
    expect(await why()).toBeNull()
  })
})

// The script itself, because what it writes is what counts.
describe('the script', () => {
  const says = async () => {
    const folder = mkdtempSync(join(tmpdir(), 'achat-checked-'))
    const output = join(folder, 'output')
    writeFileSync(output, '')
    const server = createServer((request, response) => {
      if (request.url === '/version.txt') return response.end(`${live}\n`)
      const found = github[request.url.replace('/repos/Stvad/achat/', '')]
      response.writeHead(found && request.headers.authorization === 'Bearer key' ? 200 : 404).end(JSON.stringify(found ?? {}))
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done))
    try {
      const child = spawn('node', [resolve('scripts/already-checked.mjs'), 'before', 'merged'], {stdio: 'ignore',
        env: {...process.env, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GH_TOKEN: 'key', GITHUB_OUTPUT: output, APP_URL: `http://127.0.0.1:${server.address().port}`}})
      const code = await new Promise(done => child.on('close', done))
      return {code, wrote: readFileSync(output, 'utf8')}
    } finally {
      server.close()
      rmSync(folder, {recursive: true})
    }
  }
  it('says so when exactly this code has passed', async () => {
    expect(await says()).toEqual({code: 0, wrote: 'same=true\n'})
  })
  it('says nothing otherwise', async () => {
    github[RUNS] = list(run({conclusion: 'failure'}))
    expect(await says()).toEqual({code: 0, wrote: ''})
  })
})
