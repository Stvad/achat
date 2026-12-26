import type {Me} from '@/engine/recovery'
import {Boundary, Contributions} from './Boundary'
import {useFacet} from './context'
import {settingsFacet} from './extensionPoints'
import {RecoverySetting} from './recovery/RecoverySetting'
import {roomListHref, settingsHref} from './route'
import {ScreenFrame} from './ScreenView'
import './settings.css'
import {SettingsSection} from './SettingsSection'

/** Everyone who opens the app may have the source of the version they got (engine/README.md, License). */
const SOURCE = `https://github.com/Stvad/achat/tree/${__APP_VERSION__}`

/** Closes it too, because it stays in sight on a wide screen. */
export const SettingsLink = ({open}: {open: boolean}) => (
  <a href={open ? roomListHref : settingsHref} className="icon-button settings-link" aria-label={open ? 'Close settings' : 'Settings'} data-open={open || undefined}>
    <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="3.2" /><path d="M10.3 5.1L10.6 2.5L13.4 2.5L13.7 5.1L15.7 5.9L17.7 4.3L19.7 6.3L18.1 8.3L18.9 10.3L21.5 10.6L21.5 13.4L18.9 13.7L18.1 15.7L19.7 17.7L17.7 19.7L15.7 18.1L13.7 18.9L13.4 21.5L10.6 21.5L10.3 18.9L8.3 18.1L6.3 19.7L4.3 17.7L5.9 15.7L5.1 13.7L2.5 13.4L2.5 10.6L5.1 10.3L5.9 8.3L4.3 6.3L6.3 4.3L8.3 5.9z" /></svg>
  </a>
)

/** Not in `screensFacet`, because signing out has to work whatever the features do. */
export const Settings = ({me, onSignOut}: {me: Me; onSignOut: () => void}) => (
  <ScreenFrame title="Settings">
    <div className="settings">
      <Boundary fallback={null}><RecoverySetting me={me} /></Boundary>
      <Contributions items={useFacet(settingsFacet)} props={{}} />
      <SettingsSection title="Account">
        <p className="account">{me.session.user_id}</p>
        <button className="secondary" onClick={onSignOut}>Sign out</button>
      </SettingsSection>
      <SettingsSection title="About">
        <p className="quiet">Version {__APP_VERSION__} · <a href={SOURCE} target="_blank" rel="noreferrer noopener">Source code</a></p>
      </SettingsSection>
    </div>
  </ScreenFrame>
)
