import {ActionIcon} from './ActionIcon'
import type {Mark} from './extensionPoints'
import './mark.css'

export const MarkSign = ({mark: {icon, label, isStrong}}: {mark: Mark}) =>
  <span className="mark" role="img" aria-label={label} title={label} data-strong={isStrong || undefined}><ActionIcon icon={icon} /></span>
