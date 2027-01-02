import {useState, type ReactNode} from 'react'
import {RoomPicker} from '@/app/RoomPicker'
import {useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'

/** The list of conversations may have been scrolled, and what's to be read before pressing stands at the top. */
export const showFromTop = (step: HTMLElement | null) => {
  const sheet = step?.closest('dialog')
  if (sheet) sheet.scrollTop = 0
}

/** First which conversation, unless it begins with one (`to`), and then what will happen there. Closing it at any time is a no. */
export const InSteps = ({title, to = null, onClose, children}: {title: string; to?: string | null; onClose: () => void; children: (roomId: string, onOther: () => void, close: () => void) => ReactNode}) => {
  const [roomId, setRoomId] = useState(to)
  const settled = useSettled<HTMLDivElement>()
  return (
    <Sheet label={title} wide onClose={onClose}>{close => (
      <div {...settled}>
        {roomId === null ? <div key="where" ref={showFromTop}><h3 className="sheet-heading">{title}</h3><RoomPicker onPick={setRoomId} /></div>
          : <div key="ready" ref={showFromTop} className="send-extension">{children(roomId, () => setRoomId(null), close)}</div>}
      </div>
    )}</Sheet>
  )
}
