import {useId} from 'react'
import type {Message} from '@/chat/api'
import {inWords} from '@/chat/words'
import {menuOf, useActions, usePlaceOf} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import type {MessageMenuTop, Place} from './extensionPoints'
import {QuoteWarning} from './QuoteWarning'
import {showCombination, useKeysOf} from './shortcuts'

/** The menu has to be gone first, because nothing under it can take the focus while it's open. */
const afterClosing = ({open, show, compose, write, ...about}: Place<'message'>, close: () => void): Place<'message'> => {
  const first = <Given,>(act: (given: Given) => void) => (given: Given) => {
    close()
    act(given)
  }
  return {...about, open: first(open), show: first(show), compose: first(compose), write: first(write)}
}

/** Which message the menu is for, because it can lie over it. Only the shell draws this, as the message's own warning. */
const About = ({message, id}: {message: Message; id: string}) => (
  <div id={id} className="quote menu-about">
    <b>{message.mine ? 'You' : message.senderName}</b>
    <span>{inWords(message)}</span>
    {message.trustIssue && <QuoteWarning issue={message.trustIssue} />}
  </div>
)

export const MessageMenu = ({message, tops, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  onClose: () => void
}) => {
  const about = useId()
  const {at, start} = usePlaceOf(message)
  const actions = useActions('message')
  const keysOf = useKeysOf()
  const shownKeysOf = (id: string) => {
    const keys = keysOf('message', id)
    return keys && showCombination(keys)
  }
  return (
    <ActionSheet label="Message options" describedBy={about} onClose={onClose} top={close => <><About message={message} id={about} /><Contributions items={tops} props={{message, close}} /></>}
      actions={menuOf(actions, at, close => afterClosing(start(), close)).map(action => ({...action, keys: shownKeysOf(action.id)}))} />
  )
}
