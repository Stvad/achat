import {useEffect, useMemo, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import {hrefNow, panelHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {plainName} from '@/app/TrustSign'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {lookIn, offer, type Offered, type There} from './offering'
import {Pictures, SendPictures} from './Pictures'
import {CHECK_FIRST, Code, NO_CODE, PANEL, Theirs} from './Shown'
import {Progress, useTransfer} from './transfer'
import {useElsewhere} from './useCodes'

/** Finds out what offering this in that conversation will do, once for each `nth`: what's said is what will be done. Nothing while either is null. Afterwards it leads
 *  to the chat's page, if that's not where they are (`isThere`). */
export const useOffer = (roomId: string | null, offered: Offered | null, nth = 0, isThere = false) => {
  const chat = useWholeChat()
  const extensions = useExtensions()
  const room = useChatData(() => (roomId === null ? null : chat.room(roomId) ?? null), [chat, roomId])
  const about = {id: roomId ?? '', name: room ? plainName(room.name) : ''}
  const isAsking = roomId !== null && offered !== null
  /** Another one for each question. Not its text, because code can have many MB. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const asked = useMemo(() => (isAsking ? {} : null), [isAsking, nth, roomId, offered?.name, offered?.source])
  const [found, setFound] = useState<{asked: object; there: There; offered: Offered} | null>(null)
  const {error, attempt} = useAttempt()
  const [isSending, setSending] = useState(false)
  const [sendsPictures, setSendsPictures] = useState(true)
  const transfer = useTransfer()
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
    room, there, choose: setChosen, isSending, sendsPictures, setSendsPictures, transfer, error: asked === null ? '' : error,
    send: async (onSent: () => void) => {
      const from = hrefNow()
      setSending(true)
      await attempt(async () => {
        await offer(chat, extensions, about, {...found!.offered, pictures: sendsPictures ? offered!.pictures : undefined}, there!, transfer.follow) // as it was when they were told what happens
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
  const {own, usesOwnOnly} = useExtensions()
  const elsewhere = useElsewhere(name, source, there?.before && room ? own.ofRooms.idOf(room.id, there.before) : undefined)
  const isLess = useMemo(() => usesOwnOnly(source), [usesOwnOnly, source])
  if (!there || !room) return !error && <p className="quiet" role="status">Checking what this chat has…</p>
  const {same, before, several, unread} = there
  return (
    <>
      {several.length > 0 && <fieldset disabled={isSending}>
        <legend>This chat has “<Theirs text={name} />” {several.length === 2 ? 'twice' : `${several.length} times`}. Which one should this replace?</legend>
        {several.map(({id, by}) => <label key={id}><input type="radio" name="replaces" checked={before?.id === id} onChange={() => choose(id)} /><span>{by === null ? 'The one you shared' : <>The one shared by <Theirs text={by} /></>}</span></label>)}
      </fieldset>}
      <p>{same ? 'This chat already has this version, so nothing is sent.'
        : before ? <><b>This replaces the version that’s there</b>{before.by !== null && <>, sent by <Theirs text={before.by} /></>}. Everyone who uses it is asked about the new one, except people who update without asking.</>
          : several.length ? 'The chat gets a message. Everyone who uses that one is asked.' : 'The chat gets a message. Each person decides whether to turn it on.'}</p>
      <p>For you it’s on there right away.{elsewhere === 'stays' ? ' Yours stays as it is.' : elsewhere && ' This updates yours, wherever you have it.'}</p>
      {unread > 0 && <p>achat can’t read {unread === 1 ? 'one of this chat’s extensions. If it’s' : `${unread} extensions in this chat. If one of them is`} “<Theirs text={name} />” too, the chat will have it twice.</p>}
      {isLess && <p>Part of this works only in your own extensions, and not in a chat’s. Its page there says what.</p>}
      {!same && <>
        {writer !== null && <p>They’ll see that you shared it, but not that it came from <Theirs text={writer} />.</p>}
        {!!pictures?.length && <SendPictures isOn={sendsPictures} disabled={isSending} onChange={setSendsPictures} />}
        <p>{CHECK_FIRST}</p>
        <p><WhoReads room={room} what="All of this code" /></p>
      </>}
    </>
  )
}

export const OfferButton = ({offering: {isSending, there, send}, onSent}: {offering: Offering; onSent: () => void}) => (
  <button className="primary" disabled={isSending || !there || (there.several.length > 0 && !there.before)} onClick={event => {
    dropSecondTap(event)
    void send(onSent)
  }}>{isSending ? 'One moment…' : 'Share'}</button>
)

type About = Omit<Offered, 'source'> & {writer: string | null; load: () => Promise<string | null>}
/** `back` is what the way back is called, and with `isThere` they're on the chat's page already. */
export const Ready = ({roomId, about: {load, writer, pictures, ...about}, back = 'Another chat', isThere, onOther, onSent}: {roomId: string; about: About; back?: string; isThere?: boolean; onOther: () => void; onSent: () => void}) => {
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
  const offering = useOffer(roomId, withPictures, 0, isThere)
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
          <button className="secondary" disabled={offering.isSending} onClick={onOther}>{back}</button>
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
