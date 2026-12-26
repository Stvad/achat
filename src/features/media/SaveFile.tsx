import {useState} from 'react'
import {useChat} from '@/app/context'
import type {Message} from '@/chat/api'
import {save} from './save'

export const SaveFile = ({message, label}: {message: Message; label: string}) => {
  const chat = useChat()
  const [state, setState] = useState<{busy?: boolean; error?: string}>({})
  const run = async () => {
    setState({busy: true})
    try {
      await save(await chat.media(message), message.attachment?.filename ?? 'file')
      setState({})
    } catch (error) {
      setState({error: (error as Error).message})
    }
  }
  return (
    <>
      <button className="file" onClick={() => void run()} disabled={state.busy}>{state.busy ? 'Loading…' : label}</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </>
  )
}
