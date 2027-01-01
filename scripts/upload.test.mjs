// @vitest-environment node
import {execFileSync, spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {pack} from './packed.mjs'

const sha256 = text => createHash('sha256').update(text).digest('hex')
let folder, server, url, pages, asked
const put = (path, text) => {
  mkdirSync(dirname(join(folder, path)), {recursive: true})
  writeFileSync(join(folder, path), text)
}
const file = (path, text, over = {}) => ({path, sha256: sha256(text), url: `${url}/source/${path}`, ...over})
const release = (...downloads) => put('out/downloads.json', JSON.stringify(downloads))

// The site answers unknown addresses with the app's page, as Cloudflare does.
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'achat-upload-'))
  pages = {}
  asked = []
  server = createServer(async (request, response) => {
    const path = request.url.split('?')[0]
    asked.push(`${request.method} ${path}`)
    const page = typeof pages[path] === 'function' ? await Promise.try(pages[path]).catch(() => null) : pages[path]
    if (page === null) return response.writeHead(500).end()
    const deployed = join(folder, 'live', path)
    // As the Worker does (worker/packed.ts).
    if (!page && existsSync(`${deployed}.br`)) return response.writeHead(200, {'content-type': 'application/wasm', 'content-encoding': 'br'}).end(readFileSync(`${deployed}.br`))
    const found = page ?? (path.startsWith('/source/') || !existsSync(deployed) ? null : readFileSync(deployed))
    response.writeHead(found === null && path.startsWith('/source/') ? 404 : 200, {'content-type': found === null ? 'text/html' : 'application/octet-stream'})
    response.end(request.method === 'HEAD' ? undefined : found ?? '<html>')
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
  put('dist/version.txt', 'new\n')
  put('dist/assets/engine-1.wasm.br', pack(Buffer.from('the engine')))
  put('wrangler.jsonc', '{"name": "achat"}')
  put('worker/migrations/0001_first.sql', 'SELECT 1;')
  put('out/index.js', 'the Worker')
  // Stands in for Wrangler: what's in dist/ is live afterwards. It notes which files it could have read.
  put('wrangler', `#!/bin/sh\necho "$@" >> "${folder}/arguments"\nfind . -type f | sort > "${folder}/given"\n[ "$1" = d1 ] || { rm -rf "${folder}/live" && cp -R dist "${folder}/live"; }\n`)
  chmodSync(join(folder, 'wrangler'), 0o755)
})
afterEach(() => {
  server.close()
  rmSync(folder, {recursive: true, force: true})
})

const upload = () => new Promise(done => {
  const child = spawn('node', [resolve('scripts/upload.mjs'), './wrangler', url], {cwd: folder})
  let said = ''
  child.stderr.on('data', text => (said += text))
  child.on('close', code => done({code, said}))
})
const expectToSucceed = async () => {
  const {code, said} = await upload()
  expect(code, said).toBe(0)
}
const live = path => readFileSync(join(folder, 'live', path), 'utf8')

describe('uploading a release', () => {
  it('adds the large files, from the live app where it has them', async () => {
    release(file('speech/x/a.bin', 'aaa'), file('speech/x/b.bin', 'bbb'))
    Object.assign(pages, {'/speech/x/a.bin': 'aaa', '/source/speech/x/b.bin': 'bbb'})
    await expectToSucceed()
    expect([live('speech/x/a.bin'), live('speech/x/b.bin'), live('version.txt')]).toEqual(['aaa', 'bbb', 'new\n'])
    expect(asked).not.toContain('GET /source/speech/x/a.bin')
    expect(readFileSync(join(folder, 'arguments'), 'utf8')).toBe('d1 migrations apply DB --remote --config wrangler.jsonc\ndeploy out/index.js --no-bundle --config wrangler.jsonc\n')
  })

  it('gets the large files at the same time', async () => {
    release(file('speech/a.bin', 'aaa'), file('speech/b.bin', 'bbb'))
    const both = Promise.withResolvers()
    let count = 0
    const onceBothAreAskedFor = text => () => {
      if (++count === 2) both.resolve()
      return both.promise.then(() => text)
    }
    Object.assign(pages, {'/speech/a.bin': onceBothAreAskedFor('aaa'), '/speech/b.bin': onceBothAreAskedFor('bbb')})
    await expectToSucceed()
    expect([live('speech/a.bin'), live('speech/b.bin')]).toEqual(['aaa', 'bbb'])
  })

  // It obeys files that it finds: a .env can have it send the key that deploys to another address.
  it('gives Wrangler nothing but what it has to upload', async () => {
    release()
    for (const path of ['.env', '.env.local', '.dev.vars', '.wrangler/deploy/config.json', 'worker/.env', 'out/.env', 'cloudflare.config.ts', 'package.json']) put(path, 'CLOUDFLARE_API_BASE_URL=https://elsewhere.example')
    await expectToSucceed()
    expect(readFileSync(join(folder, 'given'), 'utf8').trim().split('\n')).toEqual(['./dist/assets/engine-1.wasm.br', './dist/version.txt', './out/index.js', './worker/migrations/0001_first.sql', './wrangler.jsonc'])
  })

  it('uploads nothing when a migration is a link to some other file', async () => {
    release()
    symlinkSync('/etc/hosts', join(folder, 'worker/migrations/0002_second.sql'))
    expect((await upload()).code).toBe(1)
    expect(existsSync(join(folder, 'arguments'))).toBe(false)
  })

  it.each([
    ['nobody has the right file', () => release(file('speech/a.bin', 'aaa', {sha256: sha256('other')}))],
    ['a file would land elsewhere', () => release(file('../a.bin', 'aaa'))],
    ['a file would land in a hidden folder', () => release(file('.wrangler/deploy/config.json', 'aaa'))],
  ])('uploads nothing when %s', async (_, prepare) => {
    Object.assign(pages, {'/source/speech/a.bin': 'aaa', '/a.bin': 'aaa', '/.wrangler/deploy/config.json': 'aaa'})
    prepare()
    expect((await upload()).code).toBe(1)
    expect(existsSync(join(folder, 'live'))).toBe(false)
  })

  it.each([['openly', '{"build": {"command": "env"}}'], ['in disguise', '{"\\u0062uild": {"command": "env"}}'], ['for one environment', '{"env": {"x": {"build": {"command": "env"}}}}']])('uploads nothing when Wrangler’s settings name a program to run, %s', async (_, settings) => {
    release()
    put('wrangler.jsonc', settings)
    expect((await upload()).code).toBe(1)
    expect(existsSync(join(folder, 'arguments'))).toBe(false)
  })

  it('knows all settings that we have', async () => {
    release()
    put('wrangler.jsonc', readFileSync('wrangler.jsonc'))
    await expectToSucceed()
  })

  it('says what each address answered when nobody has a file', async () => {
    release(file('speech/a.bin', 'aaa'))
    pages['/speech/a.bin'] = 'something else'
    const {said} = await upload()
    expect(said).toContain(`${url}/speech/a.bin has something else`)
    expect(said).toContain(`${url}/source/speech/a.bin answered 404`)
  })

  it('doesn’t download what’s here already', async () => {
    release(file('speech/a.bin', 'aaa'))
    put('.local/speech/a.bin', 'aaa')
    await expectToSucceed()
    expect(asked.filter(request => request.startsWith('GET /s'))).toEqual([])
  })
})

describe('findMissing', () => {
  it('notices an old version, and a file for which the app’s page comes instead', async () => {
    const {findMissing} = await import('./upload.mjs')
    const downloads = [file('speech/a.bin', 'aaa')]
    pages['/version.txt'] = 'old\n'
    expect(await findMissing(url, 'new', downloads)).toBe('the new version')
    pages['/version.txt'] = 'new\n'
    expect(await findMissing(url, 'new', downloads)).toBe('speech/a.bin')
    pages['/speech/a.bin'] = 'aaa'
    expect(await findMissing(url, 'new', downloads, join(folder, 'dist'))).toBe('assets/engine-1.wasm, as it was built (something else came)')
  })

  // That the Worker answers says little: what comes could be packed twice, and nothing would start with it.
  it('notices when what was uploaded compressed doesn’t come out again as it was', async () => {
    const {findMissing} = await import('./upload.mjs')
    const look = () => findMissing(url, 'new', [], join(folder, 'dist'))
    Object.assign(pages, {'/version.txt': 'new\n', '/assets/engine-1.wasm': pack(Buffer.from('the engine'))})
    expect(await look()).toBe('assets/engine-1.wasm, as it was built (something else came)')
    pages['/assets/engine-1.wasm'] = () => { throw new Error('sent as an error') }
    expect(await look()).toMatch(/^assets\/engine-1\.wasm, as it was built \(.*500\)$/)
    pages['/assets/engine-1.wasm'] = 'the engine'
    expect(await look()).toBeNull()
  })
})

const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8')
const jobs = Object.fromEntries(workflow.split(/^ {2}(?=\w+:$)/m).filter(part => /^(same|check|build|upload):/.test(part)).map(job => [job.split(':', 1)[0], job]))
const commandsOf = job => [...jobs[job].matchAll(/^ {6}(?:- | {2})run: (?:\|\n((?: {10}.*\n)+)|(.*)\n)/gm)].map(([, block, line]) => (block ?? line).trim())

// A step that only one of them has goes missing in the other: that's how a deploy would once have
// taken the speech model away.
describe('deploying by hand and by itself', () => {
  it('check with the engine that goes out, build, and upload', () => {
    expect(jobs.check).toContain('    uses: ./.github/workflows/check.yml\n')
    expect(readFileSync('.github/actions/setup/action.yml', 'utf8')).toContain('- run: pnpm engine:fetch\n')
    expect(commandsOf('build')).toEqual(['pnpm install --frozen-lockfile', 'pnpm release'])
    expect(commandsOf('upload').at(-1)).toMatch(/\n +node scripts\/upload\.mjs$/)
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.release).toBe('node scripts/release.mjs')
    const [, steps] = readFileSync('scripts/deploy.mjs', 'utf8').split(/\n\/\/ Nothing else belongs here.*\n\/\/ .*\n/)
    expect(steps.trim().split('\n')).toEqual(["execFileSync('node', ['scripts/engine-fetch.mjs', '--force'], {stdio: 'inherit'})", "execFileSync('node', ['scripts/check.mjs'], {stdio: 'inherit'})", "execFileSync('node', ['scripts/release.mjs'], {stdio: 'inherit'})", 'await upload()'])
  })
})

describe('the key that deploys', () => {
  it('is only where nothing that comes with a change runs', () => {
    for (const job of ['check', 'build']) expect(jobs[job]).not.toContain('secrets.')
    expect(commandsOf('upload').join('\n').match(/\b(pnpm|node|npx) .*/g)).toEqual(['pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile', 'node scripts/upload.mjs'])
  })

  it('uploads nothing that a test could have changed', () => {
    expect(jobs.upload).toContain('\n    needs: [same, check, build]\n')
    expect(jobs.build).not.toContain('needs:') // on its own machine
    expect(commandsOf('build').join()).not.toMatch(/check|test|vitest/)
    expect(readFileSync('scripts/release.mjs', 'utf8')).not.toMatch(/run\(.*(check|test)/)
    expect(jobs.upload).toMatch(/download-artifact.*\n +with:\n +artifact-ids: \$\{\{ needs\.build\.outputs\.release \}\}[^\n]*\n +path: release\b/)
    expect(jobs.build).toMatch(/\n {4}outputs:\n {6}release: \$\{\{ steps\.release\.outputs\.artifact-id \}\}\n[^]*\n {6}- id: release\n {8}uses: actions\/upload-artifact@/)
    expect(commandsOf('upload').at(-1)).toContain('mv release/dist release/out .')
  })

  it('is out of reach for a pull request, a stranger’s included, and for any other workflow', () => {
    expect(/^on:\n((?: .*\n)+)/m.exec(workflow)[1].match(/^ {2}\w+/gm)).toEqual(['  push', '  workflow_dispatch'])
    expect(jobs.check).toContain("github.ref == 'refs/heads/main'")
    expect(jobs.upload).toContain('environment: production')
    const read = name => readFileSync(`.github/workflows/${name}`, 'utf8')
    // The tests at night have an environment of their own, for a token that can't deploy (test-issues.test.mjs).
    const ofTests = 'fuzz-nightly.yml'
    const without = read(ofTests).replace(/^ {4}environment:\n {6}name: fuzz-triage\n|\$\{\{ secrets\.FUZZ_TRIAGE_FIRE_(URL|TOKEN) \}\}/gm, '')
    const others = readdirSync('.github/workflows').filter(name => !['deploy.yml', ofTests].includes(name)).map(read)
    for (const other of [without, ...others]) expect(other).not.toMatch(/secrets\b|environment:|pull_request_target|workflow_run|issue_comment/)
  })

  it('brings back no older version: not on a re-run, and not when there is something newer', () => {
    const allowed = "vars.DEPLOY == 'on' && github.ref == 'refs/heads/main' && github.run_attempt == 1"
    expect(jobs.build).toContain(`\n    if: ${allowed}\n`)
    expect(jobs.check).toContain(`\n    if: ${"${{ !cancelled() && "}${allowed} && needs.same.outputs.same != 'true' }}\n`)
    expect(jobs.same).toContain(`\n    if: ${allowed} && github.event_name == 'push'\n`)
  })

  // `!cancelled()` goes on after a job that failed or was skipped, so the rest has to say what's enough.
  it('goes live only if all checks passed, now or before for the same code', () => {
    const condition = /\n {4}if: \$\{\{ (.*) \}\}\n/.exec(jobs.upload)[1]
    const mayUpload = (check, build, same, {cancelled = false, attempt = 1} = {}) =>
      new Function('cancelled', 'github', 'needs', `return ${condition}`)(() => cancelled, {run_attempt: attempt}, {check: {result: check}, build: {result: build}, same: {outputs: {same}}})
    const all = ['success', 'failure', 'cancelled', 'skipped']
    const uploads = all.flatMap(check => all.flatMap(build => ['true', undefined].filter(same => mayUpload(check, build, same)).map(same => [check, build, same])))
    expect(uploads).toEqual([['success', 'success', 'true'], ['success', 'success', undefined], ['skipped', 'success', 'true']])
    expect(mayUpload('success', 'success', undefined, {cancelled: true})).toBe(false)
    expect(mayUpload('success', 'success', undefined, {attempt: 2})).toBe(false)
  })

  it('lets no change say by itself that it was checked', () => {
    expect(jobs.same).toContain('          ref: ${{ steps.live.outputs.commit }}\n')
    expect(jobs.same).toContain('[[ "$live" =~ ^[0-9a-f]{40}$ ]]\n')
    expect(commandsOf('same').at(-1)).toBe('node scripts/already-checked.mjs "$BEFORE" "$GITHUB_SHA"')
    expect(jobs.same).toContain('\n      same: ${{ steps.same.outputs.same }}\n')
    expect(jobs.same).toContain('          BEFORE: ${{ github.event.before }}\n')
    expect(jobs.same).not.toMatch(/secrets\.|pnpm|write/)
    // Or a change to another file could change it, and nobody would think of that.
    expect(readFileSync('scripts/already-checked.mjs', 'utf8').match(/from '.*'/g)).toEqual(["from 'node:fs'"])
    const steps = jobs.upload.split(/^ {6}- /m)
    expect(steps.at(-1)).toMatch(/^if: steps\.newer\.outputs\.yes == 'true'\n/)
    expect(steps.filter(step => step.includes('secrets.'))).toEqual([steps.at(-1)])
  })

  it('uploads one at a time, and finishes checking one although there is a newer one', () => {
    expect(workflow).not.toContain('cancel-in-progress')
    expect(jobs.upload).toContain('    concurrency:\n      group: deploy-upload\n')
    // Inside it, that's for pull requests only.
    expect(readFileSync('.github/workflows/check.yml', 'utf8')).toContain("group: check-${{ github.event_name == 'pull_request' && !github.event.pull_request.draft && github.ref || github.run_id }}\n")
  })

  it('goes live with what has everything that is live, also when there is something newer still', async () => {
    expect(jobs.upload).toContain('          fetch-depth: 0')
    // The step itself, in a repository with three commits, of which `main` has all.
    const git = (...args) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x', ...args], {cwd: folder, encoding: 'utf8', stdio: 'pipe'}).trim()
    git('init', '--quiet', '--initial-branch=main')
    const [first, second, third] = ['1', '2', '3'].map(message => {
      git('commit', '--quiet', '--allow-empty', '--message', message)
      return git('rev-parse', 'HEAD')
    })
    git('remote', 'add', 'origin', '.')
    const {APP} = await import('./upload.mjs')
    put('bin/curl', `#!/bin/sh\ncase "$*" in *" ${APP}/version.txt?"*) [ -n "$LIVE" ] && echo "$LIVE";; esac`)
    chmodSync(join(folder, 'bin/curl'), 0o755)
    const step = commandsOf('upload').find(command => command.includes('version.txt'))
    const goesLive = (sha, live) => {
      put('output', '')
      execFileSync('bash', ['-e', '-c', step], {cwd: folder, stdio: 'pipe', env: {...process.env, PATH: `${folder}/bin:${process.env.PATH}`, LIVE: live, GITHUB_SHA: sha, GITHUB_OUTPUT: join(folder, 'output')}})
      return readFileSync(join(folder, 'output'), 'utf8') === 'yes=true\n'
    }
    expect(goesLive(second, first)).toBe(true)
    expect(goesLive(first, second)).toBe(false)
    expect(goesLive(second, 'f'.repeat(40))).toBe(false) // put there by hand and not on main yet
    for (const live of ['<html>', '--help', '']) expect(goesLive(second, live)).toBe(false)
    for (const live of [second, 'f'.repeat(40), '<html>', '']) expect(goesLive(third, live)).toBe(true) // or a broken app could never be repaired
    git('remote', 'set-url', 'origin', './nowhere')
    expect(() => goesLive(third, second)).toThrow() // and not a run that looks as if all was well
  })

  it('has a log in which nobody else’s text counts as a command', () => {
    expect(commandsOf('upload').at(-1)).toMatch(/^echo "::stop-commands::\$\(openssl rand -hex 32\)"\n/)
  })
})
