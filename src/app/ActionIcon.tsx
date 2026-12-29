import type {ActionIcon as Icon} from './extensionPoints'

export const ActionIcon = ({icon}: {icon: string | Icon}) =>
  typeof icon === 'object' ? <svg viewBox="0 0 24 24" aria-hidden><path d={icon.path} /></svg> : icon
