import type {ChatApi} from '@/chat/api'
import {newMessagesFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'

/** Tells features and extensions of each new message. One that fails doesn't keep it from the others. `count` throws when
 *  there were too many answers in that room. Returns what ends it. */
export const passOnArrivals = (layers: Pick<Layers, 'read'>, {arrivals, answers}: Pick<ChatApi, 'arrivals' | 'answers'>, count: (roomId: string) => void): (() => void) => arrivals.watch(arrival => {
  const answer = async (text: string, by = 'achat') => {
    count(arrival.roomId)
    await answers.send(arrival, text, by)
  }
  for (const {hear} of layers.read(newMessagesFacet, arrival.roomId)) {
    try {
      hear(arrival, {answer})
    } catch (error) {
      console.warn('A feature couldn’t take in a new message', error)
    }
  }
})
