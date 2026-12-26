import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import {formatWhen} from '@/app/dates'
import {recoveryHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import type {Device, DeviceList} from '@/chat/api'
import './devices.css'

const AT_FIRST = 5

/** Read again on coming back, for example from the server's page. */
const useDevices = (): DeviceList | 'failed' | null => {
  const {devices} = useChat()
  const [list, setList] = useState<DeviceList | 'failed' | null>(null)
  useEffect(() => {
    let latest = 0
    const load = () => {
      const mine = ++latest
      devices.list().then(found => mine === latest && setList(found), error => {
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
  }, [devices])
  return list
}

const PageLink = ({href, className, children}: {href: string; className?: string; children?: string}) =>
  <a className={className} href={href} target="_blank" rel="noreferrer noopener">{children}{new URL(href).host}</a>

const Row = ({device: {name, lastSeen, current, verified, signOutPage}}: {device: Device}) => {
  const [asked, setAsked] = useState(false)
  return (
    <li>
      <div className="device">
        <span className="device-about">
          <b>{name || 'Unnamed device'}</b>
          <small className="quiet">{current ? 'This device' : lastSeen ? `Last used ${formatWhen(lastSeen)}` : 'Not known when it was last used'}</small>
          {verified === false && <small className="error">Not verified</small>}
        </span>
        {signOutPage && !asked && <button className="chip" aria-label={`Sign out ${name || 'unnamed device'}`} onClick={() => setAsked(true)}>Sign out</button>}
      </div>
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

export const YourDevices = () => {
  const list = useDevices()
  const [all, setAll] = useState(false)
  if (!list) return null
  if (list === 'failed') return <SettingsSection title="Your devices"><p className="quiet">Your devices can’t be shown right now. They need a connection.</p></SettingsSection>
  const {devices} = list
  return (
    <SettingsSection title="Your devices">
      <ul className="devices">{(all ? devices : devices.slice(0, AT_FIRST)).map(device => <Row key={device.id} device={device} />)}</ul>
      {!all && devices.length > AT_FIRST && <button className="secondary" onClick={() => setAll(true)}>Show all {devices.length}</button>}
      {devices.length > 1 && <WhyNot {...list} />}
    </SettingsSection>
  )
}
