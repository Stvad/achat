import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {brakeSyncs, type SyncState} from './syncBrake'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const setUp = () => {
  const sent: string[] = []
  const told: SyncState[] = []
  /** `quiet` is a position without news, so it's kept open. */
  const server = {status: 200, takes: 10, isReachable: true, quiet: 'none'}
  const fetch = brakeSyncs(async input => {
    const {search} = new URL(input instanceof Request ? input.url : input)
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
  }, state => told.push(state))
  /** With `lastRoom` as on the way down the list, where the server isn't to wait. After a failure the engine begins there. */
  const sync = (position: string | number, connection = 'room-list', signal?: AbortSignal, lastRoom?: number, timeout = lastRoom ? 0 : 30_000) =>
    fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position}&timeout=${timeout}`, {
      method: 'POST', body: JSON.stringify({conn_id: connection, lists: lastRoom && {all_rooms: {ranges: [[0, lastRoom]]}}}), signal,
    })
  /** As the engine does: at once, until the time is over. */
  const repeat = async (ms: number, position: string | number = 1, lastRoom?: number) => {
    const end = Date.now() + ms
    const loop = async () => { while (Date.now() < end) await sync(position, undefined, undefined, lastRoom) }
    const done = loop()
    await vi.advanceTimersByTimeAsync(ms + 60_000)
    await done
  }
  /** That many in a row, and not a moment longer. */
  const again = async (times: number, connection?: string, lastRoom?: number) => {
    for (let i = 0; i < times; i++) {
      let answered = false
      void sync(1, connection, undefined, lastRoom).catch(() => {}).then(() => { answered = true })
      while (!answered) await vi.advanceTimersByTimeAsync(50)
    }
  }
  const next = async (position: string | number, connection?: string) => {
    const answer = sync(position, connection)
    await vi.advanceTimersByTimeAsync(server.takes)
    return answer
  }
  return {sent, told, server, fetch, sync, repeat, again, next}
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

it('doesn’t take asking for more rooms for proof that syncing works', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 500
  await again(7)
  server.status = 200
  await again(1)
  void sync(1, 'room-list', undefined, 19)
  await vi.advanceTimersByTimeAsync(server.takes)
  expect(told).toEqual(['failing'])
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
  const {told, server, sync} = setUp()
  for (const lastRoom of [19, 99, 19, 99, 19, 99, 19, 99, 19]) {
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

it('slows down one that never gets past the first rooms, and says so', async () => {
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
  expect(told).toEqual(['failing'])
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

it('takes it for failing when the server refuses each step', async () => {
  const {told, server, sync} = setUp()
  server.status = 502
  void sync(1, 'room-list', undefined, 999)
  await vi.advanceTimersByTimeAsync(server.takes)
  for (const lastRoom of [19, 99, 199, 299, 399, 499]) {
    void sync(1, 'room-list', undefined, lastRoom)
    await vi.advanceTimersByTimeAsync(4000)
  }
  expect(told).toEqual(['failing'])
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
  expect(ok.told).toEqual(['stuck', 'stuck', 'failing', 'stuck', 'stuck'])
  const refused = setUp()
  refused.server.status = 429
  await refused.repeat(5000)
  expect(refused.told).toEqual(['failing'])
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
  expect(told).toEqual(['failing'])
})

it('still finds out that the engine is stuck after the server refused for a while', async () => {
  const {told, server, again} = setUp()
  server.status = 429
  await again(4)
  server.status = 200
  await again(6)
  expect(told).toContain('stuck')
})

it('doesn’t take starting over without an answer for getting on', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 400 // as for a position that the server has forgotten
  await again(7)
  void sync('')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(told).toEqual(['failing'])
})

it('slows down an engine whose server forgets each position that it gives, and says that messages aren’t arriving', async () => {
  const told: SyncState[] = []
  let given = 0
  const fetch = brakeSyncs(async input => {
    await new Promise(resolve => setTimeout(resolve, 20))
    if (new URL((input as Request).url).searchParams.get('pos')) return new Response('{}', {status: 400})
    given++
    return new Response('{}')
  }, state => told.push(state))
  const engine = async () => {
    while (given < 12) for (const position of ['', String(given + 1)]) await fetch(`https://x/sync?pos=${position}&timeout=0`, {method: 'POST', body: JSON.stringify({conn_id: 'room-list', lists: {all_rooms: {ranges: [[0, 19]]}}})})
  }
  const done = engine()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(given).toBeLessThan(12)
  expect(told).toEqual(['failing'])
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

it('says when it goes on, and only that connection counts', async () => {
  const {told, server, repeat, next} = setUp()
  server.status = 500
  await repeat(5000)
  server.status = 200
  await next(1, 'keys')
  await next(2, 'keys')
  await next(1)
  expect(told).toEqual(['failing'])
  await next(2)
  expect(told).toEqual(['failing', 'fine'])
})

it('is out of trouble once the server keeps a sync open to wait for news', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 500
  await again(7)
  Object.assign(server, {status: 200, takes: 30_000})
  void sync(1)
  await vi.advanceTimersByTimeAsync(4000)
  expect(told).toEqual(['failing'])
  await vi.advanceTimersByTimeAsync(20_000)
  expect(told).toEqual(['failing', 'fine'])
})

it.each([6000, 30_000, 59_000])('says that messages aren’t arriving when each request takes long to fail (%i ms)', async takes => {
  const {told, server, repeat} = setUp()
  Object.assign(server, {status: 504, takes})
  await repeat(10 * 60_000, 1, 19)
  expect(told).toEqual(['failing'])
})

it('doesn’t take back that messages aren’t arriving when failing only takes longer', async () => {
  const {told, server, again} = setUp()
  server.status = 502
  await again(7)
  server.takes = 30_000
  await again(3, 'room-list', 19)
  expect(told).toEqual(['failing'])
})

it('says that messages aren’t arriving when the server never answers', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  for (let i = 0; i < 6; i++) {
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(90_000)
    abort.abort() // as the engine does then
    await given
  }
  expect(told).toEqual(['failing'])
})

it('takes back that messages aren’t arriving soon after one arrives, although there’s no news about keys', async () => {
  const {told, server, sync, again, next} = setUp()
  server.status = 502
  await again(7, 'room-list')
  await again(7, 'keys')
  Object.assign(server, {status: 200, quiet: '1'})
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(100)
  await next(8, 'room-list')
  await next(9, 'room-list')
  await vi.advanceTimersByTimeAsync(6000)
  expect(told).toEqual(['failing', 'fine'])
})

it.each(['fails when it wakes up', 'is given up by the engine after that'])('doesn’t call it trouble when a phone slept during a request, which %s', async how => {
  const {sent, told, server, sync} = setUp()
  Object.assign(server, how.startsWith('fails') ? {status: 502, takes: 3001} : {takes: Infinity})
  for (let i = 0; i < 8; i++) {
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 19).catch(() => {})
    while (sent.length === i) await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(2900) // someone has a short look
    vi.setSystemTime(Date.now() + 600_000) // nothing runs meanwhile
    await vi.advanceTimersByTimeAsync(101)
    abort.abort()
    await given
  }
  expect(told).toEqual([])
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

it('says that messages aren’t arriving when every answer breaks off, however late it began', async () => {
  const told: SyncState[] = []
  const fetch = brakeSyncs(async () => {
    await new Promise(resolve => setTimeout(resolve, 10_000))
    return new Response(new ReadableStream({pull: body => body.error(new TypeError('it broke off'))}))
  }, state => told.push(state))
  const loop = async () => { for (let i = 0; i < 7; i++) await fetch('https://x/sync?pos=1', {method: 'POST', body: JSON.stringify({conn_id: 'room-list'})}).catch(() => {}) }
  const done = loop()
  await vi.advanceTimersByTimeAsync(120_000)
  await done
  expect(told).toEqual(['failing'])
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

it('doesn’t take a server that is slow to answer for one that waits for news', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 502
  await again(7, 'room-list', 19)
  Object.assign(server, {status: 200, takes: 12_000})
  void sync(1, 'room-list', undefined, 19)
  await vi.advanceTimersByTimeAsync(11_000)
  expect(told).toEqual(['failing'])
})

it('doesn’t mind when waiting for news breaks off after a while each time, as behind some proxies', async () => {
  const {told, server, sync, again} = setUp()
  for (let i = 0; i < 12; i++) {
    Object.assign(server, {status: 200, takes: 10})
    await again(1, 'room-list', 19)
    Object.assign(server, {status: 504, takes: 10_000})
    void sync(1)
    await vi.advanceTimersByTimeAsync(11_000)
  }
  expect(told).toEqual([])
})

it('goes by the sync for rooms alone, because only that one brings messages', async () => {
  const {told, server, sync, again, next} = setUp()
  server.status = 502
  await again(8, 'keys')
  expect(told).toEqual([])
  await again(8, 'room-list')
  Object.assign(server, {status: 200, quiet: '3'})
  await next(2, 'keys')
  void sync(3, 'keys')
  await vi.advanceTimersByTimeAsync(40_000)
  expect(told).toEqual(['failing'])
})

it('calls it neither failing nor stuck when the engine begins with the first rooms again because the sync for keys failed', async () => {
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
  told.length = 0
  const began = Date.now()
  for (const lastRoom of [19, 99, 199, 299, 399, 499]) await again(1, 'room-list', lastRoom)
  expect(Date.now() - began).toBeLessThan(16_000) // for the first one
  server.takes = 30_000
  void sync(1, 'room-list', undefined, 499, 30_000)
  await vi.advanceTimersByTimeAsync(6000)
  expect(told).toEqual(['stuck', 'fine'])
})

it.each([9, 19, 60])('calls it neither failing nor stuck when the sync for keys fails and the rooms up to number %i have no news', async lastRoom => {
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

it('ends a request that gets no answer, and says that messages aren’t arriving', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  const ended = expect(sync(1, 'room-list', undefined, 19)).rejects.toThrow('didn’t answer')
  await vi.advanceTimersByTimeAsync(60_000)
  await ended
  expect(told).toEqual(['failing'])
})

it('lets a large answer take its time', async () => {
  const told: SyncState[] = []
  const fetch = brakeSyncs(async input => {
    const {signal} = input as Request
    return new Response(new ReadableStream({start: body => {
      signal.addEventListener('abort', () => body.error(signal.reason))
      setTimeout(() => {
        body.enqueue(new TextEncoder().encode('{}'))
        body.close()
      }, 90_000)
    }}))
  }, state => told.push(state))
  const answer = fetch('https://x/sync?pos=1', {method: 'POST', body: JSON.stringify({conn_id: 'room-list'})})
  await vi.advanceTimersByTimeAsync(90_000)
  expect(await (await answer).json()).toEqual({})
  expect(told).toEqual([])
})

it('has a sync for keys that goes on failing wait until rooms are there, because it would end theirs', async () => {
  const {sent, server, sync, again} = setUp()
  Object.assign(server, {status: 502, takes: 5})
  await again(6, 'keys')
  Object.assign(server, {status: 200, takes: 40_000})
  void sync(1, 'room-list', undefined, 19)
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(39_000)
  expect(sent.length).toBe(7)
  await vi.advanceTimersByTimeAsync(1000)
  void sync(1, 'room-list', undefined, 19, 30_000)
  await vi.advanceTimersByTimeAsync(4000)
  expect(sent.length).toBe(8)
  await vi.advanceTimersByTimeAsync(1100)
  expect(sent.length, 'once the server waits for news about them').toBe(9)
})

it('counts how long rooms were asked for in vain, however often the engine gave that up', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  for (let i = 0; i < 4; i++) {
    expect(told).toEqual([])
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(16_000)
    abort.abort()
    await given
  }
  expect(told).toEqual(['failing'])
})

it('goes on saying that messages aren’t arriving when the engine gives up the first request with a new position each time', async () => {
  const {told, server, sync, next} = setUp()
  await next(1)
  server.takes = Infinity
  for (let i = 0; i < 8; i++) {
    const abort = new AbortController()
    const given = sync(2, 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(16_000)
    abort.abort()
    await given
  }
  expect(told).toEqual(['failing'])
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

it('says that messages aren’t arriving after a minute also when each request ends at once', async () => {
  const {told, server, sync} = setUp()
  for (let i = 0; i < 6; i++) {
    expect(told).toEqual([])
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal, 19).catch(() => {})
    await vi.advanceTimersByTimeAsync(server.takes / 2)
    abort.abort() // because the one for keys failed
    await given
    await vi.advanceTimersByTimeAsync(12_500) // it asks whether the server is there
  }
  expect(told).toEqual(['failing'])
})

it('begins to count anew after a long pause', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 502
  await again(1, 'room-list', 19)
  vi.setSystemTime(Date.now() + 3_600_000) // the device slept
  server.takes = Infinity
  void sync(1, 'room-list', undefined, 19).catch(() => {})
  await vi.advanceTimersByTimeAsync(59_000)
  expect(told).toEqual([])
  await vi.advanceTimersByTimeAsync(1000)
  expect(told).toEqual(['failing'])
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

it('ends a request that a phone slept through, without calling it trouble', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  const ended = expect(sync(1, 'room-list', undefined, 19)).rejects.toThrow('didn’t answer')
  await vi.advanceTimersByTimeAsync(3000)
  vi.setSystemTime(Date.now() + 600_000) // nothing runs meanwhile
  await vi.advanceTimersByTimeAsync(57_000)
  await ended
  expect(told).toEqual([])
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

it('counts a refusal that had arrived when the engine gave that one up', async () => {
  const told: SyncState[] = []
  let abort = new AbortController()
  const fetch = brakeSyncs(async () => {
    void Promise.resolve().then(() => abort.abort()) // because the other one failed in the same moment
    return new Response('{}', {status: 502})
  }, state => told.push(state))
  for (let i = 0; i < 7; i++) {
    abort = new AbortController()
    void fetch('https://x/sync?pos=1', {method: 'POST', body: JSON.stringify({conn_id: 'room-list'}), signal: abort.signal}).catch(() => {})
    await vi.advanceTimersByTimeAsync(20_000)
  }
  expect(told).toEqual(['failing'])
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

it('goes on counting when the engine asks whether the server is there before it tries again', async () => {
  const {told, server, again} = setUp()
  Object.assign(server, {status: 504, takes: 6000})
  for (let i = 0; i < 7; i++) {
    await again(1, 'room-list', 19)
    await vi.advanceTimersByTimeAsync(8000)
  }
  expect(told).toEqual(['failing'])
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
  const {sent, told, server, sync} = setUp()
  server.takes = 30_000
  for (let i = 0; i < 12; i++) {
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(2000)
    abort.abort()
    await given
  }
  expect([sent.length, told]).toEqual([12, []])
})

it('goes on counting where the engine gives up one sync because the other failed', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 500
  for (let i = 0; i < 8; i++) {
    await again(1)
    const abort = new AbortController()
    const given = sync(1, 'room-list', abort.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(5)
    abort.abort()
    await given
  }
  expect(told).toEqual(['failing'])
})

it('forgets about failures from a while ago', async () => {
  const {told, server, again} = setUp()
  server.status = 500
  for (let i = 0; i < 4; i++) {
    await again(3)
    await vi.advanceTimersByTimeAsync(60_000)
  }
  expect(told).toEqual([])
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
