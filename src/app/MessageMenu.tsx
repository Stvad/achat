import {useState} from 'react'
import type {Message} from '@/chat/api'
import {Boundary} from './Boundary'
import {useChat, useComposers} from './context'
import type {MessageAction, MessageMenuTop} from './extensionPoints'
import {Sheet} from './Sheet'

export const MessageMenu = ({message, tops, actions, onClose}: {
  message: Message
  tops: readonly MessageMenuTop[]
  actions: readonly MessageAction[]
  onClose: () => void
}) => {
  const chat = useChat()
  const composers = useComposers()
  const [error, setError] = useState('')

  const run = async (action: MessageAction, close: () => void) => {
    setError('')
    try {
      await action.run(message, {chat, compose: mode => {
        close() // first, because the text box can't take the focus while it's open
        composers.start(message.roomId, mode)
      }})
      close()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Sheet label="Message options" onClose={onClose}>{close => (
      <>
        {tops.map(({id, Component}) => <Boundary key={id} fallback={null}><Component message={message} close={close} /></Boundary>)}
        <ul>
          {actions.map(action => (
            <li key={action.id}><button className={action.destructive ? 'destructive' : undefined} onClick={() => void run(action, close)}>{action.label}</button></li>
          ))}
        </ul>
        {error && <p className="error pad" role="alert">{error}</p>}
      </>
    )}</Sheet>
  )
}
