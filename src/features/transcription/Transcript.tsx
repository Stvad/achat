import {useEffect, useSyncExternalStore, type ReactNode} from 'react'
import type {Message} from '@/chat/api'
import {useNearView} from '../useNearView'
import * as device from './device'
import {describeDownload, DownloadNote} from './DownloadNote'
import {Offer} from './Offer'
import type {Work} from './transcriber'
import type {SentMessage} from './transcriptions'
import {useTranscription, useWhyNot} from './useTranscription'

const describe = (work: Work) => {
  if (work.phase === 'downloading') return describeDownload(work)
  if (work.phase === 'waiting') return 'Waiting to transcribe…'
  return work.phase === 'preparing' ? 'Getting ready to transcribe…' : 'Transcribing…'
}

const Button = ({onClick, children}: {onClick: () => void; children: ReactNode}) =>
  <button className="transcript transcript-button" onClick={onClick}>{children}</button>

const Sent = ({message}: {message: SentMessage}) => {
  const {mine, eventId, sentAt} = message
  const {text, notAdded, work, transcriptions} = useTranscription(eventId)
  const {automatic} = useSyncExternalStore(device.subscribe, device.current)
  const offered = useSyncExternalStore(device.subscribe, device.offeredUnder) === eventId
  const [ref, near] = useNearView<HTMLDivElement>()
  // Your older messages wait for a tap, because adding text changes them for everyone.
  const wanted = automatic && near && text === null && !work && (!mine || sentAt >= device.automaticSince())
  useEffect(() => {
    if (wanted) void transcriptions.run(message, {automatic: true})
    // The message object is rebuilt on every sync, and what matters here stays the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptions, wanted])

  useEffect(() => {
    if (mine) device.sawYours({eventId, sentAt})
  }, [mine, eventId, sentAt])

  const content = () => {
    if (work?.phase === 'needs-download') {
      return (
        <>
          <p className="transcript"><DownloadNote /> The sound stays on this device{mine ? '. The text is then added to your message.' : ', and so does the text.'}</p>
          <Button onClick={() => void transcriptions.run(message, {mayDownload: true})}>Download</Button>
        </>
      )
    }
    if (work?.phase === 'failed') {
      return (
        <>
          <p className="transcript error" role="alert">{work.error}</p>
          <Button onClick={() => void transcriptions.run(message)}>Try again</Button>
        </>
      )
    }
    if (work) return <p className="transcript quiet" role="status">{describe(work)}</p>
    if (text === undefined) return null
    if (text === null && offered) return <Offer onAccepted={() => void transcriptions.run(message)} />
    if (text === null) {
      return (
        <Button onClick={() => void transcriptions.run(message)}>
          <svg viewBox="0 0 24 24" aria-hidden><path d="M4 6h16M4 12h16M4 18h9" /></svg>
          {mine ? 'Add transcript' : 'Transcribe'}
        </Button>
      )
    }
    if (text === '') return <p className="transcript quiet">No words heard.</p>
    if (!mine) return <p className="transcript text">{text}</p>
    return (
      <>
        <p className="transcript text quiet">{text}</p>
        {notAdded && <p className="transcript error" role="alert">Only you see this text. Adding it failed: {notAdded}</p>}
        <Button onClick={() => void transcriptions.add(message)}>Add to the message</Button>
      </>
    )
  }
  return <div ref={ref}>{content()}</div>
}

/** Under a voice message without text: a way to get some. The text of your own goes on the
 *  message, for everyone. That of others stays on this device. */
export const Transcript = ({message}: {message: Message}) => {
  const {attachment, caption, eventId, status} = message
  const possible = useWhyNot() === null
  if (!possible || !attachment?.voice || caption !== null || status !== 'sent' || !eventId) return null
  return <Sent message={{...message, eventId}} />
}
