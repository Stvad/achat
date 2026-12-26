import {messageExtrasFacet, messageRenderersFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {Formatted, Plain} from './Formatted'
import {useTextLinks} from './textLinks'

const Words = ({message: {roomId, content, highlighted, mine}, plain}: {message: Message; plain: string}) => {
  const find = useTextLinks(roomId)
  return typeof content.html === 'string' ? <Formatted html={content.html} find={find} everyone={highlighted ? 'told' : mine ? 'sent' : null} /> : <span className="as-typed"><Plain text={plain} find={find} /></span>
}

const Text = ({message, message: {kind, body, senderName, content}}: {message: Message}) => (
  <div className={`text${kind === 'm.notice' ? ' quiet' : ''}${typeof content.jumbo === 'number' ? ' jumbo' : ''}`}>
    {kind === 'm.emote' && <b>{senderName} </b>}
    <Words message={message} plain={body} />
  </div>
)

const Undecryptable = () => (
  <p className="text quiet">Can’t decrypt this yet. If it’s an old message, enter your recovery key.</p>
)

const Deleted = () => <p className="text quiet">This message was deleted.</p>

const NAMES: Partial<Record<string, string>> = {poll: 'A poll', call_invite: 'A call'}

const Unsupported = ({message}: {message: Message}) =>
  <p className="text quiet">{NAMES[message.body] ?? 'Something'} achat can’t show yet.</p>

const Caption = ({message}: {message: Message}) => message.caption && (
  <div className="text"><Words message={message} plain={message.caption} /></div>
)

/** The fallback comes first, so any renderer for a specific kind beats it. */
export const textFeature = [
  messageRenderersFacet.of({id: 'text', matches: () => true, Component: Text}),
  messageRenderersFacet.of({fixed: true, id: 'undecryptable', matches: m => m.kind === 'undecryptable', Component: Undecryptable}),
  messageRenderersFacet.of({fixed: true, id: 'deleted', matches: m => m.kind === 'deleted', Component: Deleted}),
  messageRenderersFacet.of({id: 'unsupported', matches: m => m.kind === 'unsupported', Component: Unsupported}),
  messageExtrasFacet.of({id: 'caption', place: 'bottom', Component: Caption}),
]
