import {inWords} from '@/app/inWords'
import {Picture} from '@/app/Picture'
import {QuoteWarning} from '@/app/QuoteWarning'
import type {ThreadEnd, ThreadSummary} from '@/chat/api'

const MOST_SHOWN = 4

/** Who wrote in a thread, the latest first. */
export const Participants = ({people}: Pick<ThreadSummary, 'people'>) => people.length > 0 && (
  <span className="thread-people" title={people.map(({name}) => name).join(', ')}>
    {people.slice(0, MOST_SHOWN).map(person => <Picture key={person.id} {...person} shape="person" />)}
    {people.length > MOST_SHOWN && <small className="quiet">+{people.length - MOST_SHOWN}</small>}
  </span>
)

/** The warning has a place of its own, because a sender could push it out of sight with a long name. */
export const LastReply = ({last: {mine, senderName, trustIssue, ...last}}: {last: ThreadEnd}) => (
  <span className="thread-end">
    {trustIssue && <QuoteWarning issue={trustIssue} />}
    <span className="thread-last"><b>{mine ? 'You' : senderName}</b> <span>{inWords(last)}</span></span>
  </span>
)
