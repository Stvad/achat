import {useCallback, useEffect, useState} from 'react'
import {useChat, useKept} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {SettingsSection} from '@/app/SettingsSection'
import type {Person} from '@/chat/api'
import './ownProfile.css'
import {useAttempt} from './useAttempt'

interface Written {
  name: string
}
const isWritten = ({name}: Partial<Written>) => typeof name === 'string'

/** Your own name and picture, as everyone sees them. */
const You = () => {
  const {people, ownProfile} = useChat()
  const [you, setYou] = useState<Person | null>(null)
  /** Null while it's as it was. */
  const [written, setWritten] = useKept<Written>('own-name', people.me, isWritten)
  const {busy, error, attempt} = useAttempt()
  const load = useCallback(async () => setYou(await people.profile(people.me)), [people])
  useEffect(() => { void attempt(load) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const setPicture = (picture: File | null) => void attempt(async () => {
    await ownProfile.setPicture(picture)
    await load()
  })
  const rename = () => void attempt(async () => {
    await ownProfile.rename(written!.name)
    setWritten(null)
    await load()
  })
  return (
    <SettingsSection title="You">
      {you && (
        <>
          <div className="own-profile">
            <Picture id={you.id} name={you.name} picture={you.picture} shape="person" size="large" />
            <span className="choices">
              <label className="chip">{you.picture ? 'Change picture' : 'Add a picture'}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={event => {
                  const [file] = event.target.files ?? []
                  event.target.value = '' // so that the same one can be picked again
                  if (file) setPicture(file)
                }} />
              </label>
              {you.picture && <button className="chip" disabled={busy} onClick={() => confirm('Remove your picture?') && setPicture(null)}>Remove</button>}
            </span>
          </div>
          <form className="own-name" onSubmit={event => {
            event.preventDefault()
            rename()
          }}>
            <label>Your name<input value={written?.name ?? you.name} autoComplete="nickname" onChange={event => setWritten(event.target.value === you.name ? null : {name: event.target.value})} /></label>
            {written && <button className="secondary" disabled={busy || !written.name.trim()}>Save</button>}
          </form>
          <p className="quiet">Anyone on Matrix can see both.</p>
        </>
      )}
      {busy && <p className="quiet" role="status">{you ? 'Saving…' : 'Loading…'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </SettingsSection>
  )
}

export const ownProfileFeature = [settingsFacet.of({id: 'you', Component: You}, {precedence: -2})]
