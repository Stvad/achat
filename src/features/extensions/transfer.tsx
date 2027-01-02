import {useEffect, useRef, useState} from 'react'
import type {Following} from '@/chat/api'
import {inMB, megabytes} from '../../../shared/codeFile'
import * as texts from './texts'

/** Below this, code is there in a moment, and nobody has to hear of it. */
const WORTH_SAYING = 1_000_000

interface UnderWay {
  bytes: number
  size: number
}
/** Somebody called it off, or left the page with it. */
export class CalledOff extends Error {
  constructor() { super(texts.cancelled) }
}

/** For code that goes out or comes. One at a time, and it ends with the component, unless others can see it by then. */
export const useTransfer = () => {
  const [underWay, setUnderWay] = useState<UnderWay | null>(null)
  const over = useRef<AbortController | null>(null)
  const isGone = useRef(false)
  const goesOn = useRef(false)
  const callOff = () => over.current?.abort(new CalledOff())
  useEffect(() => {
    isGone.current = false
    return () => {
      isGone.current = true
      if (!goesOn.current) callOff()
    }
  }, [])
  return {
    underWay, callOff,
    /** With `isBegun` it's the rest of something that others can see already, so leaving the page doesn't end it. */
    follow: async <T,>(act: (following: Following & Required<Omit<Following, 'onLeftOut'>>) => Promise<T>, isBegun = false): Promise<T> => {
      callOff()
      if (isGone.current && !isBegun) throw new CalledOff()
      goesOn.current = isBegun
      const now = over.current = new AbortController()
      const isCurrent = () => over.current === now
      const end = () => {
        if (!isCurrent()) return
        over.current = null
        setUnderWay(null)
      }
      try {
        // Not every step of it can be ended, but nobody waits for that.
        return await Promise.race([
          act({signal: now.signal, onOut: end, onProgress: (bytes, size) => { if (isCurrent()) setUnderWay({bytes, size}) }}),
          new Promise<never>((_, reject) => now.signal.addEventListener('abort', () => reject(now.signal.reason as Error))),
        ])
      } finally {
        end()
      }
    },
  }
}

/** How far it is, once there's enough of it to wait for. */
export const Progress = ({transfer: {underWay, callOff}}: {transfer: Pick<ReturnType<typeof useTransfer>, 'underWay' | 'callOff'>}) =>
  (underWay && underWay.size >= WORTH_SAYING ? <Bar {...underWay} onCancel={callOff} /> : null)

const Bar = ({bytes, size, onCancel}: UnderWay & {onCancel: () => void}) => {
  const cancel = useRef<HTMLButtonElement>(null)
  // The button that began it is often gone, or can't be pressed meanwhile. Keys and screen readers go on from here.
  useEffect(() => { if (document.activeElement === document.body) cancel.current!.focus({preventScroll: true}) }, [])
  return (
    <span className="under-way">
      <progress max={size} value={Math.min(bytes, size)} aria-label={texts.theCode} />
      <span>{texts.progress(megabytes(bytes), inMB(size))}</span>
      <button ref={cancel} className="chip" onClick={onCancel}>{texts.cancel}</button>
    </span>
  )
}
