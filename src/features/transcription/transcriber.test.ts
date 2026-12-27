import {beforeEach, expect, it, vi} from 'vitest'
import {AUTOMATIC_BYTES, AUTOMATIC_SECONDS, createTranscriber, IDLE_MS, TAPPED_SECONDS, type SpeechModel} from './transcriber'

const recording = new Blob(['sound'])
const load = async () => recording

let downloaded: boolean
let hear: SpeechModel['transcribe']
let models: ReturnType<typeof fakeModel>[]
const onLoaded = vi.fn<(loaded: boolean) => void>()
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
  onLoaded,
})

beforeEach(() => {
  vi.useFakeTimers()
  downloaded = true
  hear = async () => ' Hello there. '
  models = []
  onLoaded.mockClear()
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

it('loads the model ahead of a recording, and says that it’s getting ready until it’s there', async () => {
  const transcriber = create()
  const ahead = transcriber.getReady()
  const text = transcriber.run('a', load)
  expect(transcriber.of('a')).toEqual({phase: 'preparing'})
  await ahead
  expect(models[0].prepare).toHaveBeenCalledWith(false, expect.anything())
  expect(models[0].transcribe).not.toHaveBeenCalled()
  expect(await text).toBe('Hello there.')
  expect(models).toHaveLength(1)
})

it('fetches the recording while the model loads', async () => {
  const fetched = vi.fn(load)
  const transcriber = createTranscriber({open: () => new Promise(() => {}), onLoaded})
  void transcriber.run('a', fetched)
  await vi.advanceTimersByTimeAsync(0)
  expect(onLoaded).toHaveBeenLastCalledWith(true)
  expect(fetched).toHaveBeenCalledOnce()
})

it('keeps the model when a recording can’t be fetched', async () => {
  const transcriber = create()
  expect(await transcriber.run('a', () => Promise.reject(new Error('No connection.')))).toBeNull()
  expect(transcriber.of('a')).toEqual({phase: 'failed', error: 'No connection.'})
  await transcriber.run('b', load)
  expect(models).toHaveLength(1)
})

it('frees the memory right after its work in the background', async () => {
  const transcriber = createTranscriber({open: async () => (models.push(fakeModel()), models.at(-1)!), onLoaded, inBackground: () => true})
  await transcriber.getReady()
  await vi.advanceTimersByTimeAsync(0)
  expect(models[0].dispose).toHaveBeenCalledOnce()
  expect(onLoaded).toHaveBeenLastCalledWith(false)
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

it('says for how long the model takes up memory: until it’s idle, or fails', async () => {
  const transcriber = create()
  await transcriber.run('a', async () => {
    expect(onLoaded).not.toHaveBeenCalled() // fetching the recording can't crash anything
    return recording
  })
  expect(onLoaded).toHaveBeenLastCalledWith(true)
  await vi.advanceTimersByTimeAsync(IDLE_MS)
  expect(onLoaded).toHaveBeenLastCalledWith(false)
  hear = async () => { throw new Error('no') }
  await transcriber.run('b', load)
  expect(onLoaded).toHaveBeenLastCalledWith(false)
})

it('puts limits on what nobody asked for', async () => {
  const transcriber = create()
  await transcriber.run('a', load)
  await transcriber.run('b', load, {automatic: true})
  expect(models[0].transcribe.mock.calls.map(([, seconds]) => seconds)).toEqual([TAPPED_SECONDS, AUTOMATIC_SECONDS])
  const large = {size: AUTOMATIC_BYTES + 1} as Blob
  expect(await transcriber.run('c', async () => large, {automatic: true})).toBeNull()
  expect(await transcriber.run('c', async () => large)).toBe('Hello there.')
})

it('rests when told to, but not while it works', async () => {
  const transcriber = create()
  hear = async () => {
    transcriber.rest()
    return 'done'
  }
  expect(await transcriber.run('a', load)).toBe('done')
  expect(models[0].dispose).not.toHaveBeenCalled()
  transcriber.rest()
  expect(models[0].dispose).toHaveBeenCalledOnce()
})

it('drops a model that was still opening when it was stopped, before saying it has ended', async () => {
  const model = fakeModel()
  let opened: (model: SpeechModel) => void = () => {}
  const transcriber = createTranscriber({open: () => new Promise(resolve => (opened = resolve)), onLoaded})
  const result = transcriber.run('a', load)
  await vi.advanceTimersByTimeAsync(0)
  const ended = vi.fn()
  void transcriber.stop().then(ended)
  await vi.advanceTimersByTimeAsync(0)
  expect(ended).not.toHaveBeenCalled()
  opened(model)
  expect(await result).toBeNull()
  await vi.advanceTimersByTimeAsync(0)
  expect(ended).toHaveBeenCalledOnce()
  expect(model.prepare).not.toHaveBeenCalled()
  expect(model.dispose).toHaveBeenCalledOnce()
  expect(onLoaded).toHaveBeenLastCalledWith(false)
})

it('says that it was stopped while a recording was still being fetched', async () => {
  const transcriber = create()
  let fetched: (recording: Blob) => void = () => {}
  const result = transcriber.run('a', () => new Promise(resolve => (fetched = resolve)))
  await vi.advanceTimersByTimeAsync(0)
  void transcriber.stop()
  fetched(recording)
  expect(await result).toBeNull()
  expect(transcriber.of('a')).toEqual({phase: 'failed', error: 'Signed out.'})
  expect(models[0].transcribe).not.toHaveBeenCalled()
})

it('starts nothing after it was stopped', async () => {
  const transcriber = create()
  const first = transcriber.run('a', load)
  const second = transcriber.run('b', load)
  await first
  void transcriber.stop()
  expect(await second).toBeNull()
  expect(await transcriber.download()).toBe(false)
  expect(models[0].dispose).toHaveBeenCalled()
  expect(models[0].transcribe).toHaveBeenCalledOnce()
  expect(onLoaded).toHaveBeenLastCalledWith(false)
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
