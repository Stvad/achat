import type {ChatApi} from '@/chat/api'
import {newMessagesFacet} from './extensionPoints'
import {createTogether} from './extensions/guard'
import type {Layers} from './extensions/layers'

/** Tells features and extensions of each new message. One that fails doesn't keep it from the others. Returns what ends it. */
export const passOnArrivals = (layers: Pick<Layers, 'read'>, chat: Pick<ChatApi, 'arrivals'>): (() => void) => {
  const atOnce = createTogether()
  return chat.arrivals.watch(arrival => atOnce(() => {
    for (const {hear} of layers.read(newMessagesFacet, arrival.roomId)) {
      try {
        hear(arrival)
      } catch (error) {
        console.warn('A feature couldn’t take in a new message', error)
      }
    }
  }))
}
