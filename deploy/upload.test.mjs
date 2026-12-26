// @vitest-environment node
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {COPIED} from './deploy.mjs'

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
  server = createServer((request, response) => {
    const path = request.url.split('?')[0]
    asked.push(`${request.method} ${path}`)
    const deployed = join(folder, 'live', path)
    const found = pages[path] ?? (path.startsWith('/source/') || !existsSync(deployed) ? null : readFileSync(deployed))
    response.writeHead(found === null && path.startsWith('/source/') ? 404 : 200, {'content-type': found === null ? 'text/html' : 'application/octet-stream'})
    response.end(request.method === 'HEAD' ? undefined : found ?? '<html>')
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
  put('dist/version.txt', 'new\n')
  // Stands in for Wrangler: what's in dist/ is live afterwards.
  put('wrangler', '#!/bin/sh\necho "$@" > arguments\nrm -rf live && cp -R dist live\n')
  chmodSync(join(folder, 'wrangler'), 0o755)
})
afterEach(() => {
  server.close()
  rmSync(folder, {recursive: true, force: true})
})

const upload = () => new Promise(done => {
  const child = spawn('node', [resolve('deploy/upload.mjs'), './wrangler', url], {cwd: folder})
  let said = ''
  child.stderr.on('data', text => (said += text))
  child.on('close', code => done({code, said}))
})
const live = path => readFileSync(join(folder, 'live', path), 'utf8')

describe('uploading a release', () => {
  it('adds the large files, from the live app where it has them', async () => {
    release(file('speech/x/a.bin', 'aaa'), file('speech/x/b.bin', 'bbb'))
    Object.assign(pages, {'/speech/x/a.bin': 'aaa', '/source/speech/x/b.bin': 'bbb'})
    expect(await upload()).toMatchObject({code: 0})
    expect([live('speech/x/a.bin'), live('speech/x/b.bin'), live('version.txt')]).toEqual(['aaa', 'bbb', 'new\n'])
    expect(asked).not.toContain('GET /source/speech/x/a.bin')
    expect(readFileSync(join(folder, 'arguments'), 'utf8')).toBe('deploy out/index.js --no-bundle --config wrangler.jsonc\n')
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

  it('doesn’t download what’s here already', async () => {
    release(file('speech/a.bin', 'aaa'))
    put('.local/speech/a.bin', 'aaa')
    expect((await upload()).code).toBe(0)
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
    expect(await findMissing(url, 'new', downloads)).toBeNull()
  })
})

// A step that only one of them has goes missing in the other: that's how a deploy would once have
// taken the speech model away.
describe('the two ways of deploying', () => {
  const workflow = readFileSync('deploy/.github/workflows/deploy.yml', 'utf8')
  const jobs = Object.fromEntries(workflow.split(/^ {2}(?=\w+:$)/m).slice(1).map(job => [job.split(':', 1)[0], job]))
  const commandsOf = job => [...jobs[job].matchAll(/^ {6}(?:- | {2})run: (?:\|\n((?: {10}.*\n)+)|(.*)\n)/gm)].map(([, block, line]) => (block ?? line).trim())

  it('consist of the same two steps', () => {
    expect(commandsOf('build').slice(2)).toEqual(['pnpm install --frozen-lockfile', 'pnpm exec playwright install --with-deps chromium webkit', 'pnpm release'])
    expect(commandsOf('upload').join('\n')).toMatch(/upload\.mjs \S+wrangler "\$APP"$/)
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.release).toBe('node scripts/release.mjs')
    const [, afterCheck] = readFileSync('scripts/deploy.mjs', 'utf8').split('\n}\n')
    expect(afterCheck.split('\n').filter(line => line && !line.startsWith('//'))).toEqual([
      "execFileSync('node', ['scripts/release.mjs'], {stdio: 'inherit'})",
      expect.stringMatching(/^await upload\('node_modules\/\.bin\/wrangler', 'https:[^']+'\)$/),
    ])
  })

  it('goes on only with a commit, and lets no code from achat see a key', () => {
    const steps = jobs.build.split(/^ {6}- /m).slice(1)
    expect(steps[0]).toContain('"$SHA" =~ ^[0-9a-f]{40}$')
    const engine = steps.findIndex(step => step.startsWith('run: node engine.mjs achat'))
    expect(steps.findLastIndex(step => step.includes('secrets.'))).toBe(engine)
    expect(steps.slice(0, engine).filter(step => step.startsWith('run:'))).toHaveLength(1)
  })

  it('turns off commands in the log wherever text from others could be in it', () => {
    for (const [job, script] of [['decide', 'deploy.mjs decide'], ['upload', 'upload.mjs'], ['report', 'deploy.mjs report']]) {
      const command = commandsOf(job).find(text => text.includes(script))
      expect(command).toMatch(/^echo "::stop-commands::\$\(openssl rand -hex 32\)"\n/)
    }
  })

  it('notice when the copy in achat-deploy is behind, whichever file it is', () => {
    const files = readdirSync('deploy', {recursive: true, withFileTypes: true}).filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name).slice('deploy/'.length)).filter(path => !path.includes('node_modules/') && !/^README\.md$|^\.gitignore$|\.test\.mjs$/.test(path))
    expect(files.sort()).toEqual([...COPIED].sort())
  })
})
