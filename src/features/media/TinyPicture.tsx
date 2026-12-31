import {useState} from 'react'
import {useChat} from '@/app/context'
import type {QuotedPicture, ReminderPicture} from '@/chat/api'
import {useNearView} from '../useNearView'
import {Blur} from './Blur'
import {useBlobUrl} from './useBlobUrl'

const PlaySign = () => <svg viewBox="0 0 24 24"><path d="M8 4.8v14.4L19.5 12z" /></svg>

/** The picture a quote is of, beside its words. They say what it is, so nobody hears of it twice. */
export const TinyPicture = ({picture}: {picture: QuotedPicture}) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const [broken, setBroken] = useState<string | null>(null)
  const {url} = useBlobUrl(near ? picture.address : null, () => chat.attachments.tiny(picture), {online: true})
  return (
    <span ref={ref} className="tiny-picture" data-kind={picture.kind} aria-hidden>
      <Blur file={picture} />
      {url && url !== broken && <img src={url} alt="" draggable={false} onError={() => setBroken(url)} />}
      {picture.kind === 'm.video' && <PlaySign />}
    </span>
  )
}

/** The same for a reminder, which has its picture with it. */
export const KeptPicture = ({picture: {kind, jpeg}}: {picture: ReminderPicture}) => (
  <span className="tiny-picture" data-kind={kind} aria-hidden>
    <img src={`data:image/jpeg;base64,${jpeg}`} alt="" draggable={false} />
    {kind === 'm.video' && <PlaySign />}
  </span>
)
