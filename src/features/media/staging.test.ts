import {expect, it, vi} from 'vitest'
import type {OutgoingAttachment} from '@/chat/api'
import {createStaging} from './staging'

const file = (name: string) => new File([name], name)
const setUp = (send: (sent: OutgoingAttachment) => Promise<void> = async () => {}) => {
  const sent: [string, string | undefined][] = []
  const has = async ({size}: Blob) => size === 'from Paris'.length
  const staging = createStaging({attachments: {location: {has}, send: vi.fn(async (_roomId: string, attachment: OutgoingAttachment) => {
    await send(attachment)
    sent.push([attachment.file.name, attachment.caption])
  })} as never})
  const names = (roomId = '!a') => staging.of(roomId).items.map(({file: {name}}) => name)
  return {staging, sent, names}
}

it('sends files in order, with the caption under the last', async () => {
  const {staging, sent, names} = setUp()
  staging.add('!a', [file('one'), file('two')])
  staging.setCaption('!a', ' look ')
  await staging.send('!a')
  expect(sent).toEqual([['one', undefined], ['two', 'look']])
  expect(names()).toEqual([])
})

it('keeps what couldn’t be sent, whatever room is open by then', async () => {
  const {staging, sent, names} = setUp(async ({file: {name}}) => { if (name === 'big') throw new Error('too large') })
  staging.add('!a', [file('one'), file('big'), file('three')])
  staging.setCaption('!a', 'look')
  await staging.send('!a')
  expect(sent.map(([name]) => name)).toEqual(['one'])
  expect(names()).toEqual(['big', 'three'])
  expect(staging.of('!a')).toMatchObject({error: 'too large', caption: 'look', sending: false})
  expect(names('!b')).toEqual([])
})

it('keeps a file added while others go out, and doesn’t send it unasked', async () => {
  let letGo = () => {}
  const {staging, sent, names} = setUp(() => new Promise(resolve => (letGo = resolve)))
  staging.add('!a', [file('one')])
  staging.setCaption('!a', 'look')
  const sending = staging.send('!a')
  staging.add('!a', [file('later')])
  letGo()
  await sending
  expect(sent).toEqual([['one', 'look']])
  expect(names()).toEqual(['later'])
  expect(staging.of('!a')).toMatchObject({caption: '', sending: false})
})

it('doesn’t pass a caption on to files it wasn’t written for', () => {
  const {staging} = setUp()
  staging.add('!a', [file('one')])
  staging.setCaption('!a', 'for the first')
  staging.remove('!a', staging.of('!a').items[0].id)
  staging.add('!a', [file('unrelated')])
  expect(staging.of('!a').caption).toBe('')
})

it('notices which files say where they were taken', async () => {
  const {staging} = setUp()
  staging.add('!a', [file('from Paris'), file('one')])
  await vi.waitFor(() => expect(staging.of('!a').items.map(({hasPlace}) => hasPlace)).toEqual([true, false]))
})

it('sends once, however often it’s asked', async () => {
  const {staging, sent} = setUp()
  staging.add('!a', [file('one')])
  await Promise.all([staging.send('!a'), staging.send('!a')])
  expect(sent.length).toBe(1)
})

it('answers a message with the first file only, or with all of them in a thread, and says so once that one is in line', async () => {
  const answers: unknown[] = []
  const {staging} = setUp(async ({file: {name}, replyTo}) => {
    if (name === 'refused') throw new Error('too large')
    answers.push(replyTo)
  })
  const [question, answered] = [{id: '1'} as never, vi.fn()]
  staging.add('!b', [file('refused')])
  await staging.send('!b', question, answered)
  expect(answered).not.toHaveBeenCalled()
  staging.add('!a', [file('one'), file('two')])
  await staging.send('!a', question, answered)
  expect(answers).toEqual([question, undefined])
  expect(answered).toHaveBeenCalledTimes(1)
  const inThread = {id: '2', inThread: true} as never
  staging.add('!a', [file('one'), file('two')])
  await staging.send('!a', inThread)
  expect(answers.slice(2)).toEqual([inThread, inThread])
})

it('keeps a caption that came with files added while others go out', async () => {
  let letGo = () => {}
  const {staging, sent, names} = setUp(() => new Promise(resolve => (letGo = resolve)))
  staging.add('!a', [file('one')], 'first')
  const sending = staging.send('!a')
  staging.add('!a', [file('two')], 'second')
  expect(staging.of('!a').caption).toBe('first\nsecond')
  letGo()
  await sending
  expect(sent).toEqual([['one', 'first']])
  expect(names()).toEqual(['two'])
  expect(staging.of('!a').caption).toBe('second')
})
