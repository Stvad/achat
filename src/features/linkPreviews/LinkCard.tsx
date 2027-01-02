import {useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import type {LinkPreview, Message, QuotedPicture} from '@/chat/api'
import {useBlobUrl} from '../media/useBlobUrl'
import {useNearView} from '../useNearView'

/** Nothing until it's there, in a place that stays the same. */
const SentPicture = ({picture}: {picture: QuotedPicture}) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const [broken, setBroken] = useState<string | null>(null)
  const {url} = useBlobUrl(near ? picture.address : null, () => chat.attachments.preview(picture), {online: true})
  return <span ref={ref} className="link-card-loading">{url && url !== broken && <img src={url} alt="" draggable={false} onError={() => setBroken(url)} />}</span>
}

/** Whoever made the page or the message chose the words and the picture, and they can be untrue. So below them is always where a tap really leads. */
export const LinkCard = ({link: {url, title, description}, picture}: {link: Pick<LinkPreview, 'url' | 'title' | 'description'>; picture: ReactNode}) => (
  <a className="link-card" href={url} title={url} target="_blank" rel="noreferrer noopener" draggable={false}>
    <span className="link-card-words">
      {title && <b dir="auto">{title}</b>}
      {description && <span className="link-card-about" dir="auto">{description}</span>}
      <small>{new URL(url).host}</small>
    </span>
    {picture && <span className="link-card-picture">{picture}</span>}
  </a>
)

export const LinkCards = ({message: {linkPreviews}}: {message: Message}) =>
  linkPreviews.map(preview => <LinkCard key={preview.url} link={preview} picture={preview.picture && <SentPicture picture={preview.picture} />} />)
