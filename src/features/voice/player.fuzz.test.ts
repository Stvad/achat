import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {FakeAudio} from './audio.testing'
import {createPlayer, type Track} from './player'

// One audio element for everything. Whatever is tapped, and however loading and playing turn out,
// what's shown is what's heard: one track at most, and none that has stopped still sounds or keeps its file.

const TRACKS = ['a', 'b', 'c', 'd']
const step = fc.record({
  act: fc.constantFrom('toggle', 'toggle', 'toggle', 'answer', 'answer', 'answer', 'pause', 'stop', 'seek', 'reach', 'end', 'error', 'phonePauses', 'breaks', 'sent'),
  id: fc.constantFrom(...TRACKS), pick: fc.nat(12), seconds: fc.integer({min: -10, max: 12}), ok: mostly,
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
    const {later, answer} = createAnswers()
    /** What each is called now. */
    const names = new Map(TRACKS.map(id => [id, id]))
    const track = (id: string): Track => ({
      id: names.get(id)!, title: id, roomId: '!r:x', load: () => later(() => new Blob([id])),
      next: () => { const next = TRACKS[TRACKS.indexOf(id) + 1]; return next ? track(next) : null },
    })
    const settle = () => new Promise(resolve => setImmediate(resolve))
    for (const {act, id, pick, seconds, ok} of steps) {
      if (act === 'toggle') player.toggle(track(id))
      else if (act === 'answer') answer(pick, ok)
      else if (act === 'pause') player.pause()
      else if (act === 'stop') player.stop()
      else if (act === 'seek') player.seek(names.get(id)!, seconds) // 10 back from second 2 is before the beginning
      else if (act === 'sent') {
        const before = names.get(id)!
        names.set(id, `${before}+`)
        player.rename(before, `${before}+`)
        expect(player.of(before)).toMatchObject({state: 'idle', position: 0})
      } else if (act === 'breaks') audio.broken = !audio.broken
      else if (audio.src && act === 'reach') audio.reach(pick)
      else if (audio.src && act === 'end') audio.dispatchEvent(new Event('ended'))
      else if (audio.src && act === 'error') audio.dispatchEvent(new Event('error'))
      else if (audio.src && act === 'phonePauses') audio.pause()
      await settle()

      const busy = [...names.values()].filter(one => player.of(one).state !== 'idle')
      const current = player.current()
      expect(busy).toEqual(current ? [current.id] : [])
      const state = current && player.of(current.id).state
      if (state === 'playing') expect([audio.paused, audio.src !== '']).toEqual([false, true])
      if (state === 'paused') expect(audio.paused).toBe(true)
      expect(files.size).toBe(audio.src ? 1 : 0)
      if (audio.src) expect(files.has(audio.src)).toBe(true)
      if (!current) expect([audio.src, audio.paused]).toEqual(['', true])
      for (const one of names.values()) {
        const {position, duration} = player.of(one)
        expect(position >= 0 && (duration === null || position <= Math.max(duration, 12))).toBe(true)
      }
    }
  } finally {
    vi.restoreAllMocks()
  }
}))
