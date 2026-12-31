import {useState} from 'react'
import {useChat} from '@/app/context'
import type {QuotedPicture} from '@/chat/api'
import {useNearView} from '../useNearView'
import {Blur} from './Blur'
import {useBlobUrl} from './useBlobUrl'

/** The picture a quote is of, beside its words. They say what it is, so nobody hears of it twice. */
export const TinyPicture = ({picture}: {picture: QuotedPicture}) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const [broken, setBroken] = useState<string | null>(null)
  const address = `${picture.content.source} ${picture.content.thumbnail}`
  const {url} = useBlobUrl(near ? address : null, () => chat.attachments.tiny(picture), {online: true})
  return (
    <span ref={ref} className="tiny-picture" data-kind={picture.kind} aria-hidden>
      <Blur file={picture} />
      {url && url !== broken && <img src={url} alt="" draggable={false} onError={() => setBroken(url)} />}
      {picture.kind === 'm.video' && <svg viewBox="0 0 24 24"><path d="M8 4.8v14.4L19.5 12z" /></svg>}
    </span>
  )
}
