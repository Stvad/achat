import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
import {goInstead, messageHref, panelHref} from '@/app/route'
import type {Message, SharedItem, SharedKind, TrustIssue} from '@/chat/api'
import {documentName, linksShownIn} from '@/chat/words'
import {formatSize} from '../format'
import {Cover} from '../media/Cover'
import {useCovered} from '../media/covered'
import {useBlobUrl} from '../media/useBlobUrl'
import {PictureViewer} from '../media/Viewer'
import {Reach} from '../searchMessages'
import {useNearView} from '../useNearView'
import {createTurns} from './inTurn'
import {linkName} from './linkName'
import {useShared} from './pages'
import './shared.css'

const LIST = 'shared'
const PHOTO = 'shared-photo'

const KINDS: Record<SharedKind, {label: string; none: string}> = {
  photos: {label: 'Photos', none: 'No photos or videos yet.'},
  files: {label: 'Files', none: 'No files yet.'},
  links: {label: 'Links', none: 'No links yet.'},
}
const isKind = (written: string | null): written is SharedKind => written !== null && Object.hasOwn(KINDS, written)

const month = new Intl.DateTimeFormat([], {year: 'numeric', month: 'long'})
const day = new Intl.DateTimeFormat([], {year: 'numeric', month: 'short', day: 'numeric'})

/** Those of one month next to each other, in the order they come. */
export const byMonth = (items: readonly SharedItem[]): readonly {name: string; items: readonly SharedItem[]}[] => {
  const months: {name: string; items: SharedItem[]}[] = []
  for (const item of items) {
    const name = month.format(item.sentAt)
    if (months.at(-1)?.name !== name) months.push({name, items: []})
    months.at(-1)!.items.push(item)
  }
  return months
}

/** Someone who scrolls fast passes hundreds, and each can be a whole file. */
const inTurn = createTurns(6)

/** Only there while it's near, because it holds the whole file. */
const Preview = ({item}: {item: SharedItem}) => {
  const chat = useChat()
  const isThere = useRef(false)
  useEffect(() => {
    isThere.current = true
    return () => { isThere.current = false }
  }, [])
  const {url, error} = useBlobUrl(item.id, () => inTurn(() => chat.attachments.preview(item), () => isThere.current), {online: true})
  const [broken, setBroken] = useState(false)
  if (url && !broken) return <img src={url} alt="" draggable={false} onError={() => setBroken(true)} />
  return (broken || error) && <span className="quiet">{item.body}</span>
}

const Tile = ({item}: {item: SharedItem}) => {
  const {threads: {here}} = useChat()
  const [ref, near] = useNearView<HTMLAnchorElement>({leaves: true})
  const isVideo = item.kind === 'm.video'
  // Taking the cover off is for what it leads to: the large photo, or the video's message.
  const isCovered = useCovered(item, item.id)
  const what = isVideo ? 'video' : 'photo'
  return (
    <li>
      <a ref={ref} href={isVideo ? messageHref(item.roomId, item.eventId) : panelHref(item.roomId, PHOTO, item.id, here)} aria-label={`${isCovered ? `Hidden ${what}` : isVideo ? 'Video' : 'Photo'} from ${item.senderName}, ${day.format(item.sentAt)}`}>
        {near && (isCovered ? <Cover file={item} /> : <Preview item={item} />)}
        {isVideo && !isCovered && <span className="video-play"><svg viewBox="0 0 24 24" aria-hidden><path d="M8 4.8v14.4L19.5 12z" /></svg></span>}
      </a>
    </li>
  )
}

/** Two lines on a phone. */
const [LONGEST_NAME, OF_ITS_END] = [60, 19]
/** With its ending in sight, which says what kind of file it is. */
const shortened = (name: string) => {
  const chars = [...name]
  return chars.length > LONGEST_NAME ? `${chars.slice(0, LONGEST_NAME - OF_ITS_END - 1).join('')}…${chars.slice(-OF_ITS_END).join('')}` : name
}

/** Leads to the message, where one can save the file or follow the link, and where it stands if it can't be trusted. */
const Row = ({item: {roomId, eventId, body, links, attachment, senderName, sentAt}, message}: {item: SharedItem; message: Message | undefined}) => {
  // The engine lists a link behind a spoiler like any other. Only the message says, if it's loaded.
  const shown = message && linksShownIn(message)
  const names = attachment ? [shortened(documentName(body))] : [...new Set(links.map(link => linkName(link, !!shown?.has(link))))]
  return (
    <li>
      <a href={messageHref(roomId, eventId)}>
        {names.map(name => <span key={name} className="what">{name}</span>)}
        <small className="quiet">{[senderName, day.format(sentAt), ...(attachment?.size ? [formatSize(attachment.size)] : [])].join(' · ')}</small>
      </a>
    </li>
  )
}

/** Reads further back once someone gets here. Needs a new `key` for the next time. */
const End = ({grow}: {grow: () => void}) => {
  const [ref, near] = useNearView<HTMLParagraphElement>()
  useEffect(() => { if (near) grow() }, [near, grow])
  return <p className="quiet pad" ref={ref}>Loading more…</p>
}

const Failed = ({error, retry}: {error: string; retry: () => void}) => (
  <p className="error pad" role="alert">{error} <button className="chip" onClick={retry}>Try again</button></p>
)

export const List = ({roomId, kind}: {roomId: string; kind: SharedKind}) => {
  const page = useShared(roomId, kind)
  const messages = page?.messages
  const byId = useMemo(() => new Map(messages?.map(message => [message.eventId, message])), [messages])
  if (!page) return <p className="quiet pad">Loading…</p>
  const {items, more, depth, grow, error, retry} = page
  return (
    <>
      {byMonth(items).map(({name, items: those}) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul className={kind === 'photos' ? 'tiles' : 'rows'}>{those.map(item => (kind === 'photos' ? <Tile key={item.id} item={item} /> : <Row key={item.id} item={item} message={byId.get(item.eventId)} />))}</ul>
        </section>
      ))}
      {!items.length && !more && !error && <p className="quiet pad">{KINDS[kind].none}</p>}
      {error ? <Failed error={error} retry={retry} /> : more && <End key={depth} grow={grow} />}
    </>
  )
}

const places = new Map<string, number>()
/** Where someone was in each list, for when they come back from a photo or a message. */
const KeepsPlace = ({of, children}: {of: string; children: ReactNode}) => {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current!.scrollTop = places.get(of) ?? 0 }, [of])
  return <div className="shared-files" ref={ref} onScroll={({currentTarget}) => places.set(of, currentTarget.scrollTop)}>{children}</div>
}

const SharedPage = ({roomId, argument}: {roomId: string; argument: string | null}) => {
  const {threads: {here}} = useChat()
  const kind = isKind(argument) ? argument : 'photos'
  return (
    <KeepsPlace of={`${kind} ${roomId}`}>
      <div className="segments" role="radiogroup" aria-label="What to show">
        {(Object.keys(KINDS) as SharedKind[]).map(each => (
          // In place of the address before, so that going back leaves the page.
          <label key={each}><input type="radio" name="shared" checked={kind === each} onChange={() => goInstead(panelHref(roomId, LIST, each, here))} />{KINDS[each].label}</label>
        ))}
      </div>
      <Reach answered />
      <List roomId={roomId} kind={kind} />
    </KeepsPlace>
  )
}

/** All photos of the chat, not only those that are loaded in it. Each is a panel of its own, so nothing here is of the one before. */
const SharedPhoto = ({roomId, argument, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const chat = useChat()
  const page = useShared(roomId, 'photos')
  const photos = (page?.items ?? []).filter(({kind}) => kind === 'm.image').toReversed()
  const at = photos.findIndex(({id}) => id === argument)
  const {more = false, grow, error, retry} = page ?? {}
  // Also if it isn't there yet, as after opening its address anew.
  useEffect(() => { if (at <= 0 && more) grow?.() }, [at, more, grow])
  const photo = photos[at] as SharedItem | undefined
  const [trustIssue, setTrustIssue] = useState<TrustIssue | null>()
  const latest = useRef(photo)
  useEffect(() => void (latest.current = photo))
  const id = photo?.id
  useEffect(() => {
    if (id === undefined) return
    void chat.shared.trustIssue(latest.current!).then(setTrustIssue)
  }, [chat, id])
  if (!photo) {
    if (error) return <div className="viewer"><Failed error={error} retry={retry!} /></div>
    return <p className="quiet pad viewer">{!page || more ? 'Loading…' : 'This photo isn’t in the chat any more.'}</p>
  }
  return (
    <PictureViewer
      pictures={photos.map(item => ({...item, eventId: item.id, transactionId: null, caption: null, trustIssue}))}
      argument={argument} hrefOf={next => panelHref(roomId, PHOTO, next, chat.threads.here)} onClose={onClose}
    >
      <a className="chip" href={messageHref(roomId, photo.eventId)}>Show in chat</a>
    </PictureViewer>
  )
}

export const sharedFeature = [
  panelsFacet.of({id: LIST, title: 'Photos and files', fromAbout: true, beside: true, Component: SharedPage}),
  panelsFacet.of({id: PHOTO, title: 'Photo', under: LIST, Component: SharedPhoto}),
]
