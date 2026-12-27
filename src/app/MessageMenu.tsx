import type {Message} from '@/chat/api'
import {menuOf, useActions, usePlaceOf} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import type {MessageMenuTop, Place} from './extensionPoints'
import {showCombination, useKeysOf} from './shortcuts'

/** The menu has to be gone first, because nothing under it can take the focus while it's open. */
const afterClosing = ({open, show, compose, write, ...about}: Place<'message'>, close: () => void): Place<'message'> => {
  const first = <Given,>(act: (given: Given) => void) => (given: Given) => {
    close()
    act(given)
  }
  return {...about, open: first(open), show: first(show), compose: first(compose), write: first(write)}
}

export const MessageMenu = ({message, tops, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  onClose: () => void
}) => {
  const {at, start} = usePlaceOf(message)
  const actions = useActions('message')
  const keysOf = useKeysOf()
  const shownKeysOf = (id: string) => {
    const keys = keysOf('message', id)
    return keys && showCombination(keys)
  }
  return (
    <ActionSheet label="Message options" onClose={onClose} top={close => <Contributions items={tops} props={{message, close}} />}
      actions={menuOf(actions, at, close => afterClosing(start(), close)).map(action => ({...action, keys: shownKeysOf(action.id)}))} />
  )
}
