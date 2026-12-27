import {expect, it, vi} from 'vitest'
import {standIn} from './chat.testing'

it('has what a test gives it, and is quiet otherwise', () => {
  const unread = vi.fn(() => 3)
  const given = {threads: {unread}, room: () => ({name: 'Lunch'})}
  const chat = standIn(given)
  expect([chat.threads.unread('!a:x'), chat.threads.here, chat.room('!a:x')?.name, chat.version()]).toEqual([3, null, 'Lunch', 0])
  expect(chat.threads.unread).toBe(unread)
  chat.drafts.save('text', '!a:x', 'hi')
  expect(standIn().drafts.saved('text').size, 'each has drafts of its own').toBe(0)
})

it('hears of what a test changes later, also through a getter', () => {
  let me = '@ann:x'
  const outbox = {isHeldUp: () => false}
  const chat = standIn({outbox, get people() { return {me} }})
  outbox.isHeldUp = () => true
  me = '@bob:x'
  expect([chat.outbox.isHeldUp('!a:x'), chat.people.me]).toEqual([true, '@bob:x'])
})

it.fails('fails a test that forgot something, even if what asked for it catches that', () => {
  try { void standIn().attachments.location.look(new File([], 'a.jpg')) } catch { /* as achat does at times */ }
})

it('says what it was asked for', () => {
  const soft = vi.spyOn(expect, 'soft').mockReturnValue({toBeUndefined: () => {}} as never)
  expect(() => standIn({threads: {}}).threads.of('!a:x', '$1')).toThrow('The test gives no chat.threads.of, and something asked for it (a chat made in “says what it was asked for”)')
  expect(soft).toHaveBeenCalledOnce()
  soft.mockRestore()
})
