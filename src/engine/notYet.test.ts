import {expect, it, vi} from 'vitest'
import '../../public/sw/deliveries.js'
import {watchNotYet as watch, type AskForFile} from './notYet'

const {askForFile} = globalThis as unknown as {askForFile: AskForFile}
const watchNotYet = (send: typeof fetch) => watch(send, askForFile, async server => server === 'one.example')

const DOWNLOAD = 'https://one.example/_matrix/client/v1/media/download/one.example/abc?allow_redirect=true'
const no = (errcode: string) => () => Response.json({errcode}, {status: 504})

it('knows which files aren’t there yet, until they are', async () => {
  let answer = no('M_NOT_YET_UPLOADED')
  const {fetch, isMissing} = watchNotYet(async () => answer())
  const response = await fetch(new Request(DOWNLOAD))
  expect(await response.json(), 'the engine still gets it all').toEqual({errcode: 'M_NOT_YET_UPLOADED'})
  const address = 'mxc://one.example/abc'
  expect([address, JSON.stringify({file: {url: address, iv: 'i'}}), 'mxc://one.example/ab', JSON.stringify({file: {url: `${address}d`}})].map(isMissing)).toEqual([true, true, false, false])
  answer = () => new Response('film')
  await fetch(DOWNLOAD)
  expect(isMissing(address)).toBe(false)
})

const blocked = async () => { throw new TypeError('Failed to fetch') } // as a browser says it of an answer that it doesn't show
const page = async () => new Response('error code: 504', {status: 504})
const unknown = async () => Response.json({errcode: 'M_NOT_FOUND'}, {status: 404})
it.each([['is hidden by the browser', blocked], ['is put in place of the server’s', page]])('knows it also where a page of Cloudflare’s %s, because the server knows about others', async (_, answer) => {
  const asked: string[] = []
  const {fetch, isMissing} = watchNotYet(async (input, init) => {
    const {url, headers} = new Request(input, init)
    asked.push(`${headers.get('authorization')} ${url}`)
    return url.includes('/none') ? unknown() : answer()
  })
  const response = await fetch(new Request(DOWNLOAD, {headers: {authorization: 'Bearer 1'}}))
  expect([response.status, response.url, await response.json()]).toEqual([504, DOWNLOAD, expect.objectContaining({errcode: 'M_NOT_YET_UPLOADED'})])
  expect(isMissing('mxc://one.example/abc')).toBe(true)
  expect(asked).toEqual([DOWNLOAD, 'https://one.example/_matrix/client/v1/media/download/one.example/none?timeout_ms=0', `${DOWNLOAD}&timeout_ms=0`].map(url => `Bearer 1 ${url}`))
})

it.each([['the connection is gone', blocked, false], ['it doesn’t say so of others either', page, false], ['it says something else of others', async () => Response.json({errcode: 'M_FORBIDDEN'}, {status: 403}), false], ['it was only chance', unknown, true]])('takes a failure for nothing more where %s', async (_, others, comes) => {
  let asked = 0
  const {fetch, isMissing} = watchNotYet(async input => (String(input).includes('/none') ? others() : ++asked === 2 ? new Response('film') : blocked()))
  const answer = fetch(DOWNLOAD)
  if (comes) expect(await (await answer).text()).toBe('film')
  else await expect(answer).rejects.toThrow('Failed to fetch')
  expect(isMissing('mxc://one.example/abc')).toBe(false)
})

it.each([['hidden by the browser', blocked], ['Cloudflare’s', page]])('guesses nothing of a file on another server, which may never come: the failure (%s) is said at once', async (_, answer) => {
  const other = DOWNLOAD.replace('download/one.example', 'download/other.example')
  const send = vi.fn(async (input: RequestInfo | URL) => (String(input).includes('/none') ? unknown() : answer()))
  const {fetch, isMissing} = watchNotYet(send)
  const said = await fetch(other).then(({status}) => status, (error: Error) => error.message)
  expect(said).toBe(answer === blocked ? 'Failed to fetch' : 504)
  expect(send).toHaveBeenCalledOnce()
  expect(isMissing('mxc://other.example/abc')).toBe(false)
})

it('believes another server that says so itself', async () => {
  const {fetch, isMissing} = watchNotYet(async () => no('M_NOT_YET_UPLOADED')())
  await fetch(DOWNLOAD.replace('download/one.example', 'download/other.example'))
  expect(isMissing('mxc://other.example/abc')).toBe(true)
})

it('asks no more once nobody waits for it', async () => {
  const send = vi.fn<typeof fetch>(async () => { throw new DOMException('Cancelled', 'AbortError') })
  const over = AbortSignal.abort()
  await expect(watchNotYet(send).fetch(DOWNLOAD, {signal: over})).rejects.toThrow('Cancelled')
  expect(send).toHaveBeenCalledOnce()
})

it('takes no other failure for that', async () => {
  const {fetch, isMissing} = watchNotYet(async () => no('M_UNKNOWN')())
  await fetch(DOWNLOAD)
  await fetch('https://one.example/_matrix/client/v3/sync')
  expect(isMissing('mxc://one.example/abc')).toBe(false)
})
