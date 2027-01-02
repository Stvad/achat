import {useEffect, useMemo, useState, type ReactNode} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref, screenHref} from '@/app/route'
import type {ExtensionAbout, Message, RoomExtension} from '@/chat/api'
import {extensionsIn, isSameCode, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {Back} from './Back'
import {cardOf, hasNameless, placesIn, type Card} from './card'
import {inTime} from './inTime'
import {lookHref} from './Look'
import {Pictures, useInMessagePictures} from './Pictures'
import {PANEL, SCREEN, stateOfTheirs, Theirs} from './Shown'
import {useCodes, useKnownRooms, useOpenedWith} from './useCodes'
import {AnotherNow} from './VersionList'

/** What a message brings. */
interface Brought {
  name: string
  /** Whether code that the person has is the same. `code` is null if it isn't on this device, and the answer if only that could tell. */
  isSame(hash: string, code: string | null): boolean | null
  /** The chat that has just this. */
  inChat?: string
}
/** Undefined until it's known. */
const useCard = ({name, isSame, inChat}: Brought, message: Message): Card | undefined => {
  const {own} = useExtensions()
  const places = placesIn(own, name)
  const codes = useCodes(places.map(({hash}) => hash))
  useKnownRooms(places.flatMap(({carried, isOn}) => (carried && isOn ? [carried] : [])))
  const isTheirs = places.some(({carried, isOn}) => !carried || isOn)
  const opened = useOpenedWith(isTheirs || inChat !== undefined ? null : name)
  const rooms = inChat === undefined ? opened : [inChat]
  if (!codes || !rooms) return undefined
  const ofOne = (id: string) => own.whole().find(each => each.id === id)
  return cardOf(places, message, {
    rooms, isSame: ({hash}) => isSame(hash, codes.get(hash) ?? null), fromOf: ({id}) => ofOne(id)?.from ?? null,
    stateOf: ({id, carried}) => (carried ? stateOfTheirs(own.ofRooms.state(carried.roomId, {...carried, addedBy: ''})) : own.state(id)).kind,
    isNameless: hasNameless(own),
  })
}

const IS = {on: '.', off: '. It’s off.', 'not working': ', but it isn’t working.'}
/** The same for everybody, whoever sent it. `look` is where somebody reads it. */
const Shown = ({brought, message, message: {roomId, eventId}, pictures, look}: {brought: Brought; message: Message; pictures: ReactNode; look: string | null}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const card = useStill(useCard(brought, message))
  const says = (words: ReactNode, button: string, href = look) => <><span>{words}</span>{href !== null && <a className="chip" href={href}>{button}</a>}</>
  /** Of one that they have, it's the page for all of their places, also where the chat has a page for this one. */
  const update = eventId === null ? null : lookHref(roomId, eventId)
  const line = () => {
    switch (card?.kind) {
      case 'same': {
        const {carried, id} = card.place
        // What else going back ends, only their page says.
        return <>{says(`You have this version${IS[card.is]}`, card.is === 'not working' ? 'Take a look' : 'Open', carried ? panelHref(carried.roomId, PANEL) : screenHref(SCREEN))}{!carried && !own.answers.rooms(id).length && <Back id={id} />}</>
      }
      case 'changed': return says('You have this version, with your own changes.', 'Compare', update)
      case 'another': return says('You have another version.', card.isOlder ? 'Compare' : 'See what changed', update)
      case 'there': return says(<>It’s in <Theirs text={nameOf(card.roomId)} />, but not on for you.</>, 'Take a look')
      case 'none': return says('You don’t have it.', 'Take a look')
      default: return says('achat can’t tell yet whether you have this.', 'Take a look')
    }
  }
  return (
    <div className="extension-card">
      {pictures}
      <b>“<Theirs text={brought.name} />”</b>
      <p className="extension-version" data-unknown={!card || undefined}>{line()}</p>
    </div>
  )
}
const InMessageCard = ({brought, message, message: {roomId, eventId}}: {brought: Brought; message: Message}) => {
  const [ref, pictures] = useInMessagePictures(message)
  return <div ref={ref}><Shown brought={brought} message={message} pictures={<Pictures pictures={pictures.slice(0, 1)} isSmall />} look={eventId === null ? null : lookHref(roomId, eventId)} /></div>
}

const [LOOK_MS, AGAIN_MS, LONGEST_WAIT_MS] = [20_000, 5000, 300_000]
/** The one that a message brings as a file, or null. */
const useInFile = (message: Message): Brought | null => {
  const {extensionFiles} = useWholeChat()
  const [found, setFound] = useState<Brought | null>(null)
  const {id, eventId} = message
  useEffect(() => {
    let left = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Again after a while, because achat may only have no connection yet. */
    const look = (waitMs: number) => void inTime(extensionFiles.in(message), LOOK_MS).then(
      about => left || setFound(about && {name: about.name, isSame: hash => hash === about.hash}),
      () => { if (!left) timer = setTimeout(look, waitMs, Math.min(2 * waitMs, LONGEST_WAIT_MS)) })
    look(AGAIN_MS)
    return () => {
      left = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extensionFiles, id, eventId])
  return found
}
const InFile = ({message}: {message: Message}) => {
  const brought = useInFile(message)
  return brought && !extensionsIn(message.caption ?? '').length && <InMessageCard brought={brought} message={message} />
}
const InText = ({message, message: {body}}: {message: Message}) => {
  const brought = useMemo((): Brought | null => {
    const [source, another] = extensionsIn(body)
    return source === undefined || another !== undefined ? null : {name: readClaims(source).name!, isSame: (_, code) => code === null ? null : isSameCode(code, source)}
  }, [body])
  return brought && <InMessageCard brought={brought} message={message} />
}

/** In the line that achat writes into a chat for an extension, as long as the chat has just this version. It's looked at on the chat's page. */
const InChat = ({message, message: {roomId, eventId}, id}: {message: Message; id: string}) => {
  const {roomExtensions} = useWholeChat()
  const now = useChatData(chat => chat.roomExtensions.list(roomId).find(each => each.id === id && each.eventId === eventId), [roomId, id, eventId])
  const [about, setAbout] = useState<{of: RoomExtension; found: ExtensionAbout} | null>(null)
  useEffect(() => {
    if (!now) return
    let left = false
    roomExtensions.look(roomId, now).then(found => left || setAbout({of: now, found}), (error: unknown) => console.warn('What a chat’s extension is couldn’t be read', error))
    return () => { left = true }
  }, [roomExtensions, roomId, now])
  if (!now || about?.of !== now || about.found.name === null) return null
  const {name, hash, pictures = []} = about.found
  return <Shown brought={{name, isSame: its => its === hash, inChat: roomId}} message={message} pictures={<Pictures pictures={pictures.slice(0, 1)} isSmall />} look={panelHref(roomId, PANEL)} />
}
const InNotice = ({message}: {message: Message}) => {
  const {roomExtensions} = useWholeChat()
  const {kind, roomId, eventId, body} = message
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    let left = false
    roomExtensions.putBy({kind, roomId, eventId, body}).then(found => left || setId(found), (error: unknown) => console.warn('Which extension a message is about isn’t known', error))
    return () => { left = true }
  }, [roomExtensions, kind, roomId, eventId, body])
  return id !== null && <><InChat message={message} id={id} /><AnotherNow message={message} id={id} /></>
}

/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => (message.kind === 'm.file' ? <InFile message={message} /> : <><InText message={message} />{message.kind === 'm.notice' && <InNotice message={message} />}</>)
