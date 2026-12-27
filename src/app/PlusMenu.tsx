import {useRef, useState} from 'react'
import {doesApply, runAction, useActions, usePlaceIn} from './actions'
import {Boundary} from './Boundary'
import {useChat, useFacet} from './context'
import {plusMenuFacet} from './extensionPoints'
import './plusMenu.css'
import {Sheet} from './Sheet'

/** What can be sent besides text, behind one button. */
export const PlusMenu = ({roomId, onError}: {roomId: string; onError: (words: string) => void}) => {
  const chat = useChat()
  const actions = useActions('openRoom')
  const {at, start} = usePlaceIn(roomId)
  const actionOf = (id: string) => actions.find(action => action.id === id && doesApply(action, at))
  const items = useFacet(plusMenuFacet).filter(item => !('does' in item) || actionOf(item.does))
  const button = useRef<HTMLButtonElement>(null)
  const inputs = useRef(new Map<string, HTMLInputElement>())
  const [menu, setMenu] = useState<DOMRect | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = items.find(({id}) => id === openId)
  if (!items.length) return null
  return (
    <>
      <button className="icon-button" ref={button} aria-label="Photos, files and more" title="Photos, files and more" aria-haspopup="dialog"
        onClick={() => setMenu(button.current!.getBoundingClientRect())}>+</button>
      {/* Not in the menu: a phone can take a while to hand over a video, and by then the menu is gone. */}
      {items.map(item => 'accept' in item && (
        <input key={item.id} type="file" multiple hidden accept={item.accept || undefined} ref={input => {
          if (!input) return void inputs.current.delete(item.id)
          inputs.current.set(item.id, input)
          // Not React's: while someone looks for a photo the text box can go, and the photo still has to arrive.
          input.onchange = () => {
            const files = [...input.files ?? []]
            input.value = '' // or choosing the same one again would do nothing
            const take = async () => item.onFiles(files, roomId, chat)
            if (files.length) take().catch((error: Error) => onError(error.message))
          }
        }} />
      ))}
      {menu && (
        <Sheet label="Send" above={menu} onClose={() => setMenu(null)}>{close => (
          <ul className="plus-menu">
            {items.map(item => {
              const {id, label, Icon} = item
              return (
                <li key={id}><button className="plus-item" data-action={id} onClick={() => {
                  close() // first, so that the plus gets the focus back when whatever comes next is done
                  const input = inputs.current.get(id)
                  if ('does' in item) runAction(actionOf(item.does)!, start()).catch((error: Error) => onError(error.message))
                  else if (input) input.click() // from the tap itself, or a phone wouldn't open its picker
                  else setOpenId(id)
                }}><Icon />{label}</button></li>
              )
            })}
          </ul>
        )}</Sheet>
      )}
      {opened && 'Component' in opened && <Boundary key={opened.id} fallback={null}><opened.Component roomId={roomId} onClose={() => setOpenId(null)} /></Boundary>}
    </>
  )
}
