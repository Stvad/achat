import {describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from './api'
import {handOut} from './handedOut'
import {onlyByTap, onlyRoom, ACCESS, takeOff, type Pass} from './oneRoom'

const [HERE, OTHER] = ['!a:x', '!b:x']
const message = (roomId: string) => ({id: '1', roomId}) as Message
const whole = () => {
  const everything = {
    subscribe: vi.fn(), version: () => 3, ready: () => true,
    rooms: () => [{id: HERE}, {id: OTHER}], room: (id: string) => ({id}), messages: (id: string) => [message(id)],
    sendText: vi.fn(async () => {}), media: vi.fn(async () => new Blob()),
    reactions: {canReact: () => true, toggle: vi.fn(async () => {}), recent: () => ['👍']},
    people: {me: '@ann:x', inRoom: vi.fn(async () => []), watch: vi.fn(), find: vi.fn()},
    drafts: {}, search: {}, notifications: {},
  }
  return {everything, chat: onlyRoom(everything as unknown as ChatApi, HERE)}
}

describe('a chat that has only one room', () => {
  it('has that room and what’s said there', async () => {
    const {chat, everything} = whole()
    expect(chat.rooms()).toEqual([{id: HERE}])
    expect(chat.room(HERE)).toEqual({id: HERE})
    expect(chat.messages(HERE)).toHaveLength(1)
    await chat.sendText(HERE, {body: 'hi'})
    expect(everything.sendText).toHaveBeenCalledWith(HERE, {body: 'hi'})
    await chat.reactions.toggle(message(HERE), '👍')
    expect(everything.reactions.toggle).toHaveBeenCalledOnce()
  })

  it('has nothing of any other', async () => {
    const {chat, everything} = whole()
    expect(chat.room(OTHER)).toBeNull()
    expect(chat.messages(OTHER)).toEqual([])
    expect(chat.reactions.canReact(message(OTHER))).toBe(false)
    await expect(chat.sendText(OTHER, {body: 'hi'})).rejects.toThrow('another conversation')
    await expect(chat.media(message(OTHER))).rejects.toThrow('another conversation')
    await expect(chat.reactions.toggle(message(OTHER), '👍')).rejects.toThrow('another conversation')
    await expect(chat.people.inRoom(OTHER)).rejects.toThrow('another conversation')
    chat.people.watch(OTHER, () => {})()
    expect(everything.people.watch).not.toHaveBeenCalled()
    expect(everything.sendText).not.toHaveBeenCalled()
  })

  it('has nothing that isn’t about a room', () => {
    const {chat} = whole()
    expect(Object.keys(chat).sort()).toEqual(['media', 'messages', 'people', 'reactions', 'ready', 'room', 'rooms', 'sendText', 'subscribe', 'version'])
    expect(Object.keys(chat.people).sort()).toEqual(['inRoom', 'me', 'watch'])
  })

  it('is the same object each time', () => {
    const {chat, everything} = whole()
    expect(onlyRoom(everything as unknown as ChatApi, HERE)).toBe(chat)
    expect(onlyRoom(everything as unknown as ChatApi, OTHER)).not.toBe(chat)
  })

  it('leads back to the whole one with what limited it, and only with that', () => {
    const {chat, everything} = whole()
    const all = everything as unknown as ChatApi
    const [mine, other]: Pass[] = [act => act(), act => act()]
    expect(takeOff(onlyByTap(chat, mine), mine)).toBe(all)
    expect(takeOff(all, mine)).toBe(all)
    const twice = onlyByTap(onlyByTap(all, other), mine)
    expect(takeOff(twice, other)).toBe(twice)
    expect(takeOff(takeOff(twice, mine), other)).toBe(all)
  })
})

describe('what an extension may have of a chat', () => {
  const refuse = async () => { throw new Error('no') }
  type Parts = Record<string, Record<string, (...given: unknown[]) => unknown>>
  /** Every function there is, and one of each kind that nobody has decided about. */
  const whole = () => {
    const act = vi.fn(async () => {})
    const fill = (access: object): object => Object.fromEntries([...Object.entries(access).map(([name, how]) => [name, typeof how === 'object' ? fill(how as object) : how === 'closed' ? {act} : act]), ['brandNew', act]])
    const chat = {...fill(ACCESS), sendText: act, brandNewPart: {act}} as unknown as ChatApi
    chat.threads.in = () => ({...chat}) as ChatApi
    return {chat, act}
  }
  const functionsOf = (access: object, wanted: string, path: string[] = []): string[][] =>
    Object.entries(access).flatMap(([name, how]) => (typeof how === 'object' ? functionsOf(how as object, wanted, [...path, name]) : how === wanted ? [[...path, name]] : []))
  const at = (chat: unknown, path: readonly string[]) => path.reduce((part, name) => (part as Record<string, unknown>)[name], chat)

  it('is kept away from the keys, from who is who, from other extensions, and from what goes on without a tap', () => {
    // Written out, because a test that reads this from `ACCESS` itself can't notice when one is opened.
    expect(functionsOf(ACCESS, 'closed').map(path => path.join('.')).sort()).toEqual([
      'answers.send', 'arrivals', 'devices', 'drafts', 'identities.acceptChange', 'notifications', 'ownExtensions', 'reminders.dropUnreadable', 'reminders.prepare', 'reminders.version',
      'roomExtensions', 'verification', 'verifyPerson',
    ])
    expect(functionsOf(ACCESS, 'message').map(path => path.join('.')).sort()).toEqual(['answers.sentBy', 'attachments.preview', 'media', 'replies.load'])
  })

  it('doesn’t have what nobody has opened', () => {
    const {chat} = whole()
    const limited = onlyByTap(chat, act => act()) as unknown as Parts
    expect([limited.brandNew, limited.brandNewPart, limited.people.brandNew, limited.attachments.location]).toEqual([undefined, undefined, undefined, expect.not.objectContaining({brandNew: expect.anything()})])
  })

  it('refuses all that needs a tap, in threads too, and gives what’s open', async () => {
    const {chat, act} = whole()
    const limited = onlyByTap(chat, refuse)
    const byTap = functionsOf(ACCESS, 'tap')
    expect(byTap.length).toBeGreaterThan(30)
    for (const each of [limited, limited.threads.in(HERE, '$1')]) {
      for (const path of byTap) await expect((at(each, path) as (words: object) => Promise<void>)(path.includes('sendText') ? [HERE] as never : {}), path.join('.')).rejects.toThrow()
    }
    await expect(limited.sendText(HERE, {body: 'hi'})).rejects.toThrow('no')
    expect(act).not.toHaveBeenCalled()
    await limited.search.messages('x')
    expect(act).toHaveBeenCalledOnce()
  })

  it('gets files only for what the chat gave out, so that no address of its own reaches a server', async () => {
    const media = vi.fn(async () => new Blob())
    const url = vi.fn(async () => 'blob:1')
    const [message, room] = [handOut({roomId: HERE, content: {source: 'mxc://x/1'}}), {id: HERE, picture: 'mxc://x/2'}]
    const limited = onlyByTap({media, attachments: {preview: media}, replies: {load: media}, pictures: {url}, room: () => room} as unknown as ChatApi, refuse)
    const forged = {...message, content: {source: 'mxc://evil.example/what-i-read'}} as unknown as Message
    for (const get of [limited.media, limited.attachments.preview, limited.replies.load]) await expect(get(forged)).rejects.toThrow('got from the chat')
    await limited.media(message as unknown as Message)
    expect(media.mock.calls).toEqual([[message]])
    await expect(limited.pictures.url('mxc://x/2'), 'before anything had it').rejects.toThrow('got from the chat')
    limited.room(HERE)
    await expect(limited.pictures.url('mxc://x/2')).resolves.toBe('blob:1')
    await expect(limited.pictures.url('mxc://evil.example/x')).rejects.toThrow('got from the chat')
  })

  it('hands out nothing live', async () => {
    let sharing = {reading: false, typing: true}
    const people = [{id: '@bob:x'}]
    const identity = {trust: 'unverified'}
    const limited = onlyByTap({reading: {sharing: () => sharing}, people: {inRoom: async () => people}, identities: {look: async () => identity}} as unknown as ChatApi, act => act())
    await expect(limited.identities.look('@bob:x').then(found => { found.trust = 'verified' }), 'nor after a tap').rejects.toThrow(TypeError)
    expect(() => { limited.reading.sharing().reading = true }).toThrow(TypeError)
    await expect(limited.people.inRoom(HERE).then(all => { all[0].id = '@eve:x' })).rejects.toThrow(TypeError)
    sharing = {...sharing, typing: false}
    expect(limited.reading.sharing()).toEqual({reading: false, typing: false})
  })

  it('has nothing that leads to other code, other devices or the keys, tapped or not', () => {
    const limited = onlyByTap(whole().chat, act => act())
    for (const path of functionsOf(ACCESS, 'closed')) expect(() => at(limited, path), path.join('.')).toThrow(`No extension can use chat.${path.join('.')}`)
    expect(functionsOf(ACCESS, 'closed').map(path => path[0])).toEqual(expect.arrayContaining(['ownExtensions', 'roomExtensions', 'notifications', 'verification', 'verifyPerson', 'devices', 'drafts']))
  })
})
