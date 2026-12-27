import type {Message} from '@/chat/api'
import {menuOf, useActions} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import {useChat, useComposers} from './context'
import type {MessageMenuTop} from './extensionPoints'
import {showCombination, useKeysOf} from './shortcuts'

export const MessageMenu = ({message, tops, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  onClose: () => void
}) => {
  const chat = useChat()
  const composers = useComposers()
  const actions = useActions('message')
  const keysOf = useKeysOf()
  const shownKeysOf = (id: string) => {
    const keys = keysOf(id)
    return keys && showCombination(keys)
  }
  return (
    <ActionSheet label="Message options" onClose={onClose} top={close => <Contributions items={tops} props={{message, close}} />}
      actions={menuOf(actions, {message, chat}, close => ({message, chat, compose: mode => {
        close() // first, because the text box can't take the focus while it's open
        composers.start(message.roomId, mode)
      }})).map(action => ({...action, keys: shownKeysOf(action.id)}))} />
  )
}
