import {useEffect} from 'react'
import {useChat, useIsCovered} from '@/app/context'
import type {Message} from '@/chat/api'
import {formatDuration} from '../format'
import {useNearView} from '../useNearView'
import {PlayButton} from './PlayButton'
import {SpeedControl} from './SpeedControl'
import {renameOnceSent, trackId, trackOf} from './track'
import {usePlayback, usePlayer} from './usePlayer'
import {Waveform} from './Waveform'

/** Tells the player whether the message can be seen, and fetches the recording when it's near, so
 *  that playing starts at once. The engine keeps the file. */
const useAround = (message: Message) => {
  const chat = useChat()
  const player = usePlayer()
  const covered = useIsCovered()
  const [ref, near] = useNearView<HTMLDivElement>()
  const id = trackId(message)
  useEffect(() => {
    // Goes on when this row goes, because the recording does too.
    if (message.eventId === null) renameOnceSent(chat, message, player)
    // Its Message object changes all the time while it's sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, player, id])
  // A sound file can be of any size, so that waits for a tap.
  const wanted = near && message.status === 'sent' && message.attachment!.voice
  useEffect(() => {
    const row = ref.current!
    if (covered) return
    const seen = new IntersectionObserver(entries => player.setVisible(id, entries.at(-1)!.isIntersecting, row), {root: row.closest('.timeline')})
    seen.observe(row)
    return () => {
      seen.disconnect()
      player.setVisible(id, false, row)
    }
  }, [player, id, ref, covered])
  useEffect(() => {
    if (wanted) chat.media(message).catch(() => {}) // playing it tries again, and says what's wrong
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
