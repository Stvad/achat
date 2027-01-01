import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ask, callOffQuestions, choose, useAsk, type Question} from './ask'
import {answer, asked} from './ask.testing'
import {goInstead} from './route'
import {HALF_TO_HALF_MS, passTime, stopClock} from './settled.testing'
import {mayInterrupt} from './stayOpen'

const LEAVE: Question = {title: 'Leave “Lake”?', about: ['You’ll need a new invitation.'], yes: 'Leave', isForGood: true}
const READ: Question = {title: 'Mark “Lake” as read?', yes: 'Mark as read'}

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  location.hash = '#/room/!lake'
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => { root.unmount(); callOffQuestions() })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
/** Asks, and tells what came of it so far. */
const begin = async <Result,>(asking: () => Promise<Result>) => {
  const answered = vi.fn<(answer: Result | Error) => void>()
  await act(async () => void asking().then(answered, answered))
  return answered
}
const sheet = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const button = (words: string) => [...document.querySelectorAll('dialog[open] button')].find(({textContent}) => textContent === words) as HTMLButtonElement

it.each([['Leave', true], ['Cancel', false], [null, false]])('is a yes only with the button that says so: %s', async (words, is) => {
  const answered = await begin(() => ask(LEAVE))
  expect(answered).not.toHaveBeenCalled()
  expect(await answer(words)).toBe('Leave “Lake”?\nYou’ll need a new invitation.')
  expect(answered).toHaveBeenCalledExactlyOnceWith(is)
  expect([sheet(), document.querySelector('.question')]).toEqual([null, null])
})

it('tells the other button from closing it, where that one leads somewhere too', async () => {
  for (const [words, is] of [['Go on with Polls', 'no'], ['Open Colours', 'yes'], [null, null]] as const) {
    const answered = await begin(() => choose({title: 'Open “Colours” instead?', yes: 'Open Colours', no: 'Go on with Polls'}))
    await answer(words)
    expect(answered).toHaveBeenCalledExactlyOnceWith(is)
  }
})

it('gives the focus to the button that does it only if that can be undone', async () => {
  const [forGood, other] = [LEAVE, READ]
  await begin(() => ask(forGood))
  expect([button('Cancel').hasAttribute('autofocus'), button('Leave').hasAttribute('autofocus'), button('Leave').className]).toEqual([true, false, 'primary destructive'])
  await answer(null)
  await begin(() => ask(other))
  expect([button('Cancel').hasAttribute('autofocus'), button('Mark as read').hasAttribute('autofocus'), button('Mark as read').className]).toEqual([false, true, 'primary'])
})

it('isn’t answered by the second half of the double tap that led to it', async () => {
  stopClock()
  const answered = await begin(() => ask(LEAVE))
  const tap = () => act(async () => ['pointerdown', 'click'].forEach(type => void button('Leave').dispatchEvent(Object.defineProperty(new MouseEvent(type, {bubbles: true, detail: 1, clientX: 500}), 'timeStamp', {value: performance.now()})))) // away from where the other tests press, which then are on the real clock
  passTime(HALF_TO_HALF_MS)
  await tap()
  expect(answered).not.toHaveBeenCalled()
  passTime(HALF_TO_HALF_MS)
  await tap()
  expect(answered).toHaveBeenCalledExactlyOnceWith(true)
})

it('is asked once, however often somebody asks', async () => {
  const [first, second] = [await begin(() => ask(LEAVE)), await begin(() => ask(LEAVE))]
  expect(second).toHaveBeenCalledExactlyOnceWith(false)
  expect(document.querySelectorAll('.question')).toHaveLength(1)
  await answer('Leave')
  expect(first).toHaveBeenCalledExactlyOnceWith(true)
})

it('lets nothing restart achat meanwhile', async () => {
  const text = Promise.withResolvers<Question>()
  await begin(() => ask(() => text.promise))
  expect(mayInterrupt(), 'while it’s put together').toBe(false)
  await act(async () => text.resolve(LEAVE))
  expect([asked() !== null, mayInterrupt()]).toEqual([true, false])
  await answer(null)
  expect(mayInterrupt()).toBe(true)
})

describe('what changes while it’s open', () => {
  it('asks again if it would say something else by now, and does nothing that wasn’t said', async () => {
    let people = 1
    const answered = await begin(() => ask(async () => ({...LEAVE, about: [`${people} stay behind.`]})))
    people = 2
    expect(await answer('Leave')).toBe('Leave “Lake”?\n1 stay behind.')
    expect(answered).not.toHaveBeenCalled()
    expect(await answer('Leave')).toBe('Leave “Lake”?\nThis has changed since you were asked, so please read it again.\n2 stay behind.')
    expect(answered).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('says so if it isn’t possible any more', async () => {
    let room: Question | null = LEAVE
    const answered = await begin(() => ask(() => room))
    room = null
    await answer('Leave')
    expect(answered).toHaveBeenCalledExactlyOnceWith(new Error('That isn’t possible any more.'))
    expect(await begin(() => ask(() => room)), 'nor before').toHaveBeenCalledExactlyOnceWith(new Error('That isn’t possible any more.'))
  })

  it.each([['a link or going back', () => { location.hash = '#/' }], ['what leads on by itself', () => goInstead('#/room/!other')]])('is a no once somebody is elsewhere, through %s', async (_, go) => {
    const answered = await begin(() => ask(LEAVE))
    await act(async () => {
      go()
      await vi.waitFor(() => expect(sheet()).toBeNull())
    })
    expect(answered).toHaveBeenCalledExactlyOnceWith(false)
  })

  /** The browser tells of a new address only a moment later. */
  const goTo = (hash: string) => act(async () => {
    const told = new Promise(resolve => addEventListener('hashchange', resolve, {once: true}))
    location.hash = hash
    await told
  })

  it('isn’t asked at all once they are', async () => {
    const text = Promise.withResolvers<Question>()
    const answered = await begin(() => ask(() => text.promise))
    await goTo('#/')
    await act(async () => text.resolve(LEAVE))
    expect([asked(), answered.mock.calls]).toEqual([null, [[false]]])
  })

  it('stays open where the address has only led on, such as from a message to its room', async () => {
    await goTo('#/room/!lake/message/%24one')
    const answered = await begin(() => ask(LEAVE))
    await act(async () => goInstead('#/room/!lake/around/%24one'))
    expect([asked() !== null, answered.mock.calls]).toEqual([true, []])
    await goTo('#/room/!lake')
    expect([asked(), answered.mock.calls], 'and from there it’s as always').toEqual([null, [[false]]])
  })

  it('stays open after a yes until it’s sure what that is a yes to, and can be closed until then', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    for (const isClosed of [false, true]) {
      const again = Promise.withResolvers<Question>()
      let nth = 0
      const answered = await begin(() => ask(() => (nth++ ? again.promise : LEAVE)))
      await answer('Leave')
      expect([button('Leave').disabled, answered.mock.calls]).toEqual([true, []])
      await act(async () => vi.advanceTimersByTime(500))
      expect(button('One moment…').disabled).toBe(true)
      if (isClosed) await answer('Cancel')
      await act(async () => again.resolve(LEAVE))
      expect([sheet(), answered.mock.calls]).toEqual([null, [[!isClosed]]])
    }
    vi.useRealTimers()
  })

  it('says why if that can’t be found out', async () => {
    let nth = 0
    const answered = await begin(() => ask(async () => {
      if (nth++) throw new Error('No connection')
      return LEAVE
    }))
    await answer('Leave')
    expect([sheet(), answered.mock.calls]).toEqual([null, [[new Error('No connection')]]])
  })

  it('takes no taps where it was for a moment if it closes by itself', async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    await begin(() => ask(LEAVE))
    await act(async () => callOffQuestions())
    expect(document.body.hasAttribute('data-settling')).toBe(true)
    await act(async () => vi.advanceTimersByTime(500))
    expect(document.body.hasAttribute('data-settling')).toBe(false)
    vi.useRealTimers()
  })

  it('ends with the login also while it’s put together, before it’s asked and after a yes', async () => {
    for (const when of ['before', 'after']) {
      const [first, second] = [Promise.withResolvers<Question>(), Promise.withResolvers<Question>()]
      const texts = [first, second]
      const answered = await begin(() => ask(() => texts.shift()!.promise))
      if (when === 'after') {
        await act(async () => first.resolve(LEAVE))
        await answer('Leave')
      }
      await act(async () => callOffQuestions())
      await act(async () => { first.resolve(LEAVE); second.resolve(LEAVE) })
      expect([asked(), answered.mock.calls], when).toEqual([null, [[false]]])
    }
  })

  it('goes with what asked, and with the person who was signed in', async () => {
    let askHere!: ReturnType<typeof useAsk>
    const Asks = () => {
      askHere = useAsk()
      return null
    }
    await act(async () => root.render(<Asks />))
    const answered = await begin(() => askHere(LEAVE))
    expect(await begin(() => askHere(READ)), 'one at a time').toHaveBeenCalledExactlyOnceWith(false)
    await act(async () => root.render(null))
    expect([sheet(), answered.mock.calls]).toEqual([null, [[false]]])
    const other = await begin(() => ask(LEAVE))
    await act(async () => callOffQuestions())
    expect([sheet(), other.mock.calls]).toEqual([null, [[false]]])
  })

  it('isn’t asked for what’s gone by the time that it’s put together', async () => {
    let askHere!: ReturnType<typeof useAsk>
    const Asks = () => {
      askHere = useAsk()
      return null
    }
    await act(async () => root.render(<Asks />))
    const text = Promise.withResolvers<Question>()
    const answered = await begin(() => askHere(() => text.promise))
    await act(async () => root.render(null))
    await act(async () => text.resolve(LEAVE))
    expect([asked(), answered.mock.calls]).toEqual([null, [[false]]])
  })

  it('nor is anything done then after a yes', async () => {
    let askHere!: ReturnType<typeof useAsk>
    const Asks = () => {
      askHere = useAsk()
      return null
    }
    await act(async () => root.render(<Asks />))
    const texts = [Promise.withResolvers<Question>(), Promise.withResolvers<Question>()]
    let nth = 0
    const answered = await begin(() => askHere(() => texts[nth++].promise))
    await act(async () => texts[0].resolve(LEAVE))
    await answer('Leave')
    await act(async () => root.render(null))
    await act(async () => texts[1].resolve(LEAVE))
    expect(answered).toHaveBeenCalledExactlyOnceWith(false)
  })
})
