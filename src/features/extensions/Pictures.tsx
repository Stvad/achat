import {useEffect, useState, type CSSProperties} from 'react'
import {useSheets, useStill, useWholeChat} from '@/app/context'
import {Sheet, useOpened} from '@/app/Sheet'
import type {ExtensionPicture, Following, Message} from '@/chat/api'
import {useBlobUrl} from '../media/useBlobUrl'
import {useNearView} from '../useNearView'
import {plainly} from '../whom'
import {Theirs} from './Shown'
import './pictures.css'

const MOST_OF_ALT = 200

const One = ({picture, picture: {w, h, caption}, label, isSmall}: {picture: ExtensionPicture; label: string; isSmall: boolean}) => {
  const {extensionPictures} = useWholeChat()
  const [ref, isNear] = useNearView<HTMLLIElement>()
  const {url, error} = useBlobUrl(isNear ? picture.hash : null, () => extensionPictures.load(picture), {online: true})
  const [broken, setBroken] = useState<string | null>(null)
  const large = useOpened<true>()
  const isLost = error !== undefined || (url !== undefined && url === broken)
  return (
    <li ref={ref}>
      {isLost ? <p className="quiet">This picture couldn’t be loaded.</p>
        : <button aria-label={label} disabled={!url} style={{aspectRatio: `${w} / ${h}`, '--ratio': w / h} as CSSProperties} onClick={() => large.open(true)}>{url && <img src={url} alt={label} draggable={false} onError={() => setBroken(url)} />}</button>}
      {caption && !isSmall && <small><Theirs text={caption} /></small>}
      {large.what && url && <Sheet key={large.nth} label={label} wide onClose={large.close}>{close => <>
        <img className="extension-picture-large" src={url} alt={label} draggable={false} />
        <button className="secondary" onClick={close}>Close</button>
      </>}</Sheet>}
    </li>
  )
}

/** What the author shows of it, which can be anything. So it never stands among achat's own words, and is only ever drawn as a picture. With `isSmall` it's only the first. */
export const Pictures = ({pictures, isSmall = false}: {pictures: readonly ExtensionPicture[]; isSmall?: boolean}) => pictures.length > 0 && (
  <figure className="extension-pictures" data-small={isSmall || undefined}>
    <figcaption>Pictures from the author{pictures.some(({isEarlier}) => isEarlier) && <> <b>From an earlier version</b></>}</figcaption>
    <ul>{(isSmall ? pictures.slice(0, 1) : pictures).map((picture, i) => <One key={`${i} ${picture.hash}`} picture={picture} isSmall={isSmall} label={(picture.caption && plainly(picture.caption, MOST_OF_ALT)) || (isSmall ? 'Picture from the author' : `Picture ${i + 1} of ${pictures.length} from the author`)} />)}</ul>
  </figure>
)

/** Of a message that brings one. What it says of them has to be asked for, so only once somebody gets near `ref`. */
export const useInMessagePictures = (message: Message) => {
  const {extensionPictures} = useWholeChat()
  const [ref, isNear] = useNearView<HTMLDivElement>()
  const [found, setFound] = useState<readonly ExtensionPicture[]>([])
  const {id, eventId, body} = message
  useEffect(() => {
    if (!isNear) return
    let left = false
    extensionPictures.in(message).then(pictures => left || setFound(pictures), (error: unknown) => console.warn('Which pictures a message brings couldn’t be read', error))
    return () => { left = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extensionPictures, isNear, id, eventId, body])
  return [ref, useStill(found)] as const
}

/** Runs what sends them, and says afterwards, wherever the person is by then, which ones didn't go along. */
export const useLeftOut = () => {
  const sheets = useSheets()
  return async <T,>(send: (onLeftOut: NonNullable<Following['onLeftOut']>) => Promise<T>): Promise<T> => {
    const left: string[] = []
    const sent = await send(why => left.push(why))
    const words = left.includes('long') ? 'Sent without its pictures: the message would have been too long.'
      : left.length > 0 && `Sent without ${left.length === 1 ? 'one of its pictures' : `${left.length} of its pictures`}: achat couldn’t get or upload ${left.length === 1 ? 'it' : 'them'}.`
    if (words) sheets.miss({by: Symbol(), action: null, what: 'pictures', words})
    return sent
  }
}

export const SendPictures = ({isOn, disabled, onChange}: {isOn: boolean; disabled?: boolean; onChange: (isOn: boolean) => void}) => (
  <label className="send-pictures"><input type="checkbox" checked={isOn} disabled={disabled} onChange={event => onChange(event.target.checked)} />Send the pictures along</label>
)
