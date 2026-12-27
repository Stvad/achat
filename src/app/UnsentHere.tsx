import {useEffect, useState, useSyncExternalStore} from 'react'
import {save} from './save'
import {unsentHere, type HandOver, type Unsent} from './stayOpen'

/** On the screens that take the place of the app. What waits there to be sent and isn't on the device goes with this page. */
export const UnsentHere = () => {
  const all = useSyncExternalStore(unsentHere.subscribe, unsentHere.now)
  const [known, setKnown] = useState<ReadonlyMap<HandOver, Unsent | null>>(new Map())
  useEffect(() => {
    let gone = false
    // Each by itself: one that takes long doesn't hide the others.
    all.forEach(handOver => void handOver().catch(() => null).then(unsent => !gone && setKnown(before => new Map(before).set(handOver, unsent))))
    return () => { gone = true }
  }, [all])
  const waiting = all.flatMap(handOver => known.get(handOver) ?? [])
  return waiting.length > 0 && (
    <section className="unsent-here">
      <p role="alert">{waiting.length > 1 ? 'These weren’t sent, and they’re only in this page. Save them' : 'This wasn’t sent, and it’s only in this page. Save it'} before you go on or close achat.</p>
      <ul>
        {waiting.map(({name, file}, i) => <li key={i}><span>{name}</span><button className="chip" aria-label={`Save ${name}`} onClick={() => void save(file, file.name)}>Save</button></li>)}
      </ul>
    </section>
  )
}
