import {useAction, usePlaceOf} from '@/app/actions'
import {useState, type MouseEvent, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import {panelHref} from '@/app/route'
import {dropSecondTap, SECOND_TAP_MS} from '@/app/settled'
import type {Message} from '@/chat/api'
import {usePlayer} from '../voice/usePlayer'
import {formatDuration, formatSize} from '../format'
import {Blur} from './Blur'
import {Cover} from './Cover'
import {showLabel, uncover, useCovered} from './covered'
import {frameOf} from './frame'
import {OpenFile} from './OpenFile'
import {SaveFile} from './SaveFile'
import {altOf, pictureId} from './Viewer'
import {useNearView} from '../useNearView'
import {useBlobUrl} from './useBlobUrl'

/** A file of yours is at another address once it's sent, and in between a failure may pass. */
const addressOf = ({status, content: {source}}: Message) => `${status} ${source}`
const hasFailed = (error: string | undefined, {status}: Message) => error !== undefined && status === 'sent'

const usePreview = (message: Message, isCovered: boolean) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const {url, error, retry} = useBlobUrl(near && !isCovered ? message.id : null, () => chat.attachments.preview(message), {version: addressOf(message), online: true})
  return {ref, url, retry, isCovered, failed: hasFailed(error, message)}
}

/** A picture in the space its size asks for, with its blur until it's there. */
const Frame = ({message, preview: {ref, url, isCovered}, size, children, onError}: {
  message: Message
  preview: ReturnType<typeof usePreview>
  size: ReturnType<typeof frameOf>
  children?: ReactNode
  onError?(): void
}) => (
  <span ref={ref} className={size ? 'frame sized' : 'frame'} style={size ? {width: size.width, aspectRatio: `${size.width} / ${size.height}`} : undefined}>
    {isCovered ? <Cover file={message} /> : (
      <>
        <Blur file={message} />
        {url && <img src={url} alt={altOf(message)} draggable={false} onError={onError} />}
        {children}
      </>
    )}
  </span>
)

/** Shows what's covered, and nothing more: opening or playing it is for the next tap. */
const uncovering = (message: Message) => ({
  'aria-label': showLabel(message),
  onClick: (event: MouseEvent) => {
    dropSecondTap(event)
    uncover(pictureId(message))
  },
})

export const Picture = ({message}: {message: Message}) => {
  const {threads} = useChat()
  const isCovered = useCovered(message, pictureId(message))
  const preview = usePreview(message, isCovered)
  const [broken, setBroken] = useState(false)
  if (broken) return <><p className="quiet">This picture can’t be shown here.</p><SaveFile message={message} /></>
  if (preview.failed) return <><p className="quiet">This picture couldn’t be loaded.</p><button className="chip" onClick={preview.retry}>Try again</button> <SaveFile message={message} /></>
  const sticker = message.kind === 'm.sticker'
  const frame = <Frame message={message} preview={preview} size={frameOf(message.attachment!, sticker)} onError={() => setBroken(true)} />
  if (sticker) return frame
  const open = {'aria-label': `Open ${message.body}`, onClick: () => { location.hash = panelHref(message.roomId, 'photo', pictureId(message), threads.here) }}
  return <button className="photo" data-hold {...(isCovered ? uncovering(message) : open)}>{frame}</button>
}

export const Video = ({message}: {message: Message}) => {
  const chat = useChat()
  const player = usePlayer()
  const isCovered = useCovered(message, pictureId(message))
  const preview = usePreview(message, isCovered)
  const [wanted, setWanted] = useState(false)
  const [broken, setBroken] = useState(false)
  const {url, error} = useBlobUrl(wanted ? message.id : null, () => chat.media(message), {version: addressOf(message)})
  const size = frameOf(message.attachment!) ?? {width: 280, height: 180}
  const {durationMs} = message.attachment!
  if (broken || hasFailed(error, message)) {
    return <><p className="quiet">{error ?? 'This video can’t be played here.'}</p><SaveFile message={message} /></>
  }
  const style = {width: size.width, aspectRatio: `${size.width} / ${size.height}`}
  if (url) return <video className="frame sized" src={url} style={style} controls autoPlay playsInline onPlay={player.pause} onError={() => setBroken(true)} />
  const play = {'aria-label': `Play ${message.body}`, disabled: wanted, onClick: () => setWanted(true)}
  return (
    <button className="photo" data-hold {...(isCovered ? uncovering(message) : play)}>
      <Frame message={message} preview={preview} size={size}>
        <span className="video-play" data-busy={wanted}><svg viewBox="0 0 24 24" aria-hidden><path d="M8 4.8v14.4L19.5 12z" /></svg></span>
        {durationMs && <span className="video-length">{formatDuration(durationMs / 1000)}</span>}
      </Frame>
    </button>
  )
}

export const FileMessage = ({message}: {message: Message}) => {
  const size = message.attachment!.size
  return <><SaveFile message={message} />{size && <small className="quiet"> {formatSize(size)}</small>}<OpenFile message={message} /></>
}

/** When the last upload was cancelled. The messages are aligned at the bottom, so the one above comes under the finger. The list
 *  itself can't have `useSettled`, because it changes all the time. */
let cancelledAt = -Infinity

/** Under your own file while it's on its way. */
export const Upload = ({message}: {message: Message}) => {
  const drop = useAction('message', 'drop', usePlaceOf(message))
  const [error, setError] = useState('')
  const {attachment, status} = message
  if (!attachment || !message.mine || (status !== 'sending' && status !== 'waiting')) return null
  const share = attachment.upload ? attachment.upload.sent / attachment.upload.total : 0
  return (
    <span className="upload">
      <progress max={1} value={share} aria-label="Uploading" />
      {drop && <button className="chip" onClick={({timeStamp}) => {
        if (timeStamp - cancelledAt < SECOND_TAP_MS) return
        cancelledAt = timeStamp
        drop().catch((e: Error) => setError(e.message))
      }}>Cancel</button>}
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  )
}
