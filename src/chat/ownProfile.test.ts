import {afterEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createOwnProfile} from './ownProfile'
import {toSquarePicture} from './shrink'

vi.mock('./shrink', () => ({toSquarePicture: vi.fn(async () => new Blob(['cut']))}))
afterEach(() => void vi.clearAllMocks())

const setUp = () => {
  const [setDisplayName, setAvatarUrl, upload] = [vi.fn(async () => null), vi.fn(async () => null), vi.fn<(picture: Blob) => Promise<string>>(async () => 'mxc://x/cut')]
  const {engine} = fakeEngine({account: {setDisplayName, setAvatarUrl}})
  return {profile: createOwnProfile({engine: Object.assign(engine, {upload})} as unknown as ChatCore), setDisplayName, setAvatarUrl, upload}
}

it('uploads only the cut picture, because a file can say where it was taken', async () => {
  const {profile, setAvatarUrl, upload} = setUp()
  await profile.setPicture(new File(['with a place'], 'me.jpg'))
  expect(await upload.mock.calls[0][0].text()).toBe('cut')
  expect(setAvatarUrl).toHaveBeenCalledExactlyOnceWith({url: 'mxc://x/cut', propagate_to: 'unchanged'})
})

it('keeps the picture there was if the new one can’t be used', async () => {
  const {profile, setAvatarUrl} = setUp()
  vi.mocked(toSquarePicture).mockRejectedValueOnce(new Error('This file isn’t a picture'))
  await expect(profile.setPicture(new File([''], 'notes.txt'))).rejects.toThrow('isn’t a picture')
  expect(setAvatarUrl).not.toHaveBeenCalled()
})

it('takes the picture away', async () => {
  const {profile, setAvatarUrl, upload} = setUp()
  await profile.setPicture(null)
  expect(upload).not.toHaveBeenCalled()
  expect(setAvatarUrl).toHaveBeenCalledExactlyOnceWith({url: null, propagate_to: 'unchanged'})
})

it('never leaves someone without a name', async () => {
  const {profile, setDisplayName} = setUp()
  await expect(profile.rename('  ')).rejects.toThrow('can’t be empty')
  expect(setDisplayName).not.toHaveBeenCalled()
  await profile.rename(' Bea ')
  expect(setDisplayName).toHaveBeenCalledExactlyOnceWith({name: 'Bea', propagate_to: 'unchanged'})
})
