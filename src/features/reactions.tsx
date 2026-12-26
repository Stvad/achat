import {messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import './reactions.css'

const Reactions = ({message}: {message: Message}) => message.reactions.length > 0 && (
  <span className="reactions">{message.reactions.map(r => <span key={r.key} className={r.mine ? 'chip mine' : 'chip'}>{r.key} {r.count}</span>)}</span>
)

export const reactionsFeature = [messageExtrasFacet.of({id: 'reactions', place: 'below', Component: Reactions})]
