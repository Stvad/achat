import type {ChatApi} from '@/chat/api'
import {newMessagesFacet} from './extensionPoints'
import {createAnswerLimit} from './extensions/answering'
import {createTogether} from './extensions/guard'
import type {Layers} from './extensions/layers'

/** Tells features and extensions of each new message. One that fails doesn't keep it from the others. Returns what ends it. */
export const passOnArrivals = (layers: Pick<Layers, 'read'>, {arrivals, answers}: Pick<ChatApi, 'arrivals' | 'answers'>, userId: string): (() => void) => {
  const count = createAnswerLimit(userId)
  const atOnce = createTogether()
  const those = (roomId: string) => layers.read(newMessagesFacet, roomId)
  return arrivals.watch(arrival => {
    /** Only for extensions, whose guard says by whom it is and checks it (`answerOnce`). */
    const answer = async (text: string, by?: string, check?: () => void) => {
      if (by === undefined || !check) throw new Error('Only an extension can answer by itself.')
      await answers.send(arrival, text, by, () => {
        check()
        count(arrival.roomId) // what isn't sent doesn't count
      })
    }
    atOnce(() => {
      for (const {hear} of those(arrival.roomId)) {
        try {
          hear(arrival, {answer})
        } catch (error) {
          console.warn('A feature couldn’t take in a new message', error)
        }
      }
    })
  }, roomId => those(roomId).length > 0)
}
