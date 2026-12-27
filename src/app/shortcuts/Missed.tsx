import {useEffect, useSyncExternalStore} from 'react'
import {useSheets} from '../context'
import {Settled} from '../settled'

const SHOWN_S = 10

/** Something came while the person was at something else (`whileHere`). It waits here, and takes nothing over. */
export const Missed = () => {
  const sheets = useSheets()
  const missed = useSyncExternalStore(sheets.subscribe, sheets.missed)
  const offer = missed?.offer
  useEffect(() => {
    if (!missed) return
    let left = SHOWN_S
    // Under something that's open, nobody can press it.
    const timer = setInterval(() => { if (!document.querySelector('dialog[open]') && --left <= 0) sheets.miss(null) }, 1000)
    return () => clearInterval(timer)
  }, [missed, sheets])
  return (
    <Settled>
      {missed && (
        <p key={missed.nth} className="toast missed" role="status">
          {missed.words} {offer && <button className="chip" onClick={() => {
            sheets.miss(null)
            offer.see()
          }}>{offer.button}</button>}
        </p>
      )}
    </Settled>
  )
}
