import {describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from './api'
import {onlyRoom, wholeOf} from './oneRoom'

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
