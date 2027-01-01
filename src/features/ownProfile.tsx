import {useEffect, useState} from 'react'
import {useAsk} from '@/app/ask'
import {useChat, useChatData, useKept, useStill} from '@/app/context'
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

/** What failed is in `ownProfile.saving`, where it also waits for someone who has left Settings. */
const seenThere = () => {}

const YourPicture = ({you, busy}: {you: Person; busy: boolean}) => {
  const {ownProfile} = useChat()
  const ask = useAsk()
  const set = (picture: File | null) => void ownProfile.setPicture(picture).catch(seenThere)
  return (
    <div className="own-profile">
      <Picture id={you.id} name={you.name} picture={you.picture} shape="person" size="large" />
      <span className="choices">
        <label className="chip">{you.picture ? 'Change picture' : 'Add a picture'}
          {/* Not `disabled`, which would take the focus away. */}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-disabled={busy} onClick={event => busy && event.preventDefault()} onChange={event => {
            const [file] = event.target.files ?? []
            event.target.value = '' // so that the same one can be picked again
            if (file) set(file)
          }} />
        </label>
        {you.picture && <button className="chip" disabled={busy} onClick={() => void ask({title: 'Remove your picture?', about: ['Then nobody sees it any more, not in other Matrix apps either.'], yes: 'Remove picture'}).then(yes => yes && set(null))}>Remove</button>}
      </span>
    </div>
  )
}

const YourName = ({you, busy}: {you: Person; busy: boolean}) => {
  const {ownProfile} = useChat()
  const [written, setWritten] = useKept<Written>('own-name', you.id, isWritten)
  const isSaved = written?.name.trim() === you.name
  useEffect(() => { if (isSaved) setWritten(null) }, [isSaved, setWritten])
  const isNew = !!written?.name.trim() && !isSaved
  return (
    <form className="own-name" onSubmit={event => {
      event.preventDefault()
      if (isNew && !busy) void ownProfile.rename(written!.name).catch(seenThere)
    }}>
      <label>Your name<input value={written?.name ?? you.name} readOnly={busy} autoComplete="nickname" onChange={event => setWritten({name: event.target.value})} /></label>
      {written && !isSaved && <button className="secondary" disabled={busy || !isNew}>Save</button>}
    </form>
  )
}

/** Your own name and picture, as everyone sees them. */
const You = () => {
  const {ownProfile} = useChat()
  const you = useStill(useChatData(chat => chat.ownProfile.current(), []))
  const saving = useStill(useChatData(chat => chat.ownProfile.saving(), []))
  const {attempt, ...loading} = useAttempt()
  const {busy, error} = useStill(loading)
  const [tries, setTries] = useState(0)
  useEffect(() => { void attempt(ownProfile.load) }, [ownProfile, tries]) // eslint-disable-line react-hooks/exhaustive-deps
  const problem = saving.error || (!you && error)
  return (
    <SettingsSection title="You">
      {you && (
        <>
          <YourPicture you={you} busy={saving.now} />
          <YourName you={you} busy={saving.now} />
          <p className="quiet">Anyone on Matrix can see both. If you have another name or picture in one room, this may replace it.</p>
        </>
      )}
      {(saving.now || (busy && !you)) && <p className="quiet" role="status">{saving.now ? 'Saving…' : 'Loading…'}</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      {!you && error && <button className="secondary" onClick={() => setTries(tries + 1)}>Try again</button>}
    </SettingsSection>
  )
}

export const ownProfileFeature = [settingsFacet.of({id: 'you', Component: You}, {precedence: -2})]
