import {useMemo, useRef, useState} from 'react'
import {formatDuration} from '../format'
import {BARS, toBars} from './bars'
import {useSidewaysDrag} from './useSidewaysDrag'

const HEIGHT = 28
const path = (levels: readonly number[]) => toBars(levels).map((bar, i) => {
  const height = Math.max(2, bar * (HEIGHT - 2))
  return `M${i * 4 + 2} ${(HEIGHT - height) / 2}v${height}`
}).join('')

/** Shows how loud it is over time and how far it has played. Tap or drag to go somewhere. */
export const Waveform = ({levels, position, duration, onSeek}: {
  levels: readonly number[]
  position: number
  duration: number
  onSeek(seconds: number): void
}) => {
  const box = useRef<HTMLDivElement>(null)
  /** Where the finger is, while dragging. It's played from there once let go. */
  const [aim, setAim] = useState<number | null>(null)
  const bars = useMemo(() => path(levels), [levels])
  const at = (x: number) => {
    const {left, width} = box.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (x - left) / width)) * duration
  }
  const drag = useSidewaysDrag({
    onTap: x => onSeek(at(x)),
    onDrag: ({x}) => setAim(at(x)),
    onDrop: x => {
      onSeek(at(x))
      setAim(null)
    },
    onCancel: () => setAim(null),
  })
  const shown = aim ?? position
  const played = duration ? Math.min(1, shown / duration) : 0
  return (
    <div className="waveform" ref={box} {...drag}>
      <input type="range" min={0} max={Math.max(1, Math.ceil(duration))} step={duration > 100 ? 5 : 1} value={Math.round(shown)} aria-label="Position"
        aria-valuetext={`${formatDuration(shown)} of ${formatDuration(duration)}`} onChange={event => onSeek(Number(event.target.value))} />
      <svg viewBox={`0 0 ${BARS * 4} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden><path d={bars} /></svg>
      <svg className="played" viewBox={`0 0 ${BARS * 4} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden style={{clipPath: `inset(0 ${100 - played * 100}% 0 0)`}}><path d={bars} /></svg>
      {aim !== null && <span className="waveform-aim" aria-hidden style={{left: `${played * 100}%`}}>{formatDuration(aim)}</span>}
    </div>
  )
}
