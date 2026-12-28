// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import worker from '../index'
import {markOfRoom} from '../../shared/workshop'
import type {Page} from './reading'
import {CLAUDE, createWorld, FRIEND, OWNER, ROOM, STRANGER, type World} from './world.testing'

const KEY = 'a-key-that-is-long-enough-to-be-one'
let world: World
const ask = (path: string, {key = KEY as string | null, set = KEY as string | undefined, method = 'GET', over = {} as object} = {}) =>
  worker.fetch(new Request(`https://achat.example${path}`, {method, headers: key === null ? {} : {authorization: `Bearer ${key}`}}), {...world.env, CLAUDE_READ_KEY: set, ...over})
const read = async (from = ''): Promise<Page> => (await ask(`/claude/room${from && `?from=${from}`}`)).json()
const asHtml = (html: string) => ({format: 'org.matrix.custom.html', formatted_body: html})

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => vi.useRealTimers())

describe('reading the room', () => {
  it('gives what was written, the newest last, with who wrote it, when and where', async () => {
    const root = world.put(OWNER, {msgtype: 'm.text', body: 'weekdays?'})
    const inThread = {rel_type: 'm.thread', event_id: root, is_falling_back: true, 'm.in_reply_to': {event_id: root}}
    const reply = world.put(FRIEND, {msgtype: 'm.text', body: 'yes', 'm.relates_to': inThread})
    world.put(STRANGER, {msgtype: 'm.text', body: 'no', 'm.relates_to': {...inThread, is_falling_back: false, 'm.in_reply_to': {event_id: reply}}})
    const at = Date.now()
    expect(await read()).toEqual({room: ROOM, older: null, newest: at, reactions: [], messages: [
      {id: root, at, sender: OWNER, role: 'owner', edited: null, kind: 'm.text', text: 'weekdays?', thread: root, pulls: [], answers: null},
      {id: reply, at, sender: FRIEND, role: 'member', edited: null, kind: 'm.text', text: 'yes', thread: root, pulls: [], answers: null},
      {id: expect.any(String), at, sender: STRANGER, role: 'member', edited: null, kind: 'm.text', text: 'no', thread: root, pulls: [], answers: reply},
    ]})
  })

  it('gives a message as it reads after an edit, says when that was, and gives none that was deleted', async () => {
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'befoer'})
    const edit = {msgtype: 'm.text', body: '* before', 'm.new_content': {msgtype: 'm.text', body: 'before'}, 'm.relates_to': {rel_type: 'm.replace', event_id: id}}
    world.events.get(id)!.unsigned = {'m.relations': {'m.replace': {content: edit, origin_server_ts: 5}}}
    world.put(OWNER, edit)
    world.put(OWNER, {})
    expect((await read()).messages.map(({text, edited}) => [text, edited])).toEqual([['before', 5]])
    world.events.get(id)!.unsigned = {'m.relations': {'m.replace': {content: edit}}}
    expect((await read()).messages).toMatchObject([{edited: Date.now()}])
  })

  it('gives the words that apps show, and says when it can’t be sure of them', async () => {
    world.put(FRIEND, {msgtype: 'm.text', body: 'harmless', ...asHtml('what <b>people</b> see')})
    world.put(FRIEND, {msgtype: 'm.text', body: 'harmless', ...asHtml('<font color="white">hidden</font>')})
    world.put(CLAUDE, {msgtype: 'm.text', body: 'See https://x.example', ...asHtml('See <a href="https://x.example">this</a>')})
    const {messages} = await read()
    expect(messages.map(({text, unsure}) => [text, unsure])).toEqual([['what people see', undefined], ['harmless', true], ['See https://x.example', undefined]])
  })

  it.each([
    ['of a kind we don’t know', {msgtype: 'm.location', body: 'here'}],
    ['that has words only for some apps', {msgtype: 'm.text', body: '', ...asHtml('words')}],
    ['that is too long to give in full', {msgtype: 'm.text', body: 'x'.repeat(9000)}],
  ])('can’t be sure of one %s', async (_, content) => {
    world.put(FRIEND, content)
    expect((await read()).messages).toMatchObject([{unsure: true}])
  })

  it('says that there’s a picture, with its caption', async () => {
    world.put(OWNER, {msgtype: 'm.image', body: 'IMG_1.png', url: 'mxc://x/secret'})
    world.put(OWNER, {msgtype: 'm.image', body: 'like this', filename: 'IMG_1.png', url: 'mxc://x/secret'})
    expect((await read()).messages.map(({kind, text, unsure}) => [kind, text, unsure])).toEqual([['m.image', '', undefined], ['m.image', 'like this', undefined]])
  })

  it('gives reactions with who put them, but not those taken back', async () => {
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'hi'})
    world.put(FRIEND, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')
    world.put(FRIEND, {}, 'm.reaction')
    expect((await read()).reactions).toEqual([{to: id, key: '✅', sender: FRIEND, role: 'member'}])
  })

  it('says which pull requests a thread is about, and takes nobody’s word for it', async () => {
    const {id: asked} = await world.write(OWNER, '@Claude show the weekday')
    await world.openPull()
    await world.finishChecks('success')
    world.put(FRIEND, {msgtype: 'm.text', body: 'See https://github.com/Stvad/achat/pull/99', 'dev.achat.result': {pull: 99, outcome: 'passed'}})
    const {messages} = await read()
    expect(messages.filter(({thread}) => thread === asked).length).toBeGreaterThan(2)
    for (const {thread, pulls} of messages) expect(pulls).toEqual(thread === asked ? [12] : [])
  })

  it('says it of a result for one that nobody asked for here, also after that was withdrawn', async () => {
    await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
    await world.finishChecks('success')
    expect((await read()).messages.map(({pulls}) => pulls)).toEqual([[12]])
    world.pull!.state = 'closed'
    await world.webhook('pull_request', {pull_request: {number: 12}})
    const [{pulls, edited}] = (await read()).messages
    expect([pulls, edited]).toEqual([[12], Date.now()])
  })

  it('says it of a result that has changed, and of the note about that', async () => {
    await world.openPull({head: {ref: 'claude/other', sha: 'aaa', repo: {full_name: 'Stvad/achat'}}})
    await world.finishChecks('success')
    world.pull!.head.sha = 'bbb'
    await world.finishChecks('success')
    const {messages} = await read()
    expect(messages.map(({pulls, text}) => [pulls, text.includes('has new commits')])).toEqual([[[12], false], [[12], true]])
  })

  it('says how new a page is by what the owner and Claude did, because others’ servers can claim any time', async () => {
    for (let count = 0; count < 3; count++) world.events.get(world.put(FRIEND, {msgtype: 'm.text', body: 'x'}))!.origin_server_ts = 1000
    expect((await read()).newest).toBeNull()
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'hi'})
    world.events.get(id)!.origin_server_ts = 5
    expect((await read()).newest).toBe(5)
    world.put(OWNER, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')
    expect((await read()).newest).toBe(Date.now())
  })

  it('leaves out what isn’t a message or a reaction', async () => {
    world.put(OWNER, {membership: 'join'}, 'm.room.member')
    world.put(OWNER, {'m.relates_to': {rel_type: 'm.reference', event_id: '$x', key: 'x'}}, 'm.reaction')
    expect(await read()).toEqual({room: ROOM, messages: [], reactions: [], newest: Date.now(), older: null})
  })

  it('goes back page by page until the beginning', async () => {
    for (let count = 0; count < 250; count++) world.put(OWNER, {msgtype: 'm.text', body: String(count)})
    const seen: string[] = []
    let from: string | null = ''
    let pages = 0
    while (from !== null && pages++ < 9) {
      const {messages, older}: Page = await read(from)
      seen.unshift(...messages.map(({text}) => text))
      from = older
    }
    expect([pages, seen]).toEqual([3, Array.from({length: 250}, (_, count) => String(count))])
  })
})

describe('a picture', () => {
  const picture = (id: string, options?: Parameters<typeof ask>[1]) => ask(`/claude/room/picture?message=${encodeURIComponent(id)}`, options)
  const downloads = () => world.requested.filter(request => request.includes('/media/'))
  const post = (more: object = {}) => world.put(OWNER, {msgtype: 'm.image', body: 'a.png', url: 'mxc://x/one', ...more})
  beforeEach(() => {
    world.media = {'x/one': new TextEncoder().encode('the first'), 'x/two': new TextEncoder().encode('the second')}
  })

  it('is given for the message it’s in, and never as something that a browser would show', async () => {
    const response = await picture(post())
    expect([response.status, await response.text()]).toEqual([200, 'the first'])
    expect(Object.fromEntries(response.headers)).toMatchObject({'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'})
  })

  it('is the one that people see after an edit', async () => {
    const id = post()
    world.events.get(id)!.unsigned = {'m.relations': {'m.replace': {content: {'m.new_content': {msgtype: 'm.image', body: 'b.png', url: 'mxc://x/two'}}, origin_server_ts: 5}}}
    expect(await (await picture(id)).text()).toBe('the second')
  })

  it('isn’t there for anything but a message with a picture that we can get', async () => {
    const ids = [
      '', '$nowhere', 'mxc://x/one', '..', '../messages', world.put(OWNER, {}), world.put(OWNER, {msgtype: 'm.text', body: 'hi', url: 'mxc://x/one'}), post({msgtype: 'm.file'}),
      world.put(OWNER, {msgtype: 'm.image', url: 'mxc://x/one'}, 'm.sticker'),
      ...[undefined, 5, 'https://x/one', 'mxc://x/../one', 'mxc://x/one?allow_redirect=true', 'mxc://x/one/two'].map(url => post({url})),
    ]
    for (const id of ids) expect([id, (await picture(id)).status]).toEqual([id, 404])
    expect((await ask('/claude/room/picture')).status).toBe(404)
    expect(downloads()).toEqual([])
    expect((await picture(post({url: 'mxc://x/gone'}))).status).toBe(404)
  })

  it('is looked for in this room only', async () => {
    await picture('$a/../../../!other:x/event/$b?x=')
    expect(world.requested).toEqual([`GET https://hs.x/_matrix/client/v3/rooms/${encodeURIComponent(ROOM)}/event/${encodeURIComponent('$a/../../../!other:x/event/$b?x=')}`])
  })

  it('isn’t given if its server says that it’s too large', async () => {
    const [most, id] = [50 * 1024 * 1024, post()]
    let length = most
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await world.fakeFetch(url, init)
      return url.includes('/media/') ? new Response(response.body, {headers: {'content-length': String(length)}}) : response
    })
    expect(await (await picture(id)).text()).toBe('the first')
    length++
    const response = await picture(id)
    expect([response.status, await response.text()]).toEqual([502, ''])
  })
})

describe('who may read it', () => {
  const nothing = async (path: string, options?: Parameters<typeof ask>[1]) => {
    const response = await ask(path, options)
    return [response.status, await response.text(), JSON.stringify([...response.headers])]
  }

  it('answers without the right key as if there were nothing', async () => {
    const id = world.put(OWNER, {msgtype: 'm.image', body: 'a.png', url: 'mxc://x/one'})
    const missing = await nothing('/claude/nowhere')
    expect(missing[0]).toBe(404)
    for (const key of [null, '', 'wrong', KEY.slice(0, -1), `${KEY}x`, KEY.toUpperCase(), 'undefined']) expect(await nothing('/claude/room', {key})).toEqual(missing)
    expect(await nothing(`/claude/room?key=${KEY}`, {key: null})).toEqual(missing)
    for (const key of [null, 'wrong']) expect(await nothing(`/claude/room/picture?message=${encodeURIComponent(id)}`, {key})).toEqual(missing)
    expect(world.requested).toEqual([])
  })

  it('isn’t there without a key, with a short one, or while the rest isn’t set up', async () => {
    const missing = await nothing('/claude/nowhere')
    expect(await nothing('/claude/room', {set: undefined, key: 'undefined'})).toEqual(missing)
    expect(await nothing('/claude/room', {set: '', key: ''})).toEqual(missing)
    expect(await nothing('/claude/room', {set: 'short', key: 'short'})).toEqual(missing)
    expect(await nothing('/claude/room', {over: {CLAUDE_MATRIX_TOKEN: undefined}})).toEqual(missing)
  })

  it('only reads, and only this room', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) for (const path of ['/claude/room', '/claude/room/picture?message=$x']) expect((await ask(path, {method})).ok).toBe(false)
    expect(world.requested).toEqual([])
    await ask(`/claude/room?from=${encodeURIComponent('t1&room=!other:x/../../!other:x/messages?')}&room=!other:x`)
    expect(world.requested).toEqual([expect.stringMatching(/^GET /)])
    const {pathname, searchParams} = new URL(world.requested[0].slice('GET '.length))
    expect(pathname).toBe(`/_matrix/client/v3/rooms/${encodeURIComponent(ROOM)}/messages`)
    expect([...searchParams.keys()]).toEqual(['dir', 'limit', 'filter', 'from'])
  })

  it('gives away no address of a file, nor how Claude checks an approval', async () => {
    world.put(OWNER, {msgtype: 'm.image', body: 'a.png', url: 'mxc://x/secret'})
    world.put(CLAUDE, {msgtype: 'm.text', body: 'Ready', 'dev.achat.result': {pull: 12, sha: 'secret', changes: 'secret', words: 'secret', outcome: 'passed'}})
    expect(await (await ask('/claude/room')).text()).not.toMatch(/secret|matrix"|Bearer/)
  })

  it('says that it failed without saying why', async () => {
    world.homeserverError = 500
    const response = await ask('/claude/room')
    expect([response.status, await response.text()]).toEqual([502, ''])
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY)
  })
})

describe('which conversation Claude takes requests in', () => {
  const whichIsIt = async (over = {}) => {
    const response = await ask('/claude/workshop', {key: null, over})
    return [response.status, response.headers.get('cache-control'), await response.text()]
  }
  it('can be recognized by whoever is in it, and says nothing to anybody else', async () => {
    const [status, kept, text] = await whichIsIt()
    expect([status, kept, JSON.parse(String(text))]).toEqual([200, 'no-store', {room: await markOfRoom(ROOM)}])
    expect(text).not.toContain(ROOM)
    expect(await markOfRoom('!another:x')).not.toBe(await markOfRoom(ROOM))
    expect(world.requested).toEqual([])
  })

  it('is none while Claude takes no requests', async () => {
    expect(await whichIsIt({CLAUDE_MATRIX_TOKEN: undefined})).toEqual([200, 'no-store', '{"room":null}'])
  })
})
