import {Picture} from '@/app/Picture'
import type {ThreadEnd, ThreadSummary} from '@/chat/api'
import {QuoteWarning} from '../replies'
import {wordsOf} from './words'

const MOST_SHOWN = 4

/** Who wrote in a thread, the latest first. */
export const Participants = ({people}: Pick<ThreadSummary, 'people'>) => people.length > 0 && (
  <span className="thread-people" title={people.map(({name}) => name).join(', ')}>
    {people.slice(0, MOST_SHOWN).map(person => <Picture key={person.id} {...person} shape="person" />)}
    {people.length > MOST_SHOWN && <small className="quiet">+{people.length - MOST_SHOWN}</small>}
  </span>
)

export const LastReply = ({last}: {last: ThreadEnd}) => (
  <span className="thread-last"><b>{last.mine ? 'You' : last.senderName}</b>{last.trustIssue && <QuoteWarning issue={last.trustIssue} />} {wordsOf(last)}</span>
)
