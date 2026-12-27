import type {Message} from '@/chat/api'
import {menuOf, useActions, useMeans} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import {useChat} from './context'
import type {Means, MessageMenuTop} from './extensionPoints'
import {showCombination, useKeysOf} from './shortcuts'

/** The menu has to be gone first, because nothing under it can take the focus while it's open. */
const afterClosing = ({open, show, compose, write}: Means['message'], close: () => void): Means['message'] => {
  const first = <Given,>(act: (given: Given) => void) => (given: Given) => {
    close()
    act(given)
  }
  return {open: first(open), show: first(show), compose: first(compose), write: first(write)}
}

export const MessageMenu = ({message, tops, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  onClose: () => void
}) => {
  const chat = useChat()
  const meansNow = useMeans(message.roomId)
  const actions = useActions('message')
  const keysOf = useKeysOf()
  const shownKeysOf = (id: string) => {
    const keys = keysOf('message', id)
    return keys && showCombination(keys)
  }
  return (
    <ActionSheet label="Message options" onClose={onClose} top={close => <Contributions items={tops} props={{message, close}} />}
      actions={menuOf(actions, {message, chat}, close => ({message, chat, ...afterClosing(meansNow(), close)})).map(action => ({...action, keys: shownKeysOf(action.id)}))} />
  )
}
