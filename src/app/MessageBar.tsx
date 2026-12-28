import type {MouseEvent, ReactNode} from 'react'
import type {Message} from '@/chat/api'
import {doesApply, inOrder, runAction, useActions, usePlaceOf, type ActionAbout} from './actions'
import {Contributions} from './Boundary'
import {useFacet, useSheets} from './context'
import {messageBarFacet} from './extensionPoints'
import {dropSecondTap} from './settled'
import {showCombination, useKeysOf} from './shortcuts'

const Tools = ({message}: {message: Message}) => {
  const {at, start} = usePlaceOf(message)
  const actions = inOrder(useActions('message')).filter(action => action.inBar && doesApply(action, at))
  const keysOf = useKeysOf()
  const sheets = useSheets()
  const run = (action: ActionAbout<'message'>, event: MouseEvent) => {
    const before = location.hash
    void runAction(action, start()).catch(error => {
      console.warn(`“${action.id}” didn’t work`, error)
      sheets.failed(error) // the bar can be gone by then
    })
    if (location.hash !== before) dropSecondTap(event) // or a double click would take the focus from the text box there
  }
  const titleOf = ({id, label}: ActionAbout<'message'>) => {
    const keys = keysOf('message', id)
    return keys ? `${label} (${showCombination(keys)})` : label
  }
  return (
    <div className="tools">
      <Contributions items={useFacet(messageBarFacet)} props={{message}} />
      {actions.map(action => <button key={action.id} data-action={action.id} tabIndex={-1} aria-label={action.label} title={titleOf(action)} onClick={event => run(action, event)}>{typeof action.inBar === 'object' ? <svg viewBox="0 0 24 24" aria-hidden><path d={action.inBar.path} /></svg> : action.inBar}</button>)}
    </div>
  )
}

/** The bar may go over its message, but not over the edge of the conversation. */
const measure = (place: HTMLElement | null) => {
  const width = place?.closest('.timeline')?.clientWidth
  if (width) place!.style.setProperty('--conversation', `${width}px`)
}

/** What's used most with a message, over its corner while a mouse is on it, and always the button for its menu (`children`). Fingers have
 *  that and swiping instead. */
export const MessageBar = ({message, isOpen, children}: {message: Message; isOpen: boolean; children: ReactNode}) => (
  <div className={isOpen ? 'message-bar-place' : undefined} ref={isOpen ? measure : undefined}>
    {/* The focus stays, and with it what someone was typing. */}
    <div className={isOpen ? 'message-bar' : undefined} onMouseDown={isOpen ? event => event.preventDefault() : undefined}>
      {isOpen && <Tools message={message} />}
      {children}
    </div>
  </div>
)
