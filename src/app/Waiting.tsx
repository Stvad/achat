import {useEffect, useState} from 'react'

const SLOW_MS = 15_000
/** Before that, nobody needs to read how far it is. */
const PROGRESS_MS = 1000

/** For what depends on the browser's storage or on the network, which can hang. Then only a fresh page helps. While the
 *  engine still arrives, that would only begin anew. */
export const Waiting = ({what, loaded = null}: {what: string; loaded?: number | null}) => {
  const [slow, setSlow] = useState(false)
  const [takesTime, setTakesTime] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setTakesTime(true), PROGRESS_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [loaded])
  return (
    <main className="gate">
      <p className="quiet">{takesTime && loaded !== null && loaded < 100 ? `Loading achat, ${loaded} %` : what}</p>
      {slow && <><p>This is taking longer than it should.</p><button className="primary" onClick={() => location.reload()}>Try again</button></>}
    </main>
  )
}
