import {useEffect, useRef, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {formatDate, formatTime} from '@/app/dates'
import {panelHref} from '@/app/route'
import {useLasting} from '@/app/useLasting'
import type {ExtensionAbout, Message, RoomExtension} from '@/chat/api'
import {LARGE, Larger} from '../../../shared/codeFile'
import {isSameCode, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {Changes} from './Changes'
import {allOf, codeIdOf, shortOf} from './codeId'
import {inTime, SOON_MS} from './inTime'
import {Claim, Code, isInUse, OFF, PANEL, Theirs} from './Shown'
import {Progress, useTransfer} from './transfer'
import {useCodeIds, useKnownRooms} from './useCodes'
import {isPlausible} from './versions'

/** Undefined until it's known. */
const useCodeIdOf = (source: string): string | undefined => {
  const [found, setFound] = useState<{source: string; id: string} | null>(null)
  useEffect(() => {
    let left = false
    void codeIdOf(source).then(id => left || setFound({source, id}))
    return () => { left = true }
  }, [source])
  return found?.source === source ? found.id : undefined
}
/** Which of the chats where the person has one on have this code, and whether what they have on for `extension` is other code. */
const useSameCode = (id: string | undefined, here: {roomId: string; extension: RoomExtension} | undefined) => {
  const {own} = useExtensions()
  const {rooms} = useRoomNames()
  const on = own.ofRooms.on()
  const all = own.whole().filter(({carried}) => carried && on.includes(carried) && rooms.some(room => room.id === carried.roomId))
  const ids = useCodeIds(all.map(({hash}) => hash))
  const idOf = ({hash}: {hash: string}) => ids?.get(hash) ?? null
  const same = all.filter(each => id !== undefined && idOf(each) === id && each.carried!.roomId !== here?.roomId).map(({carried}) => carried!)
  useKnownRooms(same)
  const yours = here && all.find(each => each.id === own.ofRooms.idOf(here.roomId, here.extension))
  const itsId = yours ? idOf(yours) : null
  return {
    rooms: [...new Set(same.filter(carried => own.ofRooms.now(carried).eventId === carried.eventId).map(({roomId}) => roomId))],
    isOther: id !== undefined && itsId !== null && itsId !== id,
  }
}
/** For comparing with somebody else, beside the code. achat itself compares all of it. `here` is where that code is from. */
export const CodeId = ({source, here}: {source: string; here?: {roomId: string; extension: RoomExtension}}) => {
  const id = useCodeIdOf(source)
  const {nameOf} = useRoomNames()
  const [isAll, setAll] = useState(false)
  const {rooms, isOther} = useStill(useSameCode(id, here))
  return ( // it takes its room before it's known, or the buttons below would move
    <div className="code-id quiet">
      <p>Code ID <code>{id === undefined ? '…' : isAll ? allOf(id) : shortOf(id)}</code> <button className="chip" disabled={id === undefined} aria-expanded={isAll} onClick={() => setAll(!isAll)}>{isAll ? 'Show less' : 'Show all'}</button></p>
      <p>If somebody else’s is different, their code is different.</p>
      {rooms.length > 0 && <p>The same code as in <Theirs text={rooms.map(nameOf).join(', ')} />.</p>}
      {isOther && <p>Different code from yours.</p>}
    </div>
  )
}

interface Version extends ExtensionAbout {
  eventId: string
  /** Null for a file that nobody has asked for yet. */
  codeId: string | null
}
const MOST_AT_ONCE = 10
/** `lost`: there may be others before, and nobody can say which. `failed`: the next one couldn't be read, which can be different in a moment. */
type End = 'first' | 'lost' | 'failed'

const useRead = (roomId: string, extension: RoomExtension) => {
  const {roomExtensions} = useWholeChat()
  const {own} = useExtensions()
  /** What's in the message itself costs nothing more. A file is fetched only once somebody wants to see it. */
  return (eventId: string): Promise<Version> => {
    const message = {...extension, eventId}
    const read = async () => {
      const {about, source} = await roomExtensions.load(roomId, message, {most: 0}).then(({source, ...about}) => ({about, source}), async (why: unknown) => {
        if (!(why instanceof Larger)) throw why
        const about = await roomExtensions.look(roomId, message)
        return {about, source: await own.code(about.hash)}
      })
      return {...about, eventId, codeId: source === null ? null : await codeIdOf(source)}
    }
    return inTime(read(), SOON_MS)
  }
}
/** Back from the version that `extension` names, as far as each one proves which was before it. */
const useVersions = (roomId: string, extension: RoomExtension) => {
  const {own} = useExtensions()
  const read = useRead(roomId, extension)
  const [found, setFound] = useState<readonly Version[]>([])
  const [end, setEnd] = useState<End | null>(null)
  const [isReading, setReading] = useState(true)
  const isGone = useRef(false)
  const findMore = async (): Promise<End | null> => {
    const all = [...found]
    for (let n = 0; !isGone.current; n++) {
      const last = all.at(-1)
      if (last?.after === null) return last.isFirst ? 'first' : 'lost'
      if (n === MOST_AT_ONCE) break
      const next = last ? await own.ofRooms.versionBefore(read, last) : await read(extension.eventId)
      if (!next) return 'lost'
      all.push(next)
      setFound([...all])
    }
    return null
  }
  const more = async () => {
    setReading(true)
    setEnd(await findMore().catch((why: unknown) => {
      console.warn('A version of an extension couldn’t be read', why)
      return 'failed' as const
    }))
    setReading(false)
  }
  useEffect(() => {
    isGone.current = false
    void more()
    return () => { isGone.current = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return {...useStill({found, end, isReading}), more, read}
}
/** Whether the person has the code of a version, or had it before as far as this device knows. Their own count, too. */
const useYours = (roomId: string, extension: RoomExtension) => {
  const {own} = useExtensions()
  const here = own.ofRooms.idOf(roomId, extension)
  const theirs = own.whole().filter(({id, carried}) => id === here || !carried)
  const ids = useCodeIds(theirs.map(({hash}) => hash))
  const isOn = ({id, carried}: typeof theirs[number]) => !OFF.includes((carried ? own.ofRooms.state(roomId, {...carried, addedBy: ''}) : own.state(id)).kind)
  return ({hash, version, codeId}: Version): string => {
    const same = theirs.filter(each => each.hash === hash || (codeId !== null && ids?.get(each.hash) === codeId))
    if (same.length) return ` You have this one.${same.some(isOn) ? '' : ' It’s off.'}`
    return theirs.some(({id, came}) => own.previous(id)?.hash === hash || came?.some(each => each.version === version)) ? ' You had this one before.' : ''
  }
}

/** Only for looking. */
const Opened = ({roomId, extension, version, read}: {roomId: string; extension: RoomExtension; version: Version; read: (eventId: string) => Promise<Version>}) => {
  const {roomExtensions} = useWholeChat()
  const {own} = useExtensions()
  const {busy, error, failure, attempt} = useAttempt()
  const transfer = useTransfer()
  const [found, setFound] = useState<{source: string; before: string | Error | null} | null>(null)
  const codeOf = async ({eventId, hash, version}: Version, most: number) => {
    const code = await own.code(hash)
    if (code !== null) return code
    const loaded = await transfer.follow(following => roomExtensions.load(roomId, {...extension, eventId}, {...following, most}))
    if (loaded.version !== version) throw new Error('The server now gives other code for this.')
    return loaded.source
  }
  const readBefore = async (most: number) => {
    const before = await own.ofRooms.versionBefore(read, version)
    if (!before) throw new Error('It can’t be found.')
    return codeOf(before, most)
  }
  const load = (most = LARGE) => attempt(async () => {
    const source = found?.source ?? await codeOf(version, most)
    setFound({source, before: version.isFirst ? null : await readBefore(most).catch((why: Error) => why)})
  })
  // Only the first time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const download = (why: unknown) => why instanceof Larger && <button className="chip" disabled={busy} onClick={() => void load(why.size)}>Download</button>
  const {trustIssue} = version
  const progress = <Progress transfer={transfer} />
  if (!found) return error ? <p className={failure!.thrown instanceof Larger ? 'quiet' : 'error'} role="alert">{error} {download(failure!.thrown)}</p> : <><p className="quiet" role="status">Loading…</p>{progress}</>
  const {source, before} = found
  const {description} = readClaims(source)
  return (
    <>
      {description && <Claim title="What the author says">{description}</Claim>}
      {trustIssue && <p className={trustIssue.level === 'warning' ? 'error' : 'quiet'}>{trustIssue.text}. Someone else could have written this, including the code.</p>}
      {before instanceof Larger ? <p>achat hasn’t compared it with the version before. {before.message} {download(before)}</p>
        : before instanceof Error ? <p>achat can’t show what changed, because it can’t read the version before.</p>
          : before !== null && (isSameCode(before, source) ? <p>It has the same code as the version before.</p> : <Changes before={before} now={source} since="the version before" />)}
      {progress}
      <Code source={source} isFolded />
      <CodeId source={source} here={{roomId, extension}} />
    </>
  )
}
const One = ({roomId, extension, version, isNow, yours, read}: {roomId: string; extension: RoomExtension; version: Version; isNow: boolean; yours: string; read: (eventId: string) => Promise<Version>}) => {
  const [isOpen, setOpen] = useState(false)
  const {sentAt, writtenBy, writer, addedBy, codeId} = version
  return (
    <li>
      <div className="choices"><button className="chip" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isPlausible(sentAt) ? `${formatDate(sentAt, Date.now())}, ${formatTime(sentAt)}` : 'On an unknown day'}</button></div>
      <p>Sent by <Theirs text={writtenBy} /> <small className="quiet"><Theirs text={writer.id} /></small>.{isNow && addedBy !== null && <> According to the server, <Theirs text={addedBy} /> shared it here.</>}{yours && <b>{yours}</b>}{codeId !== null && <> Code ID <code>{shortOf(codeId)}</code></>}</p>
      {isOpen && <div className="version"><Opened roomId={roomId} extension={extension} version={version} read={read} /></div>}
    </li>
  )
}
const List = ({roomId, extension}: {roomId: string; extension: RoomExtension}) => {
  const {found, end, isReading, more, read} = useVersions(roomId, extension)
  const yoursOf = useYours(roomId, extension)
  const again = <button className="chip" onClick={() => void more()}>Try again</button>
  return (
    <>
      <ol className="versions" aria-label="Versions">{found.map((version, nth) => <One key={nth} roomId={roomId} extension={extension} version={version} isNow={nth === 0} yours={yoursOf(version)} read={read} />)}</ol>
      {isReading ? <p className="quiet" role="status">Loading…</p>
        : end === 'first' ? <p className="quiet">That’s the first one.</p>
          : end === null ? <div className="choices"><button className="chip" onClick={() => void more()}>Show more</button></div>
            : <p className="quiet">achat can’t {found.length ? 'find the ones before' : 'read the version that this chat has'}. {end === 'failed' && again}</p>}
    </>
  )
}
/** The list begins with what the chat had when it was opened, and stays so while somebody reads it. */
export const Versions = ({roomId, extension}: {roomId: string; extension: RoomExtension}) => {
  const [from, setFrom] = useState<RoomExtension | null>(null)
  return (
    <>
      <div className="choices"><button className="chip" aria-expanded={from !== null} onClick={() => setFrom(from ? null : extension)}>Versions</button></div>
      {from && <List roomId={roomId} extension={from} />}
    </>
  )
}

/** A new version is sent first, and only then the chat is told that it has it. So what has just been sent isn't called another one right away. */
const [JUST_SENT_MS, UNTIL_TOLD_MS] = [60_000, 5000]
/** Under the message of a version that isn't the chat's any more. Never that the other one is newer: nobody has looked at how they follow each other. */
export const AnotherNow = ({message}: {message: Message}) => {
  const {roomExtensions} = useWholeChat()
  const {own} = useExtensions()
  const {kind, roomId, eventId, body, sentAt} = message
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    let left = false
    roomExtensions.putBy({kind, roomId, eventId, body}).then(found => left || setId(found), error => console.warn('Which extension a message is about isn’t known', error))
    return () => { left = true }
  }, [roomExtensions, kind, roomId, eventId, body])
  const now = useChatData(chat => (id === null ? undefined : chat.roomExtensions.list(roomId).find(each => each.id === id)), [roomId, id])
  const isAnother = useLasting(now !== undefined && now.eventId !== eventId, Date.now() - sentAt < JUST_SENT_MS ? UNTIL_TOLD_MS : 0)
  if (!now || !isAnother) return null
  const state = own.ofRooms.state(roomId, now)
  const hasIt = isInUse(state) && own.whole().find(each => each.id === own.ofRooms.idOf(roomId, now))?.carried?.eventId === now.eventId
  return <p className="extension-version"><span>This chat has another version now.{hasIt && ' You have that one.'}</span><a className="chip" href={panelHref(roomId, PANEL)}>{['new', 'changed'].includes(state.kind) ? 'Take a look' : 'Open'}</a></p>
}
