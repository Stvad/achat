import {expect, it} from 'vitest'
import type {EncryptionStatusView} from './generated/protocol'
import {toEncryptionStatus} from './recovery'

const status = (over: Partial<EncryptionStatusView>) =>
  toEncryptionStatus({verification: 'verified', recovery: 'enabled', backup_unlocked: true, ...over} as EncryptionStatusView)

it('is ready only when the device is verified and can read the backup', () => {
  expect(status({})).toBe('ready')
  expect(status({backup_unlocked: false, recovery: 'incomplete'})).toBe('locked')
  expect(status({verification: 'unverified'})).toBe('locked')
})

it('tells an account without recovery from one it doesn’t know about yet', () => {
  expect(status({verification: 'unverified', recovery: 'disabled'})).toBe('no-recovery')
  // The engine makes a backup by itself then, whose key exists only on this device.
  expect(status({recovery: 'disabled'})).toBe('no-recovery')
  expect(status({verification: 'unknown'})).toBeNull()
  expect(status({verification: 'unverified', recovery: 'unknown'})).toBeNull()
})
