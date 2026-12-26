import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createTranscriber, IDLE_MS} from './transcriber'

// The model takes hundreds of megabytes. Whatever is asked, fails or is given up, there is never more
// than one, it works on one recording at a time, it's gone when nothing needs it, and everyone who
// asked for a text hears back.

const step = fc.record({
  act: fc.constantFrom('run', 'run', 'download', 'answer', 'answer', 'answer', 'answer', 'answer', 'wait', 'idle', 'rest', 'stop'),
  id: fc.constantFrom('a', 'b', 'c'), pick: fc.nat(10), ok: fc.integer({min: 0, max: 5}).map(n => n > 0), mayDownload: fc.boolean(), automatic: fc.boolean(),
})

fuzz('holds one model at most, frees it, and answers everyone', 250, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const open: ((ok: boolean) => void)[] = []
    const later = <T>(value: () => T) => new Promise<T>((resolve, reject) => open.push(ok => (ok ? resolve(value()) : reject(new Error('it failed')))))
    let [models, working, downloaded, loaded, stopped] = [0, 0, false, false, false]
    const transcriber = createTranscriber({
      onLoaded: now => { loaded = now },
      open: () => {
        expect(stopped).toBe(false)
        return later(() => {
          models++
          let gone = false
          const usable = () => { if (gone) throw new Error('used after it was freed') }
          return {
            prepare: (mayDownload: boolean) => { usable(); return later(() => (downloaded ||= mayDownload)) },
            transcribe: async () => {
              usable()
              expect(++working).toBe(1)
              return later(() => ' text ').finally(() => working--)
            },
            dispose: () => {
              if (!gone) models--
              gone = true
            },
          }
        })
      },
    })
    const answers: Promise<unknown>[] = []
    let heard = 0
    const settle = () => vi.advanceTimersByTimeAsync(0)
    for (const {act, id, pick, ok, mayDownload, automatic} of steps) {
      if (act === 'run') answers.push(transcriber.run(id, () => later(() => new Blob(['x'])), {mayDownload, automatic}).then(text => { expect([null, 'text']).toContain(text); heard++ }))
      else if (act === 'download') answers.push(transcriber.download().then(() => heard++))
      else if (act === 'answer') open.splice(pick % (open.length || 1), 1)[0]?.(ok)
      else if (act === 'wait') await vi.advanceTimersByTimeAsync(pick * 1000)
      else if (act === 'idle') await vi.advanceTimersByTimeAsync(IDLE_MS)
      else if (act === 'rest') transcriber.rest()
      else {
        void transcriber.stop()
        stopped = true
      }
      await settle()
      expect(models).toBeLessThanOrEqual(1)
      if (models) expect(loaded).toBe(true)
    }
    for (let i = 0; i < 300 && open.length; i++) {
      open.shift()!(true)
      await settle()
    }
    await vi.advanceTimersByTimeAsync(IDLE_MS)
    expect([models, loaded, heard]).toEqual([0, false, answers.length])
    for (const id of ['a', 'b', 'c', 'model']) expect([undefined, 'failed', 'needs-download']).toContain(transcriber.of(id)?.phase)
  } finally {
    vi.restoreAllMocks()
    vi.useRealTimers()
  }
}))
