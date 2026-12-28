import {useEffect, useRef, useState} from 'react'
import {useChat, useChatData, useStill} from '@/app/context'
import {recoveryHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {When} from '@/app/When'
import type {Device, DeviceList} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {Comparing, DEVICES, type ComparingWords} from './Comparing'
import './devices.css'

const AT_FIRST = 5

/** Read again on coming back, for example from the server's page, and when `verified` or `unclear` changes or another device asks. `for`: the
 *  request that was there when it was read. */
const useDevices = (verified: boolean, asked: string | null, unclear: readonly string[]): (DeviceList & {for: string | null}) | 'failed' | null => {
  const {devices} = useChat()
  const [list, setList] = useState<ReturnType<typeof useDevices>>(null)
  useEffect(() => {
    let latest = 0
    const load = () => {
      const mine = ++latest
      devices.list().then(found => mine === latest && setList({...found, for: asked}), error => {
        console.warn('Your devices', error)
        // Not the last list: what it offers may no longer be safe.
        if (mine === latest) setList('failed')
      })
    }
    const lookAgain = () => document.visibilityState === 'visible' && load()
    load()
    const stop = devices.watch(load)
    document.addEventListener('visibilitychange', lookAgain)
    return () => {
      latest = -1
      stop()
      document.removeEventListener('visibilitychange', lookAgain)
    }
  }, [devices, verified, asked, unclear])
  return list
}

const PageLink = ({href, className, children}: {href: string; className?: string; children?: string}) =>
  <a className={className} href={href} target="_blank" rel="noreferrer noopener">{children}{new URL(href).host}</a>

const nameOf = ({name}: Device) => name || 'Unnamed device'

const Row = ({device, again, isUnclear, onVerify}: {device: Device; again: boolean; isUnclear: boolean; onVerify: () => void}) => {
  const {lastSeen, current, verified, canVerify, signOutPage} = device
  const name = nameOf(device)
  const [asked, setAsked] = useState(false)
  return (
    <li>
      <div className="device">
        <span className="device-about">
          <b>{name}</b>
          <small className="quiet">{current ? 'This device' : lastSeen ? <>Last used: <When at={lastSeen} /></> : 'Not known when it was last used'}</small>
          {verified === false && <small className="error">Not verified</small>}
        </span>
        <span className="choices">
          {canVerify && (again || !verified) && <button className="chip" aria-label={verified ? `Verify ${name} again` : `Verify ${name}`} onClick={onVerify}>{verified ? 'Verify again' : 'Verify'}</button>}
          {signOutPage && !asked && <button className="chip" aria-label={`Sign out ${name}`} onClick={() => setAsked(true)}>Sign out</button>}
        </span>
      </div>
      {isUnclear && <p role="status">You cancelled when it was nearly verified. It may count as verified all the same, and get your keys. If you’re not sure about it, sign it out{!signOutPage && ' there, or with another app such as Element'}.</p>}
      {signOutPage && asked && (
        <div className="device-sign-out">
          <p>Messages that only it can read will be lost. If you have it with you, sign out there instead. You finish this on your server’s page.</p>
          <span className="choices">
            <button className="chip" onClick={() => setAsked(false)}>Cancel</button>
            <PageLink className="chip" href={signOutPage}>Go on at </PageLink>
          </span>
        </div>
      )}
    </li>
  )
}

/** Why no other device can be signed out from here, if that's so, and what to do about a lost one. */
const WhyNot = ({hasKeys, page}: DeviceList) => {
  if (hasKeys && page) return null
  return (
    <>
      {hasKeys === false && <p className="quiet">You can’t sign out other devices from here yet, because one of them may hold the only copy of some keys. First <a href={recoveryHref}>get recovery working on this one</a>.</p>}
      {hasKeys && <p className="quiet">Your server has no page for signing out other devices. Sign out on the device itself.</p>}
      <p className="quiet">Is a phone lost or stolen? {page ? <>You can sign it out at once on <PageLink href={page} /></> : 'Another app, such as Element, can sign it out at once with your password'}. Messages that only that phone can read will be lost.</p>
    </>
  )
}

/** On the device that has the keys, and can tell which others are verified. */
const WORDS: ComparingWords = {...DEVICES, why: {...DEVICES.why, failed: 'That didn’t finish. The other device can still count as verified: “Your devices” says so. If you’re not sure about it, sign it out.'}}

/** Compares emoji with one device, until the sheet is closed. `isUnclear`: the person here had confirmed them, in this try or one before,
 *  and it never got to the end. The engine may have signed the other device all the same, and calling it off doesn't undo that. Null if it
 *  didn't get that far, which says nothing about one before. */
const Verify = ({device, onClose}: {device: Device; onClose: (isUnclear: boolean | null) => void}) => {
  const {verification} = useChat()
  const now = useChatData(chat => chat.verification.current(), [])
  const {error, attempt} = useAttempt()
  const start = () => void attempt(() => verification.start(device.id))
  const begin = useRef(start)
  const isUnclear = useRef<boolean | null>(null)
  const step = now?.step
  useEffect(() => {
    if (step === 'matched' || step === 'done') isUnclear.current = step === 'matched'
  }, [step])
  useEffect(() => {
    begin.current()
    return () => verification.stop()
  }, [verification])
  const name = nameOf(device)
  return (
    <Sheet label={`Verify ${name}`} onClose={() => onClose(isUnclear.current)}>
      {close => (now ? (
        <Comparing words={WORDS} now={now} again={start} close={close} done={`“${name}” is yours, and gets your keys from this device.`}
          waiting={<><h3 role="status">Waiting for “{name}”</h3><p>Go on there. If it’s not a device that you have with you, cancel this and sign it out.</p></>} />
      ) : error && <div className="comparing"><p className="error" role="alert">{error}</p><button className="secondary" onClick={start}>Try again</button></div>)}
    </Sheet>
  )
}

export const YourDevices = () => {
  const [verifying, setVerifying] = useState<Device | null>(null)
  /** The ids of those that may count as verified although a comparison was cancelled. */
  const [unclear, setUnclear] = useState<readonly string[]>([])
  const asked = useStill(useChatData(chat => {
    const request = chat.verification.asked()
    return request?.canVerify ? request.id : null
  }, []))
  const list = useStill(useDevices(useChatData(chat => chat.verification.current()?.step === 'done', []), asked, unclear))
  const [all, setAll] = useState(false)
  /** The request that isn't by any device that was never verified. */
  const [other, setOther] = useState<string | null>(null)
  if (!list) return null
  const sheet = verifying && (
    <Verify key={verifying.id} device={verifying} onClose={isUnclear => {
      setVerifying(null)
      if (isUnclear !== null) setUnclear(ids => [...ids.filter(id => id !== verifying.id), ...(isUnclear ? [verifying.id] : [])])
    }} />
  )
  if (list === 'failed') return <SettingsSection title="Your devices"><p className="quiet">Your devices can’t be shown right now. They need a connection.</p>{sheet}</SettingsSection>
  const {devices} = list
  // The one that asks can be verified already, if its keys never came. Nothing says which one it is, but it's probably new.
  const isAsked = asked !== null && list.for === asked
  const again = isAsked && (other === asked || !devices.some(({canVerify, verified}) => canVerify && !verified))
  return (
    <SettingsSection title="Your devices">
      <ul className="devices">{(all ? devices : devices.slice(0, AT_FIRST)).map(device => <Row key={device.id} device={device} again={again} isUnclear={unclear.includes(device.id)} onVerify={() => setVerifying(device)} />)}</ul>
      {isAsked && !again && devices.some(({canVerify, verified}) => canVerify && verified) && <button className="secondary" onClick={() => setOther(asked)}>It’s one that’s verified already</button>}
      {!all && devices.length > AT_FIRST && <button className="secondary" onClick={() => setAll(true)}>Show all {devices.length}</button>}
      {devices.length > 1 && <WhyNot {...list} />}
      {sheet}
    </SettingsSection>
  )
}
