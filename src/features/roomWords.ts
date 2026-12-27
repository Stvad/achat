import {roomWordsFacet} from '@/app/extensionPoints'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
  roomWordsFacet.of({id: 'closed', words: ({room}) => (room.replaced ? {text: 'This chat is closed'} : null)}),
]
