import {roomWordsFacet} from '@/app/extensionPoints'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
  roomWordsFacet.of({id: 'goes-on', words: ({room}) => (room.replaced ? {text: 'Goes on in a new room'} : null)}),
]
