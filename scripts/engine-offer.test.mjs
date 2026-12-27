// @vitest-environment node
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {describe as group, expect, it} from 'vitest'
import {describe, isOnlyTypes, reasonsToAsk, sayResult, withChecks} from './engine-offer.mjs'

const before = JSON.parse(readFileSync('engine/upstream.json', 'utf8'))
const patch = (name, outcome = 'fits', more = {}) => ({path: `engine/patches/${name}.patch`, outcome, text: 'diff --git a/crates/x/src/rooms.rs b/crates/x/src/rooms.rs\n', ...more})
const planOf = ({core, library, ...more} = {}) => ({
  pins: {before, after: {...before, commit: 'a'.repeat(40)}}, moved: [], byHand: null, isBackwards: false, state: 'build',
  core: {from: before.commit, to: 'a'.repeat(40), files: 3, stores: [], versions: [], commits: ['1234567 fix: something'], patches: [patch('0001-one')], ...core},
  library: {from: before.library.commit, to: before.library.commit, files: 0, stores: [], versions: [], commits: [], patches: [], ...library}, ...more,
})
const options = {testsStoredLogin: true}
const about = {built: true, run: 'https://github.com/Stvad/achat/actions/runs/1', until: '2027-01-06', ...options}

group('whether the owner has to agree', () => {
  const reasons = plan => reasonsToAsk(planOf(plan), options)

  it('not for an update in which nothing of that kind changed', () => {
    expect(reasons({core: {patches: [patch('0001-one'), patch('0002-two', 'merged'), patch('0003-three', 'types')]}})).toEqual([])
    expect(describe(planOf(), about)).toMatch(/^\*\*This may go live without asking the owner\*\*, once every check has passed and a Claude session has read what changed\. That holds only while every commit in here is by `github-actions`\.\n/)
  })

  it.each([
    ['a patch no longer fits', {core: {patches: [patch('0001-one', 'conflict', {files: ['crates/x/src/rooms.rs']})]}}, '`0001-one.patch` no longer fits'],
    ['Git merged one about keys', {library: {patches: [patch('0005-hold-back-from-a-changed-identity', 'merged')]}}, 'Git merged our patch `0005-hold-back-from-a-changed-identity.patch`'],
    ['Sable has the same as a patch', {core: {patches: [patch('0001-one', 'taken')]}}, 'what our patch `0001-one.patch` does'],
    ['somebody changed something by hand', {byHand: ['src/engine/worker.ts']}, 'these differ from `main`: `src/engine/worker.ts`'],
    ['Sable went back', {isBackwards: true}, 'doesn’t come after ours'],
    ['a number of the stores changed', {library: {versions: [{path: 'x', name: 'CURRENT_DB_VERSION', from: '16', to: '17'}]}}, '`CURRENT_DB_VERSION` from `16` to `17`'],
    ['the code of a store changed', {core: {stores: ['crates/sable-core/src/store.rs']}}, '`crates/sable-core/src/store.rs`'],
    ['a dependency moved', {moved: [{name: 'serde', source: 'git+https://example.org/serde'}]}, '`serde` from `git+https://example.org/serde`'],
  ])('when %s', (_, plan, says) => {
    expect(reasons(plan)).toEqual([expect.stringContaining(says)])
    expect(describe(planOf(plan), about)).toMatch(/^(?:\*\*Not ready\.\*\* .*\n\n)?\*\*The owner has to agree before this goes live:\*\*\n\n- /)
  })

  it('as long as no test opens what the old engine has stored', () => {
    expect(reasonsToAsk(planOf(), {testsStoredLogin: false})).toEqual([expect.stringContaining('No test yet')])
    expect(describe(planOf(), {...about, testsStoredLogin: false})).toContain('## Not tested\n\nWhether somebody stays signed in')
  })

  it('says it of a patch about keys, by its name or by what it changes', () => {
    const says = (name, text) => reasons({core: {patches: [patch(name, 'conflict', {files: [], ...(text && {text})})]}})[0].includes('It’s about keys')
    expect(says('0001-one')).toBe(false)
    expect(says('0004-never-delete-a-backup-unasked')).toBe(true)
    expect(says('0001-one', 'diff --git a/crates/sable-core/src/api/encryption.rs b/crates/sable-core/src/api/encryption.rs\n')).toBe(true)
  })
})

group('the pull request', () => {
  it('has the parts that the group chat quotes', () => {
    const headings = describe(planOf(), about).split('\n').filter(line => line.startsWith('#'))
    expect(headings.slice(0, 2)).toEqual(['## What changed', '## Not tested'])
  })

  it('says first when there’s nothing to check', () => {
    expect(describe(planOf(), {...about, built: false})).toMatch(/^\*\*Not ready\.\*\* The build failed\. \[Its log\]\(https:\/\/github\.com\/Stvad\/achat\/actions\/runs\/1\)/)
    const stuck = planOf({state: 'conflict', core: {patches: [patch('0001-one', 'conflict', {files: ['crates/x/src/rooms.rs']})]}})
    expect(describe(stuck, {...about, built: undefined})).toMatch(/^\*\*Not ready\.\*\* Our patch `0001-one\.patch` no longer fits in `crates\/x\/src\/rooms\.rs`\./)
    // Somebody has repaired it, and then it was built.
    expect(describe(stuck, about)).not.toContain('Not ready')
  })

  it('links the comparison from commit to commit', () => {
    expect(describe(planOf(), about)).toContain(`https://git.sable.moe/SableClient/sable-next/compare/${before.commit}..${'a'.repeat(40)}`)
  })

  it('writes what others wrote only as code', () => {
    const odd = '`@stranger` [x](https://example.org)\n# title #12'
    const body = describe(planOf({
      core: {stores: [odd], versions: [{name: odd, from: odd, to: odd}], commits: [odd], patches: [patch('0001-one', 'conflict', {files: [odd]})]}, moved: [{name: odd, source: odd}],
    }), {...about, built: undefined})
    expect(body).toContain('stranger')
    expect(body.replace(/`[^`\n]*`/g, '')).not.toMatch(/stranger|example|#12/)
  })

  it('gets the result of the checks, and keeps the rest', () => {
    const body = describe(planOf(), about)
    const run = {conclusion: 'failure', html_url: 'https://github.com/x'}
    const says = sayResult(run, [{name: 'rest', conclusion: 'success'}, {name: 'webkit 1/3', conclusion: 'failure'}, {name: 'check', conclusion: 'failure'}])
    expect(says).toBe('**[failed](https://github.com/x)**: webkit 1/3.')
    const lines = body.split('\n')
    expect(withChecks(body, says).split('\n')).toEqual(lines.map(line => (line.startsWith('**Checks:**') ? `**Checks:** ${says}` : line)))
    expect(sayResult({...run, conclusion: 'success'}, [])).toBe('[all passed](https://github.com/x).')
  })
})

it('takes a patch for the generated types only if it changes nothing else', () => {
  const folder = mkdtempSync(join(tmpdir(), 'engine-offer-'))
  try {
    const change = path => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`
    const isTaken = text => {
      writeFileSync(join(folder, 'types.patch'), text)
      return isOnlyTypes(join(folder, 'types.patch'))
    }
    expect(isTaken(change('src/generated/protocol.ts'))).toBe(true)
    expect(isTaken(change('src/generated/protocol.ts') + change('build.rs'))).toBe(false)
    expect(isTaken(change('build.rs'))).toBe(false)
    const rename = 'diff --git a/build.rs b/src/generated/protocol.ts\nsimilarity index 100%\nrename from build.rs\nrename to src/generated/protocol.ts\n'
    const link = change('src/generated/protocol.ts').replace('\n', '\nold mode 100644\nnew mode 120000\n')
    expect([rename, link].map(isTaken)).toEqual([false, false])
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
})

group('the workflow', () => {
  const workflow = readFileSync('.github/workflows/engine-update.yml', 'utf8')
  const [head, ...jobs] = workflow.split(/^ {2}(?=[\w-]+:\n {4}name:)/m)
  const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
  const permissionsOf = job => /^ {4}permissions:\n((?: {6}.*\n)+)/m.exec(job)[1].trim().split(/\s*\n\s*/)

  it('gives the job that runs others’ code nothing to write with, and keeps no cache', () => {
    expect(permissionsOf(jobCalled('build'))).toEqual(['contents: read'])
    expect(head).toMatch(/^permissions: \{\}$/m)
    expect(head).toMatch(/^cache-mode: none$/m)
    expect(workflow).not.toMatch(/secrets\.|^ +cache-mode|cache: (?!false)/m)
    // Only the job that builds runs what it builds.
    expect(jobs.filter(job => job.includes('engine-build.mjs')).map(job => job.split(':')[0])).toEqual(['build'])
    expect(jobCalled('build')).not.toContain('github.token')
  })

  it('puts what was built where nothing is run from', () => {
    expect(jobCalled('offer')).toContain('          name: built\n          path: ${{ runner.temp }}/built\n')
  })

  it('takes what was found from the job that found it, not by a name that the build could give away again', () => {
    for (const name of ['build', 'offer']) expect(jobCalled(name)).toContain('artifact-ids: ${{ needs.look.outputs.artifact }}')
  })

  it('writes only from main', () => {
    for (const job of jobs.filter(each => permissionsOf(each).some(line => line.endsWith(': write')))) expect(job).toMatch(/^ {4}if: .*github\.ref == 'refs\/heads\/main'/m)
  })
})
