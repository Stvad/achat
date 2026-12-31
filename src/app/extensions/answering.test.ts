import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Arrival} from '@/chat/api'
import {answerOnce, createAnswerLimit} from './answering'

const HOUR = 60 * 60_000
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({toFake: ['Date'], now: 10 * HOUR})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('lets extensions answer ten times an hour in a conversation, also after achat was opened again', () => {
  for (let i = 0; i < 10; i++) createAnswerLimit('@me:x')('!a:x')
  const count = createAnswerLimit('@me:x')
  expect(() => count('!a:x')).toThrow('at most 10')
  count('!b:x')
  vi.setSystemTime(10 * HOUR - 1000)
  expect(() => count('!a:x'), 'when the clock is put back').toThrow('at most 10')
  vi.setSystemTime(11 * HOUR - 1)
  expect(() => count('!a:x')).toThrow('at most 10')
  vi.setSystemTime(11 * HOUR + 1)
  count('!a:x')
})

it('doesn’t keep extensions from answering for hours once a wrong clock was put right', () => {
  const count = createAnswerLimit('@me:x')
  for (let i = 0; i < 10; i++) count('!a:x')
  vi.setSystemTime(8 * HOUR)
  count('!a:x')
})

it('sends nothing that it can’t count', () => {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => { throw new Error('full') }})
  expect(() => createAnswerLimit('@me:x')('!a:x')).toThrow('full')
  vi.unstubAllGlobals()
})

const UNSURE = {text: 'Couldn’t check who sent this', level: 'warning'} as const
const start = (name: string | null = 'Away', trustIssue: Arrival['trustIssue'] = null) => {
  const [send, tell] = [vi.fn(async (_: string, __: string, check: () => void) => check()), vi.fn()]
  let may = name
  return {send, tell, answer: answerOnce({roomId: '!a:x', trustIssue}, send, {answersAs: () => may, tell}), forbid: () => { may = null }}
}

it('answers a message once, by its name', async () => {
  const {answer, send} = start()
  await answer('at six')
  await expect(answer('or seven')).rejects.toThrow('once')
  expect(send.mock.calls).toEqual([['at six', 'Away', expect.any(Function)]])
})

it('answers nothing without being allowed to, and says so', async () => {
  const {answer, send, tell} = start(null)
  await expect(answer('at six')).rejects.toThrow('may not answer')
  expect(tell).toHaveBeenCalledWith(expect.stringContaining('wanted to answer'))
  const later = start()
  later.forbid()
  await expect(later.answer('at six')).rejects.toThrow('may not answer')
  expect([send, later.send].flatMap(({mock}) => mock.calls)).toEqual([])
})

it('says when it isn’t certain who wrote a message, because nobody would know why it wasn’t answered', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {answer, send, tell} = start('Away', UNSURE)
  send.mockRejectedValue(new Error('not certain'))
  await expect(answer('at six')).rejects.toThrow('not certain')
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('who wrote it'))
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('wasn’t sent'), expect.objectContaining({message: 'not certain'}))
  const [sure, sent] = [start(), start('Away', UNSURE)]
  for (const each of [sure, sent]) {
    await each.answer('at six')
    expect(each.tell, 'nothing to say of one that was sent').not.toHaveBeenCalled()
  }
  expect(warned).toHaveBeenCalledTimes(1)
  await expect(sure.answer('or seven')).rejects.toThrow('once')
  expect(warned, 'any other reason, too').toHaveBeenCalledTimes(2)
})

it('can’t finish an answer once that isn’t allowed any more, or it’s too late', async () => {
  for (const late of [false, true]) {
    const {answer, send, forbid} = start()
    send.mockImplementation(async (_, __, check) => {
      if (late) vi.setSystemTime(Date.now() + 60_001)
      else forbid()
      check()
    })
    await expect(answer('at six')).rejects.toThrow(late ? 'too late' : 'may not answer')
  }
})

it('answers only soon, and only with words', async () => {
  const {answer, send} = start()
  await expect(answer({body: 'x'})).rejects.toThrow('is text')
  vi.setSystemTime(10 * HOUR + 60_001)
  await expect(answer('sorry')).rejects.toThrow('too late')
  expect(send).not.toHaveBeenCalled()
})
