import type {Message} from '@/chat/api'
import {ActionSheet} from './ActionSheet'
import {Contributions} from './Boundary'
import {useChat, useComposers} from './context'
import type {MessageAction, MessageMenuTop} from './extensionPoints'

export const MessageMenu = ({message, tops, actions, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  actions: readonly MessageAction[]
  onClose: () => void
}) => {
  const chat = useChat()
  const composers = useComposers()
  return (
    <ActionSheet label="Message options" onClose={onClose} top={close => <Contributions items={tops} props={{message, close}} />}
      actions={actions.map(({id, label, destructive, run}) => ({
        id, label, destructive,
        run: close => run(message, {chat, compose: mode => {
          close() // first, because the text box can't take the focus while it's open
          composers.start(message.roomId, mode)
        }}),
      }))} />
  )
}
