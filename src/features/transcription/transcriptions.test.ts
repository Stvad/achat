import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import type {Transcriber} from './transcriber'
import {createTranscriptions} from './transcriptions'

const theirs = {eventId: '$a', mine: false} as Message & {eventId: string}
const mine = {...theirs, mine: true}

const run = vi.fn<Transcriber['run']>()
const addCaption = vi.fn<ChatApi['changes']['addCaption']>()
const saved = new Map<string, string>()
const save = vi.fn(async (id: string, text: string) => void saved.set(id, text))
const get = vi.fn(async (id: string) => saved.get(id) ?? null)
const inRoom = vi.fn()
const create = () => createTranscriptions({
  chat: {media: async () => new Blob(), changes: {addCaption} as unknown as ChatApi['changes'],
    room: () => ({encrypted: false}) as RoomSummary, people: {inRoom} as unknown as ChatApi['people']},
  transcriber: {run} as unknown as Transcriber, transcripts: {get, save},
})

beforeEach(() => {
  vi.clearAllMocks()
  saved.clear()
  run.mockResolvedValue('hello')
  addCaption.mockResolvedValue(true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

it('knows nothing about a message until it has looked', async () => {
  saved.set('$a', 'from before')
  const transcriptions = create()
  expect(transcriptions.of('$a').text).toBeUndefined()
  await transcriptions.look('$a')
  await transcriptions.look('$b')
  expect([transcriptions.of('$a').text, transcriptions.of('$b').text]).toEqual(['from before', null])
})

it('keeps the text of someone else’s message on this device', async () => {
  const transcriptions = create()
  await transcriptions.run(theirs)
  expect([transcriptions.of('$a').text, saved.get('$a')]).toEqual(['hello', 'hello'])
  expect(addCaption).not.toHaveBeenCalled()
})

it('adds that of your own to the message', async () => {
  const transcriptions = create()
  await transcriptions.run(mine)
  expect(addCaption).toHaveBeenCalledExactlyOnceWith(mine, {body: 'hello'})
  expect(transcriptions.of('$a').notAdded).toBeNull()
})

it('turns the name into a mention there, and keeps here what was heard', async () => {
  run.mockResolvedValue('Hey Claude, make it blue.')
  inRoom.mockRejectedValueOnce(new Error('offline'))
  inRoom.mockResolvedValue([{id: '@bot:x', name: 'Claude'}])
  const transcriptions = create()
  await transcriptions.run(mine)
  expect(transcriptions.of('$a')).toEqual({text: 'Hey Claude, make it blue.', notAdded: 'offline'})
  await transcriptions.add(mine)
  expect(addCaption).toHaveBeenCalledExactlyOnceWith(mine, {body: '@Claude, make it blue.', mentions: [{userId: '@bot:x', text: '@Claude'}]})
  expect(saved.get('$a')).toBe('Hey Claude, make it blue.')
})

it.each([
  ['it fails', async () => { throw new Error('offline') }, 'offline'],
  ['the message changed meanwhile', async () => false, 'The message has changed meanwhile.'],
])('keeps it and says why when %s', async (_when, answer, why) => {
  addCaption.mockImplementation(answer)
  const transcriptions = create()
  await transcriptions.run(mine)
  expect(transcriptions.of('$a')).toEqual({text: 'hello', notAdded: why})
  addCaption.mockResolvedValue(true)
  await transcriptions.add(mine)
  expect(transcriptions.of('$a').notAdded).toBeNull()
})

it('adds nothing when no words were heard, or it failed', async () => {
  run.mockResolvedValueOnce('')
  const transcriptions = create()
  await transcriptions.run(mine)
  expect(transcriptions.of('$a').text).toBe('')
  run.mockResolvedValueOnce(null)
  await transcriptions.run({...mine, eventId: '$b'})
  expect(addCaption).not.toHaveBeenCalled()
  expect(save).toHaveBeenCalledOnce()
})

it('goes on without storage', async () => {
  get.mockRejectedValueOnce(new Error('broken'))
  save.mockRejectedValueOnce(new Error('broken'))
  const transcriptions = create()
  await transcriptions.look('$a')
  expect(transcriptions.of('$a').text).toBeNull()
  await transcriptions.run(theirs)
  expect(transcriptions.of('$a').text).toBe('hello')
})

it('doesn’t replace a new text by looking', async () => {
  let answer: (text: string | null) => void = () => {}
  get.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  const transcriptions = create()
  const looking = transcriptions.look('$a')
  await transcriptions.run(theirs)
  answer(null)
  await looking
  expect(transcriptions.of('$a').text).toBe('hello')
})

it('adds it once when a room and its thread ask at the same time', async () => {
  const transcriptions = create()
  await Promise.all([transcriptions.run(mine), transcriptions.run(mine)])
  expect(addCaption).toHaveBeenCalledTimes(1)
})
