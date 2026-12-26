import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {OutgoingAttachment} from '@/chat/api'
import {createRecorder, type Capture} from './recorder'
import {chrome} from './recordings.testing'

const setUp = ({send = async () => {}, capture}: {send?: (roomId: string, sent: OutgoingAttachment) => Promise<void>; capture?: () => Promise<Capture>} = {}) => {
  let ended = () => {}
  const microphone = {level: () => 0.5, stop: vi.fn(async () => new Blob([chrome])), cancel: vi.fn(), onEnded: (listener: () => void) => void (ended = listener)}
  const sent = vi.fn(send)
  const recorder = createRecorder({attachments: {send: sent} as never}, capture ?? (async () => microphone))
  return {recorder, microphone, sent, interrupt: () => ended()}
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

it('says why it can’t record', async () => {
  const {recorder} = setUp({capture: () => Promise.reject(new DOMException('x', 'NotAllowedError'))})
  await recorder.start('!a')
  expect(recorder.of('!a')).toMatchObject({phase: 'none', error: expect.stringContaining('may not use the microphone')})
})
