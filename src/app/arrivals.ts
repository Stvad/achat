import type {ChatApi} from '@/chat/api'
import {newMessagesFacet} from './extensionPoints'
import type {Layers} from './extensions/layers'

/** Tells features and extensions of each new message. One that fails doesn't keep it from the others. `count` throws when
 *  there were too many answers in that room. Returns what ends it. */
export const passOnArrivals = (layers: Pick<Layers, 'read'>, {arrivals, answers}: Pick<ChatApi, 'arrivals' | 'answers'>, count: (roomId: string) => void): (() => void) => arrivals.watch(heard => {
  const arrival = Object.freeze({...heard}) // everyone gets it, and where an answer goes mustn't change
  /** Only for extensions, whose guard says by whom it is and checks it (`answerOnce`). */
  const answer = async (text: string, by?: string, check?: () => void) => {
    if (by === undefined || !check) throw new Error('Only an extension can answer by itself.')
    count(arrival.roomId)
    await answers.send(arrival, text, by, check)
  }
  for (const {hear} of layers.read(newMessagesFacet, arrival.roomId)) {
    try {
      hear(arrival, {answer})
    } catch (error) {
      console.warn('A feature couldn’t take in a new message', error)
    }
  }
})
