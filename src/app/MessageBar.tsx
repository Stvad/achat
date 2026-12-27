import {useState} from 'react'
import type {Message} from '@/chat/api'
import {doesApply, inOrder, runAction, useActions, usePlaceOf, type ActionAbout} from './actions'
import {Contributions} from './Boundary'
import {useFacet} from './context'
import {messageBarFacet} from './extensionPoints'
import {showCombination, useKeysOf} from './shortcuts'

/** What's used most with a message, over its corner while a mouse is on it. Fingers have the menu and swiping instead. */
export const MessageBar = ({message}: {message: Message}) => {
  const {at, start} = usePlaceOf(message)
  const actions = inOrder(useActions('message')).filter(action => action.inBar && doesApply(action, at))
  const keysOf = useKeysOf()
  const [error, setError] = useState('')
  const run = async (action: ActionAbout<'message'>) => {
    setError('')
    try {
      await runAction(action, start())
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const titleOf = ({id, label}: ActionAbout<'message'>) => {
    const keys = keysOf('message', id)
    return keys ? `${label} (${showCombination(keys)})` : label
  }
  return (
    <>
      <Contributions items={useFacet(messageBarFacet)} props={{message}} />
      {actions.map(action => <button key={action.id} tabIndex={-1} aria-label={action.label} title={titleOf(action)} onClick={() => void run(action)}>{action.inBar}</button>)}
      {error && <span className="error" role="alert">{error}</span>}
    </>
  )
}
