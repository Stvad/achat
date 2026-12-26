import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createPlayer, type Track} from './player'

/** Plays nothing, but says what a real one would. */
class FakeAudio extends EventTarget {
  paused = true
  duration = NaN
  currentTime = 0
  playbackRate = 1
  defaultPlaybackRate = 1
  broken = false
  #src = ''
  get src() { return this.#src }
  set src(value: string) {
    this.#src = value
    this.load()
  }
  load() {
    this.paused = true
    this.currentTime = 0
    this.duration = NaN
    this.playbackRate = this.defaultPlaybackRate
  }
  removeAttribute() { this.#src = '' }
  async play() {
    if (!this.#src) return void (this.paused = false)
    if (this.broken) throw new DOMException('no', 'NotSupportedError')
    this.paused = false
    this.duration = 10
    this.dispatchEvent(new Event('loadedmetadata'))
    this.dispatchEvent(new Event('play'))
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }
  reach(seconds: number) {
    this.currentTime = seconds
    this.dispatchEvent(new Event('timeupdate'))
  }
}

const track = (id: string, over: Partial<Track> = {}): Track => ({id, title: id, roomId: '!r:x', load: async () => new Blob([id]), ...over})
const settle = () => new Promise(resolve => setTimeout(resolve))
const setUp = () => {
  const audio = new FakeAudio()
  return {audio, player: createPlayer(audio as unknown as HTMLAudioElement)}
}
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: () => 'blob:x', revokeObjectURL: () => {}}))
})
afterEach(() => vi.unstubAllGlobals())

it('plays, pauses and goes on', async () => {
  const {audio, player} = setUp()
  const a = track('a')
  player.toggle(a)
  expect(player.of('a').state).toBe('loading')
  await settle()
  expect(player.of('a')).toMatchObject({state: 'playing', duration: 10})
  player.toggle(a)
  expect(player.of('a').state).toBe('paused')
  player.toggle(a)
  expect(player.of('a').state).toBe('playing')
  expect(audio.paused).toBe(false)
})

it('plays one at a time, and picks up where each was left', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a'))
  await settle()
  audio.reach(4)
  player.toggle(track('b'))
  await settle()
  expect(player.of('a')).toMatchObject({state: 'idle', position: 4})
  expect(player.of('b')).toMatchObject({state: 'playing', position: 0})
  player.toggle(track('a'))
  await settle()
  expect(audio.currentTime).toBe(4)
})

it('ignores a file that arrives after something else was started', async () => {
  const {player} = setUp()
  let arrive: (file: Blob) => void = () => {}
  player.toggle(track('slow', {load: () => new Promise(resolve => (arrive = resolve))}))
  player.toggle(track('b'))
  await settle()
  arrive(new Blob(['slow']))
  await settle()
  expect(player.current()?.id).toBe('b')
  expect(player.of('slow').state).toBe('idle')
  expect(player.of('b').state).toBe('playing')
})

it('goes on to the next one, asking for it only at the end', async () => {
  const {audio, player} = setUp()
  let following: Track | null = null
  player.toggle(track('a', {next: () => following}))
  await settle()
  following = track('b')
  audio.reach(10)
  audio.dispatchEvent(new Event('ended'))
  await settle()
  expect(player.of('a')).toMatchObject({state: 'idle', position: 0})
  expect(player.of('b').state).toBe('playing')
  audio.dispatchEvent(new Event('ended'))
  expect(player.current()).toBeNull()
})

it('keeps the speed for every recording and the next visit', async () => {
  const {audio, player} = setUp()
  player.setSpeed(2.4)
  player.toggle(track('a'))
  await settle()
  expect(audio.playbackRate).toBe(2.4)
  player.setSpeed(1.7)
  expect(audio.playbackRate).toBe(1.7)
  player.toggle(track('b'))
  await settle()
  expect(audio.playbackRate).toBe(1.7)
  expect(setUp().player.speed()).toBe(1.7)
})

it('starts where someone pointed before playing', async () => {
  const {audio, player} = setUp()
  player.seek('a', 6)
  expect(player.of('a').position).toBe(6)
  player.toggle(track('a'))
  await settle()
  expect(audio.currentTime).toBe(6)
  player.seek('a', 99)
  expect(audio.currentTime).toBe(10)
})

it('starts over when it was left at the very end', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a'))
  await settle()
  audio.reach(9.9)
  player.toggle(track('b'))
  await settle()
  player.toggle(track('a'))
  await settle()
  expect(audio.currentTime).toBe(0)
})

it('says why something doesn’t play, and tries again on the next tap', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a', {load: () => Promise.reject(new Error('You’re offline.'))}))
  await settle()
  expect(player.of('a')).toMatchObject({state: 'idle', error: 'You’re offline.'})
  audio.broken = true
  player.toggle(track('a'))
  await settle()
  expect(player.of('a').error).toBe('This device can’t play this recording.')
  audio.broken = false
  player.toggle(track('a'))
  await settle()
  expect(player.of('a')).toMatchObject({state: 'playing', error: ''})
})

it('stops for good, even while loading', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a'))
  player.stop()
  await settle()
  expect(player.current()).toBeNull()
  expect(audio.src).toBe('')
})

it('can be paused while it’s still loading, which isn’t a failure', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a'))
  player.toggle(track('a'))
  await settle()
  expect(player.of('a')).toMatchObject({state: 'idle', error: ''})
  expect(audio.src).toBe('')
  audio.play = () => Promise.reject(new DOMException('interrupted', 'AbortError'))
  player.toggle(track('b'))
  await settle()
  expect(player.of('b')).toMatchObject({state: 'paused', error: ''})
})

it('says so when a recording breaks partway', async () => {
  const {audio, player} = setUp()
  player.toggle(track('a'))
  await settle()
  audio.dispatchEvent(new Event('error'))
  expect(player.of('a')).toMatchObject({state: 'idle', error: 'This device can’t play this recording.'})
  expect(player.current()).toBeNull()
})
