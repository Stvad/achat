import {messageExtrasFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {personHref, useRoute} from '@/app/route'
import type {Message} from '@/chat/api'
import './faces.css'

/** The name above the bubble leads to the same place, so this one is only for eyes and fingers. */
const Face = ({message: {roomId, senderId, senderName, senderPicture}}: {message: Message}) => (
  <a className="face" href={personHref(roomId, senderId, useRoute().threadId)} tabIndex={-1} aria-hidden="true" draggable={false}>
    <Picture id={senderId} name={senderName} picture={senderPicture} shape="person" />
  </a>
)

export const facesFeature = [
  messageExtrasFacet.of({id: 'face', place: 'beside', Component: Face}),
]
