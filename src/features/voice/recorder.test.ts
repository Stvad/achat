import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {mayInterrupt, unsentHere} from '@/app/stayOpen'
import type {OutgoingAttachment} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import type {Microphone} from './microphone'
import {captureMicrophone, createRecorder, type Capture} from './recorder'
import {chrome} from './recordings.testing'

const setUp = ({send = async () => {}, capture, device = createDevice(), shared, create = createRecorder}: {create?: typeof createRecorder; shared?: Microphone; send?: (roomId: string, sent: OutgoingAttachment) => Promise<void>; capture?: () => Promise<Capture>; device?: ReturnType<typeof createDevice>} = {}) => {
  let ended = () => {}
  let hear: (piece: Blob) => void = () => {}
  const microphone = {level: () => 0.5, stop: vi.fn(async () => new Blob([chrome])), cancel: vi.fn(), onEnded: (listener: () => void) => void (ended = listener), onPiece: (listener: (piece: Blob) => void) => void (hear = listener)}
  const sent = vi.fn(send)
  const recorder = create({attachments: {send: sent} as never, drafts: device.reopen()}, capture ?? (async () => microphone), shared)
  return {recorder, microphone, sent, device, interrupt: () => ended(), hear: (piece: Uint8Array<ArrayBuffer>) => hear(new Blob([piece]))}
}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('records, keeps it to listen to, then sends it as a voice message', async () => {
  const {recorder, sent} = setUp()
  await recorder.start('!a')
  vi.advanceTimersByTime(300)
  expect(recorder.of('!a')).toMatchObject({phase: 'recording', levels: [0.5, 0.5, 0.5]})
  await recorder.finish('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'review', recorded: {waveform: [1, 1, 1]}})
  await recorder.send('!a')
  const [roomId, {file, voice}] = sent.mock.calls[0]
  expect([roomId, file.type, voice?.waveform]).toEqual(['!a', 'audio/ogg', [1, 1, 1]])
  expect(voice!.durationMs).toBeGreaterThan(0)
  expect(recorder.of('!a').phase).toBe('none')
})

it('tells when the microphone starts and stops being used, and not when it’s refused', async () => {
  const onUse = vi.fn()
  const {recorder} = setUp({shared: {free: () => null, onUse}})
  await recorder.start('!a')
  expect(onUse).toHaveBeenCalledTimes(1)
  await recorder.finish('!a')
  expect(onUse).toHaveBeenCalledTimes(2)
  await recorder.send('!a')
  expect(onUse).toHaveBeenCalledTimes(2)
  await recorder.start('!a')
  recorder.discard('!a')
  expect(onUse, 'thrown away').toHaveBeenCalledTimes(3)
  const refused = setUp({shared: {free: () => null, onUse}, capture: () => Promise.reject(new Error('no'))})
  await refused.recorder.start('!a')
  expect(onUse).toHaveBeenCalledTimes(3)
})

it('sends straight from recording', async () => {
  const {recorder, sent} = setUp()
  await recorder.start('!a')
  await recorder.send('!a')
  expect(sent).toHaveBeenCalledOnce()
})

it('keeps a recording that couldn’t be sent', async () => {
  const {recorder} = setUp({send: () => Promise.reject(new Error('no room'))})
  await recorder.start('!a')
  await recorder.send('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'review', error: 'That didn’t send: no room'})
})

it('keeps what there is when a phone call ends it', async () => {
  const {recorder, interrupt, sent} = setUp()
  await recorder.start('!a')
  interrupt()
  await vi.waitFor(() => expect(recorder.of('!a').phase).toBe('review'))
  expect(sent).not.toHaveBeenCalled()
})

it('keeps the first room’s recording when another is started elsewhere', async () => {
  const {recorder} = setUp()
  await recorder.start('!a')
  await recorder.start('!b')
  expect([recorder.of('!a').phase, recorder.of('!b').phase]).toEqual(['review', 'recording'])
})

it('gives the microphone only to the last room that asked for it', async () => {
  const answers: (() => void)[] = []
  const microphones: {level(): number; stop(): Promise<Blob>; cancel(): void; onEnded(): void; onPiece(): void; on: boolean}[] = []
  const {recorder} = setUp({capture: () => new Promise(resolve => answers.push(() => {
    const microphone = {level: () => 0, stop: async () => new Blob(), cancel: () => { microphone.on = false }, onEnded: () => {}, onPiece: () => {}, on: true}
    microphones.push(microphone)
    resolve(microphone)
  }))})
  void recorder.start('!a')
  void recorder.start('!b')
  answers.forEach(answer => answer())
  await vi.waitFor(() => expect(recorder.of('!b').phase).toBe('recording'))
  expect(recorder.of('!a').phase).toBe('none')
  expect(microphones.map(({on}) => on)).toEqual([false, true])
})

it('throws it away only when asked, and lets go of the microphone', async () => {
  const {recorder, microphone} = setUp()
  await recorder.start('!a')
  recorder.discard('!a')
  expect(microphone.cancel).toHaveBeenCalled()
  expect(recorder.of('!a').phase).toBe('none')
})

it('lets go of a microphone that was allowed too late', async () => {
  let allow: (capture: Capture) => void = () => {}
  const {recorder, microphone} = setUp({capture: () => new Promise(resolve => (allow = resolve))})
  const starting = recorder.start('!a')
  await recorder.finish('!a')
  allow(microphone)
  await starting
  expect(microphone.cancel).toHaveBeenCalled()
  expect(recorder.of('!a').phase).toBe('none')
})

it('sends only the recording it was asked to, not the next one in the same room', async () => {
  const {recorder, microphone, sent} = setUp()
  let deliver: (webm: Blob) => void = () => {}
  microphone.stop.mockImplementationOnce(() => new Promise(resolve => (deliver = resolve)))
  await recorder.start('!a')
  const sending = recorder.send('!a')
  recorder.discard('!a')
  await recorder.start('!a')
  await recorder.finish('!a')
  deliver(new Blob([chrome]))
  await sending
  expect(sent).not.toHaveBeenCalled()
  expect(recorder.of('!a').phase).toBe('review')
})

it('can’t throw away any more what is on its way, so the next recording isn’t hidden once that has gone', async () => {
  let letGo = () => {}
  const {recorder} = setUp({send: () => new Promise(resolve => (letGo = resolve))})
  await recorder.start('!a')
  const sending = recorder.send('!a')
  await vi.waitFor(() => expect(recorder.of('!a').phase).toBe('sending'))
  recorder.discard('!a')
  await recorder.start('!a')
  expect(recorder.of('!a').phase).toBe('sending')
  letGo()
  await sending
  expect(recorder.of('!a').phase).toBe('none')
})

it('says why it can’t record', async () => {
  const {recorder} = setUp({capture: () => Promise.reject(new DOMException('x', 'NotAllowedError'))})
  await recorder.start('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'none', error: expect.stringContaining('may not use the microphone')})
})

it('doesn’t bring back what was thrown away while it was being finished', async () => {
  const {recorder, microphone} = setUp()
  let deliver: (webm: Blob) => void = () => {}
  microphone.stop.mockImplementation(() => new Promise(resolve => (deliver = resolve)))
  await recorder.start('!a')
  const finishing = recorder.finish('!a')
  recorder.discard('!a')
  deliver(new Blob([chrome]))
  await finishing
  expect(recorder.of('!a').phase).toBe('none')
})

it('keeps a recording it can’t repackage as it is, but not one with nothing in it', async () => {
  const {recorder, microphone} = setUp()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  microphone.stop.mockResolvedValue(new Blob(['something unheard of']))
  await recorder.start('!a')
  vi.advanceTimersByTime(500)
  await recorder.finish('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'review', recorded: {durationMs: 500}})
  expect((recorder.of('!a') as {recorded: {file: File}}).recorded.file.type).toBe('audio/webm')
  microphone.stop.mockResolvedValue(new Blob([]))
  await recorder.start('!b')
  await recorder.finish('!b')
  expect(recorder.of('!b')).toEqual({phase: 'none', error: 'Nothing was recorded.'})
})

it('takes the wave from the recorded sound if none was measured while recording, also after achat closed', async () => {
  const {recorder, microphone, sent, hear, device} = setUp()
  microphone.level = () => 0
  vi.stubGlobal('OfflineAudioContext', class {
    decodeAudioData = async () => ({getChannelData: () => Float32Array.from({length: 300}, (_, i) => [.05, .1, .2][Math.floor(i / 100)])})
  })
  await recorder.start('!a')
  vi.advanceTimersByTime(300)
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  const again = await reopened(device)
  await again.recorder.send('!a')
  await recorder.send('!a')
  for (const {mock} of [again.sent, sent]) expect(mock.calls[0][1].voice!.waveform.map(level => +level.toFixed(2))).toEqual([.25, .5, 1])
  vi.unstubAllGlobals()
})

it('doesn’t unpack a recording for its wave while the page has the only copy', async () => {
  const {recorder, microphone, hear, device} = setUp()
  const unpack = vi.fn()
  vi.stubGlobal('OfflineAudioContext', unpack)
  microphone.level = () => 0
  await recorder.start('!a')
  device.fill()
  hear(chrome)
  await vi.advanceTimersByTimeAsync(300)
  await recorder.finish('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'review', unkept: true})
  expect(unpack).not.toHaveBeenCalled()
  recorder.discard('!a')
  vi.unstubAllGlobals()
})

it('turns the microphone off when recording fails to start', async () => {
  const [track, close] = [{stop: vi.fn()}, vi.fn()]
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: async () => ({getTracks: () => [track]})}})
  vi.stubGlobal('AudioContext', class {
    async resume() {}
    close = close
    createAnalyser() { return {fftSize: 8} }
    createMediaStreamSource() { return {connect() {}} }
  })
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported = () => true
    constructor() { throw new Error('busy') }
  })
  await expect(captureMicrophone()).rejects.toThrow('busy')
  expect(track.stop).toHaveBeenCalled()
  expect(close, 'the meter too').toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it('can answer a message, which goes on being answered while the recording can’t be sent', async () => {
  const [question, answered] = [{id: '1'} as never, vi.fn()]
  const failing = setUp({send: () => Promise.reject(new Error('offline'))}).recorder
  await failing.start('!a')
  await failing.send('!a', question, answered)
  expect(answered).not.toHaveBeenCalled()
  const {recorder, sent} = setUp()
  await recorder.start('!a')
  await recorder.send('!a', question, answered)
  expect(sent).toHaveBeenCalledWith('!a', expect.objectContaining({replyTo: question}))
  expect(answered).toHaveBeenCalledTimes(1)
})

it('tells apart recordings of a room and its thread, which have a recorder each and share the player', async () => {
  const drafts = createDevice().reopen()
  const device = {...createDevice(), reopen: () => drafts}
  const ids = await Promise.all([setUp({device}), setUp({device})].map(async ({recorder}) => {
    await recorder.start('!a')
    await recorder.finish('!a')
    return (recorder.of('!a') as {recorded: {id: string}}).recorded.id
  }))
  expect(new Set(ids).size).toBe(2)
})

it('records in a room or in its thread, not in both at once', async () => {
  const shared: Microphone = {free: () => null}
  const [room, thread] = [setUp({shared}), setUp({shared})]
  await room.recorder.start('!a')
  await thread.recorder.start('!a')
  expect([room, thread].map(({recorder}) => recorder.of('!a').phase)).toEqual(['review', 'recording'])
  expect(room.microphone.stop).toHaveBeenCalled()
})

/** achat was closed without a word, and opened again. */
const reopened = async (device: ReturnType<typeof createDevice>) => {
  const again = setUp({device})
  await vi.advanceTimersByTimeAsync(0)
  return again
}

it('brings back a recording that was cut off by achat closing, up to the last piece', async () => {
  const {recorder, hear, device} = setUp()
  await recorder.start('!a')
  vi.advanceTimersByTime(200)
  hear(chrome.slice(0, 500))
  vi.advanceTimersByTime(100)
  hear(chrome.slice(500))
  await vi.advanceTimersByTimeAsync(0)
  const {recorder: next, sent} = await reopened(device)
  expect(next.of('!a')).toMatchObject({phase: 'review', recorded: {waveform: [1, 1, 1]}})
  await next.send('!a')
  expect(sent.mock.calls[0][1].file.type).toBe('audio/ogg')
  await vi.advanceTimersByTimeAsync(0)
  expect(device.isEmpty(), 'or it would come back once more').toBe(true)
})

it('keeps a recording on the device until it’s sent, also while that fails', async () => {
  const {recorder, hear, device} = setUp({send: () => Promise.reject(new Error('no room'))})
  await recorder.start('!a')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  await recorder.send('!a')
  expect((await reopened(device)).recorder.of('!a').phase).toBe('review')
})

it.each(['sent', 'thrown away'])('says so when a recording isn’t on the device, until it’s %s', async how => {
  const onUse = vi.fn()
  const {recorder, hear, device} = setUp({shared: {free: () => null, onUse}})
  await recorder.start('!a')
  hear(chrome.slice(0, 500))
  await vi.advanceTimersByTimeAsync(100)
  expect(recorder.of('!a')).toMatchObject({phase: 'recording', unkept: false})
  device.fill()
  hear(chrome.slice(500))
  await vi.advanceTimersByTimeAsync(100)
  expect(recorder.of('!a')).toMatchObject({phase: 'recording', unkept: true})
  await recorder.finish('!a')
  expect(onUse, 'other work must not end the page now').toHaveBeenCalledOnce()
  expect(recorder.of('!a')).toMatchObject({phase: 'review', unkept: true})
  expect(mayInterrupt()).toBe(false)
  if (how === 'sent') await recorder.send('!a')
  else recorder.discard('!a')
  expect(mayInterrupt()).toBe(true)
  await recorder.start('!a')
  await vi.advanceTimersByTimeAsync(100)
  expect(recorder.of('!a')).toMatchObject({phase: 'recording', unkept: false})
  recorder.discard('!a')
})

it('hands over a recording that isn’t on the device, and stops one that still runs for that', async () => {
  const {recorder, hear, device, microphone} = setUp()
  await recorder.start('!a')
  device.fill()
  hear(chrome)
  await vi.advanceTimersByTimeAsync(100)
  const [handOver] = unsentHere.now()
  const both = Promise.all([handOver(), handOver()]) // the text box goes at the same time
  await vi.advanceTimersByTimeAsync(0)
  const [first, second] = await both
  expect(microphone.stop).toHaveBeenCalledOnce()
  expect([first?.name, first?.file.type, second?.file]).toEqual(['Voice message', 'audio/ogg', first?.file])
  recorder.discard('!a')
  expect(await handOver()).toBeNull()
  expect(unsentHere.now()).toEqual([])
})

it('hands over one that is just being sent, which may never get out', async () => {
  let sent = () => {}
  const {recorder, hear, device} = setUp({send: () => new Promise<void>(resolve => { sent = resolve })})
  await recorder.start('!a')
  device.fill()
  hear(chrome)
  await vi.advanceTimersByTimeAsync(100)
  const [handOver] = unsentHere.now()
  const sending = recorder.send('!a')
  await vi.waitFor(() => expect(recorder.of('!a').phase).toBe('sending'))
  expect((await handOver())?.name).toBe('Voice message')
  sent()
  await sending
  expect([await handOver(), unsentHere.now()]).toEqual([null, []])
})

it('says so when a piece can’t be read, until the recording is thrown away or can’t be finished', async () => {
  const {recorder, hear, microphone} = setUp()
  await recorder.start('!a')
  const read = vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(new Error('gone'))
  hear(chrome)
  hear(chrome)
  await vi.advanceTimersByTimeAsync(100)
  expect(recorder.of('!a')).toMatchObject({phase: 'recording', unkept: true})
  await recorder.finish('!a')
  expect(microphone.stop).toHaveBeenCalled()
  expect(recorder.of('!a')).toEqual({phase: 'none', error: 'gone'})
  expect(mayInterrupt()).toBe(true)
  await recorder.start('!a')
  hear(chrome)
  recorder.discard('!a')
  await vi.advanceTimersByTimeAsync(100)
  expect(mayInterrupt()).toBe(true)
  read.mockRestore()
})

it('still says so when it couldn’t be sent either', async () => {
  const {recorder, hear, device} = setUp({send: async () => {
    hear(chrome)
    await vi.advanceTimersByTimeAsync(0)
    throw new Error('no room')
  }})
  await recorder.start('!a')
  device.fill()
  await recorder.send('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'review', unkept: true})
  recorder.discard('!a')
})

it('says that a part is missing which couldn’t be kept', async () => {
  const {recorder, hear, device} = setUp()
  await recorder.start('!a')
  hear(chrome.slice(0, 500))
  await vi.advanceTimersByTimeAsync(0)
  device.fill()
  hear(chrome.slice(500, 700))
  await vi.advanceTimersByTimeAsync(0)
  device.fill(false)
  hear(chrome.slice(700))
  await vi.advanceTimersByTimeAsync(0)
  expect((await reopened(device)).recorder.of('!a')).toMatchObject({phase: 'review', error: 'Part of this recording is missing, because it couldn’t be kept.'})
  recorder.discard('!a')
})

it('says so when only the last piece of a recording isn’t on the device', async () => {
  const {recorder, hear, device} = setUp()
  await recorder.start('!a')
  await recorder.finish('!a')
  device.fill()
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  expect(recorder.of('!a')).toMatchObject({phase: 'review', unkept: true})
  recorder.discard('!a')
  expect(mayInterrupt()).toBe(true)
})

it('doesn’t bring back what was thrown away, whenever that was', async () => {
  const {recorder, hear, device, microphone} = setUp()
  await recorder.start('!a')
  hear(chrome)
  recorder.discard('!a') // the piece is still being read
  await recorder.start('!b')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  await recorder.finish('!b')
  recorder.discard('!b')
  await recorder.start('!c')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  let deliver: (webm: Blob) => void = () => {}
  microphone.stop.mockImplementation(() => new Promise(resolve => (deliver = resolve)))
  const finishing = recorder.finish('!c')
  recorder.discard('!c')
  deliver(new Blob([chrome]))
  await finishing
  await vi.advanceTimersByTimeAsync(0)
  expect(device.isEmpty()).toBe(true)
})

it('doesn’t bring back what was thrown away just before achat closed, while the microphone was still stopping', async () => {
  const {recorder, hear, device, microphone} = setUp()
  microphone.stop.mockReturnValue(new Promise(() => {}))
  await recorder.start('!a')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  void recorder.finish('!a')
  recorder.discard('!a')
  expect((await reopened(device)).recorder.of('!a').phase).toBe('none')
})

it('says so when a part in the middle of a recording is missing', async () => {
  const device = createDevice()
  const {files} = device.reopen()
  await files.keep('recording', '!a', 1, {sound: chrome.slice(0, 500).buffer, levels: [1]}, 0)
  await files.keep('recording', '!a', 1, {sound: chrome.slice(500).buffer, levels: [1]}, 2)
  await files.keep('recording', '!b', 2, {sound: chrome.slice().buffer, levels: [1]}, 0)
  const {recorder} = await reopened(device)
  expect(recorder.of('!a')).toMatchObject({phase: 'review', error: expect.stringContaining('missing')})
  expect(recorder.of('!b')).toMatchObject({phase: 'review', error: undefined})
})

it('never puts an old recording in place of the one someone is about to make', async () => {
  const {recorder, hear, device} = setUp()
  await recorder.start('!a')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  const next = setUp({device}).recorder
  const starting = next.start('!a') // before the old one has been read
  await starting
  await vi.advanceTimersByTimeAsync(0)
  expect(next.of('!a').phase).toBe('recording')
  next.discard('!a')
  expect((await reopened(device)).recorder.of('!a').phase, 'it’s still there').toBe('review')
})

it('leaves on the device what it couldn’t finish', async () => {
  const {recorder, hear, device, microphone} = setUp()
  await recorder.start('!a')
  hear(chrome)
  await vi.advanceTimersByTimeAsync(0)
  microphone.stop.mockRejectedValue(new Error('the disk is gone'))
  await recorder.finish('!a')
  expect(recorder.of('!a')).toEqual({phase: 'none', error: 'the disk is gone'})
  expect((await reopened(device)).recorder.of('!a').phase).toBe('review')
})

it('takes a recording along to another room, where it’s kept too, unless there is one', async () => {
  vi.useRealTimers()
  const {recorder, device, hear, sent} = setUp()
  await recorder.start('!a')
  hear(chrome)
  await vi.waitFor(() => expect([...device.reopen().files.places()]).toEqual(['!a']))
  await recorder.carry('!a', recorder, '!new')
  expect([recorder.of('!a').phase, recorder.of('!new').phase]).toEqual(['none', 'review'])
  await vi.waitFor(() => expect([...device.reopen().files.places()]).toEqual(['!new']))

  await recorder.start('!a')
  hear(chrome)
  await recorder.carry('!a', recorder, '!new')
  expect([recorder.of('!a').phase, recorder.of('!new').phase], 'it has one already').toEqual(['review', 'review'])

  const later = setUp({device})
  await vi.waitFor(() => expect(later.recorder.of('!new').phase).toBe('review'))
  await later.recorder.send('!new')
  expect(later.sent).toHaveBeenCalledOnce()
  expect(sent).not.toHaveBeenCalled()
})

it('leaves a recording on the device in the old room while there’s no space for it in the new one', async () => {
  vi.useRealTimers()
  const {recorder, device, hear} = setUp()
  const places = () => [...device.reopen().files.places()]
  await recorder.start('!a')
  hear(chrome)
  await vi.waitFor(() => expect(places()).toEqual(['!a']))
  device.fill()
  const carried = recorder.carry('!a', recorder, '!new')
  await vi.waitFor(() => expect(recorder.of('!new')).toMatchObject({phase: 'review', unkept: true}))
  expect([recorder.of('!a').phase, places()]).toEqual(['review', ['!a']])
  recorder.discard('!new')
  await carried
  expect([recorder.of('!a').phase, places()]).toEqual(['none', []])
})

it('waits for a recording that’s being finished, such as when the text box goes', async () => {
  vi.useRealTimers()
  const {recorder, microphone} = setUp()
  let stopped: (sound: Blob) => void = () => {}
  microphone.stop.mockReturnValue(new Promise(resolve => { stopped = resolve }))
  await recorder.start('!a')
  void recorder.finish('!a')
  const carried = recorder.carry('!a', recorder, '!new')
  await new Promise(resolve => setTimeout(resolve))
  expect(recorder.of('!a').phase).toBe('finishing')
  stopped(new Blob([chrome]))
  await carried
  expect([recorder.of('!a').phase, recorder.of('!new').phase]).toEqual(['none', 'review'])
})

it.each(['finish', 'discard'] as const)('counts whoever records as being there, until %s', async end => {
  vi.resetModules() // others here go on recording
  const {isSomebodyThere, THERE_MS} = await import('@/app/attendance')
  dispatchEvent(new Event('pointerdown'))
  const {recorder} = setUp({create: (await import('./recorder')).createRecorder})
  await recorder.start('!a')
  vi.advanceTimersByTime(3 * THERE_MS)
  expect(isSomebodyThere()).toBe(true)
  await recorder[end]('!a')
  vi.advanceTimersByTime(THERE_MS)
  expect(isSomebodyThere()).toBe(false)
})
