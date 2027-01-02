import {useEffect, useMemo, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import {hrefNow, panelHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {plainName} from '@/app/TrustSign'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {JustChanged, lookIn, offer, type Offered, type There} from './offering'
import {Pictures, SendPictures, useLeftOut} from './Pictures'
import {CHECK_FIRST, Code, NO_CODE, PANEL, Theirs, timesInWords, UPDATES_YOURS} from './Shown'
import {Progress, useTransfer} from './transfer'
import {useElsewhere} from './useCodes'
import {momentOf} from './versions'

/** Finds out what offering this in that conversation will do, once for each `nth`: what's said is what will be done. Nothing while either is null. Afterwards it leads
 *  to the chat's page, if that's not where they are (`isThere`). */
export const useOffer = (roomId: string | null, offered: Offered | null, nth = 0, isThere = false) => {
  const chat = useWholeChat()
  const extensions = useExtensions()
  const room = useChatData(() => (roomId === null ? null : chat.room(roomId) ?? null), [chat, roomId])
  const about = {id: roomId ?? '', name: room ? plainName(room.name) : ''}
  const isAsking = roomId !== null && offered !== null
  /** How often what the chat has was other than they were told. Then they're told anew. */
  const [again, setAgain] = useState(0)
  const [changed, setChanged] = useState('')
  /** Another one for each question. Not its text, because code can have many MB. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const asked = useMemo(() => (isAsking ? {} : null), [isAsking, nth, again, roomId, offered?.name, offered?.source])
  const [found, setFound] = useState<{asked: object; there: There; offered: Offered} | null>(null)
  const {error, attempt} = useAttempt()
  const [isSending, setSending] = useState(false)
  const [sendsPictures, setSendsPictures] = useState(true)
  const transfer = useTransfer()
  const leftOut = useLeftOut()
  useEffect(() => {
    if (asked === null) return
    let left = false
    void attempt(async () => {
      try {
        const there = await lookIn(chat, about, offered!)
        if (!left) setFound({asked, there, offered: offered!})
      } catch (failure) {
        if (!left) throw failure
      }
    })
    return () => { left = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])
  const [chosen, setChosen] = useState<string | null>(null)
  const known = asked !== null && found?.asked === asked && room ? found.there : null
  const there = known && known.several.length ? {...known, before: known.several.find(({id}) => id === chosen) ?? null} : known
  return {
    room, there, choose: setChosen, isSending, sendsPictures, setSendsPictures, transfer, error: asked === null ? '' : error || changed,
    send: async (onSent: () => void) => {
      const from = hrefNow()
      setSending(true)
      setChanged('')
      await attempt(async () => {
        try {
          await offer(chat, extensions, about, {...found!.offered, pictures: offered!.pictures, sendsPictures}, there!, act => leftOut(onLeftOut => transfer.follow(following => act({...following, onLeftOut})))) // as it was when they were told what happens
        } catch (failure) {
          if (!(failure instanceof JustChanged)) throw failure
          setChanged(failure.message)
          return setAgain(again + 1)
        }
        onSent()
        if (!isThere && hrefNow() === from) location.hash = panelHref(about.id, PANEL)
      })
      setSending(false)
    },
  }
}
type Offering = ReturnType<typeof useOffer>

/** `writer` is somebody else whose code it is, as far as achat knows. */
export const WhatHappens = ({offering: {room, there, error, choose, isSending, sendsPictures, setSendsPictures}, offered: {name, source, pictures}, writer}: {offering: Offering; offered: Offered; writer: string | null}) => {
  const {own} = useExtensions()
  const elsewhere = useElsewhere(name, source, there?.before && room ? own.ofRooms.idOf(room.id, there.before) : undefined)
  if (!there || !room) return !error && <p className="quiet" role="status">Checking what this chat has…</p>
  const {same, before, several, unread} = there
  /** Only where the name doesn't tell them apart. */
  const dayOf = ({id, by, sentAt}: typeof several[number]) => {
    const moment = several.some(other => other.id !== id && other.by === by) ? momentOf(sentAt) : null
    return moment && ` on ${moment}`
  }
  return (
    <>
      {several.length > 0 && <fieldset disabled={isSending}>
        <legend>This chat has “<Theirs text={name} />” {timesInWords(several.length)}. Which one should this replace?</legend>
        {several.map(each => ({...each, day: dayOf(each)})).map(({id, by, day}) => <label key={id}><input type="radio" name="replaces" checked={before?.id === id} onChange={() => choose(id)} /><span>{by === null ? 'The one you shared' : <>The one shared by <Theirs text={by} /></>}{day}</span></label>)}
      </fieldset>}
      <p>{same ? 'This chat already has this version, so nothing is sent.'
        : before ? <><b>This replaces the version that’s there</b>{before.by !== null && <>, shared by <Theirs text={before.by} /></>}. Everyone who uses it is asked about the new one, except people who update without asking.</>
          : `The chat gets a message.${several.length ? '' : ' Each person decides whether to turn it on.'}`}</p>
      <p>For you it’s on there right away.{elsewhere === 'stays' ? ' Yours stays as it is.' : elsewhere && ` ${UPDATES_YOURS}`}</p>
      {unread > 0 && <p>achat can’t read {unread === 1 ? 'one of this chat’s extensions. If it’s' : `${unread} extensions in this chat. If one of them is`} “<Theirs text={name} />” too, the chat will have it twice.</p>}
      <p className="quiet">Some things work only in your own extensions. If this needs one of them, it won’t work in a chat. Its page there says what doesn’t work.</p>
      {!same && <>
        {writer !== null && <p>They’ll see that you shared it, but not that it came from <Theirs text={writer} />.</p>}
        {!!pictures?.length && <SendPictures isOn={sendsPictures} disabled={isSending} onChange={setSendsPictures} />}
        <p>{CHECK_FIRST}</p>
        <p><WhoReads room={room} what="All of this code" /></p>
      </>}
    </>
  )
}

export const OfferButton = ({offering: {isSending, there, send}, label = 'Share', onSent}: {offering: Offering; label?: string; onSent: () => void}) => (
  <button className="primary" disabled={isSending || !there || (there.several.length > 0 && !there.before)} onClick={event => {
    dropSecondTap(event)
    void send(onSent)
  }}>{isSending ? 'One moment…' : label}</button>
)

type About = Omit<Offered, 'source'> & {writer: string | null; load: () => Promise<string | null>}
const Ready = ({roomId, about: {load, writer, pictures, ...about}, onOther, onSent}: {roomId: string; about: About; onOther: () => void; onSent: () => void}) => {
  const [offered, setOffered] = useState<Offered | null>(null)
  const loading = useAttempt()
  const prepare = async () => {
    const source = await load()
    if (source === null) throw new Error(NO_CODE)
    setOffered({...about, source})
  }
  // Once: what's shown is what will be offered.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void loading.attempt(prepare), [])
  const withPictures = offered && {...offered, pictures}
  const offering = useOffer(roomId, withPictures)
  const error = loading.error || offering.error
  return (
    <>
      {pictures && <Pictures pictures={pictures} />}
      {withPictures && <WhatHappens offering={offering} offered={withPictures} writer={writer} />}
      {offered && offering.there && <Code source={offered.source} isFolded />}
      <div className="sheet-end">
        {error && <p className="error" role="alert">{error}</p>}
        <Progress transfer={offering.transfer} />
        <div className="answers">
          <button className="secondary" disabled={offering.isSending} onClick={onOther}>Another chat</button>
          <OfferButton offering={offering} onSent={onSent} />
        </div>
      </div>
    </>
  )
}

/** Shares an extension of one's own with a chat, where each person decides about it. Theirs stays where it is. */
export const Offer = ({onClose, ...about}: About & {onClose: () => void}) => (
  <InSteps title="Share with a chat" onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} about={about} onOther={onOther} onSent={close} />}</InSteps>
)
