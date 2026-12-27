// @vitest-environment node
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import worker from '../worker/index'
import {createWorld, PAGE, type World} from '../worker/claude/world.testing'
import host from './host'

const ACHAT = 'https://achat.example'
let world: World
beforeEach(async () => {
  world = await createWorld()
  world.env.ASSETS = {fetch: async (from: RequestInfo | URL) => new Response(`the file ${new URL(String(from instanceof Request ? from.url : from)).pathname}`, {headers: {'content-type': 'text/plain'}})}
})
afterEach(() => vi.unstubAllGlobals())

const achat = {fetch: (request: Request) => worker.fetch(request, world.env)}
const reply = async (response: Response) => ({status: response.status, text: await response.text(), passkeys: /publickey-credentials-get=\((\w*)\)/.exec(response.headers.get('permissions-policy') ?? '')?.[1]})
/** As a browser reaches the page's own address. */
const there = async (path: string, init?: RequestInit) => reply(await host.fetch(new Request(PAGE + path, init), {ACHAT: achat}))
const atAchat = async (path: string, init?: RequestInit) => reply(await achat.fetch(new Request(ACHAT + path, init)))
const asked = (origin: string): RequestInit => ({method: 'POST', body: '{"pull":7}', headers: {origin}})

it('shows the page at an address of its own, and answers it there', async () => {
  expect(await there('7')).toEqual({status: 200, text: 'the file /merge/page.txt', passkeys: 'self'})
  expect(await there('page.js')).toEqual({status: 200, text: 'the file /merge/page.js', passkeys: 'self'})
  expect(await there('open', asked(new URL(PAGE).origin))).toMatchObject({status: 404, text: expect.stringContaining('I know nothing about such a pull request')})
})

it('answers only itself', async () => {
  for (const origin of [ACHAT, 'https://evil.example', 'null']) expect(await there('open', asked(origin))).toMatchObject({status: 404, text: ''})
})

// Whatever is at the page's address may ask for its passkeys, and could keep a page of its own there.
it('has nothing of achat’s at that address, nor a list of others that may use its passkeys', async () => {
  for (const path of ['', 'index.html', 'sw.js', 'start.js', 'version.txt', 'assets/index-1.js', 'push/key', 'claude/room', 'share', 'merge/7', '.well-known/webauthn', '../sw.js', '%2e%2e/sw.js', '..%2fsw.js', '/sw.js', '..\\sw.js'])
    expect([path, await there(path)]).toEqual([path, {status: 404, text: '', passkeys: 'self'}])
})

it('isn’t at achat’s address, where no window may ask for a passkey', async () => {
  const gone = {status: 404, text: 'There’s nothing here.', passkeys: ''}
  for (const path of ['7', 'devices', 'add', 'page.js', 'page.txt', '']) expect([path, await atAchat(`/merge/${path}`)]).toEqual([path, gone])
  for (const path of ['open', 'act', 'add']) for (const origin of [ACHAT, new URL(PAGE).origin]) expect([path, await atAchat(`/merge/${path}`, asked(origin))]).toEqual([path, gone])
})

it('is where achat’s Worker says it is', () => {
  const settings = (path: string) => readFileSync(path, 'utf8').replace(/^\s*\/\/.*$/gm, '')
  const {name, services} = JSON.parse(settings('merge/wrangler.jsonc'))
  const {name: app, vars} = JSON.parse(settings('wrangler.jsonc'))
  expect(vars.MERGE_PAGE).toBe(`https://${name}.vlad-ccc.workers.dev/`)
  expect(services).toEqual([{binding: 'ACHAT', service: app}])
})
