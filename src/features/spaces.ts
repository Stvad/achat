import {roomFiltersFacet} from '@/app/extensionPoints'

export const spacesFeature = [
  roomFiltersFacet.of({id: 'spaces', choices: chat => chat.spaces.list().map(({id, name, roomIds}) => ({id, label: name, matches: room => roomIds.has(room.id)}))}),
]
