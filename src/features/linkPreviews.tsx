import {useState} from 'react'
import {useChat} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import type {LinkPreview, Message, QuotedPicture} from '@/chat/api'
import {useBlobUrl} from './media/useBlobUrl'
import {useNearView} from './useNearView'
import './linkPreviews.css'

/** Its place is the same with and without it, so that nothing moves when it arrives. */
const CardPicture = ({picture}: {picture: QuotedPicture}) => {
  const chat = useChat()
  const [ref, near] = useNearView<HTMLSpanElement>()
  const [broken, setBroken] = useState<string | null>(null)
  const {url} = useBlobUrl(near ? picture.address : null, () => chat.attachments.preview(picture), {online: true})
  return <span ref={ref} className="link-card-picture">{url && url !== broken && <img src={url} alt="" draggable={false} onError={() => setBroken(url)} />}</span>
}

/** Its sender chose the words and the picture, and they can be untrue. So below them is always where a tap really leads. */
export const LinkCard = ({preview: {url, title, description, picture}}: {preview: LinkPreview}) => (
  <a className="link-card" href={url} title={url} target="_blank" rel="noreferrer noopener" draggable={false}>
    <span className="link-card-words">
      {title && <b dir="auto">{title}</b>}
      {description && <span className="link-card-about" dir="auto">{description}</span>}
      <small>{new URL(url).host}</small>
    </span>
    {picture && <CardPicture picture={picture} />}
  </a>
)

const LinkCards = ({message: {linkPreviews}}: {message: Message}) => linkPreviews.map(preview => <LinkCard key={preview.url} preview={preview} />)

export const linkPreviewsFeature = [messageExtrasFacet.of({id: 'link-previews', place: 'bottom', Component: LinkCards})]
