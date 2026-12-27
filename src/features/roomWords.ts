import {roomWordsFacet} from '@/app/extensionPoints'

export const roomWordsFeature = [
  roomWordsFacet.of({id: 'newest-message', words: ({room}) => ({text: room.preview})}),
]
