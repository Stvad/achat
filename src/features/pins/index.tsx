import {useEffect} from 'react'
import {useCarefulJump} from '@/app/carefulJump'
import {useChat, useChatData} from '@/app/context'
import {actionsFacet, messageExtrasFacet, panelsFacet, roomLinesFacet} from '@/app/extensionPoints'
import {QuoteWarning} from '@/app/QuoteWarning'
import {panelHref} from '@/app/route'
import type {Message, Quote} from '@/chat/api'
import {LoadQuotes} from '../replies'
import {PinnedMessages} from './PinnedMessages'
import './pins.css'

const PANEL = 'pinned'
/** So many of the newest are tried for one to show. Whoever may pin can pin thousands that don't exist. */
const TRIED = 5

const Pin = () => <svg className="pin" viewBox="0 0 16 16" aria-hidden><path d="M5.5 1.75h5M6.25 1.75v5L4 9.5h8L9.75 6.75v-5M8 9.5v4.75" /></svg>

const ToMessage = ({roomId, quote: {id, senderName, text, trustIssue}}: {roomId: string; quote: Quote}) => {
  const goTo = useCarefulJump(roomId)
  // The list has its words, and says why it isn't gone to.
  const open = async () => { if (!await goTo(id)) location.hash = panelHref(roomId, PANEL) }
  return (
    <button onClick={() => void open()}>
      <Pin />
      {/* Apart, so that nobody's name can pass for the words, or push them out. */}
      <span className="pinned-words">{senderName ? <><b>{senderName}</b><span>{text}</span></> : <span>Pinned message</span>}</span>
      {trustIssue && <QuoteWarning issue={trustIssue} />}
    </button>
  )
}

/** The newest one that can be shown, and the way to all of them. It's there with every room, so that the menus of messages
 *  know what's pinned and who may change that. */
const Line = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  useEffect(() => chat.pins.watch(roomId), [chat, roomId])
  const pins = useChatData(c => c.pins.list(roomId), [roomId])
  if (!pins?.length) return null
  const newest = pins.slice(0, TRIED).find(({state}) => state !== 'gone')
  return (
    <section className="pinned-line" aria-label="Pinned">
      {newest
        ? <><LoadQuotes roomId={roomId} quotes={[newest]} /><ToMessage roomId={roomId} quote={newest} /></>
        : <p className="quiet"><Pin />Pinned, but can’t be shown here</p>}
      {!(newest && pins.length === 1) && <a className="chip" href={panelHref(roomId, PANEL)} aria-label={`All ${pins.length} pinned messages`}>All {pins.length}</a>}
    </section>
  )
}

const Mark = ({message: {roomId, eventId}}: {message: Message}) =>
  (useChatData(c => c.pins.isPinned({roomId, eventId}), [roomId, eventId]) ? <span className="pinned-mark"><Pin />Pinned</span> : null)

export const pinsFeature = [
  roomLinesFacet.of({fixed: true, id: 'pinned', Component: Line}),
  messageExtrasFacet.of({id: 'pinned', place: 'below', Component: Mark}),
  panelsFacet.of({fixed: true, id: PANEL, title: 'Pinned messages', fromAbout: true, Component: PinnedMessages}),
  actionsFacet.of({
    about: 'message', id: 'pin', after: 'remind', label: 'Pin for everyone', listedAs: 'Pin for everyone, or unpin', keys: 'p', applies: ({message, chat}) => chat.pins.canPin(message),
    run: ({message, chat}) => chat.pins.pin(message),
  }),
  actionsFacet.of({
    about: 'message', id: 'unpin', after: 'pin', label: 'Unpin for everyone', notIn: ['shortcuts'], keys: 'p', applies: ({message, chat}) => chat.pins.mayChange(message.roomId) && chat.pins.isPinned(message),
    run: ({message, chat}) => chat.pins.unpin(message),
  }),
]
