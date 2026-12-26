import {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import type {Message} from '@/chat/api'
import {useNearView} from '../useNearView'
import * as device from './device'
import {DownloadNote} from './DownloadNote'
import type {Work} from './transcriber'
import {useTranscription, useWhyNot} from './useTranscription'

/** Longer ones wait for a tap. A small file can hold hours of silence. */
const AUTOMATIC_SECONDS = 15 * 60

const Progress = ({work}: {work: Work}) => {
  if (work.phase === 'downloading') return <p className="transcript quiet" role="status">Downloading what this needs… {Math.floor(work.fraction * 100)}%</p>
  return <p className="transcript quiet" role="status">{work.phase === 'waiting' ? 'Waiting to transcribe…' : 'Transcribing…'}</p>
}

const Sent = ({message, sentHere}: {message: Message & {eventId: string}; sentHere: boolean}) => {
  const {mine} = message
  const {text, work, run, attach, attachError} = useTranscription(message)
  const {automatic} = useSyncExternalStore(device.subscribe, device.current)
  const [ref, near] = useNearView<HTMLDivElement>()
  // Your older messages wait for a tap, because attaching the text changes them for everyone.
  const wanted = automatic && near && text === null && (!mine || sentHere)
  const start = useRef(run)
  useEffect(() => void (start.current = run))
  useEffect(() => {
    if (wanted) void start.current({maxSeconds: AUTOMATIC_SECONDS})
  }, [wanted])

  const label = mine ? 'Add transcript' : 'Transcribe'
  const content = () => {
    if (work?.phase === 'needs-download') {
      return (
        <p className="transcript">
          <DownloadNote /> The sound stays on this device{mine ? '. The text is then added to your message.' : ', and so does the text.'}{' '}
          <button className="chip" onClick={() => void run({mayDownload: true})}>Download</button>
        </p>
      )
    }
    if (work?.phase === 'failed') {
      return <p className="transcript error" role="alert">{work.error} <button className="chip" onClick={() => void run()}>Try again</button></p>
    }
    if (work) return <Progress work={work} />
    if (text === undefined) return null
    if (text === null) return <button className="transcript chip" onClick={() => void run()}>{label}</button>
    if (text === '') return <p className="transcript quiet">No words heard.</p>
    if (!mine) return <p className="transcript text">{text}</p>
    return (
      <>
        <p className="transcript text quiet">{text}</p>
        {attachError && <p className="transcript error" role="alert">Only you see this text. Adding it failed: {attachError}</p>}
        <button className="transcript chip" onClick={() => void attach(text)}>Add to the message</button>
      </>
    )
  }
  return <div ref={ref}>{content()}</div>
}

/** Under a voice message without text: a way to get some. The text of your own goes on the
 *  message, for everyone. That of others stays on this device. */
export const Transcript = ({message}: {message: Message}) => {
  const {attachment, caption, eventId, status} = message
  const [sentHere] = useState(status !== 'sent')
  const possible = useWhyNot() === null
  if (!possible || !attachment?.voice || caption !== null || status !== 'sent' || !eventId) return null
  return <Sent message={{...message, eventId}} sentHere={sentHere} />
}
