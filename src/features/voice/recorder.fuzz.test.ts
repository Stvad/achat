import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {webmToOgg} from './oggOpus'
import {createRecorder, type Capture, type Recording} from './recorder'
import {chrome, safari} from './recordings.testing'

// Recording in several rooms, with a browser that takes its time over everything. The microphone is
// on only while a room shows that it's recording, at most once, and what was recorded is only ever
// lost when someone throws it away.

interface Microphone {
  on: boolean
  end(): void
}

const step = fc.record({
  act: fc.constantFrom('start', 'start', 'finish', 'send', 'discard', 'answer', 'answer', 'answer', 'answer', 'wait', 'interrupt'),
  room: fc.constantFrom('a', 'b', 'c'), pick: fc.nat(10), ok: fc.integer({min: 0, max: 5}).map(n => n > 0),
})

fuzz('never leaves the microphone on, and loses no recording', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const microphones: Microphone[] = []
    /** What the browser and the server still have to answer. */
    const open: ((ok: boolean) => void)[] = []
    const later = <T>(value: () => T) => new Promise<T>((resolve, reject) => open.push(ok => (ok ? resolve(value()) : reject(new Error('it failed')))))
    let sent = 0
    const recorder = createRecorder({attachments: {send: async () => { await later(() => {}); sent++ }} as never}, () => later((): Capture => {
      let ended = () => {}
      const microphone: Microphone = {on: true, end: () => ended()}
      microphones.push(microphone)
      const off = () => { microphone.on = false }
      return {level: () => 0.5, stop: () => { off(); return later(() => new Blob([chrome])) }, cancel: off, onEnded: listener => { ended = listener }}
    }))
    const phases = () => ['a', 'b', 'c'].map(room => recorder.of(room).phase)
    const settle = () => vi.advanceTimersByTimeAsync(0)
    const check = () => {
      const on = microphones.filter(microphone => microphone.on).length
      expect(on).toBe(phases().filter(phase => phase === 'recording').length)
      expect(on).toBeLessThanOrEqual(1)
    }
    const kept = (state: Recording) => (state.phase === 'review' ? state.recorded : null)
    for (const {act, room, pick, ok} of steps) {
      const before = ['a', 'b', 'c'].map(one => kept(recorder.of(one)))
      const sentBefore = sent
      if (act === 'answer') open.splice(pick % (open.length || 1), 1)[0]?.(ok)
      else if (act === 'wait') await vi.advanceTimersByTimeAsync(pick * 100)
      else if (act === 'interrupt') microphones.filter(microphone => microphone.on).forEach(microphone => microphone.end())
      else void recorder[act](room)
      await settle()
      check()
      const after = ['a', 'b', 'c'].map(one => recorder.of(one))
      before.forEach((recorded, i) => {
        const itsRoom = ['a', 'b', 'c'][i]
        if (!recorded || kept(after[i]) === recorded || (act === 'discard' && room === itsRoom)) return
        expect(after[i].phase).toBe('sending')
      })
      expect(sent - sentBefore).toBeLessThanOrEqual(1)
    }
    // In the end everything is answered, and no room is stuck.
    for (let i = 0; i < 200 && open.length; i++) {
      open.shift()!(true)
      await settle()
    }
    for (const phase of phases()) expect(['none', 'recording', 'review']).toContain(phase)
    check()
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
}))

fuzz('makes Ogg of any recording, or says that it can’t', 300, fc.property(
  fc.oneof(fc.uint8Array({maxLength: 200}), fc.tuple(fc.constantFrom(chrome, safari), fc.array(fc.tuple(fc.nat(899), fc.nat(255)), {maxLength: 6}), fc.nat(900)).map(([recording, changes, length]) => {
    const damaged = recording.slice(0, length)
    changes.forEach(([at, byte]) => { if (at < length) damaged[at] = byte })
    return damaged
  })), webm => {
    try {
      const {ogg, durationMs} = webmToOgg(webm)
      expect(String.fromCharCode(...ogg.slice(0, 4))).toBe('OggS')
      expect(durationMs).toBeGreaterThanOrEqual(0)
    } catch (error) {
      expect((error as Error).message).toMatch(/^(Nothing was recorded|This browser records in a way)/)
    }
  }))
