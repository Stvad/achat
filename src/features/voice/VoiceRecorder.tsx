import {useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent} from 'react'
import {useAnswering, useChat, useStayOpen} from '@/app/context'
import type {TextBox} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {formatDuration} from '../format'
import {PlayButton} from './PlayButton'
import {microphone} from './microphone'
import {createRecorder, LEVEL_MS, type Recorded, type Recorder} from './recorder'
import {SpeedControl} from './SpeedControl'
import {usePlayback, usePlayer} from './usePlayer'
import {Waveform} from './Waveform'

/** Held for less than this, it's a tap: recording goes on without the finger. */
const TAP_MS = 400
const CANCEL_PX = 90
const LIVE_BARS = 40
/** Letting go before then must not leave the microphone on, nor look as if something was sent. */
const TOO_SOON = 'Nothing was recorded yet. Keep holding until the red dot shows, or just tap.'

const recorders = new WeakMap<ChatApi, Recorder>()
const recorderOf = (chat: ChatApi) => {
  if (!recorders.has(chat)) recorders.set(chat, createRecorder(chat, undefined, microphone))
  return recorders.get(chat)!
}

/** Takes a recording that waits at one text box to another. */
export const carryRecording = (from: TextBox, to: TextBox) => recorderOf(from.chat).carry(from.roomId, recorderOf(to.chat), to.roomId)

const ICONS = {
  microphone: 'M12 3a3 3 0 0 0-3 3v5.5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
  send: 'M4.5 12h14M12.5 5.5 19 12l-6.5 6.5',
  delete: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7',
  stop: 'M7.5 7.5h9v9h-9z',
}
/** For the stylesheet, which hides the text box and what's beside it. */
const sayRecording = (recorder: HTMLElement | null) => {
  const composer = recorder?.parentElement
  composer?.toggleAttribute('data-recording', true)
  return () => void composer?.removeAttribute('data-recording')
}

const Icon = ({name}: {name: keyof typeof ICONS}) => <svg className="voice-icon" viewBox="0 0 24 24" aria-hidden><path d={ICONS[name]} /></svg>

const Review = ({recorded: {id, file, durationMs, waveform}, roomId}: {recorded: Recorded; roomId: string}) => {
  const player = usePlayer()
  const {state, position} = usePlayback(id)
  const duration = durationMs / 1000
  // Its controls are here, so when this goes, so does the sound.
  useEffect(() => () => {
    if (player.current()?.id === id) player.stop()
  }, [player, id])
  return (
    <>
      <PlayButton state={state} onClick={() => {
        player.setVisible(id, true)
        player.toggle({id, title: 'Your recording', roomId, load: async () => file})
      }} />
      <Waveform levels={waveform} position={position} duration={duration} onSeek={seconds => player.seek(id, seconds)} />
      <span className="recorder-time">{formatDuration(position || duration)}</span>
      <SpeedControl />
    </>
  )
}

/** Hold to talk and let go to send, or tap to record hands-free and listen before sending. */
export const VoiceRecorder = ({roomId}: {roomId: string}) => {
  const recorder = recorderOf(useChat())
  const player = usePlayer()
  const recording = useSyncExternalStore(recorder.subscribe, () => recorder.of(roomId))
  const {phase} = recording
  const {replyTo, answered} = useAnswering(roomId)
  const press = useRef<{finger: number; at: number; x: number} | null>(null)
  const [held, setHeld] = useState<{by: number} | null>(null)
  /** When a finger last did something here, to tell the click it causes from a keyboard's. */
  const touchedAt = useRef(-Infinity)
  /** Then the focus goes along, because the button that had it disappears. */
  const byKeyboard = useRef(false)

  useStayOpen(phase === 'asking' || phase === 'recording' || phase === 'finishing')
  // Leaving the room stops the microphone and keeps the recording.
  useEffect(() => () => void recorder.finish(roomId), [recorder, roomId])

  const start = () => {
    player.pause()
    void recorder.start(roomId)
  }
  const release = () => {
    press.current = null
    setHeld(null)
  }
  const microphone = {
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0 || phase !== 'none' || press.current) return
      touchedAt.current = event.timeStamp
      byKeyboard.current = false
      press.current = {finger: event.pointerId, at: event.timeStamp, x: event.clientX}
      event.currentTarget.setPointerCapture(event.pointerId)
      setHeld({by: 0})
      start()
    },
    onPointerMove: (event: PointerEvent) => {
      if (press.current?.finger !== event.pointerId) return
      const by = Math.min(0, event.clientX - press.current.x)
      if (by > -CANCEL_PX) return setHeld({by})
      release()
      recorder.discard(roomId)
    },
    onPointerUp: (event: PointerEvent) => {
      touchedAt.current = event.timeStamp
      if (press.current?.finger !== event.pointerId) return
      const wasHeld = event.timeStamp - press.current.at >= TAP_MS
      release()
      if (!wasHeld) return
      if (recorder.of(roomId).phase === 'asking') recorder.discard(roomId, TOO_SOON)
      else void recorder.send(roomId, replyTo, answered)
    },
    // The phone took the finger away, for example for a call or its own question about the microphone.
    onPointerCancel: (event: PointerEvent) => {
      if (press.current?.finger !== event.pointerId) return
      release()
      if (recorder.of(roomId).phase === 'asking') recorder.discard(roomId, TOO_SOON)
      else void recorder.finish(roomId)
    },
    onClick: (event: MouseEvent) => {
      if (event.detail !== 0 && event.timeStamp - touchedAt.current <= TAP_MS) return
      byKeyboard.current = event.detail === 0
      start()
    },
    onContextMenu: (event: {preventDefault(): void}) => event.preventDefault(),
  }

  const error = 'error' in recording ? recording.error : undefined
  const unkept = 'unkept' in recording && recording.unkept
  const busy = phase === 'finishing' || phase === 'sending' || phase === 'asking'
  return (
    <>
      <span className="recorder-status" role="status">{phase === 'recording' ? 'Recording' : phase === 'review' ? 'Recording stopped' : ''}</span>
      {error && <p className="error recorder-error" role="alert">{error}</p>}
      {unkept && <p className="error recorder-error" role="alert">This recording isn’t kept on this device, which may be full. Send it before you close achat.</p>}
      {phase !== 'none' && (
        <div className="recorder" role="group" aria-label="Voice message" ref={sayRecording}>
          {!held && <button className="recorder-button destructive" aria-label="Delete recording" disabled={phase === 'finishing' || phase === 'sending'} onClick={() => recorder.discard(roomId)}><Icon name="delete" /></button>}
          {phase === 'recording' && (
            <>
              <span className="recorder-dot" />
              <span className="recorder-time" role="timer">{formatDuration((recording.levels.length * LEVEL_MS) / 1000)}</span>
              {held ? <span className="recorder-hint">‹ Slide to cancel</span> : <LiveLevels levels={recording.levels} />}
            </>
          )}
          {phase === 'review' && <Review recorded={recording.recorded} roomId={roomId} />}
          {busy && <span className="recorder-hint">{phase === 'asking' ? 'Waiting for the microphone…' : phase === 'sending' ? 'Sending…' : ''}</span>}
          {!held && phase === 'recording' && <button className="recorder-button" aria-label="Stop and listen" autoFocus={byKeyboard.current} onClick={() => void recorder.finish(roomId)}><Icon name="stop" /></button>}
          {!held && <button className="recorder-button send" aria-label="Send voice message" autoFocus={byKeyboard.current && phase === 'review'} disabled={busy} onClick={() => void recorder.send(roomId, replyTo, answered)}><Icon name="send" /></button>}
        </div>
      )}
      {(phase === 'none' || held) && (
        <button className="recorder-button microphone" data-held={!!held} aria-label="Record a voice message" autoFocus={byKeyboard.current} title="Hold to talk, or tap" style={held ? {translate: `${held.by}px`} : undefined} {...microphone}>
          <Icon name="microphone" />
        </button>
      )}
    </>
  )
}

const LiveLevels = ({levels}: {levels: readonly number[]}) => (
  <span className="live-levels" aria-hidden>
    {levels.slice(-LIVE_BARS).map((level, i) => <i key={levels.length - Math.min(levels.length, LIVE_BARS) + i} style={{height: `${Math.max(8, level * 100)}%`}} />)}
  </span>
)
