import {useEffect, useSyncExternalStore} from 'react'
import type {Message} from '@/chat/api'
import {useNearView} from '../useNearView'
import * as device from './device'
import {DownloadNote} from './DownloadNote'
import type {Work} from './transcriber'
import type {SentMessage} from './transcriptions'
import {useTranscription, useWhyNot} from './useTranscription'

const describe = (work: Work) => {
  if (work.phase === 'downloading') return `Downloading what this needs… ${Math.floor(work.fraction * 100)}%`
  return work.phase === 'waiting' ? 'Waiting to transcribe…' : 'Transcribing…'
}

const Sent = ({message}: {message: SentMessage}) => {
  const {mine, eventId, sentAt} = message
  const {text, notAdded, work, transcriptions} = useTranscription(eventId)
  const {automatic} = useSyncExternalStore(device.subscribe, device.current)
  const [ref, near] = useNearView<HTMLDivElement>()
  // Your older messages wait for a tap, because adding text changes them for everyone.
  const wanted = automatic && near && text === null && !work && (!mine || sentAt >= device.automaticSince())
  useEffect(() => {
    if (wanted) void transcriptions.run(message, {automatic: true})
    // The message object is rebuilt on every sync, and what matters here stays the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptions, wanted])

  const content = () => {
    if (work?.phase === 'needs-download') {
      return (
        <p className="transcript">
          <DownloadNote /> The sound stays on this device{mine ? '. The text is then added to your message.' : ', and so does the text.'}{' '}
          <button className="chip" onClick={() => void transcriptions.run(message, {mayDownload: true})}>Download</button>
        </p>
      )
    }
    if (work?.phase === 'failed') {
      return <p className="transcript error" role="alert">{work.error} <button className="chip" onClick={() => void transcriptions.run(message)}>Try again</button></p>
    }
    if (work) return <p className="transcript quiet" role="status">{describe(work)}</p>
    if (text === undefined) return null
    if (text === null) return <button className="transcript chip" onClick={() => void transcriptions.run(message)}>{mine ? 'Add transcript' : 'Transcribe'}</button>
    if (text === '') return <p className="transcript quiet">No words heard.</p>
    if (!mine) return <p className="transcript text">{text}</p>
    return (
      <>
        <p className="transcript text quiet">{text}</p>
        {notAdded && <p className="transcript error" role="alert">Only you see this text. Adding it failed: {notAdded}</p>}
        <button className="transcript chip" onClick={() => void transcriptions.add(message)}>Add to the message</button>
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
