import {readFileSync} from 'node:fs'
import {describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from './api'
import {onlyByTap, onlyRoom, SEEN_BY_OTHERS, wholeOf} from './oneRoom'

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

  it('is the same object each time, and leads back to the whole one for achat’s own code', () => {
    const {chat, everything} = whole()
    expect(onlyRoom(everything as unknown as ChatApi, HERE)).toBe(chat)
    expect(onlyRoom(everything as unknown as ChatApi, OTHER)).not.toBe(chat)
    expect(wholeOf(chat)).toBe(everything)
    expect(wholeOf(everything as unknown as ChatApi)).toBe(everything)
  })
})

describe('a chat where others see something only if that’s allowed', () => {
  const refuse = async () => { throw new Error('no') }
  /** Every part of the chat, as src/chat/api.ts names them. */
  const partsOf = () => {
    const api = readFileSync('src/chat/api.ts', 'utf8')
    const [, body] = /export interface ChatApi \{\n([^]*?)\n\}/.exec(api)!
    return Object.fromEntries([...body.matchAll(/^ {2}(\w+): \{\n([^]*?)^ {2}\}/gm)].map(([, part, acts]) => [part, [...acts.matchAll(/^ {4}(\w+)\(.*\): Promise</gm)].map(([, name]) => name)]))
  }

  it('knows for everything that takes a while whether others see it', () => {
    /** Only this person's and no matter of trust, or only asks. */
    const quiet: Record<string, string[]> = {
      history: ['loadOlder', 'loadBackTo'], reading: ['firstUnread', 'missed'], threads: ['of', 'list'], replies: ['load'], outbox: ['drop'], reactions: ['frequent'],
      reminders: ['prepare', 'set', 'move', 'remove', 'dropUnreadable'], marks: ['unread', 'favourite', 'lowPriority', 'notify'], pictures: ['url'], people: ['inRoom', 'known', 'met', 'find', 'profile', 'banned'], devices: ['list'],
      identities: ['look'], ownProfile: ['load'], spaces: ['roomsIn', 'allowed'], joining: ['invitation', 'look'], roomSettings: ['allowed', 'powers', 'mayMentionEveryone', 'newcomersReadHistory'], roomExtensions: ['load'], ownExtensions: ['update', 'load', 'save', 'forget', 'dropUnreadable'],
      search: ['messages'], answers: ['sentBy'], notifications: ['register', 'unregister', 'isRegistered', 'registeredKeys'],
    }
    const seen: Record<string, readonly string[]> = SEEN_BY_OTHERS
    const all = partsOf()
    expect(Object.keys(all).length).toBeGreaterThan(15)
    for (const [part, acts] of Object.entries(all)) expect([...quiet[part] ?? [], ...seen[part] ?? []].sort(), part).toEqual([...acts].sort())
  })

  it('refuses all of them, in threads too, and leaves the rest', async () => {
    const act = vi.fn(async () => {})
    const parts = Object.fromEntries(Object.entries(SEEN_BY_OTHERS).map(([part, acts]) => [part, Object.fromEntries([...acts, 'other'].map(name => [name, act]))]))
    const inThread = {sendText: act, ...parts}
    const chat = onlyByTap({sendText: act, ...parts, threads: {...parts.threads, in: () => inThread}} as unknown as ChatApi, refuse) as unknown as Record<string, Record<string, () => Promise<void>>>
    const words = {body: 'hi'}
    for (const limited of [chat, (chat.threads.in as unknown as () => typeof chat)()]) {
      await expect((limited.sendText as unknown as ChatApi['sendText'])(HERE, words)).rejects.toThrow('no')
      for (const [part, acts] of Object.entries(SEEN_BY_OTHERS)) for (const name of acts) await expect(limited[part][name]()).rejects.toThrow('no')
    }
    expect(act).not.toHaveBeenCalled()
    await chat.people.other()
    expect(act).toHaveBeenCalledOnce()
  })
})
