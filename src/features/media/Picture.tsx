import {useAction, usePlaceOf} from '@/app/actions'
import {useEffect, useId, useState, type ComponentProps, type ReactNode} from 'react'
import {useStay} from '@/app/attendance'
import {useChat, useChatData} from '@/app/context'
import {panelHref} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import type {Message, UploadOnItsWay} from '@/chat/api'
import {usePlayer} from '../voice/usePlayer'
import {formatDuration, formatSize} from '../format'
import {Blur} from './Blur'
import {Cover} from './Cover'
import {uncovering, useCovered} from './covered'
import {frameOf, isRoomy, videoFrameOf} from './frame'
import {OpenFile} from './OpenFile'
import {SaveFile} from './SaveFile'
import {altOf, pictureId} from './Viewer'
import {useNearView} from '../useNearView'
import {barOf} from './uploadBar'
import {useBlobUrl} from './useBlobUrl'

/** A file of yours is at another address once it's sent, and in between a failure may pass. */
const addressOf = ({status, content: {source}}: Message) => `${status} ${source}`
const hasFailed = (error: string | undefined, {status}: Message) => error !== undefined && status === 'sent'

const usePreview = (message: Message) => {
  const chat = useChat()
  const isCovered = useCovered(message, pictureId(message))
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

export const Picture = ({message}: {message: Message}) => {
  const {threads} = useChat()
  const preview = usePreview(message)
  const [broken, setBroken] = useState(false)
  if (broken && !preview.isCovered) return <><p className="quiet">This picture can’t be shown here.</p><SaveFile message={message} /></>
  if (preview.failed) return <><p className="quiet">This picture couldn’t be loaded.</p><button className="chip" onClick={preview.retry}>Try again</button> <SaveFile message={message} /></>
  const sticker = message.kind === 'm.sticker'
  const size = frameOf(message.attachment!, sticker)
  const frame = <Frame message={message} preview={preview} size={size} onError={() => setBroken(true)} />
  if (sticker) return frame
  const open = {'aria-label': `Open ${message.body}`, onClick: () => { location.hash = panelHref(message.roomId, 'photo', pictureId(message), threads.here) }}
  return <button className={isRoomy(size) ? 'photo roomy' : 'photo'} data-hold {...(preview.isCovered ? uncovering(message, pictureId(message)) : open)}>{frame}</button>
}

/** `isNotYet`: whoever sent it is still sending the file. */
const Coming = ({isNotYet}: {isNotYet: boolean}) => (
  <span className="coming">
    <span className="coming-ring" aria-hidden />
    <span role="status">{isNotYet ? <>Still on its way<small>It opens by itself once it’s here</small></> : 'Loading…'}</span>
  </span>
)

const PlayingVideo = ({onPlay, ...props}: Omit<ComponentProps<'video'>, 'onPlay'> & {onPlay: () => void}) => {
  const [isOn, setIsOn] = useState(false)
  useStay(isOn)
  return <video className="frame sized" {...props} controls autoPlay playsInline onPause={() => setIsOn(false)} onPlay={() => {
    setIsOn(true)
    onPlay()
  }} />
}

export const Video = ({message}: {message: Message}) => {
  const chat = useChat()
  const player = usePlayer()
  const preview = usePreview(message)
  const [wanted, setWanted] = useState(false)
  const [broken, setBroken] = useState(false)
  const [isNotYet, setIsNotYet] = useState(false)
  const {url, error} = useBlobUrl(wanted ? message.id : null, () => chat.media(message, () => setIsNotYet(true)), {version: addressOf(message)})
  if (wanted && preview.isCovered) setWanted(false) // an edit can hide it while it plays
  const size = videoFrameOf(message.attachment!)
  const {durationMs} = message.attachment!
  if (!preview.isCovered && (broken || hasFailed(error, message))) {
    return <><p className="quiet">{error ?? 'This video can’t be played here.'}</p><SaveFile message={message} /></>
  }
  const style = {width: size.width, aspectRatio: `${size.width} / ${size.height}`}
  if (url) return <PlayingVideo src={url} style={style} onPlay={player.pause} onError={() => setBroken(true)} />
  const play = {'aria-label': `Play ${message.body}`, disabled: wanted, onClick: () => {
    setIsNotYet(false)
    setWanted(true)
  }}
  return (
    <button className="photo" data-hold {...(preview.isCovered ? uncovering(message, pictureId(message)) : play)}>
      <Frame message={message} preview={preview} size={size}>
        {wanted ? <Coming isNotYet={isNotYet} /> : <>
          <span className="video-play"><svg viewBox="0 0 24 24" aria-hidden><path d="M8 4.8v14.4L19.5 12z" /></svg></span>
          {durationMs && <span className="video-length">{formatDuration(durationMs / 1000)}</span>}
        </>}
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

const LOOK_AGAIN_MS = 250

const UploadBar = ({way, isOut}: {way: UploadOnItsWay; isOut: boolean}) => {
  const [now, setNow] = useState(() => performance.now())
  const isDone = way.isIn
  const wordsId = useId()
  useEffect(() => {
    if (isDone) return
    const timer = setInterval(() => setNow(performance.now()), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [isDone])
  const {share, words} = barOf(way, now, isOut)
  return <>
    <progress max={1} value={share ?? undefined} aria-label="Uploading" aria-describedby={words ? wordsId : undefined} />
    {words && <small id={wordsId} className="upload-words quiet">{words}</small>}
  </>
}

/** Under your own file while it's on its way, also once its message is out. */
export const Upload = ({message}: {message: Message}) => {
  const drop = useAction('message', 'drop', usePlaceOf(message))
  const [error, setError] = useState('')
  const way = useChatData(chat => chat.uploads.of(message), [message])
  const {attachment, status} = message
  const isOut = status === 'sent'
  if (!attachment || !message.mine || (isOut ? !way || way.isIn : status !== 'sending' && status !== 'waiting')) return null
  return (
    <span className="upload">
      {way ? <UploadBar way={way} isOut={isOut} /> : <progress max={1} value={0} aria-label="Uploading" />}
      {drop && <button className="chip" onClick={({timeStamp}) => {
        if (timeStamp - cancelledAt < SECOND_TAP_MS) return
        cancelledAt = timeStamp
        drop().catch((e: Error) => setError(e.message))
      }}>Cancel</button>}
      {error && <span className="error" role="alert">{error}</span>}
    </span>
  )
}
