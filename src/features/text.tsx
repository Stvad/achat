import {messageExtrasFacet, messageRenderersFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'

const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g

export const Linked = ({text}: {text: string}) =>
  text.split(URL_PATTERN).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer noopener">{part}</a> : part)

const Text = ({message}: {message: Message}) => (
  <p className={message.kind === 'm.notice' ? 'text quiet' : 'text'}>
    {message.kind === 'm.emote' && <b>{message.senderName} </b>}
    <Linked text={message.body} />
  </p>
)

const Undecryptable = () => (
  <p className="text quiet">Can’t decrypt this yet. If it’s an old message, enter your recovery key.</p>
)

const NAMES: Partial<Record<string, string>> = {poll: 'A poll', live_location: 'A live location', call_invite: 'A call'}

const Unsupported = ({message}: {message: Message}) =>
  <p className="text quiet">{NAMES[message.body] ?? 'Something'} achat can’t show yet.</p>

const Caption = ({message}: {message: Message}) => message.caption && <p className="text"><Linked text={message.caption} /></p>

/** The fallback comes first, so any renderer for a specific kind beats it. */
export const textFeature = [
  messageRenderersFacet.of({id: 'text', matches: () => true, Component: Text}),
  messageRenderersFacet.of({id: 'undecryptable', matches: m => m.kind === 'undecryptable', Component: Undecryptable}),
  messageRenderersFacet.of({id: 'unsupported', matches: m => m.kind === 'unsupported', Component: Unsupported}),
  messageExtrasFacet.of({id: 'caption', place: 'bottom', Component: Caption}),
]
