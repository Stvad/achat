import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {brakeSyncs, type SyncState} from './syncBrake'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const setUp = () => {
  const sent: string[] = []
  /** Each time that the engine was called stuck. */
  const told: SyncState[] = []
  /** What else was said, last. */
  const messages = {state: 'fine' as SyncState}
  /** `quiet` is a position without news, so it's kept open. */
  const server = {status: 200, takes: 10, isReachable: true, quiet: 'none'}
  const fetch = brakeSyncs(async input => {
    const {pathname, search} = new URL(input instanceof Request ? input.url : input)
    if (pathname.endsWith('/versions')) return new Response('{}')
    sent.push(search)
    const takes = search.startsWith(`?pos=${server.quiet}&`) ? 30_000 : server.takes
    await new Promise((resolve, reject) => {
      if (takes < Infinity) setTimeout(resolve, takes)
      if (!(input instanceof Request)) return
      if (input.signal.aborted) reject(input.signal.reason)
      input.signal.addEventListener('abort', () => reject(input.signal.reason))
    })
    if (!server.isReachable) throw new TypeError('Failed to fetch')
    return new Response('{}', {status: server.status})
  }, state => {
    if (state === 'stuck') told.push(state)
    else messages.state = state
  })
  /** What the engine asks whenever a sync failed, also one whose answer it couldn't use. */
  const fails = () => fetch('https://x/_matrix/client/versions')
  /** With `lastRoom` as on the way down the list, where the server isn't to wait. After a failure the engine begins there. */
  const sync = async (position: string | number, connection = 'room-list', signal?: AbortSignal, lastRoom?: number, timeout = lastRoom ? 0 : 30_000) => {
    const answer = fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position}&timeout=${timeout}`, {
      method: 'POST', body: JSON.stringify({conn_id: connection, lists: lastRoom && {all_rooms: {ranges: [[0, lastRoom]]}}}), signal,
    })
    const isFine = await answer.then(({ok}) => ok, () => !!signal?.aborted) // what it gave up itself is no failure
    if (!isFine) await fails()
    return answer
  }
  /** The short one for keys, for a message that the engine can't read yet. */
  const look = () => sync('', 'encryption', undefined, undefined, 3000)
  /** As an engine does that can't use the answers: at once, until the time is over. */
  const repeat = async (ms: number, position: string | number = 1, lastRoom?: number, connection?: string) => {
    const end = Date.now() + ms
    const loop = async () => {
      while (Date.now() < end) {
        await sync(position, connection, undefined, lastRoom)
        await fails()
      }
    }
    const done = loop()
    await vi.advanceTimersByTimeAsync(ms + 60_000)
    await done
  }
  /** That many in a row, and not a moment longer. `canUse` if the engine gets something out of the answers. */
  const again = async (times: number, connection?: string, lastRoom?: number, canUse = false) => {
    for (let i = 0; i < times; i++) {
      let answered = false
      void sync(1, connection, undefined, lastRoom).catch(() => {}).then(() => { answered = true })
      while (!answered) await vi.advanceTimersByTimeAsync(50)
      if (!canUse) await fails()
    }
  }
  const next = async (position: string | number, connection?: string) => {
    const answer = sync(position, connection)
    await vi.advanceTimersByTimeAsync(server.takes)
    return answer
  }
  return {sent, told, messages, server, fetch, sync, look, fails, repeat, again, next}
}

it('lets an engine that gets on ask as often as it likes', async () => {
  const {sent, told, next} = setUp()
  for (let position = 0; position < 100; position++) {
    await next(position)
    await next('same', `other ${position}`)
  }
  expect([sent.length, told]).toEqual([200, []])
})

it('doesn’t take waiting for news in vain for trouble', async () => {
  const {sent, told, server, repeat} = setUp()
  server.takes = 30_000
  await repeat(300_000)
  expect([sent.length, told]).toEqual([10, []])
})

it('slows down an engine that asks the same again and again', async () => {
  const {sent, repeat} = setUp()
  await repeat(60_000)
  expect(sent.length).toBeGreaterThan(8)
  expect(sent.length).toBeLessThan(15)
})

it.each(['room-list', 'encryption'])('tries quickly again only once each time that there’s a connection again, for %s', async connection => {
  const {sent, server, repeat} = setUp()
  server.status = 502
  setTimeout(() => dispatchEvent(new Event('online')), 120_000)
  const counts: number[] = []
  for (const at of [60_000, 119_000, 180_000, 240_000]) setTimeout(() => counts.push(sent.splice(0).length), at)
  await repeat(240_000, 1, undefined, connection)
  const [, before, after, later] = counts
  expect(before).toBeLessThanOrEqual(4) // one every 15 seconds
  expect(after - before).toBeGreaterThan(3)
  expect(after).toBeLessThanOrEqual(9) // at once, then after 0.25, 0.5, 1, 2, 4 and 8 seconds, and two of 15
  expect(later).toBeLessThanOrEqual(4)
})

it('lets an engine ask for more and more rooms while nothing is new, as it does at each start', async () => {
  const {sent, told, server, sync} = setUp()
  for (const lastRoom of [19, 99, 199, 299, 399, 499, 499]) {
    void sync(1, 'room-list', undefined, lastRoom)
    await vi.advanceTimersByTimeAsync(server.takes)
  }
  expect([sent.length, told]).toEqual([7, []])
})

it('also when it begins with the first ones again after a sync failed', async () => {
  const {told, server, sync} = setUp()
  server.status = 502
  void sync(1, 'room-list', undefined, 249)
  await vi.advanceTimersByTimeAsync(server.takes)
  server.status = 200
  for (const lastRoom of [19, 99, 199, 249, 249]) {
    let answered = false
    void sync(1, 'room-list', undefined, lastRoom).then(() => { answered = true })
    while (!answered) await vi.advanceTimersByTimeAsync(50)
  }
  expect(told).not.toContain('stuck')
})

it('goes on when a list isn’t as expected', async () => {
  const {fetch, server} = setUp()
  for (const lists of [null, {a: null}, {a: {ranges: null}}, {a: {ranges: [null, ['x']]}}]) {
    const answer = fetch('https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=1', {method: 'POST', body: JSON.stringify({conn_id: 'room-list', lists})})
    await vi.advanceTimersByTimeAsync(server.takes + 1000)
    expect((await answer).ok).toBe(true)
  }
})

it('but not when it begins with the first ones again and again', async () => {
  const {told, server, sync, fails} = setUp()
  for (const lastRoom of [19, 99, 19, 99, 19, 99, 19, 99, 19]) {
    if (lastRoom === 19) await fails()
    void sync(1, 'room-list', undefined, lastRoom)
    await vi.advanceTimersByTimeAsync(server.takes + 1000)
  }
  expect(told).toContain('stuck')
})

it.each([1, 4])('neither slows down nor calls it trouble when it goes down a long list after %s failed', async failures => {
  const {told, server, sync} = setUp()
  const ask = async (lastRoom: number) => {
    let answered = false
    void sync(1, 'room-list', undefined, lastRoom).then(() => { answered = true })
    while (!answered) await vi.advanceTimersByTimeAsync(5)
  }
  server.status = 502
  for (let i = 0; i < failures; i++) await ask(999)
  server.status = 200
  await ask(19)
  const began = Date.now()
  for (const lastRoom of [99, 199, 299, 399, 499, 599, 699, 799, 899, 999]) await ask(lastRoom)
  expect(told).toEqual([])
  expect(Date.now() - began).toBeLessThan(500)
})

it('slows down one that never gets past the first rooms', async () => {
  const {sent, told, server, sync} = setUp()
  const end = Date.now() + 60_000
  const loop = async () => {
    while (Date.now() < end) {
      server.status = 200
      await sync(1, 'room-list', undefined, 19)
      server.status = 502
      await sync(1, 'room-list', undefined, 99)
    }
  }
  const done = loop()
  await vi.advanceTimersByTimeAsync(120_000)
  await done
  expect(sent.length).toBeLessThan(30)
  expect(told).toEqual([])
})

it('starts counting answers anew when the connection is lost', async () => {
  const {told, server, sync, again} = setUp()
  await again(3)
  server.isReachable = false
  await expect(Promise.all([sync(1), vi.advanceTimersByTimeAsync(1000)])).rejects.toThrow()
  server.isReachable = true
  await again(3)
  expect(told).not.toContain('stuck')
})

it('still slows down an engine that goes down the list again and again', async () => {
  const {sent, sync, fetch} = setUp()
  void fetch('https://x/_matrix/client/v3/rooms/!r/send/m.room.message/1', {method: 'PUT'}) // so that nobody restarts it
  const end = Date.now() + 60_000
  const loop = async () => {
    while (Date.now() < end) for (const lastRoom of [19, 99, 199, 299]) await sync(1, 'room-list', undefined, lastRoom)
  }
  const done = loop()
  await vi.advanceTimersByTimeAsync(120_000)
  await done
  expect(sent.length).toBeLessThan(60)
})

it('says that the engine is stuck only if the server did answer', async () => {
  const ok = setUp()
  await ok.repeat(5000)
  expect(ok.told).toEqual(['stuck', 'stuck', 'stuck', 'stuck'])
  const refused = setUp()
  refused.server.status = 429
  await refused.repeat(5000)
  expect(refused.told).toEqual([])
})

it('doesn’t call the engine stuck when it can use the answers, but the server stays at the same position', async () => {
  const {sent, told, server, again, next} = setUp()
  // As Synapse does, for as long as it writes somebody else's keys, once it has news about one's own.
  await again(20, 'encryption', undefined, true)
  expect(told).toEqual([])
  const waited = sent.length
  await next(2, 'encryption')
  await next(3, 'encryption')
  expect(sent.length - waited, 'and it goes on at once after that').toBe(2)
  server.takes = 10
  await again(6, 'encryption')
  expect(told, 'but is still found out if it fails').toContain('stuck')
})

it('says so no more once the engine can use the answers, though the position stays', async () => {
  const {told, again} = setUp()
  await again(6)
  expect(told).toContain('stuck')
  await again(1, undefined, undefined, true)
  told.length = 0 // that one still followed a failure
  await again(5, undefined, undefined, true)
  expect(told).toEqual([])
})

it.each(['client/v3/rooms/!r/send/m.room.message/1', 'media/v3/upload'])('doesn’t call the engine stuck while something is being sent (%s)', async path => {
  const {told, server, fetch, again} = setUp()
  server.takes = 3000
  void fetch(`https://x/_matrix/${path}`, {method: 'POST', body: '{}'})
  server.takes = 10
  await again(5)
  expect(told).toEqual([])
  await vi.advanceTimersByTimeAsync(3000)
  await again(1)
  expect(told).toContain('stuck')
})

it('doesn’t call the engine stuck when the first answer after an outage brings nothing new', async () => {
  const {told, server, again} = setUp()
  server.status = 500
  await again(6)
  server.status = 200
  await again(2)
  expect(told).toEqual([])
})

it('still finds out that the engine is stuck after the server refused for a while', async () => {
  const {told, server, again} = setUp()
  server.status = 429
  await again(4)
  server.status = 200
  await again(6)
  expect(told).toContain('stuck')
})

it('slows down an engine whose server forgets each position that it gives', async () => {
  let given = 0
  const fetch = brakeSyncs(async input => {
    await new Promise(resolve => setTimeout(resolve, 20))
    if (new URL((input as Request).url).searchParams.get('pos')) return new Response('{}', {status: 400})
    given++
    return new Response('{}')
  }, () => {})
  const engine = async () => {
    while (given < 12) for (const position of ['', String(given + 1)]) await fetch(`https://x/sync?pos=${position}&timeout=0`, {method: 'POST', body: JSON.stringify({conn_id: 'room-list', lists: {all_rooms: {ranges: [[0, 19]]}}})})
  }
  const done = engine()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(given).toBeLessThan(12)
  await vi.advanceTimersByTimeAsync(200_000)
  await done
})

it('slows down both connections when neither gets anything out of the answers', async () => {
  const {sent, sync} = setUp()
  const end = Date.now() + 60_000
  const loop = async (connection: string) => { while (Date.now() < end) await sync(1, connection) }
  const both = Promise.all([loop('room-list'), loop('keys')])
  await vi.advanceTimersByTimeAsync(120_000)
  await both
  expect(sent.length).toBeLessThan(30)
})

it('slows down one connection that fails, although the other had just got on', async () => {
  const {sent, server, sync, next} = setUp()
  await next(1, 'keys')
  Object.assign(server, {status: 500, quiet: '2'})
  for (const end = Date.now() + 60_000; Date.now() < end;) {
    let answered = false
    void sync(1, 'room-list').then(() => { answered = true })
    await vi.advanceTimersByTimeAsync(1)
    const abort = new AbortController()
    const keys = sync(2, 'keys', abort.signal).catch(() => {})
    while (!answered) await vi.advanceTimersByTimeAsync(5)
    abort.abort() // the engine gives up the other one, and asks for both again
    await keys
  }
  expect(sent.length).toBeLessThan(40)
})

it('still tells that the server answered when the engine gives up what it asks next', async () => {
  const heard: boolean[] = []
  const fetch = brakeSyncs(async () => new Response('{}'), () => {}, answered => heard.push(answered))
  const sync = async (position: number, timeout: number, signal?: AbortSignal) => {
    const done = fetch(`https://x/sync?pos=${position}&timeout=${timeout}`, {method: 'POST', body: JSON.stringify({conn_id: 'room-list'}), signal}).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    await done
  }
  await sync(1, 0)
  await sync(2, 0, AbortSignal.abort()) // to ask for a room that was opened
  await sync(2, 30_000)
  expect(heard).toEqual([true])
})

it('has the server answer at once after the engine gave up a request for rooms, and changes nothing else in the next', async () => {
  const sent: {url: string; method: string; body: string; auth: string | null}[] = []
  const fetch = brakeSyncs(async input => {
    const {url, method, headers, signal} = input as Request
    sent.push({url, method, body: await (input as Request).text(), auth: headers.get('authorization')})
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error))
      setTimeout(() => resolve(new Response('{}')), url.includes('timeout=0') ? 10 : 30_000)
    })
  }, () => {})
  const ask = (connection: string, signal?: AbortSignal, timeout = 30_000) =>
    fetch(`https://x/sync?pos=a%2Fb&timeout=${timeout}`, {method: 'POST', headers: {authorization: 'Bearer t'}, body: JSON.stringify({conn_id: connection}), signal}).catch(() => {})
  for (const connection of ['room-list', 'encryption']) {
    void ask(connection, undefined, 0)
    await vi.advanceTimersByTimeAsync(20)
    const abort = new AbortController()
    void ask(connection, abort.signal)
    await vi.advanceTimersByTimeAsync(6000)
    abort.abort()
    void ask(connection)
    await vi.advanceTimersByTimeAsync(20)
    void ask(connection)
    await vi.advanceTimersByTimeAsync(20)
  }
  const times = sent.map(({url}) => new URL(url).searchParams.get('timeout'))
  expect(times).toEqual(['0', '30000', '0', '30000', '0', '30000', '30000', '30000'])
  expect({...sent[2], url: ''}).toEqual({...sent[1], url: ''})
  expect(new URL(sent[2].url).searchParams.get('pos')).toBe('a/b')
})

it('says nothing about rooms when the server refuses to sync keys', async () => {
  const heard: boolean[] = []
  const fetch = brakeSyncs(async () => new Response('{}', {status: 504}), () => {}, answered => heard.push(answered))
  await fetch('https://x/sync?pos=1&timeout=30000', {method: 'POST', body: JSON.stringify({conn_id: 'encryption'})})
  expect(heard).toEqual([])
})

it('doesn’t call it stuck when the engine begins with the first rooms again because the sync for keys failed', async () => {
  const {told, server, sync, again} = setUp()
  for (let i = 0; i < 12; i++) {
    await again(1, 'room-list', 19)
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 99).catch(() => {})
    await vi.advanceTimersByTimeAsync(server.takes / 2)
    abort.abort()
    await given
  }
  expect(told).toEqual([])
})

it('goes down a long list at once after answers of no use, and without calling that stuck', async () => {
  const {told, server, sync, again} = setUp()
  await again(1, 'room-list', 19)
  for (let i = 0; i < 6; i++) {
    void sync(1, 'room-list', undefined, 19, 30_000)
    await vi.advanceTimersByTimeAsync(20_000)
  }
  const began = Date.now()
  for (const lastRoom of [19, 99, 199, 299, 399, 499]) await again(1, 'room-list', lastRoom, true)
  expect(Date.now() - began).toBeLessThan(16_000) // for the first one
  server.takes = 30_000
  void sync(1, 'room-list', undefined, 499, 30_000)
  await vi.advanceTimersByTimeAsync(6000)
  expect(told).toEqual([])
})

it.each([9, 19, 60])('doesn’t call it stuck when the sync for keys fails and the rooms up to number %i have no news', async lastRoom => {
  const {told, server, sync, again} = setUp()
  for (let i = 0; i < 12; i++) {
    await again(1, 'room-list', 19)
    await again(1, 'room-list', lastRoom)
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, lastRoom, 30_000).catch(() => {})
    await vi.advanceTimersByTimeAsync(server.takes / 2)
    abort.abort()
    await given
  }
  expect(told).toEqual([])
})

it('ends a request that gets no answer', async () => {
  const {server, sync} = setUp()
  server.takes = Infinity
  const ended = expect(sync(1, 'room-list', undefined, 19)).rejects.toThrow('didn’t answer')
  await vi.advanceTimersByTimeAsync(60_000)
  await ended
})

it('isn’t stuck when the answers about keys break off', async () => {
  const told: SyncState[] = []
  const fetch = brakeSyncs(async () => new Response(new ReadableStream({pull: body => body.error(new TypeError('it broke off'))})), state => told.push(state))
  for (let i = 0; i < 9; i++) {
    void fetch('https://x/sync?pos=1&timeout=30000', {method: 'POST', body: JSON.stringify({conn_id: 'encryption'})}).then(response => response.text()).catch(() => {})
    await vi.advanceTimersByTimeAsync(20_000)
  }
  expect(told).toEqual([])
})

describe('an answer that comes in parts', () => {
  /** One part after each of these, and then it's complete, or no more comes. */
  const answerIn = async (parts: number[], connection: string, isComplete = true) => {
    const fetch = brakeSyncs(async input => new Response(new ReadableStream({
      start: async body => {
        const {signal} = input as Request
        signal.addEventListener('abort', () => body.error(signal.reason))
        for (const ms of parts) {
          await new Promise(resolve => setTimeout(resolve, ms))
          body.enqueue(new TextEncoder().encode('ä'.repeat(3)))
        }
        if (isComplete) body.close()
      },
    }), {status: 201, headers: {'x-of': 'the server'}}), () => {})
    const answer = fetch('https://x/sync?pos=1&timeout=0', {method: 'POST', body: JSON.stringify({conn_id: connection})})
      .then(async response => [response.status, response.headers.get('x-of'), await response.text()], (error: Error) => error.message)
    let ended: unknown
    void answer.then(result => { ended = result })
    const began = performance.now()
    while (ended === undefined && performance.now() < began + 600_000) await vi.advanceTimersByTimeAsync(1000)
    return {ended, after: performance.now() - began}
  }

  it.each(['room-list', 'encryption'])('is ended a minute after the last one if it stalls, for %s', async connection => {
    const {ended, after} = await answerIn([10_000, 50_000], connection, false)
    expect(ended).toMatch('didn’t answer')
    expect(after).toBe(120_000)
  })

  it.each(['room-list', 'encryption'])('has all the time it takes as long as it goes on, for %s', async connection => {
    const {ended} = await answerIn([50_000, 50_000, 50_000], connection)
    expect(ended).toEqual([201, 'the server', 'ä'.repeat(9)])
  })
})

it('has a sync for keys that goes on failing wait until rooms are there, because it would end theirs', async () => {
  const {sent, server, sync, again} = setUp()
  Object.assign(server, {status: 502, takes: 5})
  await again(2, 'keys')
  Object.assign(server, {status: 200, takes: 40_000})
  void sync(1, 'room-list', undefined, 19)
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(39_000)
  expect(sent.length).toBe(3)
  await vi.advanceTimersByTimeAsync(1000)
  void sync(1, 'room-list', undefined, 19, 30_000)
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length, 'once it only waits for news about them').toBe(5)
})

it('doesn’t slow down behind a proxy that ends each wait for news after 10 s', async () => {
  const {sent, server, sync, again} = setUp()
  for (let i = 0; i < 10; i++) {
    const before = sent.length
    Object.assign(server, {status: 200, takes: 10})
    void sync(1, 'room-list', undefined, 19)
    await vi.advanceTimersByTimeAsync(50)
    expect(sent.length).toBe(before + 1)
    Object.assign(server, {status: 504, takes: 10_000})
    await again(1)
  }
})

it('doesn’t take what the engine gives up from a new beginning for an answer', async () => {
  const {messages, server, sync, again} = setUp()
  await again(1, 'room-list', 19)
  server.takes = Infinity
  for (let i = 0; i < 15; i++) {
    const abort = new AbortController()
    void sync('', 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(5000)
    abort.abort()
    await vi.advanceTimersByTimeAsync(1)
  }
  expect(messages.state).toBe('failing')
})

it('has the sync for keys wait for nobody after a single failure, because without it new messages can’t be read', async () => {
  const {sent, server, sync, again} = setUp()
  Object.assign(server, {status: 502, takes: 5})
  await again(1, 'keys')
  Object.assign(server, {status: 200, takes: 2000})
  void sync(1, 'room-list', undefined, 19)
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(3)
})

describe('the short sync for keys, for a message that can’t be read yet', () => {
  it('waits for no rooms, because the engine asks for none before it’s through', async () => {
    const {sent, server, look, again} = setUp()
    Object.assign(server, {status: 502, takes: 5})
    await again(2, 'encryption')
    await again(1, 'room-list', 19)
    for (let i = 0; i < 2; i++) {
      void look()
      await vi.advanceTimersByTimeAsync(5)
    }
    sent.splice(0)
    void look()
    await vi.advanceTimersByTimeAsync(1)
    expect(sent.length).toBe(1)
  })

  it('is slowed down if it goes on failing', async () => {
    const {sent, server, look} = setUp()
    Object.assign(server, {status: 502, takes: 5})
    const end = Date.now() + 60_000
    const loop = async () => { while (Date.now() < end) await look() }
    const done = loop()
    await vi.advanceTimersByTimeAsync(120_000)
    await done
    expect(sent.length).toBeLessThan(15)
  })

  it('is slowed down if it stays at the same position', async () => {
    const {sent, sync} = setUp()
    const end = Date.now() + 6000 // the engine goes on for so long
    const loop = async () => { while (Date.now() < end) await sync(1, 'encryption', undefined, undefined, 3000) }
    const done = loop()
    await vi.advanceTimersByTimeAsync(30_000)
    await done
    expect(sent.length).toBeLessThan(10)
  })

  it('goes at once again after the usual one has worked, however often it failed before', async () => {
    const {sent, server, sync, look} = setUp()
    Object.assign(server, {status: 502, takes: 5})
    for (let i = 0; i < 9; i++) {
      void look()
      await vi.advanceTimersByTimeAsync(20_000)
    }
    Object.assign(server, {status: 200, quiet: 1})
    void sync(1, 'encryption')
    await vi.advanceTimersByTimeAsync(30_000)
    server.status = 502
    void look()
    await vi.advanceTimersByTimeAsync(5)
    sent.splice(0)
    void look()
    await vi.advanceTimersByTimeAsync(1)
    expect(sent.length).toBe(1)
  })

  it('is ended after 10 seconds, also in the middle of an answer, because no rooms are asked for meanwhile', async () => {
    const fetch = brakeSyncs(async input => new Response(new ReadableStream({
      start: async body => {
        const {signal} = input as Request
        signal.addEventListener('abort', () => body.error(signal.reason))
        while (!signal.aborted) {
          body.enqueue(new TextEncoder().encode(' '))
          await new Promise(resolve => setTimeout(resolve, 1000))
        }
      },
    })), () => {})
    const ended = expect(fetch('https://x/sync?timeout=3000', {method: 'POST', body: JSON.stringify({conn_id: 'encryption'})})).rejects.toThrow('didn’t answer')
    await vi.advanceTimersByTimeAsync(10_000)
    await ended
    await vi.advanceTimersByTimeAsync(1000)
  })

  it('is never slowed down or called stuck while it’s answered, though each begins anew', async () => {
    const {sent, told, look, fails} = setUp()
    for (let i = 0; i < 10; i++) {
      void look()
      await vi.advanceTimersByTimeAsync(10)
      await fails() // of the usual ones
    }
    expect([sent.length, told]).toEqual([10, []])
  })

  it('doesn’t make the usual one wait when it fails', async () => {
    const {sent, server, sync, look} = setUp()
    Object.assign(server, {status: 502, takes: 5})
    for (let i = 0; i < 2; i++) {
      void look()
      await vi.advanceTimersByTimeAsync(5)
    }
    Object.assign(server, {status: 200, takes: 2000})
    sent.splice(0)
    void sync(1, 'room-list', undefined, 19)
    void sync(1, 'encryption')
    await vi.advanceTimersByTimeAsync(1)
    expect(sent.length).toBe(2)
  })
})

it.each([5, 6000])('brings messages also when the server takes 20 s for rooms, and refuses to sync keys after %i ms each time', async after => {
  let answered = 0
  const fetch = brakeSyncs(async input => {
    const {signal, url} = input as Request
    const isForRooms = url.includes('rooms')
    await new Promise((resolve, reject) => {
      setTimeout(resolve, isForRooms ? 20_000 : after)
      signal.addEventListener('abort', () => reject(signal.reason))
    })
    if (isForRooms) answered++
    return new Response('{}', {status: isForRooms ? 200 : 502})
  }, () => {})
  const ask = (path: string, connection: string, signal?: AbortSignal) => fetch(`https://x/${path}`, {method: 'POST', body: JSON.stringify({conn_id: connection}), signal})
  let isOver = false
  const engine = async () => {
    while (!isOver) {
      const abort = new AbortController()
      const rooms = ask('rooms/sync?pos=1&timeout=0', 'room-list', abort.signal).catch(() => {})
      await ask('keys/sync?pos=1&timeout=30000', 'encryption')
      abort.abort() // as the engine does when one of them fails
      await rooms
    }
  }
  const done = engine()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(answered).toBeGreaterThan(0)
  isOver = true
  await vi.advanceTimersByTimeAsync(200_000)
  await done
})

it('doesn’t wait longer because the clock went back', async () => {
  const {sent, server, sync, again} = setUp()
  server.status = 502
  await again(6)
  vi.setSystemTime(Date.now() - 3_600_000)
  const before = sent.length
  void sync(1)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(sent.length).toBe(before + 1)
})

it('ends a request that a phone slept through', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  const ended = expect(sync(1, 'room-list', undefined, 19)).rejects.toThrow('didn’t answer')
  await vi.advanceTimersByTimeAsync(3000)
  vi.setSystemTime(Date.now() + 600_000) // nothing runs meanwhile
  await vi.advanceTimersByTimeAsync(57_000)
  await ended
  void sync(1, 'room-list', undefined, 19).catch(() => {})
  await vi.advanceTimersByTimeAsync(20_000)
  expect(told, 'it counts from then on').toEqual([])
})

it('finds out that the engine is stuck also when each answer that it can’t read makes it give up the other sync', async () => {
  const {told, server, sync, again} = setUp()
  for (let i = 0; i < 5; i++) {
    await again(1, 'room-list', 19)
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(server.takes / 2)
    abort.abort()
    await given
    await vi.advanceTimersByTimeAsync(6000) // and it asks whether the server is there
  }
  expect(told).toContain('stuck')
})

it('finds out that the engine is stuck also when the server takes long for each answer', async () => {
  const {told, server, again} = setUp()
  server.takes = 6000
  await again(6, 'room-list', 19)
  expect(told).toContain('stuck')
})

it('waits only for what’s left when the engine took a while itself', async () => {
  const {sent, server, sync, again} = setUp()
  server.status = 502
  await again(9)
  await vi.advanceTimersByTimeAsync(14_000)
  const before = sent.length
  void sync(1)
  await vi.advanceTimersByTimeAsync(1500)
  expect(sent.length).toBe(before + 1)
})

it('lets the other connection go on at once when one that failed got through', async () => {
  const {sent, server, sync, again, next} = setUp()
  server.status = 500
  await again(4)
  await again(9, 'keys')
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(100)
  server.status = 200
  await again(1)
  const before = sent.length
  await vi.advanceTimersByTimeAsync(100)
  expect(sent.length, 'an answer alone proves nothing').toBe(before)
  await next(2)
  await vi.advanceTimersByTimeAsync(10)
  expect(sent.length).toBe(before + 2)
})

it('doesn’t ask more often for one that fails because there’s much news for the other', async () => {
  const {sent, server, sync, next} = setUp()
  let isOver = false
  const keys = async () => {
    while (!isOver) await sync(1, 'keys')
  }
  server.status = 500
  const done = keys()
  await vi.advanceTimersByTimeAsync(10_000)
  sent.length = 0
  for (let position = 0; position < 100; position++) {
    server.status = 200
    await next(position)
    server.status = 500
    await vi.advanceTimersByTimeAsync(300)
  }
  expect(sent.length).toBeLessThan(110)
  isOver = true
  await vi.advanceTimersByTimeAsync(60_000)
  await done
})

it.each([
  ['at once', 0], ['a moment later', 300], ['a second later', 1000],
])('asks soon when the device has a connection again, which works only %s', async (_, worksAfterMs) => {
  const {sent, server, sync, again} = setUp()
  server.isReachable = false
  await again(12)
  const before = sent.length
  let isAnswered = false
  /** As the engine does: again after each failure. */
  const goOn = async (): Promise<void> => {
    if (await sync(1).then(({ok}) => ok, () => false)) isAnswered = true
    else await goOn()
  }
  void goOn()
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent.length).toBe(before)
  dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(worksAfterMs)
  server.isReachable = true
  await vi.advanceTimersByTimeAsync(2000)
  expect(isAnswered).toBe(true)
})

it('doesn’t hold back a request that the engine gave up', async () => {
  const {sent, sync, again, next} = setUp()
  await again(6)
  const before = sent.length
  const abort = new AbortController()
  void sync(1, 'room-list', abort.signal).catch(() => {})
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before)
  abort.abort()
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before + 1)
  const atOnce = new AbortController()
  let isOver = false
  void sync(1, 'room-list', atOnce.signal).catch(() => { isOver = true })
  atOnce.abort()
  await vi.advanceTimersByTimeAsync(1)
  expect(isOver).toBe(true)
  await next(2)
})

it('doesn’t count what the engine gave up itself, such as when a room is opened', async () => {
  const {sent, told, server, sync, again} = setUp()
  await again(1, 'room-list', 19)
  await again(1, 'room-list', 99)
  sent.length = 0
  server.takes = 30_000
  for (let i = 0; i < 12; i++) {
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 199).catch(() => {})
    await vi.advanceTimersByTimeAsync(50)
    abort.abort()
    await given
  }
  expect([sent.length, told]).toEqual([12, []])
})

it('doesn’t hold rooms back after an outage when it’s only the sync for keys that goes on failing', async () => {
  const {sent, server, sync, again} = setUp()
  server.status = 502
  await again(9, 'room-list', 19)
  server.status = 200
  const giveUp = async (lastRoom: number, timeout: number) => {
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, lastRoom, timeout).catch(() => {})
    await vi.advanceTimersByTimeAsync(1)
    abort.abort()
    await given
  }
  await again(1, 'room-list', 19)
  await giveUp(19, 30_000)
  const before = sent.length
  await giveUp(19, 0)
  expect(sent.length).toBe(before + 1)
})

it('leaves everything else alone', async () => {
  const {fetch, sent, told} = setUp()
  const all = Promise.all(Array.from({length: 50}, () => fetch('https://x/_matrix/client/v3/keys/query?pos=1', {method: 'POST', body: '{}'})))
  await vi.advanceTimersByTimeAsync(10)
  await all
  expect([sent.length, told]).toEqual([50, []])
})

it('tells whether the server answers about rooms, once the engine has worked through that', async () => {
  const heard: boolean[] = []
  let answer: () => Promise<Response> = async () => new Response('{}')
  const fetch = brakeSyncs(() => answer(), () => {}, answered => heard.push(answered))
  let position = 0
  const sync = async (connection = 'room-list', signal?: AbortSignal, timeout = 30_000) => {
    const done = fetch(`https://x/sync?pos=${position++}&timeout=${timeout}`, {method: 'POST', body: JSON.stringify({conn_id: connection}), signal}).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    await done
  }
  await sync('encryption')
  await sync('encryption')
  await sync()
  await sync('room-list', undefined, 0) // for all that's left
  expect(heard).toEqual([])
  await sync()
  expect(heard.splice(0)).toEqual([true])

  answer = async () => new Response(new ReadableStream({pull: body => body.error(new TypeError('it broke off'))}))
  await sync()
  answer = async () => new Response('{}')
  await sync()
  expect(heard.splice(0), 'half an answer is none').toEqual([true, false])

  answer = async () => new Response('{}', {status: 502})
  await sync()
  answer = async () => { throw new TypeError('Failed to fetch') }
  await sync()
  expect(heard.splice(0)).toEqual([true, false, false])
  answer = async () => new Response('{}')
  await sync()
  expect(heard).toEqual([])

  answer = async () => { throw new DOMException('', 'AbortError') }
  await sync('room-list', AbortSignal.abort()) // to ask for another room too
  await sync('room-list', AbortSignal.abort())
  expect(heard, 'once for each answer').toEqual([true])
})

describe('says that messages aren’t arriving', () => {
  type Server = (input: Request) => Promise<Response>
  const after = (ms: number, {signal}: Request) => new Promise<void>((resolve, reject) => {
    if (ms < Infinity) setTimeout(resolve, ms)
    signal.addEventListener('abort', () => reject(signal.reason as Error))
  })
  const refuses = (ms: number): Server => async input => {
    await after(ms, input)
    return new Response('{}', {status: 504})
  }
  const answers = (ms: number): Server => async input => {
    await after(ms, input)
    return new Response('{}')
  }
  const breaksOff: Server = async input => {
    await after(5000, input)
    return new Response(new ReadableStream({pull: body => body.error(new TypeError('it broke off'))}))
  }
  const everyOther = () => {
    let i = 0
    return () => i++ % 2 === 1
  }
  const isLongPoll = ({url}: Request) => new URL(url).searchParams.get('timeout') !== '0'
  /** An engine with both syncs. When one fails it gives up the other, asks until the server is there, and begins again. */
  const run = async ({rooms, keys, lastRoom = 60, check = 0, isThere = () => true, canRead = true}: {rooms: Server; keys: Server; lastRoom?: number; check?: number; isThere?: () => boolean; canRead?: boolean}) => {
    const said: [state: string, seconds: number][] = []
    const began = performance.now()
    const servers = {rooms, keys, position: '1'}
    const fetch = brakeSyncs(async input => {
      if (typeof input !== 'string') (input as Request).signal.throwIfAborted()
      if (typeof input !== 'string') return (input as Request).url.includes('/rooms/') ? servers.rooms(input as Request) : servers.keys(input as Request)
      await new Promise(resolve => setTimeout(resolve, check))
      return new Response('{}', {status: isThere() ? 200 : 502})
    }, state => {
      if (state !== 'stuck' && state !== said.at(-1)?.[0]) said.push([state, (performance.now() - began) / 1000])
    })
    let isOver = false
    /** Somebody opens or leaves a room: the engine gives up what it asks for rooms, and asks again. */
    let open = () => {}
    const ask = async (name: 'rooms' | 'keys', reach: number, waits: boolean, failed: AbortSignal): Promise<boolean> => {
      const opened = new AbortController()
      if (name === 'rooms') open = () => opened.abort()
      const response = await fetch(`https://x/${name}/sync?pos=${servers.position}&timeout=${waits ? 30_000 : 0}`, {
      method: 'POST', body: JSON.stringify({conn_id: name === 'rooms' ? 'room-list' : 'encryption', lists: name === 'rooms' ? {all_rooms: {ranges: [[0, reach]]}} : {}}), signal: AbortSignal.any([failed, opened.signal]),
      }).catch(() => null)
      return opened.signal.aborted ? ask(name, reach, waits, failed) : response?.ok === true
    }
    const engine = async () => {
      while (!isOver) {
        const abort = new AbortController()
        const sync = async (name: 'rooms' | 'keys', steps: [reach: number, waits: boolean][]) => {
          for (let i = 0; await ask(name, ...steps[Math.min(i, steps.length - 1)], abort.signal) && (canRead || name === 'keys') && !abort.signal.aborted; i++);
          abort.abort()
        }
        await Promise.all([sync('rooms', [[19, false], [Math.min(99, lastRoom), false], [lastRoom, true]]), sync('keys', [[0, true]])])
        while (!isOver && !(await fetch('https://x/_matrix/client/versions')).ok) await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }
    void engine()
    return {said, servers, open: () => open(), stop: () => { isOver = true }}
  }
  const quiet: Server = input => answers(isLongPoll(input) ? 30_000 : 20)(input)

  it.each<[string, Parameters<typeof run>[0]]>([
    ['refuses at once', {rooms: refuses(20), keys: quiet}],
    ['refuses, and then can’t be reached either every second time', {rooms: refuses(20), keys: quiet, isThere: everyOther()}],
    ['isn’t there at all', {rooms: refuses(20), keys: refuses(20), check: 5000, isThere: () => false}],
    ['refuses, and keys at the same moment', {rooms: refuses(20), keys: refuses(20)}],
    ['refuses after 25 s', {rooms: refuses(25_000), keys: quiet}],
    ['never answers', {rooms: refuses(Infinity), keys: quiet}],
    ['never answers, and refuses keys now and then', {rooms: refuses(Infinity), keys: refuses(16_000)}],
    ['never answers, and the engine takes 31 s to find that it’s there', {rooms: refuses(Infinity), keys: refuses(50_000), check: 31_000}],
    ['refuses, and the engine takes 31 s to find that it’s there', {rooms: refuses(20), keys: quiet, check: 31_000}],
    ['has each answer break off', {rooms: breaksOff, keys: quiet}],
    ['sends what the engine can’t read', {rooms: quiet, keys: quiet, canRead: false}],
  ])('30 seconds after it began to ask when the server %s, and takes it back after the next answer', async (_, given) => {
    const {said, servers, stop} = await run(given)
    await vi.advanceTimersByTimeAsync(1_800_000)
    expect(said.map(([state]) => state)).toEqual(['failing'])
    expect(said[0][1]).toBeGreaterThanOrEqual(25)
    expect(said[0][1]).toBeLessThan(31)
    if ((given.canRead ?? true) && given.isThere?.() !== false) {
      Object.assign(servers, {rooms: quiet, keys: quiet})
      await vi.advanceTimersByTimeAsync(120_000)
      expect(said.map(([state]) => state)).toEqual(['failing', 'fine'])
    }
    stop()
  })

  it.each<[string, Server]>([
    ['keys', quiet],
    ['keys, or refuses them now and then', refuses(44_000)],
  ])('and doesn’t take it back when the server answers about rooms once and then only %s', async (_, keys) => {
    let answered = 0
    const {said, stop} = await run({rooms: input => (answered++ > 0 ? refuses(Infinity) : quiet)(input), keys})
    await vi.advanceTimersByTimeAsync(70_000)
    expect(said.map(([state]) => state)).toEqual(['failing'])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(said).toHaveLength(1)
    stop()
  })

  it.each<[string, Partial<Awaited<ReturnType<typeof run>>['servers']>]>([
    ['says at once that there’s no news, over and over', {rooms: answers(20)}],
    ['goes silent while the engine waits for news', {rooms: refuses(Infinity)}],
    ['forgets where the engine was, goes silent, and refuses keys', {rooms: refuses(Infinity), keys: refuses(5000), position: ''}],
  ])('once, and until messages arrive, when all was well and then the server %s', async (_, then) => {
    const {said, servers, stop} = await run({rooms: quiet, keys: quiet})
    await vi.advanceTimersByTimeAsync(100_000)
    expect(said).toEqual([])
    Object.assign(servers, then)
    await vi.advanceTimersByTimeAsync(1_800_000)
    expect(said.map(([state]) => state)).toEqual(['failing'])
    expect(said[0][1]).toBeLessThan(200)
    stop()
  })

  it.each([2000, 5000, 14_000])('has messages come again soon after an outage, also when someone goes to another room every %i ms', async every => {
    let answeredAt = 0
    const answer: Server = input => {
      answeredAt ||= performance.now()
      return quiet(input)
    }
    const {servers, open, stop} = await run({rooms: refuses(20), keys: refuses(20)})
    await vi.advanceTimersByTimeAsync(302_000) // just after it has begun to wait for 15 s
    Object.assign(servers, {rooms: answer, keys: quiet})
    const backAt = performance.now()
    for (let i = 0; i < 300_000 / every; i++) {
      await vi.advanceTimersByTimeAsync(every)
      open()
    }
    expect(answeredAt).toBeGreaterThan(0)
    expect(answeredAt - backAt).toBeLessThanOrEqual(20_000)
    stop()
  })

  it.each<[string, Server, string[]]>([
    ['not while someone goes from room to room and nobody writes', quiet, []],
    ['also while someone goes from room to room', refuses(Infinity), ['failing']],
  ])('%s', async (_, then, expected) => {
    const {said, servers, open, stop} = await run({rooms: quiet, keys: quiet})
    await vi.advanceTimersByTimeAsync(1000)
    servers.rooms = then
    for (let i = 0; i < 30; i++) {
      open()
      await vi.advanceTimersByTimeAsync(20_000)
    }
    expect(said.map(([state]) => state)).toEqual(expected)
    stop()
  })

  it.each<[string, Parameters<typeof run>[0]]>([
    ['has no news', {rooms: quiet, keys: quiet}],
    ['never says that there’s no news, but answers all else', {rooms: input => (isLongPoll(input) ? refuses(Infinity) : quiet)(input), keys: quiet}],
    ['has nothing new, and 25 s of the way there and back', {rooms: input => answers(isLongPoll(input) ? 55_000 : 24_000)(input), keys: quiet, lastRoom: 999}],
    ['takes 20 s for each answer', {rooms: answers(20_000), keys: answers(20_000), lastRoom: 999}],
    ['takes 20 s for each answer, in an account with twenty rooms', {rooms: answers(20_000), keys: answers(20_000), lastRoom: 19}],
    ['refuses only to sync keys', {rooms: quiet, keys: refuses(5)}],
    ['refuses only to sync keys, in an account with ten rooms', {rooms: quiet, keys: refuses(5), lastRoom: 9}],
    ['refuses only to sync keys, in an account with twenty rooms', {rooms: quiet, keys: refuses(5), lastRoom: 19}],
    ['refuses to sync keys after a while, and is slow', {rooms: answers(20_000), keys: refuses(3000)}],
    ['refuses keys after 25 s, and the engine takes as long to find that it’s there', {rooms: quiet, keys: refuses(25_000), check: 25_000}],
    ['ends each wait for news after 10 s, as some proxies do', {rooms: input => (isLongPoll(input) ? refuses(10_000) : answers(20))(input), keys: quiet}],
  ])('not when the server %s', async (_, given) => {
    const {said, stop} = await run(given)
    await vi.advanceTimersByTimeAsync(1_800_000)
    expect(said).toEqual([])
    stop()
  })
})
