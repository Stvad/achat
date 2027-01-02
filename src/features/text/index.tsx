import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import {messageExtrasFacet, messageRenderersFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {Formatted, isOnlyWords, Plain} from './Formatted'
import {useTextLinks} from './textLinks'

/** Whether @room in a message told this person. One that names them too, or has one of their words, is just as
 *  loud, so what counts is whether its sender may tell everyone. */
const useToldEveryone = ({roomId, senderId, content: {html}, highlighted}: Message): boolean => {
  const chat = useChat()
  const [may, setMay] = useState(false)
  const isMarked = highlighted && typeof html === 'string' && html.includes('data-mx-room-mention')
  useEffect(() => {
    if (!isMarked) return
    let isShown = true
    chat.roomSettings.mayMentionEveryone(roomId, senderId).then(is => { if (isShown) setMay(is) }, error => console.warn('Whether someone may tell everyone isn’t known', error))
    return () => { isShown = false }
  }, [chat, roomId, senderId, isMarked])
  return isMarked && may
}

const Words = ({message, message: {roomId, content: {html}}, plain}: {message: Message; plain: string}) => {
  const find = useTextLinks(roomId)
  const isLoud = useToldEveryone(message)
  if (typeof html !== 'string') return <span className="as-typed"><Plain text={plain} find={find} /></span>
  const formatted = <Formatted roomId={roomId} html={html} find={find} isLoud={isLoud} />
  return isOnlyWords(html) ? <span className="words">{formatted}</span> : formatted
}
/** The time then stands beside the last of them. Cards come between the two. */
const endsInWords = ({content: {html, jumbo}, linkPreviews}: Message) => !linkPreviews.length && typeof jumbo !== 'number' && (typeof html !== 'string' || isOnlyWords(html))

const Text = ({message, message: {kind, body, senderName, content}}: {message: Message}) => (
  <div className={`text${kind === 'm.notice' ? ' quiet' : ''}${typeof content.jumbo === 'number' ? ' jumbo' : ''}`} data-ends-in-words={endsInWords(message) || undefined}>
    {kind === 'm.emote' && <b>{senderName} </b>}
    <Words message={message} plain={body} />
  </div>
)

const Undecryptable = () => (
  <p className="text quiet" data-ends-in-words>Can’t decrypt this yet. If it’s an old message, enter your recovery key.</p>
)

const Deleted = () => <p className="text quiet" data-ends-in-words>This message was deleted.</p>

const Unsupported = ({message}: {message: Message}) =>
  <p className="text quiet" data-ends-in-words>{message.body === 'poll' ? 'A poll' : 'Something'} achat can’t show yet.</p>

const Caption = ({message}: {message: Message}) => message.caption && (
  <div className="text" data-ends-in-words={endsInWords(message) || undefined}><Words message={message} plain={message.caption} /></div>
)

/** The fallback comes first, so any renderer for a specific kind beats it. */
export const textFeature = [
  messageRenderersFacet.of({id: 'text', matches: () => true, Component: Text}),
  messageRenderersFacet.of({fixed: true, id: 'undecryptable', matches: m => m.kind === 'undecryptable', Component: Undecryptable}),
  messageRenderersFacet.of({fixed: true, id: 'deleted', matches: m => m.kind === 'deleted', Component: Deleted}),
  messageRenderersFacet.of({id: 'unsupported', matches: m => m.kind === 'unsupported', Component: Unsupported}),
  messageExtrasFacet.of({id: 'caption', place: 'bottom', Component: Caption}),
]
