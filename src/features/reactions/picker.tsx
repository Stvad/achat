import {useEffect, useState} from 'react'

const NotLoaded = () => <p className="pad">The other emoji couldn’t be loaded. <button className="chip" onClick={() => location.reload()}>Reload achat</button></p>

// The list of all emoji is most of this feature's size, so it has a file of its own.
type Picker = typeof import('./EmojiPicker').default
let loaded: Picker | undefined
export const loadPicker = async () => loaded ??= (await import('./EmojiPicker')).default

/** Not `lazy`: that shows its fallback the first time even if the file is there, and React then keeps it for 300 ms. */
export const EmojiPicker: Picker = props => {
  const [Shown, setShown] = useState<Picker | undefined>(() => loaded)
  useEffect(() => {
    if (!Shown) loadPicker().then(picker => setShown(() => picker), () => setShown(() => NotLoaded))
  }, [Shown])
  return Shown ? <Shown {...props} /> : <p className="quiet pad" aria-busy>Loading…</p>
}
