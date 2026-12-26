import type {ReactNode} from 'react'

/** One setting, or a few that belong together, on the Settings screen. */
export const SettingsSection = ({title, children}: {title: string; children: ReactNode}) => (
  <section className="settings-section" aria-label={title}>
    <h3>{title}</h3>
    {children}
  </section>
)
