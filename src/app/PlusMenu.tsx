import {useRef, useState} from 'react'
import {Boundary} from './Boundary'
import {useChat, useFacet} from './context'
import {plusMenuFacet} from './extensionPoints'
import './plusMenu.css'
import {Sheet} from './Sheet'

/** What can be sent besides text, behind one button. */
export const PlusMenu = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const items = useFacet(plusMenuFacet)
  const button = useRef<HTMLButtonElement>(null)
  /** The menu, or the id of what was chosen in it. */
  const [open, setOpen] = useState<{menu: DOMRect} | {id: string} | null>(null)
  const chosen = open && 'id' in open ? items.find(({id}) => id === open.id) : undefined
  if (!items.length) return null
  return (
    <>
      <button className="icon-button" ref={button} aria-label="Photos, files and more" title="Photos, files and more" aria-haspopup="dialog"
        onClick={() => setOpen({menu: button.current!.getBoundingClientRect()})}>+</button>
      {open && 'menu' in open && (
        <Sheet label="Send" above={open.menu} onClose={() => setOpen(null)}>{close => (
          <ul className="plus-menu">
            {items.map(item => (
              <li key={item.id}>
                {'accept' in item ? (
                  <label className="plus-item"><item.Icon />{item.label}
                    <input type="file" multiple accept={item.accept || undefined} onChange={({target: {files}}) => {
                      close() // first, because what comes next may open something itself
                      if (files?.length) item.onFiles([...files], roomId, chat)
                    }} />
                  </label>
                ) : <button className="plus-item" onClick={() => setOpen({id: item.id})}><item.Icon />{item.label}</button>}
              </li>
            ))}
          </ul>
        )}</Sheet>
      )}
      {chosen && 'Component' in chosen && <Boundary key={chosen.id} fallback={null}><chosen.Component roomId={roomId} onClose={() => setOpen(null)} /></Boundary>}
    </>
  )
}
