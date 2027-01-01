import {expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {saveSealed} from './sealed'

const LOCKED = 'Enter your recovery key first.'
const save = (setSealedData: () => Promise<null>, can_seal = true) => saveSealed({setSealedData} as never, 'dev.achat.list', {}, {can_seal}, LOCKED)

it('says what’s missing when something can’t be sealed, whether that’s known before or the engine says so', async () => {
  const saving = vi.fn(async () => null)
  await expect(save(saving, false)).rejects.toThrow(LOCKED)
  expect(saving).not.toHaveBeenCalled()
  await expect(save(async () => { throw new EngineError('account.set_sealed_data', '{"code":"document_locked"}') })).rejects.toThrow(LOCKED)
})

it('leaves every other error as it is', async () => {
  const error = new EngineError('account.set_sealed_data', '{"code":"rate_limited"}')
  await expect(save(async () => { throw error })).rejects.toBe(error)
})
