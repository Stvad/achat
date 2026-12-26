// @vitest-environment node
import {expect, it} from 'vitest'
import {toBytes} from './bytes'
import {createChallenge, LASTS, readChallenge, type Action} from './challenge'

const SECRET = 'a-secret-that-is-long-enough-for-this'
const MERGE: Action = {do: 'merge', pull: 7, sha: 'aaa', changes: 'c', words: 'w'}

it('says what it’s for, for five minutes', async () => {
  const challenge = await createChallenge(SECRET, MERGE, 1000)
  expect(await readChallenge(SECRET, challenge, 1000 + LASTS - 1)).toEqual({action: MERGE, once: expect.stringMatching(/^[\w-]{22}$/), until: 1000 + LASTS})
  expect(await readChallenge(SECRET, challenge, 1000 + LASTS)).toBeNull()
})

it('is another one each time', async () => {
  const both = await Promise.all([0, 1].map(async () => readChallenge(SECRET, await createChallenge(SECRET, MERGE, 0), 0)))
  expect(both[0]!.once).not.toBe(both[1]!.once)
})

it('counts only with our mark, and as we wrote it', async () => {
  const challenge = await createChallenge(SECRET, MERGE, 0)
  for (let at = 0; at < challenge.length; at++) {
    const changed = challenge.slice()
    changed[at] ^= 1
    expect(await readChallenge(SECRET, changed, 0)).toBeNull()
  }
  for (const other of [challenge.slice(0, -1), Uint8Array.of(...challenge, 32), Uint8Array.of(), toBytes('{}')]) expect(await readChallenge(SECRET, other, 0)).toBeNull()
  expect(await readChallenge(`${SECRET}!`, challenge, 0)).toBeNull()
})

it('needs a proper secret', async () => {
  for (const secret of ['', 'undefined', 'short']) await expect(createChallenge(secret, MERGE, 0)).rejects.toThrow('too short')
})
