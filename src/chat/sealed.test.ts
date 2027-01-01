import {expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {askSealed, saveSealed} from './sealed'

const LOCKED = 'Enter your recovery key first.'
const save = (setSealedData: () => Promise<null>, can_seal = true) => saveSealed({setSealedData} as never, 'dev.achat.list', {}, {can_seal}, LOCKED)

it('says what’s missing when something can’t be sealed, whether that’s known before or the engine says so', async () => {
  const saving = vi.fn(async () => null)
  await expect(save(saving, false)).rejects.toThrow(LOCKED)
  expect(saving).not.toHaveBeenCalled()
  await expect(save(async () => { throw new EngineError('account.set_sealed_data', '{"code":"document_locked"}') })).rejects.toThrow(LOCKED)
})

it('says that the key couldn’t be read, and not that it’s missing', async () => {
  const unread = async () => { throw new EngineError('account.sealed_data', '{"code":"unavailable"}') }
  await expect(askSealed({sealedData: unread} as never, 'dev.achat.list')).rejects.toThrow('couldn’t be read just now')
  await expect(save(unread)).rejects.toThrow('couldn’t be read just now')
})

it.each([
  ['rate_limited', undefined], ['unavailable', {http: {status: null, errcode: null}}], ['unavailable', {http: {status: 502, errcode: null}}],
  ['unavailable', {http: null}], // the login couldn't be renewed, for example
])('leaves every other error as it is: %s %o', async (code, report) => {
  const error = new EngineError('account.set_sealed_data', JSON.stringify({code, ...(report && {report: {frames: [{message: 'why'}], ...report}})}))
  await expect(save(async () => { throw error })).rejects.toBe(error)
  await expect(askSealed({sealedData: async () => { throw error }} as never, 'dev.achat.list')).rejects.toBe(error)
})
