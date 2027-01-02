import fc from 'fast-check'
import {expect} from 'vitest'
import type {ExtensionAbout} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {versionBefore} from '../../../shared/extension'

const eventId = fc.constantFrom('$1', '$2', '$3', '$4')
/** As hashes do, each `version` stands for all that came before it, here by spelling it out. The server answers with any message for any id, also in a circle. */
const about = fc.record({version: fc.string({unit: fc.constantFrom('a', 'b'), minLength: 1, maxLength: 4}), afterId: fc.option(eventId)})
  .map(({version, afterId}) => ({version, after: version.slice(0, -1) || null, afterId}) as ExtensionAbout)

fuzz('goes back only through what really came before, whatever the server gives', 500, fc.asyncProperty(about, fc.dictionary(eventId, about), async (now, messages) => {
  const walked: string[] = []
  const read = async (id: string) => messages[id] ?? Promise.reject(new Error('not there'))
  for (let one: ExtensionAbout | null = now; one; one = await versionBefore(read, one).catch(() => null)) walked.push(one.version)
  expect(walked).toEqual(walked.map((_, n) => now.version.slice(0, now.version.length - n)))
}))
