import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {FakeAudio} from './audio.testing'
import {createPlayer, type Track} from './player'

// One audio element for everything. Whatever is tapped, and however loading and playing turn out,
// what's shown is what's heard: one track at most, and none that has stopped still sounds or keeps its file.

const TRACKS = ['a', 'b', 'c', 'd']
const step = fc.record({
  act: fc.constantFrom('toggle', 'toggle', 'toggle', 'answer', 'answer', 'answer', 'pause', 'stop', 'seek', 'reach', 'end', 'error', 'phonePauses', 'breaks'),
  id: fc.constantFrom(...TRACKS), pick: fc.nat(12), ok: fc.integer({min: 0, max: 5}).map(n => n > 0),
})

fuzz('shows what is heard, one at a time, and lets go of every file', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  localStorage.clear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const files = new Set<string>()
  let made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    files.add(`blob:${++made}`)
    return `blob:${made}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => void files.delete(url))
  try {
    const audio = new FakeAudio()
    const player = createPlayer(audio as unknown as HTMLAudioElement)
    const open: ((ok: boolean) => void)[] = []
    const track = (id: string): Track => ({
      id, title: id, roomId: '!r:x', load: () => new Promise((resolve, reject) => open.push(ok => (ok ? resolve(new Blob([id])) : reject(new Error('it failed'))))),
      next: () => { const next = TRACKS[TRACKS.indexOf(id) + 1]; return next ? track(next) : null },
    })
    const settle = () => new Promise(resolve => setImmediate(resolve))
    for (const {act, id, pick, ok} of steps) {
      if (act === 'toggle') player.toggle(track(id))
      else if (act === 'answer') open.splice(pick % (open.length || 1), 1)[0]?.(ok)
      else if (act === 'pause') player.pause()
      else if (act === 'stop') player.stop()
      else if (act === 'seek') player.seek(id, pick)
      else if (act === 'breaks') audio.broken = !audio.broken
      else if (audio.src && act === 'reach') audio.reach(pick)
      else if (audio.src && act === 'end') audio.dispatchEvent(new Event('ended'))
      else if (audio.src && act === 'error') audio.dispatchEvent(new Event('error'))
      else if (audio.src && act === 'phonePauses') audio.pause()
      await settle()

      const busy = TRACKS.filter(one => player.of(one).state !== 'idle')
      const current = player.current()
      expect(busy).toEqual(current ? [current.id] : [])
      const state = current && player.of(current.id).state
      if (state === 'playing') expect([audio.paused, audio.src !== '']).toEqual([false, true])
      if (state === 'paused') expect(audio.paused).toBe(true)
      expect(files.size).toBe(audio.src ? 1 : 0)
      if (audio.src) expect(files.has(audio.src)).toBe(true)
      if (!current) expect([audio.src, audio.paused]).toEqual(['', true])
      for (const one of TRACKS) {
        const {position, duration} = player.of(one)
        expect(position >= 0 && (duration === null || position <= Math.max(duration, 12))).toBe(true)
      }
    }
  } finally {
    vi.restoreAllMocks()
  }
}))
