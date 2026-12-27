import type {Message} from '@/chat/api'
import {runAction} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import {useChat, useComposers} from './context'
import type {Action, MessageMenuTop} from './extensionPoints'
import {showCombination, useKeysOf} from './shortcuts'

export const MessageMenu = ({message, tops, actions, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  actions: readonly Action[]
  onClose: () => void
}) => {
  const chat = useChat()
  const composers = useComposers()
  const keysOf = useKeysOf()
  const shownKeysOf = (id: string) => {
    const keys = keysOf(id)
    return keys && showCombination(keys)
  }
  return (
    <ActionSheet label="Message options" onClose={onClose} top={close => <Contributions items={tops} props={{message, close}} />}
      actions={actions.map(action => ({
        id: action.id, label: action.label, destructive: action.destructive, keys: shownKeysOf(action.id),
        run: close => runAction(action, {message, chat, compose: mode => {
          close() // first, because the text box can't take the focus while it's open
          composers.start(message.roomId, mode)
        }}),
      }))} />
  )
}
