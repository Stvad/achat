import {useEffect, useRef, useState} from 'react'
import type {Following} from '@/chat/api'
import {inMB, Larger} from '../../../shared/codeFile'

/** Below this, code is there in a moment, and nobody has to hear of it. */
const WORTH_SAYING = 1_000_000
/** Nobody gets more than this without being asked: it can be somebody's data for the day. */
export const LARGE = 5_000_000

/** Of code that somebody was told about instead of getting it. */
export const sizeIn = (why: unknown): number | null => (why instanceof Larger ? why.size : null)

interface UnderWay {
  bytes: number
  /** Null if nobody knows. */
  size: number | null
}
/** For code that goes out or comes. One at a time, and it ends with the component. */
export const useTransfer = () => {
  const [underWay, setUnderWay] = useState<UnderWay | null>(null)
  const over = useRef<AbortController | null>(null)
  const callOff = () => over.current?.abort(new Error('You called that off.'))
  useEffect(() => callOff, [])
  return {
    underWay, callOff,
    follow: async <T,>(size: number | null, act: (following: Required<Following>) => Promise<T>): Promise<T> => {
      callOff()
      const now = over.current = new AbortController()
      const isCurrent = () => over.current === now
      setUnderWay({bytes: 0, size})
      try {
        const done = await act({signal: now.signal, onProgress: bytes => { if (isCurrent()) setUnderWay({bytes, size}) }})
        now.signal.throwIfAborted() // it can have come too late to stop it
        return done
      } finally {
        if (isCurrent()) {
          over.current = null
          setUnderWay(null)
        }
      }
    },
  }
}

/** How far it is, once there's enough of it to wait for. */
export const Progress = ({transfer: {underWay, callOff}}: {transfer: Pick<ReturnType<typeof useTransfer>, 'underWay' | 'callOff'>}) => {
  if (!underWay || (underWay.size ?? underWay.bytes) < WORTH_SAYING) return null
  const {bytes, size} = underWay
  return (
    <span className="under-way">
      <progress max={size ?? undefined} value={size === null ? undefined : Math.min(bytes, size)} aria-label="The code" />
      <span>{inMB(bytes)}{size !== null && ` of ${inMB(size)}`}</span>
      <button className="chip" onClick={callOff}>Cancel</button>
    </span>
  )
}
