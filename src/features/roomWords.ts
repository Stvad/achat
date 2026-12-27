import {roomWordsFacet} from '@/app/extensionPoints'

/** Under a room's name in the list. The later ones come first. */
export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
  roomWordsFacet.of({id: 'not-sent-yet', words: ({room, isLate}) => (isLate ? {label: 'Not sent yet', text: room.preview} : null)}),
]
