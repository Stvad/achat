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
const create = (options: Partial<Parameters<typeof createTranscriber>[0]> = {}) => createTranscriber({
  open: async () => {
    models.push(fakeModel())
    return models.at(-1)!
  },
  onLoaded,
  ...options,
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
  const fetched = vi.fn(load)
  expect(await transcriber.run('a', fetched)).toBe('Hello there.')
  expect(transcriber.of('a')).toBeNull()
  expect(fetched).toHaveBeenCalledOnce()
})

it('doesn’t download anything unless told to, and says that it would have to', async () => {
  downloaded = false
  const transcriber = create()
  expect(await transcriber.run('a', load)).toBeNull()
  expect(transcriber.of('a')).toEqual({phase: 'needs-download'})
  expect(models[0].transcribe).not.toHaveBeenCalled()
  expect(onLoaded).toHaveBeenLastCalledWith(false)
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

it('never downloads the model to get ready', async () => {
  downloaded = false
  await create().getReady()
  expect(models[0].prepare.mock.calls.map(([mayDownload]) => mayDownload)).toEqual([false])
  expect(onLoaded).toHaveBeenLastCalledWith(false)
})

it('doesn’t take the model away from work that lasts longer than it may be idle', async () => {
  const transcriber = create()
  await transcriber.run('a', load)
  hear = () => new Promise(resolve => setTimeout(resolve, 2 * IDLE_MS, 'long'))
  const text = transcriber.run('b', load)
  await vi.advanceTimersByTimeAsync(2 * IDLE_MS)
  expect(await text).toBe('long')
  expect(models[0].dispose).not.toHaveBeenCalled()
})

it('fetches the recording while the model loads', async () => {
  const fetched = vi.fn(load)
  const transcriber = create({open: () => new Promise(() => {})})
  void transcriber.getReady()
  void transcriber.run('a', fetched)
  await vi.advanceTimersByTimeAsync(0)
  expect(onLoaded).toHaveBeenLastCalledWith(true)
  expect(fetched).toHaveBeenCalledOnce()
})

it('doesn’t load the model for a recording that can’t be fetched, nor lose one', async () => {
  const transcriber = create()
  await transcriber.run('a', () => Promise.reject(new Error('No connection.')))
  expect(models).toHaveLength(0)
  await transcriber.getReady()
  expect(await transcriber.run('a', () => Promise.reject(new Error('No connection.')))).toBeNull()
  expect(transcriber.of('a')).toEqual({phase: 'failed', error: 'No connection.'})
  await transcriber.run('b', load)
  expect(models).toHaveLength(1)
})

it('frees the memory when told to while a recording is still being fetched, and loads it again for it', async () => {
  const transcriber = create()
  await transcriber.getReady()
  let fetched: (recording: Blob) => void = () => {}
  const text = transcriber.run('a', () => new Promise(resolve => (fetched = resolve)))
  await vi.advanceTimersByTimeAsync(0)
  transcriber.rest()
  expect(models[0].dispose).toHaveBeenCalledOnce()
  fetched(recording)
  expect(await text).toBe('Hello there.')
  expect(models).toHaveLength(2)
})

it('frees the memory right after its work in the background', async () => {
  let hidden = false
  const transcriber = create({inBackground: () => hidden})
  const ready = transcriber.getReady()
  await Promise.resolve().then(() => {})
  hidden = true
  await ready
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

it('rests when told to, but not before its work is done', async () => {
  const transcriber = create()
  hear = async () => {
    transcriber.rest()
    return 'done'
  }
  expect(await transcriber.run('a', load)).toBe('done')
  expect(models[0].dispose).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(0)
  expect(models[0].dispose).toHaveBeenCalledOnce()
})

it('stays when more is asked for after it was told to rest', async () => {
  const transcriber = create()
  hear = async () => {
    transcriber.rest()
    void transcriber.getReady()
    return 'done'
  }
  await transcriber.run('a', load)
  await vi.advanceTimersByTimeAsync(0)
  expect(models[0].dispose).not.toHaveBeenCalled()
})

it('doesn’t load a model to be ready when achat went to the background before its turn', async () => {
  let hidden = false
  const transcriber = create({inBackground: () => hidden})
  let fail: (error: Error) => void = () => {}
  void transcriber.run('a', () => new Promise((_, reject) => (fail = reject)))
  const ready = transcriber.getReady()
  hidden = true
  fail(new Error('No connection.'))
  await ready
  expect(models).toHaveLength(0)
})

it('says nothing about memory any more once it was stopped, because another may have it', async () => {
  let opened: (model: SpeechModel) => void = () => {}
  const transcriber = create({open: () => new Promise(resolve => (opened = resolve))})
  const result = transcriber.run('a', load)
  await vi.advanceTimersByTimeAsync(0)
  const ended = transcriber.stop()
  onLoaded.mockClear()
  opened(fakeModel())
  await Promise.all([result, ended])
  expect(onLoaded).not.toHaveBeenCalled()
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
  expect(models).toHaveLength(0)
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
