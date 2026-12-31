import type {ChatCore} from './core'
import {forgetKeptIds} from './keptIds'
import {inTime} from './people'

const KIND = 'achat.ignored'
export const forgetIgnored = forgetKeptIds(KIND)
/** How long nobody can say whom somebody ignores, on a device that has never known it. */
const ANSWER_MS = 10_000

type IsIgnored = (personId: string) => boolean
const oneOf = (ids: readonly string[]): IsIgnored => {
  const all = new Set(ids)
  return id => all.has(id)
}

/** Whether this person ignores somebody. Only the server knows, so until it has said so, what it said last counts, from this device. Where it never has,
 *  it's null for a moment, and then as if everybody were ignored. Another function each time that changes. */
export const createIgnored = (core: ChatCore): (() => IsIgnored | null) => {
  const key = `${KIND} ${core.userId}`
  const kept = (): readonly string[] | null => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : null
    } catch {
      return null
    }
  }
  const keep = (ids: readonly string[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(ids)) // also that it's nobody
    } catch (error) {
      console.warn('Who is ignored isn’t kept', error)
    }
  }
  let now: IsIgnored | null = null
  const set = (next: IsIgnored) => {
    now = next
    void core.changed()
  }
  /** How often the server was asked, and the last question that has its answer. */
  let [asked, answered] = [0, 0]
  const ask = () => {
    const mine = ++asked
    const answer = core.engine.rpc.account.ignoredUsers().then(ids => {
      if (mine !== asked) return
      answered = mine
      keep(ids)
      set(oneOf(ids))
    })
    // The answer still counts after that.
    void inTime(answer, undefined, ANSWER_MS).then(() => { if (!now) set(() => true) })
  }
  core.onDispose(core.engine.onEvent(event => {
    const isNews = event.type === 'account_data_changed' && event.event_type === 'm.ignored_user_list'
    if (asked && (isNews || (answered !== asked && event.type === 'sync_status' && event.state === 'live'))) ask()
  }))
  return () => {
    if (!asked) {
      const before = kept()
      now = before && oneOf(before)
      ask()
    }
    return now
  }
}
