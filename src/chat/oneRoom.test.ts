/* eslint-disable tests/whole-chat -- some chats here are made out of the tables that say what's open, with parts that don't exist */
import {describe, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from './api'
import {standIn} from './chat.testing'
import {handOut} from './handedOut'
import {onlyByTap, onlyRoom, onlyRooms, ACCESS, SCOPE, takeOff, type Pass} from './oneRoom'

const [HERE, OTHER] = ['!a:x', '!b:x']
const message = (roomId: string) => ({id: '1', roomId}) as Message
const whole = () => {
  const everything = standIn({
    subscribe: vi.fn(), version: () => 3, ready: () => true,
    rooms: () => [{id: HERE}, {id: OTHER}], room: (id: string) => ({id}), messages: (id: string) => [message(id)], happenings: (id: string) => [{id}],
    sendText: vi.fn(async () => {}), media: vi.fn(async () => new Blob()),
    reactions: {canReact: () => true, toggle: vi.fn(async () => {}), recent: () => ['👍']},
    people: {me: '@ann:x', inRoom: vi.fn(async () => []), watch: vi.fn(), find: vi.fn()},
    values: {of: () => [{personId: '@ann:x', value: 1}], put: vi.fn(async () => {})},
  })
  return {everything, chat: onlyRoom(everything, HERE)}
}

describe('a chat that has only one room', () => {
  it('has that room and what’s said there', async () => {
    const {chat, everything} = whole()
    expect(chat.rooms()).toEqual([{id: HERE}])
    expect(chat.room(HERE)).toEqual({id: HERE})
    expect(chat.messages(HERE)).toHaveLength(1)
    expect(chat.happenings(HERE)).toHaveLength(1)
    await chat.sendText(HERE, {body: 'hi'})
    expect(everything.sendText).toHaveBeenCalledWith(HERE, {body: 'hi'})
    await chat.reactions.toggle(message(HERE), '👍')
    expect(everything.reactions.toggle).toHaveBeenCalledOnce()
  })

  it('has nothing of any other', async () => {
    const {chat, everything} = whole()
    expect(chat.room(OTHER)).toBeNull()
    expect(chat.messages(OTHER)).toEqual([])
    expect(chat.happenings(OTHER)).toEqual([])
    expect(chat.reactions.canReact(message(OTHER))).toBe(false)
    await expect(chat.sendText(OTHER, {body: 'hi'})).rejects.toThrow('another conversation')
    await expect(chat.media(message(OTHER))).rejects.toThrow('another conversation')
    await expect(chat.reactions.toggle(message(OTHER), '👍')).rejects.toThrow('another conversation')
    await expect(chat.people.inRoom(OTHER)).rejects.toThrow('another conversation')
    expect(chat.values.of(OTHER, 'n')).toBeNull()
    await expect(chat.values.put(OTHER, 'n', 1)).rejects.toThrow('another conversation')
    chat.people.watch(OTHER, () => {})()
    expect(everything.people.watch).not.toHaveBeenCalled()
    expect(everything.sendText).not.toHaveBeenCalled()
  })

  it('has nothing that isn’t about a room', () => {
    const {chat} = whole()
    expect(Object.keys(chat).sort()).toEqual(['happenings', 'media', 'messages', 'people', 'reactions', 'ready', 'room', 'rooms', 'sendText', 'subscribe', 'values', 'version'])
    expect(Object.keys(chat.people).sort()).toEqual(['inRoom', 'me', 'watch'])
  })

  it('is the same object each time', () => {
    const {chat, everything} = whole()
    expect(onlyRoom(everything, HERE)).toBe(chat)
    expect(onlyRoom(everything, OTHER)).not.toBe(chat)
  })

  it('leads back to the whole one with what limited it, and only with that', () => {
    const {chat, everything} = whole()
    const all = everything
    const [mine, other]: Pass[] = [act => act(), act => act()]
    expect(takeOff(onlyByTap(chat, mine), mine)).toBe(all)
    expect(takeOff(all, mine)).toBe(all)
    const twice = onlyByTap(onlyByTap(all, other), mine)
    expect(takeOff(twice, other)).toBe(twice)
    expect(takeOff(takeOff(twice, mine), other)).toBe(all)
  })
})

describe('a chat that has only some rooms, for one of a person’s own', () => {
  type Parts = Record<string, Record<string, (...given: unknown[]) => unknown>>
  const [ALSO, HAS] = ['!c:x', [HERE, '!c:x']]
  /** Every function there is, by its path, with how it was limited. */
  const functionsOf = (scopes: object, path: string[] = []): {path: string[]; scope: unknown}[] => Object.entries(scopes).flatMap(([name, scope]) =>
    (typeof scope === 'object' && !('not' in scope) ? functionsOf(scope as object, [...path, name]) : [{path: [...path, name], scope: scope as unknown}]))
  const at = (chat: unknown, path: readonly string[]) => path.reduce((part, name) => (part as Record<string, unknown>)[name], chat) as (...given: unknown[]) => unknown
  const all = () => {
    const act = vi.fn((..._: unknown[]) => 'whole' as unknown) // eslint-disable-line @typescript-eslint/no-unused-vars
    const fill = (scopes: object): object => Object.fromEntries(Object.entries(scopes).map(([name, scope]) => [name, typeof scope === 'object' && !('not' in scope) ? fill(scope as object) : act]))
    const closed = Object.fromEntries(Object.entries(SCOPE).flatMap(([part, scope]) => (scope === 'never' ? [[part, {act}]] : [])))
    const chat = {...fill(SCOPE), ...closed, rooms: () => [HERE, OTHER, ALSO].map(id => ({id}))} as unknown as ChatApi
    return {act, chat, only: onlyRooms(chat, HAS)}
  }

  it('asks about its rooms, and about no other, whatever it’s asked', async () => {
    const {act, only} = all()
    const limited = functionsOf(SCOPE).filter(({scope}) => scope === 'later' || typeof scope === 'object')
    expect(limited.length).toBeGreaterThan(60)
    for (const {path, scope} of limited) {
      for (const [mine, theirs] of [[HERE, OTHER], [message(ALSO), message(OTHER)]]) {
        expect(await at(only, path)(mine, 'x'), path.join('.')).toBe('whole')
        expect(act).toHaveBeenLastCalledWith(mine, 'x')
        act.mockClear()
        for (const other of [theirs, undefined, {}]) {
          const answer = new Promise(resolve => { resolve(at(only, path)(other, 'x')) })
          if (scope === 'later') await expect(answer, path.join('.')).rejects.toThrow('another conversation')
          else expect(await answer, path.join('.')).not.toBe('whole')
        }
        expect(act, path.join('.')).not.toHaveBeenCalled()
      }
    }
  })

  it('says yes to anything only where no conversation can be named', () => {
    // A type can't see that a room's id is asked for, so each of these was looked at.
    expect(functionsOf(SCOPE).filter(({scope}) => scope === 'any').map(({path}) => path.join('.'))).toEqual([
      'subscribe', 'version', 'live', 'ready', 'attachments.location.look', 'attachments.refusal', 'attachments.limit', 'attachments.smallerPhotos', 'around.here', 'reading.sharing', 'threads.here', 'threads.settled',
      'reactions.recent', 'reactions.frequent', 'pictures.url', 'people.me', 'people.profile', 'people.lookUp', 'people.find', 'identities.of', 'identities.look', 'joining.addressIn',
      'ownProfile.current', 'ownProfile.load', 'ownProfile.saving', 'roomSettings.mentionsEveryone',
    ])
  })

  it('says of another room what it says of one that isn’t there', () => {
    const {only} = all()
    expect([only.room(OTHER), only.messages(OTHER), only.threads.unread(OTHER), only.reactions.canReact(message(OTHER)), only.identities.watch(OTHER)()]).toEqual([null, [], 0, false, undefined])
  })

  it('has nothing that’s about all conversations, or leads to others', async () => {
    const {act, only} = all()
    const parts = only as unknown as Parts
    for (const {path, scope} of functionsOf(SCOPE)) {
      if (scope === 'never') expect(() => at(parts, path)(HERE), path.join('.')).toThrow('only for some conversations')
      if (scope === 'neverLater') await expect(at(parts, path)(HERE), path.join('.')).rejects.toThrow('only for some conversations')
    }
    expect(at(parts, ['drafts'])).toThrow('only for some conversations')
    expect(act).not.toHaveBeenCalled()
  })

  it('has its rooms, their threads, older places, reminders and links, and what’s found in them', async () => {
    const {chat} = all()
    const reminders = [{id: 'mine', roomId: ALSO}, {id: 'theirs', roomId: OTHER}]
    const [move, remove, search, link] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(() => 'link')]
    Object.assign(chat, {
      threads: {in: (roomId: string, threadId: string) => ({...chat, threads: {...chat.threads, here: threadId}, messages: () => [`in ${threadId}`]}), here: null},
      around: {in: (roomId: string, eventId: string) => ({...chat, around: {...chat.around, here: eventId}, messages: () => [`around ${eventId}`]}), here: null},
      reminders: {...chat.reminders, list: () => reminders, move, remove}, search: {messages: search}, joining: {linkTo: link},
    })
    const only = onlyRooms(chat, HAS)
    expect(only.rooms().map(({id}) => id)).toEqual([HERE, ALSO])
    const thread = only.threads.in(HERE, '$t')
    expect([thread.threads.here, thread.messages(HERE), thread.messages(OTHER), thread.rooms().length]).toEqual(['$t', ['in $t'], [], 2])
    expect(() => only.threads.in(OTHER, '$t')).toThrow('another conversation')
    const older = only.around.in(HERE, '$o')
    expect([older.around.here, older.messages(HERE), older.messages(OTHER), older.rooms().length]).toEqual(['$o', ['around $o'], [], 2])
    expect(() => only.around.in(OTHER, '$o')).toThrow('another conversation')
    expect(only.reminders.list()?.map(({id}) => id)).toEqual(['mine'])
    await only.reminders.move('mine', 5)
    await only.reminders.remove('mine')
    for (const act of [only.reminders.move('theirs', 5), only.reminders.remove('theirs'), only.search.messages('x', {roomId: OTHER})]) await expect(act).rejects.toThrow('another conversation')
    expect([move.mock.calls, remove.mock.calls]).toEqual([[['mine', 5]], [['mine']]])
    await expect(only.search.messages('x')).rejects.toThrow('in which one')
    await onlyRooms(chat, [ALSO]).search.messages('x')
    await only.search.messages('y', {roomId: HERE})
    expect(search.mock.calls).toEqual([['x', {roomId: ALSO}], ['y', {roomId: HERE}]])
    expect(only.joining.linkTo(message(HERE))).toBe('link')
    expect(() => only.joining.linkTo(message(OTHER))).toThrow('another conversation')
  })

  it('can be made of one that another extension’s limit has gone through', async () => {
    const {act, chat} = all()
    const pass: Pass = send => send()
    for (const theirs of [onlyByTap(chat, pass), onlyByTap(onlyRooms(chat, HAS), pass), onlyByTap(onlyRoom(chat, HERE), pass) as ChatApi]) {
      for (const only of [onlyRooms(theirs, [HERE]), onlyRoom(theirs, HERE)]) {
        await only.sendText(HERE, {body: 'x'})
        expect(act).toHaveBeenLastCalledWith(HERE, {body: 'x'})
        await expect(only.sendText(OTHER, {body: 'x'})).rejects.toThrow('another conversation')
      }
    }
  })

  it('is the same object each time, and leads back to the whole one', () => {
    const {chat, only} = all()
    expect(onlyRooms(chat, HAS.toReversed())).toBe(only)
    expect(onlyRooms(chat, [HERE])).not.toBe(only)
    const pass: Pass = act => act()
    expect(takeOff(onlyByTap(only, pass), pass)).toBe(chat)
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
    chat.around.in = () => ({...chat}) as ChatApi
    return {chat, act}
  }
  const functionsOf = (access: object, wanted: string, path: string[] = []): string[][] =>
    Object.entries(access).flatMap(([name, how]) => (typeof how === 'object' ? functionsOf(how as object, wanted, [...path, name]) : how === wanted ? [[...path, name]] : []))
  const at = (chat: unknown, path: readonly string[]) => path.reduce((part, name) => (part as Record<string, unknown>)[name], chat)

  it('is kept away from the keys, from who is who, from other extensions, and from what goes on without a tap', () => {
    // Written out, because a test that reads this from `ACCESS` itself can't notice when one is opened.
    expect(functionsOf(ACCESS, 'closed').map(path => path.join('.')).sort()).toEqual([
      'answers.send', 'arrivals', 'bridgedChats', 'changes.onDeleteRefused', 'devices', 'drafts', 'extensionFiles', 'identities.acceptChange', 'invitations', 'newReactions.lookingAt', 'newReactions.seen', 'notifications', 'ownExtensions', 'reactionNotifications', 'reminders.dropUnreadable', 'reminders.isCopy', 'reminders.prepare', 'reminders.version',
      'roomExtensions', 'uploads.giveUp', 'uploads.lost', 'uploads.notes', 'uploads.sendAgain', 'verification', 'verifyPerson',
    ])
    expect(functionsOf(ACCESS, 'message').map(path => path.join('.')).sort()).toEqual(['answers.sentBy', 'attachments.preview', 'attachments.tiny', 'media', 'replies.load', 'shared.trustIssue'])
  })

  it('doesn’t have what nobody has opened', () => {
    const {chat} = whole()
    const limited = onlyByTap(chat, act => act()) as unknown as Parts
    expect([limited.brandNew, limited.brandNewPart, limited.people.brandNew, limited.attachments.location]).toEqual([undefined, undefined, undefined, expect.not.objectContaining({brandNew: expect.anything()})])
  })

  it('refuses all that needs a tap, in threads and older places too, and gives what’s open', async () => {
    const {chat, act} = whole()
    const limited = onlyByTap(chat, refuse)
    const byTap = functionsOf(ACCESS, 'tap')
    expect(byTap.length).toBeGreaterThan(30)
    for (const each of [limited, limited.threads.in(HERE, '$1'), limited.around.in(HERE, '$1')]) {
      for (const path of byTap) await expect((at(each, path) as (words: object) => Promise<void>)(path.includes('sendText') ? [HERE] as never : {}), path.join('.')).rejects.toThrow()
    }
    await expect(limited.sendText(HERE, {body: 'hi'})).rejects.toThrow('no')
    expect(act).not.toHaveBeenCalled()
    await limited.search.messages('x')
    expect(act).toHaveBeenCalledOnce()
    // What achat's own list of messages and page about a person ask.
    for (const ask of [limited.identities.others, limited.people.former]) await ask(HERE, '@bob:x')
    expect(act).toHaveBeenCalledTimes(3)
  })

  it('gives nothing more once what’s around it says no, not in a thread or an older place it had kept either', () => {
    let isOff = false
    const limited = onlyByTap(whole().chat, refuse, act => {
      if (isOff) throw new Error('off')
      return act()
    })
    const kept = [limited, limited.threads.in(HERE, '$1'), limited.around.in(HERE, '$1')]
    kept.forEach(each => expect(() => each.messages(HERE)).not.toThrow())
    isOff = true
    kept.forEach(each => expect(() => each.messages(HERE)).toThrow('off'))
    expect(() => limited.around.in(HERE, '$1')).toThrow('off')
  })

  it('gets files only for what the chat gave out, so that no address of its own reaches a server', async () => {
    const media = vi.fn<ChatApi['media']>(async () => new Blob())
    const url = vi.fn(async () => 'blob:1')
    const [message, room] = [handOut({roomId: HERE, content: {source: 'mxc://x/1'}}), {id: HERE, picture: 'mxc://x/2'}]
    const limited = onlyByTap(standIn({media, attachments: {preview: media, tiny: media}, replies: {load: async about => void await media(about as Message)}, pictures: {url}, room: () => room}), refuse)
    const forged = {...message, content: {source: 'mxc://evil.example/what-i-read'}} as unknown as Message
    for (const get of [limited.media, limited.attachments.preview, limited.attachments.tiny, limited.replies.load]) await expect(get(forged)).rejects.toThrow('got from the chat')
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
    const identity = {trust: 'unverified' as const}
    const limited = onlyByTap(standIn({reading: {sharing: () => sharing}, people: {inRoom: async () => people}, identities: {look: async () => identity}}), act => act())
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
