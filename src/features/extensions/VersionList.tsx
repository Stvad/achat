import {useEffect, useId, useRef, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import type {ExtensionAbout, RoomExtension} from '@/chat/api'
import {LARGE, Larger} from '../../../shared/codeFile'
import {isSameCode, isSameName, readClaims, versionBefore} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {Changes} from './Changes'
import {CodeId} from './ShowCodeId'
import {codeIdOf, shortOf} from './codeId'
import {inTime, SOON_MS} from './inTime'
import {Claim, Code, OFF, Theirs} from './Shown'
import * as texts from './texts'
import {Progress, useTransfer} from './transfer'
import {useCodeIds} from './useCodes'
import {momentOf} from './versions'
import {useWhoHas} from './WhoHas'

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
    const read = async () => {
      const about = await roomExtensions.look(roomId, {...extension, eventId})
      const source = about.source ?? await own.code(about.hash)
      return {...about, eventId, codeId: source === null ? null : await codeIdOf(source)}
    }
    return inTime(read(), SOON_MS)
  }
}
/** Back from the version that `extension` names, as far as each one proves which was before it. */
const useVersions = (roomId: string, extension: RoomExtension) => {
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
      const next = last ? await versionBefore(read, last) : await read(extension.eventId)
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
/** Whether the person has the code of a version, or had it before as far as this device knows. Their own count, too. And whether they have or had one in this chat that
 *  isn't among `found`, also from before it was removed and added again. Undefined until that's known. */
const useYours = (roomId: string, extension: RoomExtension, found: readonly Version[]) => {
  const {own} = useExtensions()
  const here = own.ofRooms.idOf(roomId, extension)
  const theirs = own.whole().filter(({id, carried}) => id === here || !carried)
  const inChat = own.whole().filter(each => each.hash && (each.id === here || (each.carried?.roomId === roomId && isSameName(own.nameOf(each), found[0]?.name ?? null))))
  const ids = useCodeIds([...theirs, ...inChat].map(({hash}) => hash))
  const isOn = ({id, carried}: typeof theirs[number]) => !OFF.includes((carried ? own.ofRooms.state(roomId, {...carried, addedBy: ''}) : own.state(id)).kind)
  const isIt = (its: string, {hash, codeId}: Version) => its === hash || (codeId !== null && ids?.get(its) === codeId)
  const isFound = (its: string) => found.some(version => isIt(its, version))
  const isOneMissing = inChat.some(({id, hash, came}) => !isFound(hash) || !isFound(own.previous(id)?.hash ?? hash) || came?.some(each => !found.some(({version}) => version === each.version)))
  const yoursOf = (one: Version): string => {
    const {hash, version} = one
    const same = theirs.filter(each => isIt(each.hash, one))
    if (same.length) return ` ${texts.youHaveThisOne}${same.some(isOn) ? '' : ` ${texts.itIsOff}`}`
    return theirs.some(({id, came}) => own.previous(id)?.hash === hash || came?.some(each => each.version === version)) ? ` ${texts.youHadThisOne}` : ''
  }
  return {yoursOf, isOneMissing: isOneMissing && !ids ? undefined : isOneMissing}
}

/** What one of them is shown with. `before` is the one below it, if the list goes on that far. */
interface InList {
  roomId: string
  extension: RoomExtension
  version: Version
  before: Version | undefined
  read: (eventId: string) => Promise<Version>
}
/** Only for looking. */
const Opened = ({roomId, extension, version, before: listed, read}: InList) => {
  const {roomExtensions} = useWholeChat()
  const {own} = useExtensions()
  const {busy, error, failure, attempt} = useAttempt()
  const transfer = useTransfer()
  const [found, setFound] = useState<{source: string; before: string | Error | null} | null>(null)
  const codeOf = async ({eventId, hash, version, source}: Version, most: number) => {
    const code = source ?? await own.code(hash)
    if (code !== null) return code
    const loaded = await transfer.follow(following => roomExtensions.load(roomId, {...extension, eventId}, {...following, most}))
    if (loaded.version !== version) throw new Error(texts.serverGivesOther)
    return loaded.source
  }
  const readBefore = async (most: number) => {
    const before = listed ?? await versionBefore(read, version)
    if (!before) throw new Error(texts.cannotBeFound)
    return codeOf(before, most)
  }
  const load = (most = LARGE) => attempt(async () => {
    const source = found?.source ?? await codeOf(version, most)
    setFound({source, before: version.isFirst ? null : await readBefore(most).catch((why: Error) => why)})
  })
  // Only the first time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const download = (why: unknown) => why instanceof Larger && <button className="chip" disabled={busy} onClick={() => void load(why.size)}>{texts.download}</button>
  const {trustIssue} = version
  const progress = <Progress transfer={transfer} />
  if (!found) return error ? <p className={failure!.thrown instanceof Larger ? 'quiet' : 'error'} role="alert">{error} {download(failure!.thrown)}</p> : <><p className="quiet" role="status">{texts.loading}</p>{progress}</>
  const {source, before} = found
  const {description} = readClaims(source)
  return (
    <>
      {description && <Claim title={texts.authorSays}>{description}</Claim>}
      {trustIssue && <p className={trustIssue.level === 'warning' ? 'error' : 'quiet'}>{trustIssue.text}. {texts.maybeSomebodyElse}</p>}
      {before instanceof Larger ? <p>{texts.notCompared} {before.message} {download(before)}</p>
        : before instanceof Error ? <p>{texts.cannotCompare}</p>
          : before !== null && (isSameCode(before, source) ? <p>{texts.sameCodeAsBefore}</p> : <Changes before={before} now={source} since={texts.versionBefore} />)}
      {progress}
      <Code source={source} isFolded />
      <CodeId source={source} here={{roomId, extension}} />
    </>
  )
}
/** `others` is how many have it on, besides oneself. */
const One = ({isNow, isOfChat, yours, others, ...inList}: InList & {isNow: boolean; isOfChat: boolean; yours: string; others: number}) => {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const {sentAt, writtenBy, writer, addedBy, codeId, trustIssue} = inList.version
  const moment = momentOf(sentAt) ?? texts.unknownDay
  return (
    <li>
      <div className="choices"><b id={id}>{moment}</b>{isOfChat && <small>{texts.chatsVersion}</small>}<button className="chip" aria-expanded={isOpen} aria-describedby={id} onClick={() => setOpen(!isOpen)}>{isOpen ? texts.hideVersion : texts.showVersion}</button></div>
      <p>{texts.sentBy} <Theirs text={writtenBy} />{writtenBy !== writer.id && <> <small className="quiet"><Theirs text={writer.id} /></small></>}.{trustIssue && <> <span className={trustIssue.level === 'warning' ? 'error' : 'quiet'}>{trustIssue.text}.</span></>}{isNow && addedBy !== null && <> <Theirs text={texts.accordingToServer(addedBy)} /></>}{yours && <b>{yours}</b>}{others > 0 && ` ${texts.onForOthers(others)}`}{codeId !== null && <small className="quiet"> {texts.codeId} <code>{shortOf(codeId)}</code></small>}</p>
      {isOpen && <div className="version"><Opened {...inList} /></div>}
    </li>
  )
}
const List = ({roomId, extension, ofChat}: {roomId: string; extension: RoomExtension; ofChat: string}) => {
  const who = useWhoHas(roomId, extension)
  const {found, end, isReading, more, read} = useVersions(roomId, extension)
  const {yoursOf, isOneMissing} = useYours(roomId, extension, found)
  const encrypted = useStill(useChatData(chat => chat.room(roomId)?.encrypted, [roomId]))
  const again = <button className="chip" onClick={() => void more()}>{texts.tryAgain}</button>
  return (
    <>
      {encrypted === false && <p className="quiet">{texts.notEncryptedSoUnsureOfAll}</p>}
      <ol className="versions" aria-label={texts.versions}>{found.map((version, nth) => <One key={nth} roomId={roomId} extension={extension} version={version} before={found[nth + 1]} isNow={nth === 0} isOfChat={version.eventId === ofChat} yours={yoursOf(version)} others={who?.on.get(version.eventId)?.filter(({me}) => !me).length ?? 0} read={read} />)}</ol>
      {isReading || (end === 'first' && isOneMissing === undefined) ? <p className="quiet" role="status">{texts.loading}</p>
        : end === 'first' ? <p className="quiet">{isOneMissing ? texts.yoursIsNotInList : texts.isFirst}</p>
          : end === null ? <div className="choices"><button className="chip" onClick={() => void more()}>{texts.showMore}</button></div>
            : <p className="quiet">{found.length ? texts.cannotFindBefore : texts.cannotReadNow} {end === 'failed' && again}</p>}
    </>
  )
}
/** The list begins with what the chat had when it was opened, and stays so while somebody reads it. */
export const Versions = ({roomId, extension}: {roomId: string; extension: RoomExtension}) => {
  const [from, setFrom] = useState<RoomExtension | null>(null)
  return (
    <>
      <div className="choices"><button className="chip" aria-expanded={from !== null} onClick={() => setFrom(from ? null : extension)}>{texts.versions}</button></div>
      {from && <List roomId={roomId} extension={from} ofChat={extension.eventId} />}
    </>
  )
}
