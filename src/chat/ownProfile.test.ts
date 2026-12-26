import {afterEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createOwnProfile} from './ownProfile'
import {toSquarePicture} from './shrink'

vi.mock('./shrink', () => ({toSquarePicture: vi.fn(async () => new Blob(['cut']))}))
afterEach(() => void vi.clearAllMocks())

const setUp = () => {
  const [setDisplayName, setAvatarUrl, upload] = [vi.fn(async () => null), vi.fn(async () => null), vi.fn<(picture: Blob) => Promise<string>>(async () => 'mxc://x/cut')]
  const userProfile = vi.fn(async () => ({user_id: '@me:x', display_name: 'Me', avatar_url: null as string | null}))
  const {engine} = fakeEngine({account: {setDisplayName, setAvatarUrl, userProfile}})
  return {profile: createOwnProfile({engine: Object.assign(engine, {upload}), userId: '@me:x', changed: async () => {}} as unknown as ChatCore), userProfile, setDisplayName, setAvatarUrl, upload}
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

it('knows what was saved without asking again, and what failed until the next try', async () => {
  const {profile, setAvatarUrl} = setUp()
  await profile.load()
  await profile.rename('Bea')
  await profile.setPicture(new File([''], 'me.jpg'))
  expect(profile.current()).toMatchObject({name: 'Bea', picture: 'mxc://x/cut', me: true})
  setAvatarUrl.mockRejectedValueOnce(new Error('too large'))
  await expect(profile.setPicture(null)).rejects.toThrow('too large')
  expect([profile.current()!.picture, profile.saving()]).toEqual(['mxc://x/cut', {now: false, error: 'too large'}])
  await profile.rename('Bee')
  expect(profile.saving().error).toBe('')
})

it('saves one change at a time, and doesn’t go back to what it was before', async () => {
  const {profile, setDisplayName, userProfile} = setUp()
  await profile.load()
  let done!: () => void
  setDisplayName.mockReturnValueOnce(new Promise(resolve => { done = () => resolve(null) }))
  const renamed = profile.rename('Bea')
  expect(profile.saving().now).toBe(true)
  await expect(profile.rename('Cat')).rejects.toThrow('still being saved')
  await profile.load()
  done()
  await renamed
  expect(userProfile).toHaveBeenCalledTimes(2)
  expect([profile.current()!.name, profile.saving().now]).toEqual(['Bea', false])
})

it('doesn’t go back to a name that the server said before a change', async () => {
  const {profile, userProfile} = setUp()
  await profile.load()
  let answer!: () => void
  userProfile.mockReturnValueOnce(new Promise(resolve => { answer = () => resolve({user_id: '@me:x', display_name: 'Me', avatar_url: null}) }))
  const loaded = profile.load()
  await profile.rename('Bea')
  answer()
  await loaded
  expect(profile.current()!.name).toBe('Bea')
})
