import {IDBFactory} from 'fake-indexeddb'
import {beforeEach, expect, it, vi} from 'vitest'
import type {Deliveries, Delivery} from './deliveries'
import '../../public/sw/deliveries.js'

const worker = globalThis as unknown as {
  deliveries: Deliveries
  deliverHere(registration: object): Promise<void>
  deliveredInBackground(registration: object): Promise<void>
  borrowLogin: () => Promise<object>
  tellOfHands(address: string): void
  giveToBrowser(registration: object): Promise<void>
}
const ONE = 'mxc://one.example/one'
const TO = 'https://one.example/_matrix/media/v3/upload/one.example/one'
const DOWNLOAD = 'https://one.example/_matrix/client/v1/media/download/one.example/one?timeout_ms=0'
const delivery = (over: Partial<Delivery> = {}): Delivery => ({address: ONE, to: TO, until: 9e15, file: new Blob(['film']), owner: '@me:x', ...over})
const left = async () => (await worker.deliveries.all()).map(({address}) => address)
let asked: string[]
let told: string[]
/** What the server says to a PUT, and whether it has the file when asked. */
let answer: () => Promise<Response>
let hasIt: boolean
/** Whether Chrome takes one more without asking. */
let mayGive: () => boolean
/** The page's lock is shared, and the service worker's isn't. */
let heldAs: string[]
/** Until the page has delivered everything, or is gone. */
let page: Promise<void>
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  ;[asked, told, hasIt] = [[], [], false]
  mayGive = () => true
  heldAs = ['shared']
  worker.tellOfHands = address => { told.push(address) }
  let held = Promise.resolve()
  vi.stubGlobal('navigator', {locks: {query: async () => ({held: heldAs.map(mode => ({name: 'achat-delivering', mode}))}), request: (_: string, act: () => Promise<void>) => (held = held.then(() => page).then(act))}, permissions: {query: async ({name}: {name: string}) => ({state: name === 'background-fetch' && mayGive() ? 'granted' : 'prompt'})}})
  page = Promise.resolve()
  answer = async () => Response.json({})
  worker.borrowLogin = async () => ({homeserver: 'https://one.example', token: 't', userId: '@me:x'})
  vi.stubGlobal('fetch', async (input: Request | string) => {
    const [url, method] = input instanceof Request ? [input.url, input.method] : [input, 'GET']
    asked.push(`${method} ${url}`)
    return method === 'PUT' ? answer() : hasIt ? new Response('film') : Response.json({errcode: 'M_NOT_YET_UPLOADED'}, {status: 504})
  })
})

it('changes only what’s still there, and makes no database just to look', async () => {
  expect([await worker.deliveries.all(), await worker.deliveries.get(ONE), (await indexedDB.databases()).length]).toEqual([[], undefined, 0])
  expect(await worker.deliveries.change(ONE, {lost: {status: 403}})).toBe(false)
  await worker.deliveries.put(delivery())
  expect(await worker.deliveries.change(ONE, {lost: {status: 403}})).toBe(true)
  expect(await worker.deliveries.get(ONE)).toMatchObject({to: TO, lost: {status: 403}})
})

it('delivers what’s waiting, once, and forgets it', async () => {
  await worker.deliveries.put(delivery())
  await worker.deliveries.put(delivery({address: 'mxc://one.example/lost', lost: {status: 403}}))
  await Promise.all([worker.deliverHere({}), worker.deliverHere({})])
  expect(asked).toEqual([`PUT ${TO}`])
  expect(await left()).toEqual(['mxc://one.example/lost'])
})

it('sends nothing beside the page, which would cost everything twice', async () => {
  let leave = () => {}
  page = new Promise(resolve => { leave = resolve })
  await worker.deliveries.put(delivery())
  const all = [worker.deliverHere({}), worker.deliverHere({})]
  for (let i = 0; i < 5; i++) await worker.deliveries.all() // longer than it would take
  expect(asked).toEqual([])
  leave()
  await Promise.all(all)
  expect(asked).toEqual([`PUT ${TO}`])
})

it('leaves somebody else’s alone who was signed in here before', async () => {
  await worker.deliveries.put(delivery({owner: '@other:x'}))
  await worker.deliverHere({})
  expect([asked, await left()]).toEqual([[], [ONE]])
})

it('shows the login to no other server, and does nothing without one', async () => {
  await worker.deliveries.put(delivery({to: TO.replace('one.example/_', 'evil.example/_')}))
  await worker.deliverHere({})
  worker.borrowLogin = async () => ({why: 'signed out'})
  await worker.deliveries.put(delivery())
  await worker.deliverHere({})
  expect([asked, await left()]).toEqual([[], [ONE]])
})

it.each([[true, []], [false, [ONE]]])('after “already there” it asks whether the server really has it (%s)', async (has, still) => {
  hasIt = has
  answer = async () => Response.json({errcode: 'M_CANNOT_OVERWRITE_MEDIA'}, {status: 409})
  await worker.deliveries.put(delivery())
  await worker.deliverHere({})
  expect(asked).toEqual([`PUT ${TO}`, `GET ${DOWNLOAD}`])
  expect(await left()).toEqual(still)
})

it('leaves what’s refused to the page, which says so', async () => {
  answer = async () => Response.json({errcode: 'M_FORBIDDEN'}, {status: 403})
  await worker.deliveries.put(delivery())
  await worker.deliverHere({})
  expect((await worker.deliveries.get(ONE))?.lost).toBeUndefined()
})

it('gives each to the browser once where that can go on alone, and says so', async () => {
  const abort = vi.fn()
  const going = new Map<string, object>()
  let meanwhile = async () => {}
  const backgroundFetch = {get: async (id: string) => going.get(id), fetch: vi.fn(async (id: string) => {
    going.set(id, {abort})
    await meanwhile()
  })}
  await worker.deliveries.put(delivery())
  await worker.giveToBrowser({backgroundFetch})
  await worker.giveToBrowser({backgroundFetch})
  going.clear() // it failed
  await worker.giveToBrowser({backgroundFetch})
  expect([backgroundFetch.fetch.mock.calls.length, abort.mock.calls.length, asked, told]).toEqual([1, 0, [], [ONE]])
  meanwhile = async () => void await worker.deliveries.remove('mxc://one.example/two')
  await worker.deliveries.put(delivery({address: 'mxc://one.example/two'}))
  await worker.giveToBrowser({backgroundFetch})
  expect(abort).toHaveBeenCalledOnce()
  expect(told, 'its message was deleted just then').toEqual([ONE])
  await worker.giveToBrowser({}) // such as Safari
})

it('gives only as many as Chrome takes without asking, also if achat says it twice, and the others stay here', async () => {
  let isSpent = false
  const fetch = vi.fn(async () => {
    await worker.deliveries.all() // it takes a moment until the browser knows
    isSpent = true
  })
  mayGive = () => !isSpent
  for (const name of ['one', 'two', 'three']) await worker.deliveries.put(delivery({address: `mxc://one.example/${name}`}))
  const registration = {backgroundFetch: {get: async () => undefined, fetch}}
  await Promise.all([worker.giveToBrowser(registration), worker.giveToBrowser(registration)])
  expect(fetch).toHaveBeenCalledOnce()
  expect((await worker.deliveries.all()).filter(({handedOver}) => handedOver).length).toBe(1)
  expect(told.length).toBe(1)
})

it('gives the browser nothing while the service worker is still at it', async () => {
  const fetch = vi.fn(async () => {})
  await worker.deliveries.put(delivery())
  heldAs = ['exclusive']
  await worker.giveToBrowser({backgroundFetch: {get: async () => undefined, fetch}})
  expect(fetch).not.toHaveBeenCalled()
  heldAs = ['shared']
  await worker.giveToBrowser({backgroundFetch: {get: async () => undefined, fetch}})
  expect(fetch).toHaveBeenCalledOnce()
})

it('delivers by itself what the browser won’t, but not what it has, once the page is gone', async () => {
  const backgroundFetch = {get: async (id: string) => (id.endsWith('two') ? {} : undefined), fetch: async () => { throw new Error('Not allowed') }}
  await worker.deliveries.put(delivery())
  await worker.deliveries.put(delivery({address: 'mxc://one.example/two', to: TO.replace(/one$/, 'two')}))
  await worker.giveToBrowser({backgroundFetch})
  expect([told, (await worker.deliveries.get(ONE))?.handedOver]).toEqual([[], undefined])
  await worker.deliverHere({backgroundFetch})
  expect(asked).toEqual([`PUT ${TO}`])
})

it.each([[200, []], [403, [ONE]]])('hears how that ended (%s)', async (status, still) => {
  await worker.deliveries.put(delivery())
  const record = {request: new Request(TO, {method: 'PUT', headers: {authorization: 'Bearer t'}}), responseReady: Promise.resolve(new Response('{}', {status}))}
  await worker.deliveredInBackground({id: ONE, matchAll: async () => [record]})
  expect([await left(), told]).toEqual([still, [ONE]])
  await worker.deliveredInBackground({id: ONE, matchAll: async () => [{responseReady: Promise.reject(new Error('aborted'))}]})
})

it.each([[401, undefined], [500, 7]])('gives the browser one more try only if the login had run out (%s)', async (status, handedOver) => {
  await worker.deliveries.put(delivery({handedOver: 7}))
  const record = {request: new Request(TO, {method: 'PUT', headers: {authorization: 'Bearer t'}}), responseReady: Promise.resolve(new Response('{}', {status}))}
  await worker.deliveredInBackground({id: ONE, matchAll: async () => [record]})
  expect((await worker.deliveries.get(ONE))?.handedOver).toBe(handedOver)
})
