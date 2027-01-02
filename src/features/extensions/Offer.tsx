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

/** Finds out what offering this in that conversation will do, once for each `nth`: what's said is what will be done. Nothing while either is null. */
export const useOffer = (roomId: string | null, offered: Offered | null, nth = 0) => {
  const chat = useWholeChat()
  const extensions = useExtensions()
  const room = useChatData(() => (roomId === null ? null : chat.room(roomId) ?? null), [chat, roomId])
  const about = {id: roomId ?? '', name: room ? plainName(room.name) : ''}
  const isAsking = roomId !== null && offered !== null
  /** Another one for each question. Not its text, because code can have many MB. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const asked = useMemo(() => (isAsking ? {} : null), [isAsking, nth, roomId, offered?.name, offered?.source, offered?.insteadOf?.id])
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
  const there = asked !== null && found?.asked === asked && room ? found.there : null
  return {
    room, there, isSending, sendsPictures, setSendsPictures, transfer, error: asked === null ? '' : error,
    send: async (onSent: () => void) => {
      const from = hrefNow()
      setSending(true)
      await attempt(async () => {
        await offer(chat, extensions, about, {...found!.offered, pictures: sendsPictures ? offered!.pictures : undefined}, there!, transfer.follow) // as it was when they were told what happens
        onSent()
        if (hrefNow() === from) location.hash = panelHref(about.id, PANEL)
      })
      setSending(false)
    },
  }
}
type Offering = ReturnType<typeof useOffer>

/** `writer` is somebody else whose code it is, as far as achat knows. */
export const WhatHappens = ({offering: {room, there, error, isSending, sendsPictures, setSendsPictures}, offered: {name, insteadOf, pictures}, writer}: {offering: Offering; offered: Offered; writer: string | null}) => {
  if (!there || !room) return !error && <p className="quiet" role="status">Checking what this chat has…</p>
  const {same, before, isAnother, unread} = there
  return (
    <>
      <p>{same ? 'This chat already has this version, so nothing is sent.'
        : before ? <><b>This replaces the version that’s there</b>{before.by !== null && <>, sent by <Theirs text={before.by} /></>}. Everyone who uses it is asked about the new one, except people who update without asking.</>
          : 'The chat gets a message. Each person decides whether to turn it on.'}</p>
      <p>For you it’s on at once, and works only there.{insteadOf && ' The one that’s only yours goes, on all of your devices.'}</p>
      {isAnother && <p>This chat has several with this name already. Yours is added as another one.</p>}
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
  <button className="primary" disabled={isSending || !there} onClick={event => {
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

/** Moves an extension of one's own into a conversation, where each person decides about it. */
export const Offer = ({onClose, ...about}: About & {onClose: () => void}) => (
  <InSteps title="Share with a chat" onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} about={about} onOther={onOther} onSent={close} />}</InSteps>
)
