// What a page asks the engine about messages, and what it's told, for the list of what happened in a test that fails.
import type {EngineReply, EngineRequest} from '../src/engine/messages.ts'

const SLOW_MS = 1000
const inShort = (value: unknown) => JSON.stringify(value)?.slice(0, 160) ?? ''

export const notingEngine = (note: (text: string) => void) => {
  const open = new Map<number, {what: string; at: number; slow: ReturnType<typeof setTimeout>}>()
  return {
    asked: ({id, request}: {id: number; request: EngineRequest}) => {
      if (request.kind !== 'call' || !request.method.startsWith('timeline.')) return
      const what = `${request.method} ${inShort(request.params)}`
      note(`asks the engine: ${what}`)
      open.set(id, {what, at: Date.now(), slow: setTimeout(() => note(`the engine hasn’t answered yet: ${what}`), SLOW_MS)})
    },
    told: (reply: EngineReply) => {
      if ('events' in reply) {
        for (const event of reply.events) {
          if (event.type === 'timeline_diff') note(`the engine says, for ${event.subscription}: ${event.diffs.map(diff => ('values' in diff ? `${diff.op} ${diff.values.length}` : diff.op)).join(', ')}`)
        }
        return
      }
      const call = 'id' in reply && open.get(reply.id)
      if (!call) return
      clearTimeout(call.slow)
      open.delete(reply.id)
      const {items, subscription} = ('value' in reply && reply.value || {}) as {items?: unknown[]; subscription?: number}
      note(`the engine answers after ${Date.now() - call.at} ms: ${call.what}: ${'error' in reply ? reply.error : items ? `${subscription}, with ${items.length} items` : inShort(reply.value)}`)
    },
    end: () => open.forEach(({slow}) => clearTimeout(slow)),
  }
}
