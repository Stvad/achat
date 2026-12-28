// @vitest-environment node
import {expect, it, vi} from 'vitest'
import {createTestDatabase} from '../worker/database.testing'
import {HEADERS, serve} from './serve'

const main = {show: vi.fn(async () => null), merge: vi.fn(async () => null), tell: vi.fn(async () => {}), refused: vi.fn(async () => {})}
const door = {page: 'https://merge.example/', db: createTestDatabase().db, main, now: 0, later: () => {}}
const files: Record<string, [string, string]> = {'page.txt': ['the page', 'text/plain'], 'page.js': ['the code', 'text/javascript'], 'page.css': ['the looks', 'text/css']}
const ask = async (path: string, {built = files, method = 'GET'} = {}) => {
  const fetched = vi.fn(async (url: string) => {
    // As Cloudflare does, the app's page for what isn't there.
    const [text, type] = built[url.slice('https://achat/merge/'.length)] ?? ['the app', 'text/html']
    return new Response(text, {headers: {'content-type': type, 'content-security-policy': 'of the app'}})
  })
  const response = await serve(door, path, new Request(`https://merge.example/${path}`, {method, ...(method === 'POST' && {body: '{"pull":1}', headers: {origin: 'https://merge.example'}})}), {fetch: fetched})
  return {status: response.status, text: await response.text(), headers: Object.fromEntries(response.headers), fetched}
}

it('shows the page at each of its addresses, always with its own headers', async () => {
  for (const path of ['7', 'devices', 'add', 'page.js', 'page.css', 'nothing']) {
    const {headers} = await ask(path)
    expect(headers).toMatchObject(Object.fromEntries(Object.entries(HEADERS).map(([name, value]) => [name.toLowerCase(), value])))
  }
  for (const path of ['7', 'devices', 'add']) expect(await ask(path)).toMatchObject({status: 200, text: 'the page', headers: {'content-type': 'text/html; charset=utf-8'}})
  expect(await ask('page.js')).toMatchObject({status: 200, text: 'the code', headers: {'content-type': 'text/javascript; charset=utf-8'}})
})

it('shows nothing else, and never the app, also if the build left something out', async () => {
  for (const path of ['', 'page.txt', 'index.html', '7/', '7/page.js', '../index.html', '-7', 'x7', 'sw.js']) expect([path, (await ask(path)).status]).toEqual([path, 404])
  for (const path of ['7', 'page.js', 'page.css']) expect(await ask(path, {built: {}})).toMatchObject({status: 503, text: ''})
})

it('passes on what the page asks', async () => {
  const {status, text, fetched} = await ask('open', {method: 'POST'})
  expect([status, JSON.parse(text)]).toEqual([404, {problem: expect.stringContaining('no')}])
  expect(main.show).toHaveBeenCalledWith(1)
  expect(fetched).not.toHaveBeenCalled()
})
