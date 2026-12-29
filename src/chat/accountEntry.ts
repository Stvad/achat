import type {ChatCore} from './core'
import {fieldsOf} from './raw'
import {within} from './until'

const ANSWER_MS = 15_000
const [AGAIN_MS, LONGEST_MS] = [60_000, 3_600_000]

/**
 * One entry in the account's data, not encrypted, which other devices change as well. For what mustn't go by an old one: after news of a change,
 * `isSure` is false until that was read. `parse` gets whatever somebody wrote there.
 */
export const createAccountEntry = <Value extends object>({engine, changed, onDispose}: Pick<ChatCore, 'engine' | 'changed' | 'onDispose'>, type: string, parse: (content: unknown) => Value) => {
  const {account} = engine.rpc
  let known: Value | null = null
  let [asked, answered] = [0, 0]
  /** The first question whose answer has all that this device heard of. */
  let newsSince = 1
  const isSure = () => answered >= newsSince
  let last: Promise<unknown> = Promise.resolve()

  const learn = (value: Value, asking: number) => {
    if (asking < answered) return
    answered = asking
    known = value
    void changed()
  }
  const read = async () => {
    const mine = ++asked
    const content = await within(ANSWER_MS, account.data({event_type: type}), 'The server doesn’t answer. Try again in a moment.')
    learn(parse(content), mine)
    return content
  }
  /** One after the other. `make` gets what the server has now. Null changes nothing. */
  const change = (make: (now: Value) => Value | null): Promise<void> => {
    const mine = last.then(async () => {
      const before = newsSince
      const content = await read()
      const next = make(parse(content))
      if (!next) return
      await within(ANSWER_MS, account.setData({event_type: type, content: {...fieldsOf(content), ...next}}), 'The server doesn’t answer, so that may not be saved.')
      // Whatever was heard of meanwhile may have come after this.
      if (newsSince === before) learn(next, ++asked)
      else await read()
    })
    last = mine.catch(() => {})
    return mine
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let [failures, isOver] = [0, false]
  const refresh = async () => {
    clearTimeout(timer)
    try {
      await read()
      failures = 0
    } catch {
      // Rarer each time. With the next connection it's asked again anyway.
      if (!isOver) timer = setTimeout(refreshIfUnsure, Math.min(AGAIN_MS * 2 ** failures++, LONGEST_MS))
    }
  }
  const refreshIfUnsure = () => { if (!isSure()) void refresh() }
  void refresh()
  onDispose(engine.onEvent(event => {
    if (event.type === 'account_data_changed' && event.event_type === type) {
      newsSince = asked + 1
      void refresh()
    } else if (event.type === 'sync_status' && event.state === 'live') refreshIfUnsure()
  }))
  onDispose(() => {
    isOver = true
    clearTimeout(timer)
  })
  return {
    /** What was read last. Null until then. */
    known: () => known,
    isSure, change,
  }
}
