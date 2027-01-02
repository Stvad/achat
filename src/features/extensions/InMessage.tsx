import {useEffect, useMemo, useState, type ReactNode} from 'react'
import {useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref, screenHref} from '@/app/route'
import type {ExtensionPicture, Fetching, Message, TrustIssue} from '@/chat/api'
import {inMB, LARGE} from '../../../shared/codeFile'
import {besidesQuotes, extensionsIn, isSameCode, isSameName, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {Back} from './Back'
import {inTime, SOON_MS} from './inTime'
import {fillIn, SCREEN} from './Own'
import {OFF, PANEL, Theirs} from './Shown'
import {InMessagePictures} from './Pictures'
import {Progress, useTransfer} from './transfer'
import {useCodes, useKnownRooms, useMayChange} from './useCodes'
import {standingOf} from './versions'
import {AnotherNow} from './VersionList'

/** What a message brings. */
interface Brought {
  name: string | null
  /** Whether code that the person has is the same. `code` is null if it isn't on this device. */
  isSame(hash: string, code: string | null): boolean
  /** Of a file only its name and hash are known until somebody wants to see it. */
  source: string | {size: number; load: (following: Fetching) => Promise<{source: string; trustIssue: TrustIssue | null}>}
}
const HEAVIER: readonly (TrustIssue['level'] | undefined)[] = [undefined, 'sign', 'note', 'warning']
/** The worse of what's known of the message on the screen and of the same as it was found with its file. */
const worse = (one: TrustIssue | null, other: TrustIssue | null) => (HEAVIER.indexOf(other?.level) > HEAVIER.indexOf(one?.level) ? other : one)
/** The one with this name that the person has, their own or one of a conversation, and what the message's code is to that.
 *  Undefined until that's known, and null if there's none. */
const useStanding = ({name, isSame}: Brought, message: Message) => {
  const {own} = useExtensions()
  /** Also while the conversation has another version, because theirs goes on. Not once it has none. */
  const inRooms = own.ofRooms.on().filter(carried => own.ofRooms.has(carried.roomId, carried) ?? true)
  const all = own.whole().filter(({name: its, carried, removed}) => (carried ? inRooms.includes(carried) : !removed && isSameName(its, name)))
  const codes = useCodes(all.map(({hash}) => hash))
  const named = codes ? all.filter(({carried, hash}) => !carried || isSameName(readClaims(codes.get(hash) ?? '').name, name)) : []
  useKnownRooms(named.flatMap(({carried}) => carried ?? []))
  const theirOwn = named.filter(({carried}) => !carried)
  const sameName = theirOwn.length ? theirOwn : named
  const isIt = ({hash}: {hash: string}) => isSame(hash, codes?.get(hash) ?? null)
  const same = named.find(isIt)
  const extension = same ?? (new Set(sameName.map(({hash}) => hash)).size === 1 ? sameName[0] : null) // with several versions, there's no telling which one this is a version of
  const may = useMayChange(extension?.carried && !same ? extension.carried.roomId : null)
  if (!all.length) return null
  if (!codes || may === undefined) return undefined
  if (!extension || !may) return null
  const {carried} = extension
  const standing = standingOf(isIt(extension), message, extension)
  const {kind} = carried ? own.ofRooms.state(carried.roomId, {...carried, addedBy: ''}) : own.state(extension.id)
  return standing === 'another' ? null : {extension, name: name!, state: kind, standing}
}

const WORDS = {same: 'You have this version', changed: 'You have this version, with your own changes', older: 'You have a newer version'}
const NOT_WORKING = ['slow', 'broken', 'failed']

const Version = ({brought, message, words}: {brought: Brought; message: Message; words: string}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const found = useStill(useStanding(brought, message))
  const {senderName, senderId, roomId, mine, sentAt, edited} = message
  const {busy, error, attempt} = useAttempt()
  /** Whoever goes elsewhere while a file is fetched stays there: that ends it. */
  const transfer = useTransfer()
  const open = (source: string, trustIssue: TrustIssue | null, pictures: readonly ExtensionPicture[]) => void fillIn(chat, own.list(), {
    source, pictures, here: roomId, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(words), original: source, sentAt, isMessageChanged: edited},
    updating: found?.extension.carried ? {roomId: found.extension.carried.roomId, id: found.extension.id} : undefined,
  })
  const {source} = brought
  const press = () => void attempt(async () => {
    const here = location.hash
    const [code, pictures] = await Promise.all([
      typeof source === 'string' ? {source, trustIssue: null} : transfer.follow(following => source.load({...following, most: source.size})),
      inTime(chat.extensionPictures.in(message), SOON_MS).catch(() => []),
    ])
    if (location.hash === here) open(code.source, worse(message.trustIssue, code.trustIssue), pictures)
  })
  const button = (label: ReactNode) => <button className="chip" disabled={busy} onClick={press}>{busy ? 'One moment…' : <>{label}{typeof source !== 'string' && source.size > LARGE && ` (${inMB(source.size)})`}</>}</button>
  const problem = <><Progress transfer={transfer} />{error && <span className="error" role="alert">{error}</span>}</>
  if (!found) return <p className="extension-version" data-unknown={found === undefined || undefined}>{button('Look at this extension')}{problem}</p>
  const {standing, state, name, extension: {carried, id}} = found
  const there = carried && <> in “<Theirs text={nameOf(carried.roomId)} />”</>
  if (standing === 'newer' || standing === 'unsure') return <p className="extension-version">{button(<>{standing === 'newer' ? 'Update' : 'Look at this version of'} “<Theirs text={name} />”{there}</>)}{problem}</p>
  const isSame = standing === 'same'
  const endsMore = own.answers.rooms(id).length > 0 // which only their page says
  return (
    <p className="extension-version">
      <span>{WORDS[standing]}{there}{isSame && OFF.includes(state) ? '. It’s off' : isSame && NOT_WORKING.includes(state) ? ', but it isn’t working' : ''}.</span>
      {!isSame ? button('Look at this one') : <a className="chip" href={carried ? panelHref(carried.roomId, PANEL) : screenHref(SCREEN)}>Open</a>}
      {isSame && !carried && !endsMore && <Back id={id} />}
      {problem}
    </p>
  )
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
      about => left || setFound(about && {name: about.name, isSame: hash => hash === about.hash, source: {size: about.size, load: following => extensionFiles.load(message, following)}}),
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
  const words = message.caption ?? ''
  const brought = useInFile(message)
  return brought && !extensionsIn(words).length && <><InMessagePictures message={message} /><Version brought={brought} message={message} words={words} /></>
}
const InText = ({message, message: {body}}: {message: Message}) => {
  const brought = useMemo((): Brought | null => {
    const [source, another] = extensionsIn(body)
    return source === undefined || another !== undefined ? null : {name: readClaims(source).name, isSame: (_, code) => code !== null && isSameCode(code, source), source}
  }, [body])
  return brought && <><InMessagePictures message={message} /><Version brought={brought} message={message} words={body} /></>
}

/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => (message.kind === 'm.file' ? <InFile message={message} /> : <><InText message={message} />{message.kind === 'm.notice' && <AnotherNow message={message} />}</>)
