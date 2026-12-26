import {useEffect, useState} from 'react'
import type {Place} from '@/chat/api'

export interface Whereabouts {
  place: Place | null
  /** Why there's no place. It may still come, unless permission was denied. */
  problem: string | null
}

const LOOKING: Whereabouts = {place: null, problem: null}

const TIMEOUT_MS = 20_000
/** A silent device has lost its signal, or stands still: browsers tell the two apart only when asked
 *  again. So after this long achat asks, and after as long again without an answer forgets the place. */
const SILENCE_MS = 15_000
const DENIED = 1 // GeolocationPositionError.PERMISSION_DENIED

const reason = ({code}: GeolocationPositionError) => (code === DENIED
  ? 'achat isn’t allowed to see where you are. You can allow it in the settings of your browser or phone.'
  : 'Your device can’t tell where it is yet. Check that location is turned on.')

/** Follows where this device is until the returned function is called. The first answer is often
 *  rough and later ones better, so each one takes the place of the last. */
export const follow = (geolocation: Geolocation | undefined, tell: (whereabouts: Whereabouts) => void): (() => void) => {
  if (!geolocation) {
    tell({place: null, problem: 'This browser can’t tell where you are.'})
    return () => {}
  }
  let known = false
  let latest: number
  let problem: string | null = null
  let watch: number
  let silence: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    watch = geolocation.watchPosition(({coords: {latitude, longitude, accuracy}, timestamp}) => {
      if (timestamp === latest) return // the last one once more, out of a memory
      latest = timestamp
      known = true
      problem = null
      tell({place: {latitude, longitude, accuracy}, problem})
      clearTimeout(silence)
      silence = setTimeout(askAgain, SILENCE_MS)
    }, error => {
      problem = reason(error)
      // One that got lost on the way doesn't make the last one wrong yet.
      if (known && error.code !== DENIED) return
      clearTimeout(silence)
      tell({place: null, problem})
    }, {enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 0})
  }
  const askAgain = () => {
    geolocation.clearWatch(watch)
    look()
    silence = setTimeout(() => {
      known = false
      tell({place: null, problem})
    }, SILENCE_MS)
  }
  look()
  return () => {
    clearTimeout(silence)
    geolocation.clearWatch(watch)
  }
}

export const useWhereabouts = (): Whereabouts => {
  const [whereabouts, setWhereabouts] = useState(LOOKING)
  useEffect(() => {
    let stop = follow(navigator.geolocation, setWhereabouts)
    // Browsers tell a page nothing while it's hidden, for example in a pocket. What it knew then can be
    // far from here by now.
    const startOver = () => {
      stop()
      setWhereabouts(LOOKING)
      if (document.visibilityState === 'visible') stop = follow(navigator.geolocation, setWhereabouts)
    }
    document.addEventListener('visibilitychange', startOver)
    return () => {
      document.removeEventListener('visibilitychange', startOver)
      stop()
    }
  }, [])
  return whereabouts
}
