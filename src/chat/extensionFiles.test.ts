import {expect, it, vi} from 'vitest'
import type {Message} from './api'
import {keepFiles} from './codeFiles.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createExtensionFiles} from './extensionFiles'

const [ROOM, FIELD] = ['!a:x', 'dev.achat.extension.file']
const CODE = '/** @name Quiet/“Room” */\nexport default () => []\n'
type Content = Record<string, unknown>
const setUp = (encrypted: boolean | null = true) => {
  const server = keepFiles()
  const messages = new Map<string, Content>()
  const sendRawEvent = vi.fn(async ({content}: {content: Content}) => {
    messages.set('$1', content)
    return '$1'
  })
  const eventSource = vi.fn(async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify({sender: '@bob:x', content: messages.get(id)}), encrypted: encrypted !== false, encryption: null as string | null}))
  const engine = {...server, ...fakeEngine({messages: {sendRawEvent}, timeline: {eventSource}}).engine}
  /** As it's on the screen. */
  const message = (over: object = {}, {url, file} = messages.get('$1')!) => ({
    roomId: ROOM, eventId: '$1', kind: 'm.file', senderId: '@bob:x', attachment: {filename: 'x.js', mime: 'text/javascript'}, content: {source: url ?? JSON.stringify({file})}, ...over,
  }) as unknown as Message
  return {server, message, messages, eventSource, chat: createExtensionFiles({engine, rooms: () => [{room_id: ROOM, encrypted}]} as unknown as ChatCore)}
}

it.each([true, null, false])('sends a file that other apps show as one, and gives back exactly its code, encrypted: %s', async encrypted => {
  const {chat, messages, server, message} = setUp(encrypted)
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const sent = messages.get('$1')!
  expect(sent).toMatchObject({msgtype: 'm.file', body: 'An extension', filename: 'QuietRoom.js', info: {mimetype: 'text/javascript', size: Buffer.byteLength(CODE)}, [FIELD]: {name: 'Quiet/“Room”', hash: expect.stringMatching(/^[0-9a-f]{64}$/)}})
  expect('url' in sent).toBe(encrypted === false)
  expect(Object.keys(sent)).not.toContain('hash')
  expect(await chat.in(message())).toEqual({...sent[FIELD] as object, size: Buffer.byteLength(CODE)})
  expect(server.getFile, 'only once somebody wants it').not.toHaveBeenCalled()
  expect(await chat.load(message())).toMatchObject({source: CODE})
})

it('refuses a file whose code calls itself something else than the message does', async () => {
  const {chat, messages, message} = setUp()
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const sent = messages.get('$1')!
  messages.set('$1', {...sent, [FIELD]: {...sent[FIELD] as object, name: 'Loud'}})
  await expect(chat.load(message())).rejects.toThrow('isn’t what its message says')
})

it('has none in other files and messages, and asks about each only once', async () => {
  const {chat, messages, eventSource, message} = setUp(false)
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const sent = messages.get('$1')!
  for (const over of [{kind: 'm.text'}, {eventId: null}, {attachment: {filename: 'x.pdf', mime: null}}]) expect(await chat.in(message(over))).toBeNull()
  expect(eventSource).not.toHaveBeenCalled()
  const odd: Content[] = [{}, {...sent, msgtype: 'm.text'}, {...sent, [FIELD]: null}, {...sent, [FIELD]: {...sent[FIELD] as object, name: 7}}, {...sent, [FIELD]: {name: 'x', hash: 'x'}}, {...sent, url: 'https://x'}, {...sent, info: null}]
  for (const [i, content] of odd.entries()) {
    messages.set(`$odd${i}`, content)
    expect(await chat.in(message({eventId: `$odd${i}`})), JSON.stringify(content)).toBeNull()
  }
  eventSource.mockClear()
  await Promise.all([chat.in(message()), chat.in(message())])
  expect(eventSource).toHaveBeenCalledOnce()
})

it.each([true, false])('goes only by the very message that’s on the screen, whatever the server gives for it, encrypted: %s', async encrypted => {
  const {chat, messages, eventSource, message} = setUp(encrypted)
  await chat.send(ROOM, {source: CODE.replace('[]', '[1]'), words: 'Another'})
  const other = messages.get('$1')!
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const content = messages.get('$1')!
  const shown = message()
  const answers = [{sender: '@bob:x', content: other}, {sender: '@evil:x', content}, {sender: '@bob:x', content: {...content, url: undefined, file: undefined}}, {sender: '@bob:x', content: {...other, itemtypes: [content]}}].map(event => ({source: JSON.stringify(event), encrypted, encryption: null}))
  for (const answer of answers) {
    const again = setUp(encrypted)
    again.eventSource.mockResolvedValue(answer)
    expect(await again.chat.in(shown)).toBeNull()
    eventSource.mockResolvedValueOnce(answer)
    await expect(chat.load(shown)).rejects.toThrow('can’t tell any more')
  }
  expect(await chat.load(shown)).toMatchObject({source: CODE})
})

it('opens only what the button said, in the room that it’s in', async () => {
  const {chat, messages, message} = setUp(false)
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const sent = messages.get('$1')!
  expect(await chat.in(message())).toMatchObject({name: 'Quiet/“Room”'})
  messages.set('$1', {...sent, [FIELD]: {...sent[FIELD] as object, name: 'Loud'}})
  await expect(chat.load(message())).rejects.toThrow('can’t tell any more')
  expect(await chat.in(message({roomId: '!elsewhere:x'})), 'the same id in another room').toMatchObject({name: 'Loud'})
})

it('says how far the message can be trusted that it got the code by', async () => {
  const {chat, messages, eventSource, message} = setUp(true)
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  const source = JSON.stringify({sender: '@bob:x', content: messages.get('$1')})
  const issueWith = async (found: object) => {
    eventSource.mockResolvedValueOnce({source, encrypted: true, encryption: null, ...found})
    return (await chat.load(message())).trustIssue
  }
  const by = (state: unknown) => ({encryption: JSON.stringify({verification_state_now: state})})
  expect(await issueWith(by('Verified'))).toBeNull()
  expect(await issueWith(by({Unverified: 'MismatchedSender'}))).toMatchObject({level: 'warning'})
  expect(await issueWith({encrypted: false})).toEqual({text: 'Not encrypted', level: 'warning'})
})

it('asks again after it couldn’t be found out, and sends nothing that was called off while it was uploaded', async () => {
  const {chat, server, messages, eventSource, message} = setUp()
  await chat.send(ROOM, {source: CODE, words: 'An extension'})
  eventSource.mockRejectedValueOnce(new Error('offline'))
  await expect(chat.in(message())).rejects.toThrow('offline')
  expect(await chat.in(message())).not.toBeNull()
  messages.clear()
  const over = new AbortController()
  server.putFile.mockImplementationOnce(async () => {
    over.abort(new Error('called off'))
    return 'mxc://one.example/late'
  })
  await expect(chat.send(ROOM, {source: CODE, words: 'An extension'}, {signal: over.signal})).rejects.toThrow('called off')
  expect(messages.size).toBe(0)
})
