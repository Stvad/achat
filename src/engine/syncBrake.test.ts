import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {brakeSyncs, type SyncState} from './syncBrake'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const setUp = () => {
  const sent: string[] = []
  const told: SyncState[] = []
  /** `quiet` is a position without news, so it's kept open. */
  const server = {status: 200, takes: 10, quiet: 'none'}
  const fetch = brakeSyncs(async input => {
    const {search} = new URL(input instanceof Request ? input.url : input)
    sent.push(search)
    const takes = search === `?pos=${server.quiet}` ? 30_000 : server.takes
    await new Promise((resolve, reject) => {
      if (takes < Infinity) setTimeout(resolve, takes)
      if (!(input instanceof Request)) return
      if (input.signal.aborted) reject(input.signal.reason)
      input.signal.addEventListener('abort', () => reject(input.signal.reason))
    })
    return new Response('{}', {status: server.status})
  }, state => told.push(state))
  const sync = (position: string | number, connection = 'rooms', signal?: AbortSignal) =>
    fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position}`, {method: 'POST', body: JSON.stringify({conn_id: connection}), signal})
  /** As the engine does: at once, until the time is over. */
  const repeat = async (ms: number, position: string | number = 1) => {
    const end = Date.now() + ms
    const loop = async () => { while (Date.now() < end) await sync(position) }
    const done = loop()
    await vi.advanceTimersByTimeAsync(ms + 60_000)
    await done
  }
  /** That many in a row, and not a moment longer. */
  const again = async (times: number, connection?: string) => {
    for (let i = 0; i < times; i++) {
      let answered = false
      void sync(1, connection).then(() => { answered = true })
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
  const {told, server, again, next} = setUp()
  server.status = 400 // as for a position that the server has forgotten
  await again(7)
  await next('')
  expect(told).toEqual(['failing'])
})

it('slows down both connections when neither gets anything out of the answers', async () => {
  const {sent, sync} = setUp()
  const end = Date.now() + 60_000
  const loop = async (connection: string) => { while (Date.now() < end) await sync(1, connection) }
  const both = Promise.all([loop('rooms'), loop('keys')])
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

it('is out of trouble once the server waited for news, although there was none', async () => {
  const {told, server, sync, again} = setUp()
  server.status = 500
  await again(7)
  Object.assign(server, {status: 200, takes: 30_000})
  void sync(1)
  await vi.advanceTimersByTimeAsync(29_000)
  expect(told, 'it could still fail').toEqual(['failing'])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(told).toEqual(['failing', 'fine'])
})

it.each([6000, 30_000, 60_000])('says that messages aren’t arriving when each request takes long to fail (%i ms)', async takes => {
  const {told, server, repeat} = setUp()
  Object.assign(server, {status: 504, takes})
  await repeat(10 * 60_000)
  expect(told).toEqual(['failing'])
})

it('doesn’t take back that messages aren’t arriving when failing only takes longer', async () => {
  const {told, server, again} = setUp()
  server.status = 502
  await again(7)
  server.takes = 30_000
  await again(3)
  expect(told).toEqual(['failing'])
})

it('says that messages aren’t arriving when the server never answers', async () => {
  const {told, server, sync} = setUp()
  server.takes = Infinity
  for (let i = 0; i < 6; i++) {
    const abort = new AbortController()
    const given = sync(1, 'rooms', abort.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(90_000)
    abort.abort() // as the engine does then
    await given
  }
  expect(told).toEqual(['failing'])
})

it('takes back that messages aren’t arriving soon after one arrives, although there’s no news about keys', async () => {
  const {told, server, sync, again, next} = setUp()
  server.status = 502
  await again(7, 'rooms')
  await again(7, 'keys')
  Object.assign(server, {status: 200, quiet: '1'})
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(100)
  await next(8, 'rooms')
  await next(9, 'rooms')
  await vi.advanceTimersByTimeAsync(6000)
  expect(told).toEqual(['failing', 'failing', 'fine'])
})

it.each(['fails when it wakes up', 'is given up by the engine after that'])('doesn’t call it trouble when a phone slept during a request, which %s', async how => {
  const {told, server, sync} = setUp()
  Object.assign(server, how.startsWith('fails') ? {status: 502, takes: 10_001} : {takes: Infinity})
  for (let i = 0; i < 8; i++) {
    const abort = new AbortController()
    const given = sync(1, 'rooms', abort.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(10_000) // someone has a short look
    vi.setSystemTime(Date.now() + 600_000) // nothing runs meanwhile
    await vi.advanceTimersByTimeAsync(1)
    abort.abort()
    await given
  }
  expect(told).toEqual([])
})

it('lets the other connection go on at once when one got through, and is in trouble while either is', async () => {
  const {sent, told, server, sync, again, next} = setUp()
  server.status = 500
  await again(9, 'rooms')
  await again(9, 'keys')
  told.length = 0
  void sync(1, 'keys')
  await vi.advanceTimersByTimeAsync(100)
  const before = sent.length
  server.status = 200
  await next(1, 'other')
  expect(sent.length, 'an answer alone proves nothing').toBe(before + 1)
  await next(2, 'other')
  await vi.advanceTimersByTimeAsync(100)
  expect(sent.length).toBe(before + 3)
  expect(told).toEqual([])
  await next(2, 'keys')
  await again(1, 'rooms')
  expect(told).toEqual([])
  await next(2, 'rooms')
  expect(told).toEqual(['fine'])
})

it('doesn’t hold back a request that the engine gave up', async () => {
  const {sent, sync, next} = setUp()
  for (let i = 0; i < 6; i++) {
    const answer = sync(1)
    await vi.advanceTimersByTimeAsync(4000)
    await answer
  }
  const before = sent.length
  const abort = new AbortController()
  void sync(1, 'rooms', abort.signal).catch(() => {})
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before)
  abort.abort()
  await vi.advanceTimersByTimeAsync(1)
  expect(sent.length).toBe(before + 1)
  const atOnce = new AbortController()
  let isOver = false
  void sync(1, 'rooms', atOnce.signal).catch(() => { isOver = true })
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
    const given = sync(1, 'rooms', abort.signal).catch(() => {})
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
    const given = sync(1, 'rooms', abort.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(5)
    abort.abort()
    await given
  }
  expect(told).toEqual(['failing'])
})

it('slows down one connection that fails, although the other had just got on', async () => {
  const {sent, server, sync, next} = setUp()
  await next(1, 'keys')
  Object.assign(server, {status: 500, quiet: '2'})
  for (const end = Date.now() + 60_000; Date.now() < end;) {
    let answered = false
    void sync(1, 'rooms').then(() => { answered = true })
    await vi.advanceTimersByTimeAsync(1)
    const abort = new AbortController()
    const keys = sync(2, 'keys', abort.signal).catch(() => {})
    while (!answered) await vi.advanceTimersByTimeAsync(5)
    abort.abort() // the engine gives up the other one, and asks for both again
    await keys
  }
  expect(sent.length).toBeLessThan(40)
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
