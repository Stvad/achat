import {messageGroupsFacet} from '@/app/extensionPoints'

const PAUSE_MS = 5 * 60_000

export const groupingFeature = [
  messageGroupsFacet.of({id: 'after-a-pause', begins: (previous, message) => message.sentAt - previous.sentAt > PAUSE_MS}),
]
