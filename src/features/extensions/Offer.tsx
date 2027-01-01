import {useEffect, useMemo, useState} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import {hrefNow, panelHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import {plainName} from '@/app/TrustSign'
import {useAttempt} from '../useAttempt'
import {WhoReads} from '../WhoReads'
import {InSteps} from './InSteps'
import {lookIn, offer, type Offered, type There} from './offering'
import {Code, NO_CODE, PANEL, Theirs} from './Shown'
import {Progress, useTransfer} from './transfer'
import {sizeOf} from '../../../shared/codeFile'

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
    room, there, isSending, transfer, error: asked === null ? '' : error,
    send: async (onSent: () => void) => {
      const from = hrefNow()
      setSending(true)
      await attempt(async () => {
        const {offered} = found!
        await offer(chat, extensions, about, offered, there!, act => transfer.follow(sizeOf(offered.source), act)) // as it was when they were told what happens
        onSent()
        if (hrefNow() === from) location.hash = panelHref(about.id, PANEL)
      })
      setSending(false)
    },
  }
}
type Offering = ReturnType<typeof useOffer>

/** `writer` is somebody else whose code it is, as far as achat knows. */
export const WhatHappens = ({offering: {room, there, error}, offered: {insteadOf}, writer}: {offering: Offering; offered: Offered; writer: string | null}) => {
  if (!there || !room) return !error && <p className="quiet" role="status">Looking at what this conversation has…</p>
  const {same, before, isAnother, unread} = there
  return (
    <>
      <p>{same ? 'This conversation has exactly this one already, so nothing is sent.'
        : before ? <><b>It takes the place of the one with this name that’s there</b>{before.by !== null && <>, by <Theirs text={before.by} /></>}. Whoever turned that on is asked again.</>
          : 'A line in the chat says that it’s there. Everyone can look at it, and turns it on for themselves or doesn’t.'}</p>
      <p>For you it’s on at once, and works only there.{insteadOf && ' The one that’s only yours goes, on all of your devices.'}</p>
      {isAnother && <p>This conversation has several with this name already. Yours is added as another one.</p>}
      {unread > 0 && <p>{unread === 1 ? 'One extension' : `${unread} extensions`} of this conversation couldn’t be read. If one of those has this name, there will be two.</p>}
      <p className="quiet">In a conversation an extension can do less than one that’s only yours. Its page there says what has no effect.</p>
      {!same && <>
        {writer !== null && <p>They see that you added it, and not that it’s from a message of <Theirs text={writer} />.</p>}
        <p>Read it first. Code can have private things in it, such as the name or the address of a conversation.</p>
        <p><WhoReads room={room} /></p>
      </>}
    </>
  )
}

export const OfferButton = ({offering: {isSending, there, send}, label = 'Offer it', onSent}: {offering: Offering; label?: string; onSent: () => void}) => (
  <button className="primary" disabled={isSending || !there} onClick={event => {
    dropSecondTap(event)
    void send(onSent)
  }}>{isSending ? 'One moment…' : label}</button>
)

type About = Omit<Offered, 'source'> & {writer: string | null; load: () => Promise<string | null>}
const Ready = ({roomId, about: {load, writer, ...about}, onOther, onSent}: {roomId: string; about: About; onOther: () => void; onSent: () => void}) => {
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
  const offering = useOffer(roomId, offered)
  const error = loading.error || offering.error
  return (
    <>
      {offered && <WhatHappens offering={offering} offered={offered} writer={writer} />}
      {offered && offering.there && <Code source={offered.source} />}
      <div className="sheet-end">
        {error && <p className="error" role="alert">{error}</p>}
        <Progress transfer={offering.transfer} />
        <div className="answers">
          <button className="secondary" disabled={offering.isSending} onClick={onOther}>Another conversation</button>
          <OfferButton offering={offering} onSent={onSent} />
        </div>
      </div>
    </>
  )
}

/** Moves an extension of one's own into a conversation, where each person decides about it. */
export const Offer = ({onClose, ...about}: About & {onClose: () => void}) => (
  <InSteps title="Offer it to a conversation" onClose={onClose}>{(roomId, onOther, close) => <Ready roomId={roomId} about={about} onOther={onOther} onSent={close} />}</InSteps>
)
