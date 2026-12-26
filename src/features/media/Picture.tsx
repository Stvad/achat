import {useEffect, useRef, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import {panelHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {Linked} from '../text'
import {usePlayer} from '../voice/usePlayer'
import {formatDuration} from '../voice/bars'
import {frameOf, formatSize} from './frame'
import {SaveFile} from './SaveFile'
import {useBlobUrl, useNearView} from './useBlobUrl'

export const Caption = ({message: {attachment}}: {message: Message}) =>
  attachment?.caption ? <p className="text"><Linked text={attachment.caption} /></p> : null

const Blur = ({message}: {message: Message}) => {
  const chat = useChat()
  const canvas = useRef<HTMLCanvasElement>(null)
  const blurhash = message.attachment?.blurhash
  useEffect(() => {
    const blur = chat.attachments.blur(message)
    if (!blur || !canvas.current) return
    Object.assign(canvas.current, {width: blur.width, height: blur.height})
    canvas.current.getContext('2d')?.putImageData(blur, 0, 0)
    // The rest of the message has no part in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, blurhash])
  return blurhash ? <canvas ref={canvas} aria-hidden /> : null
}

const usePreview = (message: Message) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const {url, error} = useBlobUrl(near ? message.id : null, () => chat.attachments.preview(message), `${message.status} ${message.content.source}`)
  // Until it's sent, a failure may pass.
  return {ref, url, failed: error !== undefined && message.status === 'sent'}
}

/** A picture in the space its size asks for, with its blur until it's there. */
const Frame = ({message, preview: {ref, url}, sticker = false, children, onError}: {
  message: Message
  preview: ReturnType<typeof usePreview>
  sticker?: boolean
  children?: ReactNode
  onError?(): void
}) => {
  const size = frameOf(message.attachment!, sticker)
  return (
    <span ref={ref} className={size ? 'frame sized' : 'frame'} style={size ? {width: size.width, aspectRatio: `${size.width} / ${size.height}`} : undefined}>
      <Blur message={message} />
      {url && <img src={url} alt={message.attachment!.caption ?? message.body} draggable={false} onError={onError} />}
      {children}
    </span>
  )
}

export const Picture = ({message}: {message: Message}) => {
  const preview = usePreview(message)
  const [broken, setBroken] = useState(false)
  if (broken || preview.failed) return <><p className="quiet">This picture can’t be shown here.</p><SaveFile message={message} label={`Save ${message.body}`} /><Caption message={message} /></>
  if (message.kind === 'm.sticker') return <Frame message={message} preview={preview} sticker onError={() => setBroken(true)} />
  return (
    <>
      <button className="picture" aria-label={`Open ${message.body}`} onClick={() => { location.hash = panelHref(message.roomId, 'photo', message.id) }}>
        <Frame message={message} preview={preview} onError={() => setBroken(true)} />
      </button>
      <Caption message={message} />
    </>
  )
}

export const Video = ({message}: {message: Message}) => {
  const chat = useChat()
  const player = usePlayer()
  const preview = usePreview(message)
  const [wanted, setWanted] = useState(false)
  const [broken, setBroken] = useState(false)
  const {url, error} = useBlobUrl(wanted ? message.id : null, () => chat.media(message))
  const size = frameOf(message.attachment!) ?? {width: 280, height: 180}
  const {durationMs} = message.attachment!
  if (error || broken) {
    return <><p className="quiet">{error ?? 'This video can’t be played here.'}</p><SaveFile message={message} label={`Save ${message.body}`} /><Caption message={message} /></>
  }
  return (
    <>
      {url
        ? <video className="frame sized" src={url} style={{width: size.width, aspectRatio: `${size.width} / ${size.height}`}} controls autoPlay playsInline onPlay={player.pause} onError={() => setBroken(true)} />
        : (
          <button className="picture" aria-label={`Play ${message.body}`} disabled={wanted} onClick={() => setWanted(true)}>
            <Frame message={{...message, attachment: {...message.attachment!, ...size}}} preview={preview}>
              <span className="video-play" data-busy={wanted}><svg viewBox="0 0 24 24" aria-hidden><path d="M8 4.8v14.4L19.5 12z" /></svg></span>
              {durationMs && <span className="video-length">{formatDuration(durationMs / 1000)}</span>}
            </Frame>
          </button>
        )}
      <Caption message={message} />
    </>
  )
}

export const FileMessage = ({message}: {message: Message}) => {
  const size = (message.content as {size?: unknown}).size
  return (
    <>
      <SaveFile message={message} label={`Save ${message.body}`} />
      {typeof size === 'number' && size > 0 && <small className="quiet"> {formatSize(size)}</small>}
      <Caption message={message} />
    </>
  )
}

/** Under your own file while it's on its way. */
export const Upload = ({message}: {message: Message}) => {
  const chat = useChat()
  const [error, setError] = useState('')
  const {attachment, status} = message
  if (!attachment || !message.mine || (status !== 'sending' && status !== 'waiting')) return null
  const share = attachment.upload ? attachment.upload.sent / attachment.upload.total : 0
  return (
    <span className="upload">
      <progress max={1} value={share} aria-label="Uploading" />
      <button className="chip" onClick={() => void chat.attachments.cancel(message).catch((e: Error) => setError(e.message))}>Cancel</button>
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  )
}
