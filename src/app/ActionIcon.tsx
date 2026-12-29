import type {IconOutline} from './extensionPoints'

export const ActionIcon = ({icon}: {icon: string | IconOutline}) =>
  typeof icon === 'object' ? <svg viewBox="0 0 24 24" aria-hidden><path d={icon.path} /></svg> : icon
