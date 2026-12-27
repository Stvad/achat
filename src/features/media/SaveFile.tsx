import {useState} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import type {Message} from '@/chat/api'
import {documentName} from '@/chat/words'

export const SaveFile = ({message}: {message: Message}) => {
  const save = useAction('message', 'save-file', usePlaceOf(message))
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
  if (!save) return <span>{documentName(message.body)}</span> // it's the only place that has the name
  return (
    <>
      <button className="file" onClick={() => void run()} disabled={state.busy}>{state.busy ? 'Loading…' : `Save ${documentName(message.body)}`}</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </>
  )
}
