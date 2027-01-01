// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {answerFromNewest} from './recoveryKeyAsks'

const ms = fc.constantFrom(0, 1, 30, 400, 5000)
const pause = (time: number) => new Promise<void>(resolve => { setTimeout(resolve, time) })

fuzz('what the engine hears last about the recovery key is how it is, and no answer is older than its question', 300, fc.asyncProperty(
  fc.array(fc.record({after: ms, change: fc.boolean()}), {minLength: 2, maxLength: 10}), fc.array(fc.record({there: ms, back: ms, isLost: fc.constantFrom(false, false, false, true)}), {minLength: 1, maxLength: 12}), async (story, ways) => {
    vi.useFakeTimers()
    try {
      let [version, requests] = [0, 0]
      const ask = answerFromNewest(async () => {
        const at = requests++
        const {there, back, isLost} = ways[at % ways.length]!
        await pause(there)
        const now = version
        await pause(back)
        if (isLost && at < story.length - 1) throw new TypeError('lost') // without the last one, the engine couldn't know
        return now ? Response.json({version: now}) : Response.json({version: now, errcode: 'M_NOT_FOUND'}, {status: 404})
      })
      const heard: number[] = []
      const older: number[] = []
      for (const {after, change} of [...story.slice(0, -1), {...story.at(-1)!, change: true}]) {
        await vi.advanceTimersByTimeAsync(after)
        if (change) version++
        const atLeast = version
        void ask('https://hs.example/_matrix/client/v3/user/@me:x/account_data/m.secret_storage.default_key').then(answer => answer.json() as Promise<{version: number}>).then(said => {
          heard.push(said.version)
          if (said.version < atLeast) older.push(said.version)
        }, () => {})
      }
      await vi.advanceTimersByTimeAsync(100_000)
      expect({last: heard.at(-1), older, requests}).toEqual({last: version, older: [], requests: story.length})
    } finally {
      vi.useRealTimers()
    }
  }))
