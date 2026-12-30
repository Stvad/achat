import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import '../../public/sw/deliveries.js'
import {createDeliveries, type Delivery, type DeliveryEnded, type IsDelivered} from './deliveries'
import type {DeliveryNews, UploadNews} from './uploads'

// Files whose message is out, over a connection that fails, a server that refuses, logins that run out, and an achat that's closed at any moment.
// Whatever comes, each file is with the server, or still on the device, or was deleted. Nobody is told that it's there if it isn't. The server
// never gets other bytes than the first time, and nothing more for a message that was deleted.

const {deliveryEnded: ended, isDelivered} = globalThis as unknown as {deliveryEnded: DeliveryEnded; isDelivered: IsDelivered}
const ORIGIN = 'https://one.example'
const UPLOAD = `${ORIGIN}/_matrix/media/v3/upload`
const step = fc.record({
  act: fc.constantFrom('send', 'send', 'answer', 'answer', 'answer', 'answer lost', 'refuse', 'break off', 'break off', 'still busy', 'by the worker', 'log out', 'log in', 'wait', 'wait', 'wait long', 'restart', 'delete'),
  which: fc.nat(3), status: fc.constantFrom(403, 404, 413), busy: fc.constantFrom(429, 500, 502, 504),
})
beforeEach(() => { vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 1_800_000_000_000}) })
afterEach(() => { vi.useRealTimers() })
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise<void>(resolve => { setImmediate(resolve) }) }

fuzz('loses no file, and says nothing untrue', 60, fc.asyncProperty(fc.array(step, {maxLength: 30}), async steps => {
  const kept = new Map<string, Delivery>()
  /** What the server has, by address: the size stands for the bytes. */
  const there = new Map<string, number>()
  const [sizes, deleted, said] = [new Map<string, number>(), new Set<string>(), new Map<string, DeliveryNews['state']>()]
  const wrong: string[] = []
  let [ids, login, run] = [0, 1, 0]
  let open: {address: string; size: number; login: string | null; end: (status: number | null) => void}[] = []
  const start = () => {
    const mine = ++run
    const isOver = () => mine !== run
    const never = new Promise<never>(() => {})
    const send = async (input: RequestInfo | URL) => {
      const [, id] = /download\/one\.example\/(\d+)/.exec(String(input)) ?? []
      if (id) return new Response('', {status: there.has(`mxc://one.example/${id}`) ? 200 : 504})
      return Response.json({content_uri: `mxc://one.example/${++ids}`, unused_expires_at: Date.now() + 24 * 3600_000})
    }
    const upload = (tell: (news: UploadNews) => void): typeof fetch => async input => {
      const request = input as Request
      if (request.method !== 'PUT') return new Response('else')
      if (isOver()) return never
      const [address, size] = [`mxc://one.example/${request.url.split('/').pop()}`, (await request.clone().blob()).size]
      if (deleted.has(address)) wrong.push(`${address} was deleted`)
      if (size !== (sizes.get(address) ?? size)) wrong.push(`${address} has other bytes`)
      return new Promise((resolve, reject) => {
        const one = {address, size, login: request.headers.get('authorization'), end: (status: number | null) => {
          open = open.filter(other => other !== one)
          if (isOver()) return
          tell({size, sent: size, state: status === 200 ? 'sent' : 'failed', sendMs: 1, answerMs: 1, status})
          if (status === null) reject(new TypeError('Failed to fetch'))
          else resolve(Response.json(status === 200 ? {} : {errcode: 'M_SOMETHING'}, {status}))
        }}
        open.push(one)
        request.signal.addEventListener('abort', () => {
          open = open.filter(other => other !== one)
          reject(request.signal.reason as Error)
        })
      })
    }
    return createDeliveries({send: send as typeof fetch, upload, ended, isDelivered, tell: news => {
      if (news.address !== undefined && !isOver()) said.set(news.address, news.state)
    }, store: {
      all: async () => [...kept.values()], get: async address => kept.get(address), put: async one => { kept.set(one.address, one) }, remove: async address => { kept.delete(address) },
      change: async (address, more) => {
        const one = kept.get(address)
        if (one) kept.set(address, {...one, ...more})
        return !!one
      },
    }})
  }
  let now = start()
  const sync = () => now.fetch(new Request(`${ORIGIN}/_matrix/client/v3/sync`, {headers: {authorization: `Bearer ${login}`}}))
  await sync()
  const check = () => {
    expect(wrong).toEqual([])
    expect(open.filter(({address}) => deleted.has(address)), 'a deleted one ends at once').toEqual([])
    for (const [address, size] of sizes) {
      if (deleted.has(address)) continue
      expect(there.get(address) === size || kept.has(address), `${address} is somewhere`).toBe(true)
      if (said.get(address) === 'sent') expect(there.has(address)).toBe(true)
      if (said.get(address) === 'lost') expect(kept.get(address)?.lost).toBeTruthy()
    }
  }
  for (const {act, which, status, busy} of steps) {
    const one = open.length ? open[which % open.length] : undefined
    if (act === 'send') {
      const size = 1_000_000 + ids
      now.announce(size, true)
      const answer = await now.fetch(new Request(UPLOAD, {method: 'POST', body: new Blob([new Uint8Array(size)]), headers: {authorization: `Bearer ${login}`, 'content-type': 'application/octet-stream'}}))
      sizes.set((await answer.json() as {content_uri: string}).content_uri, size)
    } else if (act === 'answer' || act === 'answer lost') {
      if (one && one.login !== `Bearer ${login}`) one.end(401)
      else if (one) {
        const wasThere = there.has(one.address)
        there.set(one.address, one.size)
        one.end(act === 'answer lost' ? null : wasThere ? 409 : 200)
      }
    } else if (act === 'refuse') {
      if (one && !there.has(one.address)) one.end(status)
    } else if (act === 'still busy') {
      if (one && !there.has(one.address)) one.end(409)
    } else if (act === 'by the worker') {
      const waiting = [...kept.values()].find(({address, lost}) => !lost && !there.has(address))
      if (waiting) {
        there.set(waiting.address, waiting.file.size)
        kept.delete(waiting.address)
      }
    } else if (act === 'break off') one?.end(which % 2 ? null : busy)
    else if (act === 'log out') login++
    else if (act === 'log in') await sync()
    else if (act === 'wait' || act === 'wait long') await vi.advanceTimersByTimeAsync(act === 'wait' ? 5000 : 7 * 3600_000)
    else if (act === 'restart') {
      open = []
      said.clear()
      now = start()
      await now.resume()
      await sync()
    } else {
      const address = [...sizes.keys()][which]
      if (address) {
        deleted.add(address)
        await now.drop(address)
      }
    }
    await settle()
    check()
  }
  // With a server that takes everything, all that isn't lost gets there.
  await sync()
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(60_000)
    for (const one of open) {
      const wasThere = there.has(one.address)
      there.set(one.address, one.size)
      one.end(one.login === `Bearer ${login}` ? wasThere ? 409 : 200 : 401)
    }
    await sync()
    await settle()
  }
  check()
  for (const address of sizes.keys()) if (!deleted.has(address) && !kept.get(address)?.lost) expect([there.has(address), kept.has(address), said.get(address) ?? 'sent']).toEqual([true, false, 'sent'])
  for (const address of deleted) expect(kept.has(address)).toBe(false)
}))
