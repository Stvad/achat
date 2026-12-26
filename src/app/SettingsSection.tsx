import type {ReactNode} from 'react'
import {useStill} from './still'

/** One setting, or a few that belong together, on the Settings screen. One that comes late moves those
 *  below it, so it waits until nobody is tapping. */
export const SettingsSection = ({title, children}: {title: string; children: ReactNode}) => useStill(true, false) && (
  <section className="settings-section" aria-label={title}>
    <h3>{title}</h3>
    {children}
  </section>
)
