import {useEffect, useRef} from 'react'
import {useChat} from '@/app/context'
import type {Message} from '@/chat/api'
import {formatDuration} from './bars'
import {PlayButton} from './PlayButton'
import {SpeedControl} from './SpeedControl'
import {trackId, trackOf} from './track'
import {usePlayback, usePlayer} from './usePlayer'
import {Waveform} from './Waveform'

/** Tells the player whether the message can be seen, and fetches the recording when it's near, so
 *  that playing starts at once. The engine keeps the file. */
const useAround = (message: Message) => {
  const chat = useChat()
  const player = usePlayer()
  const ref = useRef<HTMLDivElement>(null)
  const id = trackId(message)
  const wanted = message.status === 'sent' && message.attachment!.voice // a sound file can be of any size
  useEffect(() => {
    const root = ref.current!.closest('.timeline')
    const seen = new IntersectionObserver(([entry]) => player.setVisible(id, entry.isIntersecting), {root})
    seen.observe(ref.current!)
    return () => {
      seen.disconnect()
      player.setVisible(id, false)
    }
  }, [player, id])
  useEffect(() => {
    if (!wanted) return
    const near = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      near.disconnect()
      chat.media(message).catch(() => {}) // playing it tries again, and says what's wrong
    }, {root: ref.current!.closest('.timeline'), rootMargin: '400px 0px'})
    near.observe(ref.current!)
    return () => near.disconnect()
    // The file of a sent message never changes, but its Message object does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, id, wanted])
  return ref
}

export const VoiceMessage = ({message}: {message: Message}) => {
  const chat = useChat()
  const player = usePlayer()
  const {state, position, duration: measured, error} = usePlayback(trackId(message))
  const ref = useAround(message)
  const {voice, waveform, durationMs} = message.attachment!
  const duration = measured ?? (durationMs ?? 0) / 1000
  const begun = position > 0 || state !== 'idle'
  return (
    <div className="voice" ref={ref}>
      {!voice && <span className="voice-title">{message.body}</span>}
      <PlayButton state={state} onClick={() => player.toggle(trackOf(chat, message))} />
      <Waveform levels={waveform} position={position} duration={duration} onSeek={seconds => player.seek(trackId(message), seconds)} />
      <SpeedControl />
      <span className="voice-time">
        {begun ? <><span>{formatDuration(position)}</span>{duration > 0 && <span>−{formatDuration(duration - position)}</span>}</> : duration > 0 && <span>{formatDuration(duration)}</span>}
      </span>
      {error && <p className="error voice-wide" role="alert">{error}</p>}
    </div>
  )
}
