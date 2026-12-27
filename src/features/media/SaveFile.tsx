import {useState} from 'react'
import {useAction, useMeans} from '@/app/actions'
import {useChat} from '@/app/context'
import type {Message} from '@/chat/api'

export const SaveFile = ({message}: {message: Message}) => {
  const save = useAction('message', 'save-file', {message, chat: useChat(), ...useMeans(message.roomId)})
  const [state, setState] = useState<{busy?: boolean; error?: string}>({})
  const run = async () => {
    setState({busy: true})
    try {
      await save!()
      setState({})
    } catch (error) {
      setState({error: (error as Error).message})
    }
  }
  if (!save) return null
  return (
    <>
      <button className="file" onClick={() => void run()} disabled={state.busy}>{state.busy ? 'Loading…' : `Save ${message.body}`}</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </>
  )
}
