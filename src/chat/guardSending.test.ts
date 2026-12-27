import {expect, it, onTestFinished, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import {guardSending} from './guardSending'

const setUp = (check: (roomId: string) => Promise<void>) => {
  const sent: string[] = []
  const send = (name: string) => vi.fn(async ({body}: {body?: string}) => { sent.push([name, body].filter(Boolean).join(' ')) })
  const messages = {send: send('text'), edit: send('edit'), sendLocation: send('place'), sendRawEvent: send('raw'), retrySend: send('retry'), forward: send('forward'), react: send('reaction')}
  const engine = guardSending({rpc: {messages}, sendAttachment: send('file')} as unknown as Engine, check)
  return {engine, messages: engine.rpc.messages as unknown as Record<string, (params: object) => Promise<unknown>>, sent}
}

it('sends nothing that the check stops, whatever it is', async () => {
  const {engine, messages, sent} = setUp(async roomId => { if (roomId === '!no') throw new Error('stop') })
  for (const name of ['send', 'edit', 'sendLocation', 'sendRawEvent', 'retrySend']) await expect(messages[name]({room_id: '!no'})).rejects.toThrow('stop')
  await expect(messages.forward({room_id: '!yes', to_room_id: '!no'})).rejects.toThrow('stop')
  await expect(engine.sendAttachment({room_id: '!no'} as Parameters<Engine['sendAttachment']>[0], new Blob(), null)).rejects.toThrow('stop')
  expect(sent).toEqual([])
  await messages.react({room_id: '!no'})
  await messages.send({room_id: '!yes', body: 'hi'})
  await messages.forward({room_id: '!no', to_room_id: '!yes'})
  expect(sent).toEqual(['reaction', 'text hi', 'forward'])
})

it('keeps the order, however long each check takes, also after one that failed', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const waits = [30, 20, 1]
  const {messages, sent} = setUp(() => new Promise((resolve, reject) => {
    const ms = waits.shift()!
    setTimeout(ms === 20 ? () => reject(new Error('stop')) : resolve, ms)
  }))
  void Promise.allSettled(['one', 'two', 'three'].map(body => messages.send({room_id: '!r', body})))
  await vi.advanceTimersByTimeAsync(100)
  expect(sent).toEqual(['text one', 'text three'])
})
