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
  const eventSource = vi.fn(async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify({sender: '@bob:x', content: messages.get(id)}), encrypted: encrypted !== false}))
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
  expect(await chat.in(message())).toEqual(sent[FIELD])
  expect(server.media, 'only once somebody wants it').not.toHaveBeenCalled()
  expect(await chat.load(message())).toBe(CODE)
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
  const answers = [{sender: '@bob:x', content: other}, {sender: '@evil:x', content}, {sender: '@bob:x', content: {...content, url: undefined, file: undefined}}].map(event => ({source: JSON.stringify(event), encrypted}))
  if (encrypted) answers.push({source: JSON.stringify({sender: '@bob:x', content}), encrypted: false}) // only its sender and those who can read it know the key
  for (const answer of answers) {
    const again = setUp(encrypted)
    again.eventSource.mockResolvedValue(answer)
    expect(await again.chat.in(shown)).toBeNull()
    eventSource.mockResolvedValueOnce(answer)
    await expect(chat.load(shown)).rejects.toThrow('can’t tell any more')
  }
  expect(await chat.load(shown)).toBe(CODE)
})
