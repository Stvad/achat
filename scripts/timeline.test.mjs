// @vitest-environment node
import {once} from 'node:events'
import {createServer} from 'node:http'
import {expect, it, vi} from 'vitest'
import {startGate, until} from './browser/fixture.mjs'
import {broughtBy, noteHere, notingRequests, startTimeline} from './browser/timeline.mjs'

const SLIDING = '/_matrix/client/unstable/org.matrix.simplified_msc3575/sync'
const message = id => ({type: 'm.room.message', event_id: id, content: {}})

it('says what either kind of sync brought, and in which room', () => {
  expect(broughtBy('/_matrix/client/v3/sync', JSON.stringify({
    next_batch: 's1', device_lists: {changed: ['@bob:localhost']}, to_device: {events: [{type: 'm.room.encrypted', content: {}}, {type: 'm.room.encrypted', content: {}}]},
    rooms: {join: {'!abcdefghij:localhost': {timeline: {events: [message('$123456789')]}, ephemeral: {events: [{type: 'm.receipt', content: {}}]}}}},
  }))).toBe('devices of @bob; account: m.room.encrypted ×2; !abcdefg: m.room.message $12345, m.receipt')
  expect(broughtBy(SLIDING, JSON.stringify({
    pos: '1', lists: {all: {count: 3}}, rooms: {'!abcdefghij': {name: 'x', timeline: [message('$123456789')]}},
    extensions: {e2ee: {device_lists: {changed: ['@bob:localhost']}}, receipts: {rooms: {'!other': {type: 'm.receipt', content: {}}}}},
  }))).toBe('devices of @bob; !abcdefg: m.room.message $12345; !other: m.receipt')
  expect(broughtBy(SLIDING, '{"pos":"2","rooms":{},"extensions":{}}')).toBe('no events')
  expect(broughtBy(SLIDING, '{"pos":"2","rooms":{"!abcdefghij":{"notification_count":0,"name":"x"}}}')).toBe('!abcdefg: notification_count name')
})

it('says which devices the server knows, and why it refused', () => {
  expect(broughtBy('/_matrix/client/v3/keys/query', '{"device_keys":{"@bob:localhost":{"ONE":{},"TWO":{}},"@eve:localhost":{}}}')).toBe('@bob has ONE, TWO; @eve has nothing')
  expect(broughtBy('/_matrix/client/v3/devices', '{"errcode":"M_FORBIDDEN","error":"No"}')).toBe('M_FORBIDDEN No')
})

it.each(['', 'null', '[]', '7', '{"rooms":null}', '{"extensions":{"e2ee":null}}', '{"device_keys":{"@a:b":null}}', '{"rooms":[{"type":"x","content":1,"event_id":7}]}', '<html>'])('takes any answer: %s', body => {
  expect(() => [SLIDING, '/_matrix/client/v3/keys/query', '/x'].map(path => broughtBy(path, body))).not.toThrow()
})

it('keeps the scenarios beside each other apart, and what came first above', async () => {
  const [one, two] = [startTimeline(), startTimeline()]
  await Promise.all([one, two].map((timeline, i) => timeline.during(async () => {
    await Promise.resolve()
    noteHere()('page', `in ${i}`)
    noteHere()('page', `before ${i}`, Date.now() - 1000)
  })))
  expect(one.read()).toMatch(/^ +-?\d\.\d{3} page: before 0\n +\d\.\d{3} page: in 0$/)
  expect(two.read()).not.toContain('0\n')
  expect(() => noteHere()('page', 'outside of any')).not.toThrow()
})

it('leaves out what was long before, and the middle of a long line', () => {
  const {note, read} = startTimeline()
  for (let i = 0; i < 9; i++) note('page', `line ${i}`, Date.now() - (i < 7 ? 60_000 : 0))
  note('page', `BEGINNING${'x'.repeat(5000)}END`)
  const lines = read(30_000).split('\n')
  expect(lines).toHaveLength(4)
  expect(lines[0]).toBe('(7 lines before that)')
  expect(lines[2]).toMatch(/line 8$/)
  expect(lines[3]).toMatch(/BEGINNINGx+ … x+END$/)
  expect(lines[3].length).toBeLessThan(500)
})

/** `work` gets a gate before a server that answers with `respond`. */
const atGate = async (respond, work) => {
  const server = createServer(respond).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const timeline = startTimeline()
  await timeline.during(async () => {
    const gate = await startGate(`http://127.0.0.1:${server.address().port}`)
    try { await work(gate, timeline.read) } finally { gate.stop() }
  })
  server.closeAllConnections()
  server.close()
}

it('notes what passes the gate, by device', () => atGate((_, response) => response.end('{"pos":"1","rooms":{"!room":{"timeline":[{"type":"m.reaction","content":{}}]}}}'), async (gate, read) => {
  for (const token of ['one', 'two']) await (await fetch(`${gate.url}${SLIDING}?pos=0`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: '{}'})).text()
  await vi.waitFor(() => expect(read()).toMatch(/device 2: ← #\d+ 200/))
  expect(read()).toMatch(/device 1: → #(\d+) POST org\.matrix\.simplified_msc3575\/sync\n.*device 1: ← #\1 200 after \d+ ms !room: m\.reaction\n.*device 2: → /)
}))

it('notes what a scenario changed in a sync, and an answer that never came', () => atGate((_, response) => response.end('{"pos":"1"}'), async (gate, read) => {
  gate.changeSync = sync => { sync.to_device = {events: [{type: 'made.up', content: {}}]} }
  await (await fetch(`${gate.url}${SLIDING}?pos=0`, {method: 'POST', body: '{}'})).text()
  gate.meddle = () => ({status: 403, json: {errcode: 'M_MADE_UP'}})
  await fetch(`${gate.url}/_matrix/client/v3/devices`)
  await vi.waitFor(() => expect(read()).toMatch(/← #\d+ 403 after \d+ ms M_MADE_UP/))
  gate.meddle = () => 'cut'
  await fetch(`${gate.url}/_matrix/client/v3/devices`).catch(() => {})
  await vi.waitFor(() => expect(read()).toMatch(/#(\d+) is for the scenario: cut\n.*← #\1 cut off/))
  expect(read()).toMatch(/account: made\.up/)
}))

it('knows what a device has taken in of a room, once it asks for what comes after', () => atGate((request, response) => {
  const next = Number(new URL(request.url, 'http://x').searchParams.get('pos')) + 1
  response.end(JSON.stringify({pos: `${next}`, extensions: {receipts: {rooms: {'!a': {type: 'm.receipt', content: {next}}, '!b': {type: 'm.receipt', content: {next: 'elsewhere'}}}}}}))
}, async gate => {
  const sync = async (pos, token = 'one') => void await (await fetch(`${gate.url}${SLIDING}?pos=${pos}`, {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: '{}'})).text()
  await sync(0)
  await sync(1, 'two')
  expect(gate.heardOf('!a', 'm.receipt'), 'the answer can still be on its way').toEqual([])
  await sync(1)
  await sync(2)
  expect(gate.heardOf('!a', 'm.receipt')).toEqual([{next: 1}, {next: 2}])
  expect(gate.heardOf('!a', 'm.fully_read')).toEqual([])
}))

it('leaves a client’s answer to be read, and notes a request that failed', async () => {
  const {note, read} = startTimeline()
  const url = 'https://x.example/_matrix/client/v3/sync'
  const answer = await notingRequests(note, 'bob', async () => new Response('{"next_batch":"s1"}'))(url)
  expect(await answer.json()).toEqual({next_batch: 's1'})
  await expect(notingRequests(note, 'bob', async () => { throw new Error('gone') })(url)).rejects.toThrow('gone')
  expect(read()).toMatch(/← #\d+ 200 after \d+ ms no events\n.*→ .*\n.*failed: gone after \d+ ms/)
})

it('notes what a scenario waits for, and only the first of what it asks for that', async () => {
  const timeline = startTimeline()
  let looks = 0
  const ask = notingRequests(timeline.note, 'bob', async () => new Response('{}'))
  await timeline.during(() => until('the news', async () => {
    await ask('https://x.example/_matrix/client/v3/devices')
    return ++looks > 2
  }))
  expect(looks).toBe(3)
  expect(timeline.read().split('\n').map(line => line.replace(/^ *[\d.]+ |#\d+ | ?\d+ ms */g, ''))).toEqual(['test: waits for the news', 'bob: → GET v3/devices', 'bob: ← 200 after', 'test: has seen the news'])
})

it('shows what was never answered, however long ago it was asked', async () => {
  const {note, read} = startTimeline()
  const url = 'https://x.example/_matrix/client/v3/rooms/!abcdefghijkl:localhost/members'
  await notingRequests(note, 'bob', async () => new Response('{}'))(url)
  void notingRequests(note, 'bob', () => new Promise(() => {}))(url)
  note('page', 'now', Date.now() + 60_000)
  expect(read(-30_000)).toMatch(/^ +[\d.]+ bob: → #\d+ GET v3\/rooms\/!abcdefgh…\/members \(never answered\)\n\(3 lines before that\)\n.*page: now$/)
})

it('says whose a request is only if it says so itself, why it was refused, and nothing of what browsers ask by themselves', () => atGate((_, response) => response.writeHead(403).end('{"errcode":"M_FORBIDDEN","error":"No"}'), async (gate, read) => {
  const ask = (method, headers = {}) => fetch(`${gate.url}/_matrix/client/v3/login`, {method, headers}).then(answer => answer.text())
  await ask('POST', {Authorization: 'Bearer one'})
  await ask('POST')
  await ask('OPTIONS')
  await vi.waitFor(() => expect(read()).toMatch(/nobody: ← #\d+ 403 after \d+ ms M_FORBIDDEN No$/))
  expect(read()).toMatch(/device 1: ← #\d+ 403 after \d+ ms M_FORBIDDEN No\n/)
  expect(read()).not.toContain('OPTIONS')
}))

it('says once what the engine complains of, and how often', () => {
  const {note, read} = startTimeline()
  const complaint = i => note('page', `warning WARN {session="${i}"}: can’t decrypt an event because the key for it isn’t here, and nobody has it`)
  ;[1, 2].forEach(complaint)
  note('page', 'click')
  complaint(3)
  expect(read()).toMatch(/^.*page: click\n.*session="3".*has it \(×3\)$/)
})

it('takes any address', async () => {
  const {note, read} = startTimeline()
  await notingRequests(note, 'bob', async () => new Response('{}'))('https://x.example/_matrix/%E0')
  expect(read()).toMatch(/GET .*%E0/)
})
