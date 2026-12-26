import {useRef, useState, useSyncExternalStore} from 'react'
import {dragged, formatSpeed, nextPreset, SPEED} from './speed'
import {usePlayer} from './usePlayer'
import {useSidewaysDrag} from './useSidewaysDrag'

const share = (speed: number) => `${((speed - SPEED.min) / (SPEED.max - SPEED.min)) * 100}%`

/** Tap for the next common speed, drag sideways for any other. */
export const SpeedControl = () => {
  const player = usePlayer()
  const speed = useSyncExternalStore(player.subscribe, player.speed)
  const [from, setFrom] = useState<{speed: number; x: number; y: number} | null>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const drag = useSidewaysDrag({
    onTap: () => player.setSpeed(nextPreset(speed)),
    onDrag: ({by}) => {
      const start = from ?? (() => {
        const {left, width, top} = pill.current!.getBoundingClientRect()
        return {speed, x: left + width / 2, y: top}
      })()
      if (!from) setFrom(start)
      player.setSpeed(dragged(start.speed, by))
    },
    onDrop: () => setFrom(null),
    onCancel: () => {
      if (from) player.setSpeed(from.speed)
      setFrom(null)
    },
  }, {ownsLongPress: true})
  return (
    <span className="speed" ref={pill} {...drag}>
      {/* It takes no taps itself: it's here so keyboards and screen readers get a real slider. */}
      <input type="range" min={SPEED.min} max={SPEED.max} step={SPEED.step} value={speed} aria-label="Playback speed" aria-valuetext={formatSpeed(speed)}
        onChange={event => player.setSpeed(Number(event.target.value))}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          player.setSpeed(nextPreset(speed))
        }} />
      <span aria-hidden>{formatSpeed(speed)}</span>
      {from && (
        <span className="speed-readout" aria-hidden style={{left: from.x, top: from.y}}>
          <b>{formatSpeed(speed)}</b>
          <span className="speed-scale"><i style={{width: share(speed)}} /></span>
        </span>
      )}
    </span>
  )
}
