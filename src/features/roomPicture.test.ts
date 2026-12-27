import {expect, it} from 'vitest'
import {hasUnsentHere, mayInterrupt, unsentHere} from '@/app/stayOpen'
import {createDevice} from '@/chat/drafts.testing'
import {keepFile} from './keptFile'
import {createRoomPictures, roomPicturesOf} from './roomPicture'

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

it('keeps only the newest when achat closed before the one before it was gone', async () => {
  const device = createDevice()
  const {files} = device.reopen()
  for (const name of ['one', 'two']) await keepFile(files, 'room-picture', '!a', files.newId(), file(name))
  const pictures = await open(device)
  expect(pictures.of('!a')?.file.name).toBe('two')
  pictures.choose('!a', null)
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
  pictures.choose('!a', file('kept'))
  expect(await unsentHere.now()[0](), 'it’s on the device').toBeNull()
  device.fill()
  pictures.choose('!a', file('one'))
  expect(mayInterrupt(), 'it’s still being written').toBe(false)
  await settle()
  expect(pictures.of('!a')?.unkept).toBe(true)
  expect(hasUnsentHere()).toBe(true)
  const [handOver] = unsentHere.now()
  expect((await handOver())?.file.name).toBe('one')
  pictures.choose('!a', null)
  expect(await handOver()).toBeNull()
  expect(mayInterrupt()).toBe(true)
  device.fill(true, () => pictures.choose('!a', null))
  pictures.choose('!a', file('two'))
  await settle()
  expect(pictures.of('!a')).toBeNull()
  expect(mayInterrupt()).toBe(true)
})

it('shows the same picture wherever the room is open', () => {
  const [drafts, others] = [createDevice().reopen(), createDevice().reopen()]
  roomPicturesOf({drafts}).choose('!a', file('one'))
  expect(roomPicturesOf({drafts}).of('!a')?.file.name).toBe('one')
  expect(roomPicturesOf({drafts: others}).of('!a')).toBeNull()
})
