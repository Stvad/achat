// @vitest-environment node
import {readFileSync} from 'node:fs'
import {describe as group, expect, it} from 'vitest'
import {describe, readStoredLogin, reasonsToAsk, sayResult, withChecks} from './engine-offer.mjs'

const before = JSON.parse(readFileSync('engine/upstream.json', 'utf8'))
const patch = (name, outcome = 'fits', more = {}) => ({path: `engine/patches/${name}.patch`, outcome, text: 'diff --git a/crates/x/src/rooms.rs b/crates/x/src/rooms.rs\n', ...more})
const planOf = ({core, library, ...more} = {}) => ({
  pins: {before, after: {...before, commit: 'a'.repeat(40)}}, packages: [], byHand: null, isBackwards: false, state: 'build',
  core: {from: before.commit, to: 'a'.repeat(40), paths: ['crates/x'], files: 3, outside: [], loose: [], reaching: [], running: [], stores: [], versions: [], commits: ['1234567 fix: something'], patches: [patch('0001-one')], ...core},
  library: {from: before.library.commit, to: before.library.commit, paths: ['crates'], files: 0, outside: [], loose: [], reaching: [], running: [], stores: [], versions: [], commits: [], patches: [], ...library}, ...more,
})
const CARRIED = patch('9999-generated-types', 'carried', {added: ['shares'], removed: []})
const options = {storedLogin: 'passed'}
const about = {built: true, run: 'https://github.com/Stvad/achat/actions/runs/1', until: '2027-01-06', ...options}

group('whether the owner has to agree', () => {
  const reasons = plan => reasonsToAsk(planOf(plan), options)

  it('not for an update in which nothing of that kind changed', () => {
    expect(reasons({core: {patches: [patch('0001-one'), patch('0002-two', 'merged'), patch('0003-three', 'types'), CARRIED]}})).toEqual([])
    expect(describe(planOf(), about)).toMatch(/^\*\*This may go live without asking the owner\*\*, once every check has passed and a Claude session has read what changed\. That holds only while the newest commit in here is the one that the log of \[this run\]\(\S+\) says it pushed\.\n/)
  })

  it.each([
    ['a patch no longer fits', {core: {patches: [patch('0001-one', 'conflict', {files: ['crates/x/src/rooms.rs']})]}}, '`0001-one.patch` no longer fits'],
    ['Git merged one about keys', {library: {patches: [patch('0005-hold-back-from-a-changed-identity', 'merged')]}}, 'or who a message goes to: `0005-hold-back-from-a-changed-identity.patch`.'],
    ['Sable has the same as a patch', {core: {patches: [patch('0001-one', 'taken')]}}, 'what these patches of ours do, so they’re gone: `0001-one.patch`.'],
    ['the types patch was left out', {core: {patches: [patch('0001-one'), patch('9999-generated-types', 'left')]}}, 'The workflow left out our patch `9999-generated-types.patch`. It no longer fits by a change of field names alone, so somebody has to bring it along by hand.'],
    ['somebody changed something by hand', {byHand: ['src/engine/worker.ts']}, 'these differ from `main`: `src/engine/worker.ts`'],
    ['Sable went back', {isBackwards: true}, 'doesn’t come after ours'],
    ['a number of the stores changed', {library: {versions: [{path: 'x', name: 'CURRENT_DB_VERSION', from: '16', to: '17'}]}}, '`CURRENT_DB_VERSION` from `16` to `17`'],
    ['the code of a store changed', {core: {stores: ['crates/sable-core/src/store.rs']}}, '`crates/sable-core/src/store.rs`'],
    ['a package is new', {packages: [{name: 'odd', version: '1.0.0', place: 'registry', how: 'new'}]}, 'New packages: `odd 1.0.0` from `registry`.'],
    ['a package moved', {packages: [{name: 'serde', version: '1.0.0', place: 'git+https://example.org/serde', how: 'moved'}]}, 'from another place than before: `serde 1.0.0` from `git+https://example.org/serde`.'],
    ['a package comes from another commit', {packages: [{name: 'ruma', version: '0.1.0', place: 'git+https://example.org/ruma', how: 'commit', from: '1', to: '2'}]}, 'at another commit: `ruma 0.1.0` from `git+https://example.org/ruma`, `1` to `2`.'],
    ['a package has another content', {packages: [{name: 'serde', version: '1.0.0', place: 'registry', how: 'content'}]}, 'the same version and another content: `serde 1.0.0`'],
    ['what runs while it’s built changed', {core: {running: ['crates/x/build.rs']}}, '`crates/x/build.rs`'],
    ['Rust changed that isn’t compared', {core: {loose: ['crates/decoy/src/lib.rs']}}, 'that the engine could be made of: `crates/decoy/src/lib.rs`.'],
    ['something may reach outside', {library: {reaching: ['crates/x/src/a.rs']}}, 'from outside of what’s compared here: `crates/x/src/a.rs`.'],
  ])('when %s', (_, plan, says) => {
    expect(reasons(plan)).toEqual([expect.stringContaining(says)])
    expect(describe(planOf(plan), about)).toMatch(/^(?:\*\*Not ready\.\*\* .*\n\n)?\*\*The owner has to agree before this goes live:\*\*\n\n- /)
  })

  it.each([
    ['success ', 'passed'], ['failure failed', 'failed'],
    // It never got to the test, or was stopped in the middle.
    ['failure ', 'unfinished'], ['cancelled ', 'unfinished'], ['skipped ', 'unfinished'], ['cancelled failed', 'unfinished'], ['success', 'passed'], ['', 'unfinished'], [undefined, 'unfinished'],
  ])('unless the test with a stored login passed, and it says which: %j', (given, how) => {
    const storedLogin = readStoredLogin(given)
    expect(storedLogin).toBe(how)
    const body = describe(planOf(), {...about, storedLogin})
    const [, says] = /^\*\*Stored login:\*\* (.*)$/m.exec(body)
    const [reason, start] = {passed: [null, 'passed, in'], failed: ['failed.', '**failed.**'], unfinished: ['didn’t run to its end with this very engine.', '**didn’t run to its end with this very engine**, which counts as failed.']}[how]
    expect(says.startsWith(start)).toBe(true)
    expect(reasonsToAsk(planOf(), {storedLogin})).toEqual(reason ? [`The test with a stored login ${reason}`] : [])
    expect(body.includes('This may go live without asking')).toBe(how === 'passed')
    expect(body).toContain(`## Not tested\n\n${{passed: 'Nothing was tried', failed: 'The test with a stored login was tried, and failed.', unfinished: 'Whether somebody stays signed in'}[how]}`)
  })

  it('also if nobody says how the stored login went', () => {
    expect(reasonsToAsk(planOf())).toHaveLength(1)
    expect(describe(planOf(), {...about, storedLogin: undefined})).toMatch(/^\*\*The owner has to agree[^]*^\*\*Stored login:\*\* \*\*didn’t run/m)
  })

  it('says it of a patch about keys, by its name or by what it changes', () => {
    const says = (name, text) => reasons({core: {patches: [patch(name, 'conflict', {files: [], ...(text && {text})})]}})[0].includes('It’s about keys')
    expect(says('0001-one')).toBe(false)
    expect(says('0004-never-delete-a-backup-unasked')).toBe(true)
    expect(says('0001-one', 'diff --git a/crates/sable-core/src/api/encryption.rs b/crates/sable-core/src/api/encryption.rs\n')).toBe(true)
  })
})

group('the pull request', () => {
  it('says the reasons before its first heading, the short ones first, and short enough for the group chat', () => {
    const long = Array.from({length: 40}, (_, i) => `crates/${'x'.repeat(300)}/${i}.rs`)
    const every = {files: 1, outside: long, running: long, stores: long, loose: long, reaching: long, versions: long.map(name => ({name, from: name, to: name})), commits: long}
    const patches = [patch('0001-key', 'conflict', {files: long}), ...long.map((_, i) => patch(`${i}-key`, i % 2 ? 'merged' : 'taken'))]
    const plan = planOf({isBackwards: true, byHand: long, core: {...every, patches}, library: every, packages: ['new', 'moved', 'commit', 'content'].flatMap(how => long.map((name, i) => ({name, version: `${i}.0.0`, place: name, how, from: 'a'.repeat(40), to: 'b'.repeat(40)})))})
    const body = describe(plan, {...about, storedLogin: 'failed'})
    const [quoted] = body.split('\n## ')
    expect(quoted).toMatch(/^\*\*The owner has to agree before this goes live:\*\*\n\n- The test with a stored login failed\.\n- Sable’s newest commit doesn’t come after ours/)
    expect(quoted).toContain('and 37 more.\n')
    // With 140 characters for a name, only somebody who wants to be cut off gets there.
    const usual = describe(JSON.parse(JSON.stringify(plan).replaceAll('x'.repeat(300), 'sable-core/src/some-file')), {...about, storedLogin: 'failed'})
    expect(usual.split('\n## ')[0].length).toBeLessThan(6000)
    // All of them, for who reads it.
    const [, rest] = usual.split('## To read before this goes live')
    for (const how of ['New packages', 'Packages from another place than before']) expect(rest).toMatch(new RegExp(`^\\*\\*${how}:\\*\\* .*39\\.0\\.0`, 'm'))
    expect(quoted).not.toContain('**Checks:**')
  })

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

  it('says what the workflow did with the types patch', () => {
    const says = (types, more = {}) => /^\*\*Our patches:\*\* (.*)$/m.exec(describe(planOf({core: {patches: [patch('0001-one'), types]}, ...more}), about))[1]
    expect(says(CARRIED)).toBe('In `9999-generated-types.patch`, the workflow itself changed which fields Sable’s events have, and nothing else: `shares` is new. Our additions are the same as before.')
    expect(says({...CARRIED, removed: ['old']})).toContain('nothing else: `shares` is new, `old` is gone.')
    expect(says(CARRIED, {byHand: ['src/x.ts']})).toMatch(/ That’s what the workflow found by itself\. Somebody else’s commits may have changed it since\.$/)
    // It was left out, so nothing was built, unless somebody repaired it.
    const left = planOf({state: 'conflict', core: {patches: [patch('0001-one'), patch('9999-generated-types', 'left')]}})
    expect(describe(left, {...about, built: undefined})).toMatch(/^\*\*Not ready\.\*\* Our patch `9999-generated-types\.patch` was left out, [^\n]*nothing was built/)
    expect(describe(left, about)).not.toContain('Not ready')
    // One that wasn't tried may still fit.
    const stuck = [patch('0001-one', 'conflict', {files: []}), patch('9999-generated-types', 'left', {isUntried: true})]
    expect(reasonsToAsk(planOf({core: {patches: stuck}}), options)[1]).toBe('The workflow left out our patch `9999-generated-types.patch` without trying it, because one before it doesn’t fit.')
  })

  it('names packages with a new version, which are no reason to ask', () => {
    const plan = planOf({packages: [{name: 'serde', version: '1.1.0', place: 'registry', how: 'version'}]})
    expect(reasonsToAsk(plan, options)).toEqual([])
    expect(describe(plan, about)).toContain('**Packages with a new version:** `serde 1.1.0`.')
  })

  it('says how to compare what was built, without their server', () => {
    expect(describe(planOf(), about)).toContain(`\ngit -C .local/engine/update/core.git diff --text ${before.commit} ${'a'.repeat(40)} -- 'crates/x'\n`)
    const body = describe(planOf({core: {outside: ['src/app.ts', 'crates/decoy/src/lib.rs']}}), about)
    expect(body).toContain('2 more files that changed outside of what’s compared here')
    expect(body).toContain('In Rust: `crates/decoy/src/lib.rs`.')
    expect(describe(planOf(), about)).toContain(`https://git.sable.moe/SableClient/sable-next/compare/${before.commit}..${'a'.repeat(40)}`)
  })

  it('writes what others wrote only as code', () => {
    const odd = '`@stranger` [x](https://example.org)\n# title #12'
    const body = describe(planOf({
      core: {outside: [`${odd}.rs`], stores: [odd], versions: [{name: odd, from: odd, to: odd}], commits: [odd], patches: [patch('0001-one', 'conflict', {files: [odd]})]}, packages: ['new', 'version'].map(how => ({name: odd, version: odd, place: odd, how})),
    }), {...about, built: undefined})
    expect(body).toContain('stranger')
    expect(body.replace(/^```bash\n.*\n```$/gm, '').replace(/`[^`\n]*`/g, '')).not.toMatch(/stranger|example|#12/)
  })

  it('gets the result of the checks, and keeps the rest', () => {
    const body = describe(planOf(), about)
    const run = {conclusion: 'failure', html_url: 'https://github.com/x', head_sha: 'b'.repeat(40)}
    const says = sayResult(run, [{name: 'rest', conclusion: 'success'}, {name: 'webkit 1/3', conclusion: 'failure'}, {name: 'check', conclusion: 'failure'}])
    expect(says).toBe('**[failed](https://github.com/x)** for `bbbbbbbbbb`: webkit 1/3.')
    const lines = body.split('\n')
    expect(withChecks(body, says).split('\n')).toEqual(lines.map(line => (line.startsWith('**Checks:**') ? `**Checks:** ${says}` : line)))
    expect(sayResult({...run, conclusion: 'success'}, [])).toBe('[all passed](https://github.com/x) for `bbbbbbbbbb`.')
  })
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
    // Only these two run what was built.
    expect(jobs.filter(job => job.includes('engine-build.mjs')).map(job => job.split(':')[0])).toEqual(['build'])
    expect(jobs.filter(job => job.includes('test:stored-login')).map(job => job.split(':')[0])).toEqual(['stored-login'])
    expect(jobCalled('stored-login')).toMatch(/^ {4}permissions: \{\}$/m)
    for (const name of ['build', 'stored-login']) expect(jobCalled(name)).not.toContain('github.token')
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(workflow.match(/actions\/checkout@/g).length)
  })

  it('tries the very bundle that it offers, and takes the result from GitHub', () => {
    for (const name of ['stored-login', 'offer']) {
      expect(jobCalled(name)).toContain('          artifact-ids: ${{ needs.build.outputs.artifact }}\n')
      expect(jobCalled(name)).toContain('          SHA256: ${{ needs.build.outputs.sha256 }}\n')
    }
    expect(jobCalled('stored-login')).toMatch(/lock\.json\) {2}\$live" \| sha256sum --check --strict\n +echo "\$SHA256 {2}\$new" \| sha256sum --check --strict\n.*cmp .*\n +pnpm test:stored-login "\$live" "\$new" chromium webkit\n/)
    // Also when one of them failed, or nobody would hear of it.
    expect(jobCalled('offer')).toMatch(/^ {4}needs: \[look, build, stored-login\]\n.*\n {4}if: \$\{\{ !cancelled\(\) && needs\.look\.outputs\.artifact && /m)
    expect(jobCalled('offer')).toContain('          STORED_LOGIN: ${{ needs.stored-login.result }} ${{ needs.stored-login.outputs.ended }}\n')
    expect(workflow).not.toContain('continue-on-error')
  })

  it('puts what was built where nothing is run from', () => {
    for (const name of ['stored-login', 'offer']) expect(jobCalled(name)).toContain('          path: ${{ runner.temp }}/built\n')
  })

  it('takes what was found from the job that found it, not by a name that the build could give away again', () => {
    for (const name of ['build', 'offer']) expect(jobCalled(name)).toContain('artifact-ids: ${{ needs.look.outputs.artifact }}')
  })

  it('writes only from main', () => {
    for (const job of jobs.filter(each => /^ {6}[\w-]+: write\b/m.test(each))) expect(job).toMatch(/^ {4}if: .*github\.ref == 'refs\/heads\/main'/m)
  })
})
