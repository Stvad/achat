import {useEffect} from 'react'
import {useChat, useChatData, useJump} from '@/app/context'
import {actionsFacet, messageExtrasFacet, panelsFacet, roomLinesFacet} from '@/app/extensionPoints'
import {QuoteWarning} from '@/app/QuoteWarning'
import {panelHref} from '@/app/route'
import type {Message, Quote} from '@/chat/api'
import {LoadQuotes} from '../replies'
import {PinnedMessages} from './PinnedMessages'
import './pins.css'

const PANEL = 'pinned'

const Pin = () => <svg className="pin" viewBox="0 0 16 16" aria-hidden><path d="M5.5 1.75h5M6.25 1.75v5L4 9.5h8L9.75 6.75v-5M8 9.5v4.75" /></svg>

const ToMessage = ({roomId, quote: {id, senderName, text, trustIssue}}: {roomId: string; quote: Quote}) => {
  const jump = useJump()
  return (
    <button onClick={() => void jump(roomId, id)}>
      <Pin />
      <span className="pinned-words">{senderName ? <><b>{senderName}:</b> {text}</> : 'Pinned message'}</span>
      {trustIssue && <QuoteWarning issue={trustIssue} />}
    </button>
  )
}

/** The newest one that can be shown, and the way to all of them. */
const Newest = ({roomId, pins}: {roomId: string; pins: readonly Quote[]}) => {
  const newest = pins.find(({state}) => state !== 'gone')
  // That can also be because this device can't decrypt them yet.
  const isAlone = newest !== undefined && pins.length === 1
  return (
    <section className="pinned-line" aria-label="Pinned">
      {newest ? <ToMessage roomId={roomId} quote={newest} /> : <p className="quiet"><Pin />Pinned, but can’t be shown here</p>}
      {!isAlone && <a className="chip" href={panelHref(roomId, PANEL)} aria-label={`All pinned messages: ${pins.length}`}>All {pins.length}</a>}
    </section>
  )
}

/** It's there with every room, so that the menus of messages know what's pinned and who may change that. */
const Line = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  useEffect(() => chat.pins.watch(roomId), [chat, roomId])
  const pins = useChatData(c => c.pins.list(roomId), [roomId])
  if (!pins?.length) return null
  // Those after it only once it's known that this one is gone.
  const wanted = pins.filter(({state}) => state !== 'gone').slice(0, 1)
  return (
    <>
      {wanted.length > 0 && <LoadQuotes message={{roomId, replyTo: null, linked: wanted}} quotes={wanted} />}
      <Newest roomId={roomId} pins={pins} />
    </>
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
