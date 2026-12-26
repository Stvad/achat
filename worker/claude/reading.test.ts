// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import worker from '../index'
import type {Page} from './reading'
import {CLAUDE, createWorld, FRIEND, OWNER, ROOM, STRANGER, type World} from './world.testing'

const KEY = 'a-key-that-is-long-enough-to-be-one'
let world: World
const ask = (path: string, {key = KEY as string | null, set = KEY as string | undefined, method = 'GET', over = {} as object} = {}) =>
  worker.fetch(new Request(`https://achat.example${path}`, {method, headers: key === null ? {} : {authorization: `Bearer ${key}`}}), {...world.env, CLAUDE_READ_KEY: set, ...over})
const read = async (from = ''): Promise<Page> => (await ask(`/claude/room${from && `?from=${from}`}`)).json()
const texts = async () => (await read()).messages.map(({text}) => text)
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
    expect(await read()).toEqual({older: null, reactions: [], messages: [
      {id: root, at, sender: OWNER, role: 'owner', kind: 'm.text', text: 'weekdays?', thread: null, answers: null},
      {id: reply, at, sender: FRIEND, role: 'friend', kind: 'm.text', text: 'yes', thread: root, answers: null},
      {id: expect.any(String), at, sender: STRANGER, role: 'other', kind: 'm.text', text: 'no', thread: root, answers: reply},
    ]})
  })

  it('gives a message as it reads after an edit, and none that was deleted', async () => {
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'befoer'})
    const edit = {msgtype: 'm.text', body: '* before', 'm.new_content': {msgtype: 'm.text', body: 'before'}, 'm.relates_to': {rel_type: 'm.replace', event_id: id}}
    world.events.get(id)!.unsigned = {'m.relations': {'m.replace': {content: edit}}}
    world.put(OWNER, edit)
    world.put(OWNER, {})
    expect(await texts()).toEqual(['before'])
  })

  it('gives the words that apps show, and says when it can’t be sure of them', async () => {
    world.put(FRIEND, {msgtype: 'm.text', body: 'harmless', ...asHtml('what <b>people</b> see')})
    world.put(FRIEND, {msgtype: 'm.text', body: 'harmless', ...asHtml('<font color="white">hidden</font>')})
    world.put(CLAUDE, {msgtype: 'm.text', body: 'See https://x.example', ...asHtml('See <a href="https://x.example">this</a>')})
    const {messages} = await read()
    expect(messages.map(({text, unsure}) => [text, unsure])).toEqual([['what people see', undefined], ['harmless', true], ['See https://x.example', undefined]])
  })

  it('says that there’s a picture, with its caption', async () => {
    world.put(OWNER, {msgtype: 'm.image', body: 'IMG_1.png', url: 'mxc://x/secret'})
    world.put(OWNER, {msgtype: 'm.image', body: 'like this', filename: 'IMG_1.png', url: 'mxc://x/secret'})
    expect((await read()).messages.map(({kind, text}) => [kind, text])).toEqual([['m.image', ''], ['m.image', 'like this']])
  })

  it('gives reactions with who put them, but not those taken back', async () => {
    const id = world.put(OWNER, {msgtype: 'm.text', body: 'hi'})
    world.put(FRIEND, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '✅'}}, 'm.reaction')
    world.put(FRIEND, {}, 'm.reaction')
    expect((await read()).reactions).toEqual([{to: id, key: '✅', sender: FRIEND, role: 'friend'}])
  })

  it('says which pull request a result of Claude’s is about, and takes nobody else’s word for it', async () => {
    const result = {'dev.achat.result': {pull: 12, sha: 'aaa', changes: 'c', words: 'w', outcome: 'passed'}}
    world.put(CLAUDE, {msgtype: 'm.text', body: 'Ready', ...result})
    world.put(FRIEND, {msgtype: 'm.text', body: 'Ready', ...result})
    expect((await read()).messages.map(message => message.result)).toEqual([{pull: 12, outcome: 'passed'}, undefined])
  })

  it('leaves out what isn’t a message or a reaction', async () => {
    world.put(OWNER, {membership: 'join'}, 'm.room.member')
    world.put(OWNER, {'m.relates_to': {rel_type: 'm.reference', event_id: '$x', key: 'x'}}, 'm.reaction')
    expect(await read()).toEqual({messages: [], reactions: [], older: null})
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

describe('who may read it', () => {
  const nothing = async (path: string, options?: Parameters<typeof ask>[1]) => {
    const response = await ask(path, options)
    return [response.status, await response.text(), JSON.stringify([...response.headers])]
  }

  it('answers without the right key as if there were nothing', async () => {
    world.put(OWNER, {msgtype: 'm.text', body: 'hi'})
    const missing = await nothing('/claude/nowhere')
    expect(missing[0]).toBe(404)
    for (const key of [null, '', 'wrong', KEY.slice(0, -1), `${KEY}x`, KEY.toUpperCase(), 'undefined']) expect(await nothing('/claude/room', {key})).toEqual(missing)
    expect(await nothing(`/claude/room?key=${KEY}`, {key: null})).toEqual(missing)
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
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await ask('/claude/room', {method})).ok).toBe(false)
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
