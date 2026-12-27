import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Reaction} from './api'
import {eventIdOf, isClosed, type ChatCore} from './core'
import type {LateReactions} from './lateReactions'

export const toReactions = ({reactions}: TimelineItemView, me: string): Reaction[] =>
  reactions.map(({key, senders}) => ({key, count: senders.length, mine: senders.includes(me), by: senders}))

/** Where the engine notes each reaction, the newest first, for all of this person's devices. */
const RECENT = 'm.recent_emoji'

/** Other apps write it too. */
const toRecent = (content: unknown): string[] => {
  const list = (content as {recent_emoji?: unknown} | null)?.recent_emoji
  return Array.isArray(list) ? list.map(entry => (entry as {emoji?: unknown} | null)?.emoji).filter(emoji => typeof emoji === 'string') : []
}

export const createReactions = (core: ChatCore, late: Pick<LateReactions, 'takeBack'>): ChatApi['reactions'] => {
  const {engine, changed, onDispose} = core
  const {messages, account} = engine.rpc
  let recent: readonly string[] | null = null
  let [asked, answered] = [0, 0]
  const readRecent = async () => {
    const mine = ++asked
    const content = await account.data({event_type: RECENT})
    if (mine < answered) return
    answered = mine
    recent = toRecent(content)
    void changed()
  }
  // Asks the server, so it can fail. The next reaction tries again.
  const refresh = () => void readRecent().catch(() => {})
  refresh()
  onDispose(engine.onEvent(event => {
    if (event.type === 'account_data_changed' && event.event_type === RECENT) refresh()
  }))
  return {
    canReact: message => !isClosed(core, message.roomId) && message.status === 'sent' && message.kind !== 'deleted',
    toggle: async (message, key) => {
      if (isClosed(core, message.roomId)) throw new Error('This chat is closed, so nothing was sent.')
      if (!await late.takeBack(message, key)) await messages.react({room_id: message.roomId, event_id: eventIdOf(message), key})
    },
    recent: () => recent,
    frequent: () => messages.frequentReactions({}),
  }
}
