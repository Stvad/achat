import {createStay} from '@/app/attendance'
import {readSpeed, saveSpeed, toSpeed} from './speed'

/** Something to play. The player knows nothing about messages. */
export interface Track {
  id: string
  title: string
  roomId: string
  /** The thread its message is in, if any. */
  threadId?: string | null
  load(): Promise<Blob>
  /** What to go on with when this ends. Asked then, because a new one may have arrived. */
  next?(): Track | null
}

export interface Playback {
  state: 'idle' | 'loading' | 'playing' | 'paused'
  /** In seconds. */
  position: number
  /** Measured once it's loaded, and more reliable than what the sender says. */
  duration: number | null
  error: string
}

export interface Player {
  subscribe(listener: () => void): () => void
  /** The one that's playing or paused. */
  current(): Track | null
  of(id: string): Playback
  toggle(track: Track): void
  /** Your own message gets another id once the server has it. What's known of it goes along. */
  rename(from: string, to: string): void
  /** Works before it has been played, too: it then starts there. */
  seek(id: string, seconds: number): void
  speed(): number
  setSpeed(speed: number): void
  pause(): void
  stop(): void
  /** Which tracks can be seen, so that a second set of controls appears only when they can't. */
  setVisible(id: string, visible: boolean, row?: unknown): void
  isVisible(id: string): boolean
}

const IDLE: Playback = {state: 'idle', position: 0, duration: null, error: ''}
const UNPLAYABLE = 'This device can’t play this recording.'
const SKIP_SECONDS = 10
/** Closer to the end than this, it starts from the beginning. */
const END_SECONDS = 0.3

/** One audio element for everything, kept outside the page: it plays on when the message scrolls
 *  away or the room closes, and an iPhone lets it go on to the next message only because it's the
 *  same element that was started with a tap. */
export const createPlayer = (audio: HTMLAudioElement = new Audio()): Player => {
  const listeners = new Set<() => void>()
  const views = new Map<string, Playback>()
  const visible = new Map<string, Set<unknown>>()
  let track: Track | null = null
  let url = ''
  let speed = readSpeed()
  let started = 0
  const stay = createStay()

  const show = (id: string, change: Partial<Playback>) => {
    views.set(id, {...(views.get(id) ?? IDLE), ...change})
    stay(track !== null && views.get(track.id)?.state === 'playing')
    listeners.forEach(listener => listener())
  }
  const session = 'mediaSession' in navigator ? navigator.mediaSession : null

  const tellPhone = () => {
    if (!session) return
    const view = track && views.get(track.id)
    session.playbackState = !view ? 'none' : view.state === 'paused' ? 'paused' : 'playing'
    if (!view) session.metadata = null
    else if (view.duration) session.setPositionState?.({duration: view.duration, position: Math.min(view.position, view.duration), playbackRate: speed})
  }

  const applySpeed = () => {
    // Loading a file resets the speed to the default one.
    audio.defaultPlaybackRate = audio.playbackRate = speed
  }

  /** Lets go of the file, so that `audio` holds nothing. */
  const unload = () => {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    URL.revokeObjectURL(url)
    url = ''
  }

  const leave = () => {
    if (!track) return
    const {id} = track
    track = null
    unload()
    show(id, {state: 'idle'})
  }

  const start = async (next: Track) => {
    leave()
    const turn = ++started
    track = next
    show(next.id, {state: 'loading', error: ''})
    // Safari may allow sound only while a tap is fresh, and loading can outlast it. Asking now, with
    // nothing to play yet, allows this element for good.
    audio.play().catch(() => {})
    try {
      const file = await next.load()
      if (turn !== started) return
      url = URL.createObjectURL(file)
      audio.src = url
      applySpeed()
      const {id} = track // it may have been renamed meanwhile
      const {position} = views.get(id)!
      if (position) audio.currentTime = position
      await audio.play()
      if (turn !== started) return
      if (session) session.metadata = new MediaMetadata({title: next.title, artist: 'Voice message'})
      tellPhone()
      void next.next?.()?.load().catch(() => {}) // so there's no gap, and no need for the network in a pocket
    } catch (error) {
      if (turn !== started) return
      const {id} = track
      if ((error as Error).name === 'AbortError') return show(id, {state: 'paused'}) // paused before it began
      console.warn('A recording didn’t play', error)
      leave()
      show(id, {error: error instanceof DOMException ? UNPLAYABLE : (error as Error).message})
      tellPhone()
    }
  }

  const stop = () => {
    started++
    leave()
    tellPhone()
  }
  const pause = () => (url ? audio.pause() : stop())
  const resume = () => void audio.play().catch(() => {})
  const seek = (id: string, seconds: number) => {
    const duration = views.get(id)?.duration
    const position = Math.max(0, duration ? Math.min(seconds, duration) : seconds)
    if (track?.id === id && url) audio.currentTime = position
    show(id, {position})
    tellPhone()
  }
  const skip = (by: number) => track && seek(track.id, audio.currentTime + by)
  const goOn = () => {
    const next = track?.next?.() ?? null
    if (track) views.set(track.id, {...views.get(track.id)!, position: 0})
    if (next) return void start(next)
    leave()
    tellPhone()
  }

  const follow = () => {
    // Without a file these are about the one before, or about allowing the element to play.
    if (!track || !url) return
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : views.get(track.id)?.duration ?? null
    show(track.id, {state: audio.paused ? 'paused' : 'playing', position: audio.currentTime, duration})
  }
  audio.addEventListener('timeupdate', follow)
  for (const event of ['loadedmetadata', 'durationchange', 'play', 'pause', 'seeked', 'ratechange']) {
    audio.addEventListener(event, () => {
      follow()
      if (track && url) tellPhone()
    })
  }
  audio.addEventListener('ended', goOn)
  audio.addEventListener('error', () => {
    // While it's starting, `play` rejects and says so.
    if (!track || !url || views.get(track.id)?.state === 'loading') return
    const {id} = track
    stop()
    show(id, {error: UNPLAYABLE})
  })

  const on = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
    try {
      session?.setActionHandler(action, handler)
    } catch {
      // Not every browser knows every action.
    }
  }
  on('play', resume)
  on('pause', () => audio.pause())
  on('seekbackward', ({seekOffset}) => skip(-(seekOffset ?? SKIP_SECONDS)))
  on('seekforward', ({seekOffset}) => skip(seekOffset ?? SKIP_SECONDS))
  on('seekto', ({seekTime}) => track && seekTime !== undefined && seekTime !== null && seek(track.id, seekTime))

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    current: () => track,
    of: id => views.get(id) ?? IDLE,
    toggle: wanted => {
      if (track?.id !== wanted.id) {
        const {position, duration} = views.get(wanted.id) ?? IDLE
        if (duration && position > duration - END_SECONDS) views.set(wanted.id, {...views.get(wanted.id)!, position: 0})
        return void start(wanted)
      }
      if (url && audio.paused) resume()
      else pause()
    },
    rename: (from, to) => {
      const [view, rows] = [views.get(from), visible.get(from)]
      if (view) views.set(to, view)
      if (rows) visible.set(to, rows)
      views.delete(from)
      visible.delete(from)
      if (track?.id === from) track = {...track, id: to}
      if (view || rows) listeners.forEach(listener => listener())
    },
    seek,
    speed: () => speed,
    setSpeed: wanted => {
      speed = toSpeed(wanted)
      saveSpeed(speed)
      applySpeed()
      listeners.forEach(listener => listener())
    },
    pause,
    stop,
    setVisible: (id, isVisible, row = id) => {
      const rows = visible.get(id) ?? new Set()
      if (isVisible === rows.has(row)) return
      if (isVisible) visible.set(id, rows.add(row))
      else if (rows.delete(row) && !rows.size) visible.delete(id)
      if (track?.id === id) listeners.forEach(listener => listener())
    },
    isVisible: id => visible.has(id),
  }
}
