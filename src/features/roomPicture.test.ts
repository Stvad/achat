import {expect, it} from 'vitest'
import {hasUnsentHere, mayInterrupt} from '@/app/stayOpen'
import {createDevice} from '@/chat/drafts.testing'
import {createRoomPictures} from './roomPicture'

const file = (name: string) => new File([name], name)
const settle = () => new Promise(resolve => setTimeout(resolve))
/** A page of achat, once it has looked at what's on the device. */
const open = async (device: ReturnType<typeof createDevice>) => {
  const pictures = createRoomPictures({drafts: device.reopen()})
  await settle()
  return pictures
}

it('brings back the last picture chosen for a room, until it’s saved or cancelled', async () => {
  const device = createDevice()
  const pictures = await open(device)
  pictures.choose('!a', file('one'))
  await settle()
  pictures.choose('!a', file('two'))
  pictures.choose('!b', file('other'))
  await settle()
  const again = await open(device)
  expect([again.of('!a')?.file.name, again.of('!b')?.file.name]).toEqual(['two', 'other'])
  again.choose('!a', null)
  again.choose('!b', null)
  expect(again.of('!a')).toBeNull()
  await settle()
  expect(device.isEmpty()).toBe(true)
})

it.each([['another was chosen', file('new')], ['the form was cancelled', null]])('doesn’t bring one back after %s', async (_, next) => {
  const device = createDevice()
  ;(await open(device)).choose('!a', file('old'))
  await settle()
  const again = createRoomPictures({drafts: device.reopen()})
  again.choose('!a', next)
  await settle()
  expect(again.of('!a')?.file).toBe(next ?? undefined)
  expect((await open(device)).of('!a')?.file.name).toBe(next?.name)
})

it('says so when a picture isn’t on the device, until it goes', async () => {
  const device = createDevice()
  const pictures = await open(device)
  device.fill()
  pictures.choose('!a', file('one'))
  expect(mayInterrupt(), 'it’s still being written').toBe(false)
  await settle()
  expect(pictures.of('!a')?.unkept).toBe(true)
  expect(hasUnsentHere()).toBe(true)
  pictures.choose('!a', null)
  expect(mayInterrupt()).toBe(true)
  pictures.choose('!a', file('two'))
  pictures.choose('!a', null) // while it fails
  await settle()
  expect(pictures.of('!a')).toBeNull()
  expect(mayInterrupt()).toBe(true)
})
