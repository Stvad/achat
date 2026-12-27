import type {Message} from '@/chat/api'
import {applicable, runAction} from './actions'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import {useChat, useComposers, useFacet} from './context'
import {actionsFacet, type MessageMenuTop} from './extensionPoints'
import {inOrder} from './inOrder'
import {showCombination, useKeysOf} from './shortcuts'

export const MessageMenu = ({message, tops, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  onClose: () => void
}) => {
  const chat = useChat()
  const composers = useComposers()
  const actions = applicable(inOrder(useFacet(actionsFacet)), {message, chat})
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
