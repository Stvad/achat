import {expect, it} from 'vitest'
import {decodeRecoveryKey, fitsDescription} from './recoveryKey'

// From the tests of the Matrix Rust SDK, which our engine uses.
const KEY = 'EsTj 3yST y93F SLpB jJsz eAXc 2XzA ygD3 w69H fGaN TKBj jXEd'
const DESCRIPTION = {algorithm: 'm.secret_storage.v1.aes-hmac-sha2', iv: 'xv5b6/p3ExEw++wTyfSHEg==', mac: 'ujBBbXahnTAMkmPUX2/0+VTfUh63pGyVRuBcDMgmJC8='}

it('tells the right key from another one', async () => {
  expect(await fitsDescription(KEY, DESCRIPTION)).toBe(true)
  expect(await fitsDescription(KEY.replaceAll(' ', ''), {...DESCRIPTION, mac: DESCRIPTION.mac.replace('=', '')})).toBe(true)
  expect(await fitsDescription(KEY, {...DESCRIPTION, mac: DESCRIPTION.mac.replace('u', 'v')})).toBe(false)
  expect(await fitsDescription(KEY.replace('jXEd', 'jXEe'), DESCRIPTION)).toBe(false)
})

it('takes nothing for a fit that it can’t check', async () => {
  for (const description of [null, undefined, {}, {iv: 1, mac: 2}, 'text', {...DESCRIPTION, mac: undefined}]) expect(await fitsDescription(KEY, description)).toBe(false)
  for (const text of ['', '0OIl', 'EsTj', `${KEY} 1`]) expect(decodeRecoveryKey(text)).toBeNull()
})
