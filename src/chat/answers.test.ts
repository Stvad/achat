import {expect, it, vi} from 'vitest'
import {createAnswers} from './answers'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

const arrival = {roomId: '!a:x', eventId: '$1', senderId: '@bob:x', text: 'when?', mention: false}
const start = (content: unknown = {msgtype: 'm.text', body: 'when?'}) => {
  const sendRawEvent = vi.fn(async () => 'txn')
  const eventSource = vi.fn(async () => ({source: JSON.stringify({content}), encrypted: true, original: null, encryption: null}))
  const {engine} = fakeEngine({timeline: {eventSource}, messages: {sendRawEvent}})
  return {answers: createAnswers({engine} as unknown as ChatCore), sendRawEvent, eventSource}
}

it('answers with a mark, as a program does, and mentions nobody', async () => {
  const {answers, sendRawEvent} = start()
  await answers.send(arrival, ' at six ', 'Away', () => {})
  expect(sendRawEvent.mock.calls).toEqual([[{room_id: '!a:x', event_type: 'm.room.message', content: {msgtype: 'm.notice', body: 'at six', 'm.mentions': {}, 'dev.achat.by_extension': {name: 'Away'}}}]])
})

it('stays in the thread', async () => {
  const {answers, sendRawEvent} = start({msgtype: 'm.text', body: '', 'm.relates_to': {rel_type: 'm.thread', event_id: '$0'}})
  await answers.send(arrival, 'here', 'Away', () => {})
  expect(sendRawEvent).toHaveBeenCalledWith(expect.objectContaining({content: expect.objectContaining({'m.relates_to': expect.objectContaining({rel_type: 'm.thread', event_id: '$0'})})}))
})

it.each([[{msgtype: 'm.notice', body: 'x'}], [{msgtype: 'm.text', body: 'x', 'dev.achat.by_extension': {name: 'Other'}}]])('never answers a program: %j', async content => {
  const {answers, sendRawEvent} = start(content)
  await expect(answers.send(arrival, 'hi', 'Away', () => {})).rejects.toThrow('by a program')
  expect(sendRawEvent).not.toHaveBeenCalled()
})

it.each([[' '], ['x'.repeat(2001)]])('sends nothing empty, and nothing endless', async text => {
  const {answers, sendRawEvent} = start()
  await expect(answers.send(arrival, text, 'Away', () => {})).rejects.toThrow('answer')
  expect(sendRawEvent).not.toHaveBeenCalled()
})

it('says which extension sent a message, whatever its sender put there, and looks once', async () => {
  const notice = {kind: 'm.notice', roomId: '!a:x', eventId: '$2'}
  for (const [mark, name] of [[{name: 'Away'}, 'Away'], [undefined, null], [null, null], ['Away', null], [{name: 5}, null], [{name: ' '}, null], [{name: 'x'.repeat(99)}, 'x'.repeat(60)]]) {
    const {answers, eventSource} = start({msgtype: 'm.notice', 'dev.achat.by_extension': mark})
    expect([await answers.sentBy(notice), await answers.sentBy(notice)]).toEqual([name, name])
    expect(eventSource).toHaveBeenCalledOnce()
    expect([await answers.sentBy({...notice, kind: 'm.text'}), await answers.sentBy({...notice, eventId: null})]).toEqual([null, null])
  }
})

it.each([[{}], [{algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x'}], [null]])('doesn’t answer what can’t be read: %j', async content => {
  const {answers, sendRawEvent} = start(content)
  await expect(answers.send(arrival, 'hi', 'Away', () => {})).rejects.toThrow('can’t be read')
  expect(sendRawEvent).not.toHaveBeenCalled()
})

it('asks once more right before it sends, because looking at the message can take a while', async () => {
  const {answers, sendRawEvent, eventSource} = start()
  const check = vi.fn(() => { throw new Error('not any more') })
  await expect(answers.send(arrival, 'hi', 'Away', check)).rejects.toThrow('not any more')
  expect(check.mock.invocationCallOrder[0]).toBeGreaterThan(eventSource.mock.invocationCallOrder[0])
  expect(sendRawEvent).not.toHaveBeenCalled()
})
