import {useEffect, useState, useSyncExternalStore} from 'react'
import {useSheets} from '../context'
import {Settled} from '../settled'

const SHOWN_MS = 10_000
const TICK_MS = 250

/** Something came while the person was at something else (`whileHere`). It waits here, and takes nothing over. */
export const Missed = () => {
  const sheets = useSheets()
  const missed = useSyncExternalStore(sheets.subscribe, sheets.missed)
  const by = missed?.by
  /** Under something that's open, nobody could press it or hear of it. */
  const [canBeSeen, setSeen] = useState(false)
  useEffect(() => {
    if (!by) return
    let left = SHOWN_MS
    const timer = setInterval(() => {
      const isFree = !document.querySelector('dialog[open]')
      setSeen(isFree)
      if (isFree && (left -= TICK_MS) < 0) sheets.miss(null)
    }, TICK_MS)
    return () => {
      clearInterval(timer)
      setSeen(false)
    }
  }, [by, sheets])
  const offer = missed?.offer
  return (
    <div role="status"> {/* there before its words, or a screen reader may not say them */}
      <Settled>
        {missed && canBeSeen && (
          <p key={missed.nth} className="toast missed">
            <span>{missed.words}</span>
            {/* The focus stays in the text box. */}
            {offer && <button className="chip" onMouseDown={e => e.preventDefault()} onClick={() => {
              sheets.miss(null)
              offer.see()
            }}>{offer.button}</button>}
          </p>
        )}
      </Settled>
    </div>
  )
}
