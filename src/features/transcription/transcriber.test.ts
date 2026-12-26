import {beforeEach, expect, it, vi} from 'vitest'
import {createTranscriber, IDLE_MS, type SpeechModel} from './transcriber'

const recording = new Blob(['sound'])
const load = async () => recording

let downloaded: boolean
let hear: SpeechModel['transcribe']
let models: ReturnType<typeof fakeModel>[]
const notes = {begin: vi.fn<() => void>(), end: vi.fn<() => void>()}
const fakeModel = () => ({
  prepare: vi.fn<SpeechModel['prepare']>(async mayDownload => (downloaded ||= mayDownload)),
  transcribe: vi.fn<SpeechModel['transcribe']>((...given) => hear(...given)),
  dispose: vi.fn(),
})
const create = () => createTranscriber({
  open: async () => {
    models.push(fakeModel())
    return models.at(-1)!
  },
  notes,
})

beforeEach(() => {
  vi.useFakeTimers()
  downloaded = true
  hear = async () => ' Hello there. '
  models = []
  notes.begin.mockClear()
  notes.end.mockClear()
})

it('gives the text, trimmed', async () => {
  const transcriber = create()
  expect(await transcriber.run('a', load)).toBe('Hello there.')
  expect(transcriber.of('a')).toBeNull()
})

it('doesn’t download anything unless told to, and says that it would have to', async () => {
  downloaded = false
  const transcriber = create()
  expect(await transcriber.run('a', load)).toBeNull()
  expect(transcriber.of('a')).toEqual({phase: 'needs-download'})
  expect(models[0].transcribe).not.toHaveBeenCalled()
  expect(await transcriber.run('a', load, {mayDownload: true})).toBe('Hello there.')
})

it('does one at a time, and the same one only once', async () => {
  const transcriber = create()
  const finish: ((text: string) => void)[] = []
  hear = () => new Promise(resolve => finish.push(resolve))
  const first = transcriber.run('a', load)
  expect(transcriber.run('a', load)).toBe(first)
  const second = transcriber.run('b', load)
  await vi.advanceTimersByTimeAsync(0)
  expect([transcriber.of('a'), transcriber.of('b')]).toEqual([{phase: 'working'}, {phase: 'waiting'}])
  finish[0]('one')
  expect(await first).toBe('one')
  await vi.advanceTimersByTimeAsync(0)
  expect(transcriber.of('b')).toEqual({phase: 'working'})
  finish[1]('two')
  expect(await second).toBe('two')
})

it('says what went wrong, starts afresh the next time, and goes on with the others', async () => {
  const transcriber = create()
  await transcriber.run('a', load)
  models[0].transcribe.mockRejectedValueOnce(new Error('The graphics chip gave up.'))
  const [failed, next] = await Promise.all([transcriber.run('b', load), transcriber.run('c', load)])
  expect([failed, next]).toEqual([null, 'Hello there.'])
  expect(transcriber.of('b')).toEqual({phase: 'failed', error: 'The graphics chip gave up.'})
  expect(models[0].dispose).toHaveBeenCalledOnce()
  expect(models).toHaveLength(2)
})

it('leaves a note while the model is busy, and takes it away whatever happens', async () => {
  const transcriber = create()
  await transcriber.run('a', async () => {
    expect(notes.begin).not.toHaveBeenCalled() // fetching the recording can't crash anything
    return recording
  })
  expect([notes.begin, notes.end].map(note => note.mock.calls.length)).toEqual([1, 1])
  models[0].transcribe.mockRejectedValueOnce(new Error('no'))
  await transcriber.run('b', load)
  expect([notes.begin, notes.end].map(note => note.mock.calls.length)).toEqual([2, 2])
})

it('frees the memory when nothing was asked for a while', async () => {
  const transcriber = create()
  await transcriber.run('a', load)
  await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
  await transcriber.run('b', load)
  await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
  expect(models[0].dispose).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(models[0].dispose).toHaveBeenCalledOnce()
  await transcriber.run('c', load)
  expect(models).toHaveLength(2)
})
