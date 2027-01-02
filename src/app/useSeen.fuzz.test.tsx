import fc from 'fast-check'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {timelineButtonsFeature} from '@/features/timelineButtons'
import {timelineButtonsFacet} from './extensionPoints'
import {createAnswers, createCatcher, fuzz, mostly, share} from '@/fuzz.testing'
import {AppProvider, RoomProvider} from './context'
import {Timeline} from './Timeline'

const [HEIGHT, VIEW] = [50, 200]
/** Of “New messages”. */
const LINE = 30
/** Only so many are drawn at first, and somebody who looks at all of it here doesn't have more drawn. */
const MOST = 60
const kind = fc.record({mine: fc.nat(5).map(n => n === 0), highlighted: fc.nat(3).map(n => n === 0)})
type Kind = typeof kind extends fc.Arbitrary<infer T> ? T : never
const step = fc.oneof(
  /** Somebody scrolls up and is away for a moment, maybe before the server has heard how far they've read. */
  {weight: 2, arbitrary: fc.record({act: fc.constant('leaveUpThere' as const), to: share, waits: fc.boolean(), kinds: fc.array(kind, {minLength: 1, maxLength: 6})})},
  /** The page can hear of it a moment later. */
  {weight: 5, arbitrary: fc.record({act: fc.constant('arrive' as const), kinds: fc.array(kind, {minLength: 1, maxLength: 12}), isDrawn: fc.boolean()})},
  /** Just between an answer and the next, as while achat has found the first unread message and hasn't said so yet. */
  {weight: 3, arbitrary: fc.record({act: fc.constant('arriveBetween' as const), answers: fc.integer({min: 1, max: 3}), kinds: fc.array(kind, {minLength: 1, maxLength: 12})})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('draw' as const)})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('scroll' as const), to: fc.oneof(share, fc.constant(1))})},
  /** Somebody goes to a message, as by a link, @ or a pin, or with ↓ to the newest. */
  {weight: 4, arbitrary: fc.record({act: fc.constant('jump' as const), to: share})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('newest' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('readElsewhere' as const), upTo: share, isDrawn: fc.boolean()})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('startOver' as const), keeps: fc.integer({min: 1, max: 10})})},
  /** What was missed comes into the list, and achat hears later that it's complete. */
  {weight: 2, arbitrary: fc.record({act: fc.constant('fill' as const), isDrawn: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('arrived' as const)})},
  /** Some of what comes is missing in between, and a moment later achat knows that, as in a thread after a gap in syncing. */
  {weight: 3, arbitrary: fc.record({act: fc.constant('missAgain' as const), answers: fc.nat(3), missing: fc.array(kind, {minLength: 1, maxLength: 12}), kinds: fc.array(kind, {minLength: 1, maxLength: 8}), finds: fc.nat(3), isFilled: fc.boolean()})},
  /** Another device marks the chat as unread from there. */
  {weight: 2, arbitrary: fc.record({act: fc.constant('mark' as const), answers: fc.nat(3), from: share})},
  /** Until then, or for a second, the list stays as it is. */
  {weight: 3, arbitrary: fc.record({act: fc.constant('touch' as const)})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('letGo' as const), how: fc.constantFrom('pointercancel', 'pointerup', 'click')})},
  {weight: 7, arbitrary: fc.record({act: fc.constant('answer' as const), pick: fc.nat(3), ok: mostly})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(300, 600, 5000)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('look' as const), isVisible: fc.boolean()})},
  /** A page or a thread opens over the conversation, or closes. */
  {weight: 2, arbitrary: fc.record({act: fc.constant('cover' as const), isCovered: fc.boolean()})},
  /** The device sleeps, or has no connection. The page hears of it now, or only from the next thing it hears. */
  {weight: 2, arbitrary: fc.record({act: fc.constant('cutOff' as const), isDrawn: fc.boolean()})},
  /** What was missed comes at once or as a list that starts over, while the page still takes achat for cut off or no longer. */
  {weight: 3, arbitrary: fc.record({act: fc.constant('reconnect' as const), kinds: fc.array(kind, {maxLength: 12}), keeps: fc.option(fc.integer({min: 1, max: 10})), isLiveFirst: fc.boolean()})},
)
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

/** Somebody does something outside of the conversation, and so is there (`attendance.ts`). */
const beThere = () => dispatchEvent(new Event('click'))

const play = async ({before, readAtFirst, steps, gap: [gapAt, gapSize], isKnown = true, isLiveAtFirst = true, isThereAtFirst = true}: {before: Kind[]; readAtFirst: number; steps: Step[]; gap: [number, number]; isKnown?: boolean; isLiveAtFirst?: boolean; isThereAtFirst?: boolean}) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame']})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const name of ['IntersectionObserver', 'ResizeObserver']) vi.stubGlobal(name, class { observe() {} disconnect() {} })
  const {later, answer, answerAll} = createAnswers()
  const {expecting, rethrow} = createCatcher()
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  try {
    const said = [...before]
    /** The last that was read, by anybody's word. */
    let read = Math.floor(readAtFirst * (said.length + 1)) - 1
    let [loadedFrom, anew, version, count] = [0, 0, 0, 0]
    let visible: DocumentVisibilityState = 'visible'
    let list: Message[] = []
    /** What was said while the device was away, and isn't here yet when the chat opens. */
    const gapFrom = Math.floor(gapAt * said.length)
    let hidden = new Set(Array.from({length: Math.min(gapSize, said.length - 1 - gapFrom)}, (_, i) => gapFrom + i).filter(n => n > read))
    let news = Promise.withResolvers<boolean>()
    /** Whether achat has heard that some are missing, and that they've come. */
    let [isBehind, isFilled] = [isKnown && hidden.size > 0, hidden.size === 0]
    let marked: number | null = null
    /** The room itself is never behind. It only knows at first that something may be missing. */
    let isFirstGap = isBehind
    const change = () => {
      list = said.slice(loadedFrom).map((one, i) => {
        const n = loadedFrom + i
        return {
          id: `${anew} ${n}`, eventId: `$${n}`, roomId: '!r', senderId: '@a', senderName: 'Ada', sentAt: n, kind: 'm.text', body: `line ${n}`, caption: null, content: {}, linked: [],
          status: 'sent', reactions: [], seenBy: [], threadId: null, trustIssue: null, replyTo: null, ...one,
        } as unknown as Message
      }).filter(({sentAt}) => !hidden.has(sentAt))
    }
    change()
    const isNew = (n: number) => (n > read || (marked !== null && n >= marked)) && !said[n].mine
    const listeners = new Set<() => void>()
    let drawnMark = false
    let drawnBehind = false
    const draw = () => act(async () => {
      hears()
      version++
      ;[drawnMark, drawnBehind] = [marked !== null, isBehind && !isFirstGap]
      count = said.filter((_, n) => isNew(n)).length
      listeners.forEach(listener => listener())
    })
    const rows = () => [...page.querySelectorAll<HTMLElement>('.message')]
    const numberOf = (row: HTMLElement) => Number(row.dataset.event!.slice(1))
    const timeline = () => page.querySelector('.timeline')!
    const lineAt = () => rows().findIndex(row => row.previousElementSibling?.matches('.unread-line'))
    const heightOfAll = () => rows().length * HEIGHT + (lineAt() < 0 ? 0 : LINE)
    const topOf = (row: HTMLElement) => rows().indexOf(row) * HEIGHT + (lineAt() >= 0 && lineAt() <= rows().indexOf(row) ? LINE : 0)
    let isCovered = false
    /** Whatever was on the screen at any time while somebody looked. */
    const seen = new Set<number>()
    const look = () => {
      if (visible !== 'visible' || isCovered) return
      const top = timeline().scrollTop
      rows().forEach(row => { if (topOf(row) + HEIGHT / 2 >= top && topOf(row) + HEIGHT / 2 <= top + VIEW) seen.add(numberOf(row)) })
    }
    /** Those that came while nobody could look, or while nothing arrived, and that nobody has scrolled past since. */
    let owed: number[] = []
    /** The view may have gone past these. They stay new all the same. */
    const mayBeAbove = new Set<number>()
    /** What came while only a page lay over the chat, and the chat hasn't heard of yet. If it hears of it only when that page is gone, somebody
     *  sees it scroll in. */
    let underPage: number[] = []
    const hears = () => {
      if (underPage.length && (isCovered || visible !== 'visible' || !isLive)) {
        owed.push(...underPage)
        // Whoever was at the end is still taken along (#968), past all there is.
        if (atEnd() - timeline().scrollTop < 80) said.forEach((_, n) => mayBeAbove.add(n))
      }
      underPage = []
    }
    let isLive = isLiveAtFirst
    /** Somebody has only looked on since it opened. */
    let isUntouched = true
    let link = Promise.withResolvers<boolean>()
    /** How much there was when the page asked whether something was missed. */
    let askedAt = 0
    const hasCome = () => said.slice(askedAt).some(({mine}) => !mine)
    const say = (kinds: Kind[]) => {
      const from = said.length
      said.push(...kinds.slice(0, MOST - from))
      const theirs = said.slice(from).flatMap(({mine}, i) => (mine ? [] : [from + i]))
      if (visible !== 'visible' || !isLive) owed.push(...theirs)
      else if (isCovered) underPage.push(...theirs)
    }
    /** What a jump has led past, and that nobody has scrolled through since. */
    const jumpedOver = new Set<number>()
    /** Counts as read, however fast (#510). */
    const scrolledPast = new Set<number>()
    const unseen = () => owed.filter(n => isNew(n) && !seen.has(n))
    const missed = (upTo: number) => said.flatMap(({highlighted}, n) => (highlighted && n <= upTo && isNew(n) && !seen.has(n) ? [n] : []))
    /** What's loaded is drawn at once. */
    const load = (from: number) => {
      loadedFrom = Math.max(0, from)
      change()
      hears()
      version++
      listeners.forEach(listener => listener())
    }
    const chat = standIn({
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      version: () => version, live: () => isLive, messages: () => list, room: () => ({unreadInRoom: count, markedUnread: drawnMark}),
      history: {hasOlder: () => loadedFrom > 0, isBehind: () => drawnBehind, isCutOff: () => false, isHeldUp: () => false, hasNewer: () => false, loadBackTo: async (_: string, id: string) => { load(Math.min(loadedFrom, Number(id.slice(1)))); return `${anew} ${id.slice(1)}` }, find: async (_: string, id: string) => { load(Math.min(loadedFrom, Number(id.slice(1)))); return {id: `${anew} ${id.slice(1)}`, around: null} }},
      reading: {
        missed: () => {
          if (isBehind) return news.promise
          if (isLive) return null
          askedAt = said.length
          return link.promise.then(async any => (isBehind && await news.promise) || any) // it waits for that, too
        },
        position: () => {
          const now = `${read} ${marked}`
          return later(() => now)
        },
        firstUnread: async () => {
          const [readThen, markedThen] = [read, marked]
          // It searches at one time, and answers at a later one.
          const found = await later(() => {
            const first = said.findIndex(({mine}, n) => !hidden.has(n) && ((n > readThen && !mine) || (markedThen !== null && n >= markedThen)))
            const from = first < 0 ? readThen : first
            if (from < loadedFrom) {
              load(from)
            }
            return first < 0 ? null : `$${first}`
          })
          return later(() => found)
        },
        markRead: async (_: string, upTo?: Message) => {
          look()
          const last = upTo?.sentAt ?? said.length - 1
          const drawn = Math.max(-1, ...rows().map(numberOf))
          expecting(() => {
            expect(last, 'nothing is read before it’s drawn').toBeLessThanOrEqual(drawn)
            expect([...jumpedOver].filter(n => n <= last && isNew(n) && !seen.has(n) && !hidden.has(n)), 'nor what they jumped over').toEqual([])
            expect(missed(last).filter(n => isBehind || !hidden.has(n)), 'no mention is read that nobody has seen').toEqual([])
            expect(unseen().filter(n => n <= last && !hidden.has(n)), 'nor what came while nobody could look, or was missing').toEqual([])
          })
          ;[read, marked] = [Math.max(read, last), null]
        },
      },
      threads: {here: null, of: async () => null},
      happenings: () => [], identities: {others: () => null}, replaced: {before: () => null},
    })

    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => heightOfAll())
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('.timeline')) look() // it's measured just before what's on the screen counts as seen
      const row = this.matches('.message') ? this : this.matches('.unread-line') ? this.nextElementSibling! : null
      return row ? new DOMRect(0, topOf(row as HTMLElement) - (row === this ? 0 : LINE) - timeline().scrollTop, 300, row === this ? HEIGHT : LINE) : new DOMRect(0, 0, 300, VIEW)
    })
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
    Element.prototype.animate = vi.fn()
    // Whether somebody is there is kept for the whole page, so it would be left from the case before.
    visible = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    visible = 'visible'
    if (isThereAtFirst) beThere()
    location.hash = '#/room/!r'
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    const settle = () => wait(0)
    const scrollTo = async (top: number) => {
      timeline().scrollTop = Math.max(0, Math.min(top, heightOfAll() - VIEW))
      await act(async () => { ['wheel', 'scroll'].forEach(type => timeline().dispatchEvent(new Event(type, {bubbles: true}))) })
    }
    const atEnd = () => heightOfAll() - VIEW
    /** The numbers of the rows from `top` on, down to `bottom`. */
    const between = (top: number, bottom: number) => rows().filter(row => topOf(row) + HEIGHT > top && topOf(row) < bottom).map(numberOf)
    const scrollBy = async (top: number) => {
      const [before, after] = [timeline().scrollTop, Math.max(0, Math.min(top, atEnd()))]
      between(Math.min(before, after), Math.max(before, after) + VIEW).forEach(n => {
        jumpedOver.delete(n)
        scrolledPast.add(n)
      })
      await scrollTo(top)
    }
    /** While a finger is down, and for no longer than a tap can take. */
    let still: {shown: string; until: number} | null = null
    let pressedAt = 0
    let goal = ''
    const buttonFor = (label: RegExp) => [...page.querySelectorAll('.timeline-buttons button')].find(one => label.test(one.getAttribute('aria-label')!))
    const press = async (label: RegExp) => {
      still = null // a click ends it
      const button = buttonFor(label)
      const click = new MouseEvent('click', {bubbles: true})
      Object.defineProperty(click, 'timeStamp', {value: pressedAt += 10_000})
      await act(async () => void button?.dispatchEvent(click))
      return !!button
    }
    const answerNext = async () => {
      answer(0, true)
      await settle()
    }
    const fill = async (isDrawn: boolean) => {
      if (!isBehind) return
      hidden = new Set()
      isFilled = true
      change()
      if (isDrawn) await draw()
    }
    const arrive = async () => {
      if (!isBehind || !isFilled) return
      isBehind = false
      await act(async () => news.resolve(true))
    }

    count = said.filter((_, n) => isNew(n)).length
    const runtime = resolveFacetRuntimeSync([timelineButtonsFeature, timelineButtonsFacet.of({id: 'link', show: () => ({text: 'link', label: 'link'}), run: ({goToId}) => void goToId(goal)})])
    const render = () => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><RoomProvider value="!r"><Timeline roomId="!r" covered={isCovered} /></RoomProvider></AppProvider>))
    await render()
    const shown = () => rows().map(row => row.dataset.id).join()
    for (const now of steps) {
      if ((visible !== 'visible' || isCovered) && ['scroll', 'touch', 'letGo', 'jump', 'newest'].includes(now.act)) continue // nobody can do that then
      if (['scroll', 'jump', 'newest', 'leaveUpThere', 'touch', 'letGo', 'mark', 'readElsewhere', 'startOver'].includes(now.act) || (now.act === 'answer' && !now.ok)) isUntouched = false
      if (now.act === 'arrive') {
        say(now.kinds)
        change()
        if (now.isDrawn) await draw()
      } else if (now.act === 'arriveBetween') {
        for (let i = 0; i < now.answers; i++) await answerNext()
        say(now.kinds)
        change()
        await answerNext()
      } else if (now.act === 'missAgain') {
        for (let i = 0; i < now.answers; i++) await answerNext()
        if (isBehind) continue
        if (!hidden.size) {
          const missing = now.missing.slice(0, Math.max(0, MOST - said.length - 1))
          hidden = new Set(missing.map((_, i) => said.length + i))
          owed.push(...missing.flatMap(({mine}, i) => (mine ? [] : [said.length + i])))
          said.push(...missing, ...now.kinds.slice(0, MOST - said.length - missing.length))
          change()
          await draw()
        } // or some have been missing from the start
        for (let i = 0; i < now.finds; i++) await answerNext()
        ;[isBehind, isFilled, isFirstGap, news] = [true, false, false, Promise.withResolvers()]
        await draw()
        if (now.isFilled) {
          await fill(true)
          await arrive()
        }
      } else if (now.act === 'mark') {
        for (let i = 0; i < now.answers; i++) await answerNext()
        // The page hears only whether there's a mark. So it can't notice that one is moved.
        const from = Math.floor(now.from * said.length)
        if (marked === null && !drawnMark && !hidden.has(from)) {
          marked = from
          scrolledPast.clear() // what they did before says nothing any more
        }
        await draw()
      } else if (now.act === 'fill') await fill(now.isDrawn)
      else if (now.act === 'arrived') await arrive()
      else if (now.act === 'touch') {
        owed.forEach(n => mayBeAbove.add(n)) // it keeps the view where it is
        still = {shown: shown(), until: Date.now() + 1000}
        await act(async () => void timeline().dispatchEvent(new Event('pointerdown', {bubbles: true})))
      } else if (now.act === 'letGo') {
        still = null
        await act(async () => void timeline().dispatchEvent(new Event(now.how, {bubbles: true})))
      } else if (now.act === 'draw') await draw()
      else if (now.act === 'scroll') {
        owed = []
        await scrollBy(now.to * atEnd())
      } else if (now.act === 'jump') {
        const to = Math.floor(now.to * said.length)
        if (hidden.has(to) || !rows().some(row => numberOf(row) === to)) continue
        const last = Math.max(...between(timeline().scrollTop, timeline().scrollTop + VIEW))
        goal = `$${to}`
        const readBefore = read
        await press(/^link$/)
        await settle()
        look()
        const [first] = between(timeline().scrollTop, timeline().scrollTop + VIEW)
        for (let n = last + 1; n < first; n++) {
          if (seen.has(n) || scrolledPast.has(n) || said[n].mine || n <= readBefore) continue
          expect(read, 'what they jump over isn’t read by getting there').toBeLessThan(n)
          jumpedOver.add(n)
        }
        owed = []
      } else if (now.act === 'newest') {
        if (!buttonFor(/newest|jumped over/)) continue
        // It says that they're done with all of it, and achat may tell the server at once.
        owed = []
        jumpedOver.clear()
        said.forEach((_, n) => scrolledPast.add(n)) // also for what they jump to later
        await press(/newest|jumped over/)
      } else if (now.act === 'leaveUpThere') {
        if (visible !== 'visible' || isCovered || !isLive || isBehind || hidden.size) continue
        await act(async () => void beThere()) // or what was missed before is still to be found once they're back
        await draw()
        await answerAll(settle)
        await wait(2000) // also for a finger
        await answerAll(settle)
        owed = []
        await scrollBy(now.to * atEnd())
        if (now.waits) await wait(2000)
        const look = async (isVisible: boolean) => {
          visible = isVisible ? 'visible' : 'hidden'
          await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
        }
        const isUpThere = atEnd() - timeline().scrollTop >= 80 && !page.querySelector('.timeline[data-opening]')
        const onScreen = () => new Map(rows().map(row => [numberOf(row), topOf(row) - timeline().scrollTop] as const).filter(([, top]) => top > -HEIGHT && top < VIEW))
        const before = onScreen()
        await look(false)
        say(now.kinds)
        change()
        await draw()
        await look(true)
        await answerAll(settle)
        await wait(2000)
        await answerAll(settle)
        rethrow()
        const after = new Map(rows().map(row => [numberOf(row), topOf(row) - timeline().scrollTop]))
        if (isUpThere) expect([...before].map(([n]) => [n, after.get(n)]), 'what’s being read stays where it is').toEqual([...before])
      } else if (now.act === 'cutOff') {
        if (isLive) [isLive, link] = [false, Promise.withResolvers()]
        if (now.isDrawn) await draw()
      } else if (now.act === 'reconnect') {
        if (isLive) continue
        const from = said.length
        if (now.isLiveFirst) await draw() // the page always hears of it before that's over
        say(now.kinds)
        if (now.keeps !== null && said.length > from) [loadedFrom, anew] = [Math.max(loadedFrom, said.length - now.keeps), anew + 1]
        change()
        if (!now.isLiveFirst) await draw()
        isLive = true
        await act(async () => link.resolve(hasCome()))
        await draw()
      } else if (now.act === 'readElsewhere') {
        read = Math.max(read, Math.floor(now.upTo * said.length) - 1)
        if (now.isDrawn) await draw()
      } else if (now.act === 'startOver') {
        ;[loadedFrom, anew] = [Math.max(loadedFrom, said.length - now.keeps), anew + 1]
        change()
        await draw()
      } else if (now.act === 'answer') {
        if (!now.ok) owed.forEach(n => mayBeAbove.add(n)) // it can be the one that says where to go
        answer(now.pick, now.ok)
        await settle()
      } else if (now.act === 'cover') {
        isCovered = now.isCovered
        await render()
      } else if (now.act === 'wait') await wait(now.ms)
      else {
        visible = now.isVisible ? 'visible' : 'hidden'
        await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
      }
      look()
      rethrow()
      if (still && Date.now() < still.until) expect(shown(), 'nothing moves under a finger').toBe(still.shown)
    }

    if (!isLive) {
      await draw()
      isLive = true
      await draw()
      await act(async () => link.resolve(hasCome()))
    }
    if (isBehind || hidden.size) {
      isBehind = true
      await draw() // the page always hears of it before it's over
      await fill(true)
      await arrive()
    }
    ;[visible, isCovered] = ['visible', false]
    await render()
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    await draw()
    const calm = async () => {
      for (let i = 0; i < 4; i++) {
        await answerAll(settle)
        await wait(5000)
      }
      await answerAll(settle)
      await draw()
      rethrow()
    }
    await calm()
    look()
    const above = rows().filter(row => topOf(row) + HEIGHT <= timeline().scrollTop).map(numberOf)
    expect(unseen().filter(n => above.includes(n) && !mayBeAbove.has(n)), 'the view hasn’t gone past what was missed').toEqual([])
    const wasUnread = above.filter(n => n < before.length && isNew(n) && !seen.has(n) && !mayBeAbove.has(n))
    if (isUntouched) expect(wasUnread, 'nor past what was unread when it opened').toEqual([])
    await scrollTo(timeline().scrollTop) // if it couldn't find out where to open, it waits for somebody to do something
    await calm()
    const mentions = () => Number(/of (\d+) messages/.exec(page.querySelector('.timeline-buttons [aria-label*="mention"]')?.getAttribute('aria-label') ?? '')?.[1] ?? page.querySelectorAll('.timeline-buttons [aria-label*="mention"]').length)
    expect(mentions(), 'the way leads to each that nobody has seen').toBeGreaterThanOrEqual(missed(Infinity).length)
    // Somebody looks at all of it.
    owed = []
    for (let top = 0; ; top += VIEW / 2) {
      await scrollBy(top)
      if (top >= atEnd()) break
    }
    await calm()
    expect(mentions(), 'nothing is held any more').toBe(0)
    expect(said.filter((_, n) => isNew(n)), 'and all of it is read').toEqual([])
  } finally {
    dispatchEvent(new Event('pointercancel')) // or the next one would begin with a finger down
    await act(async () => root.unmount())
    page.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}

type Story = Parameters<typeof play>[0]
const [own, other, mention, both] = [{mine: true, highlighted: false}, {mine: false, highlighted: false}, {mine: false, highlighted: true}, {mine: true, highlighted: true}]
/** Orders that were once found. The random ones may not meet them again. */
it.each<[string, Story]>([
  ['what was missed has come into the middle, and achat says that it’s complete before that’s drawn', {
    before: [own, mention, own], readAtFirst: 0, gap: [.3334, 1],
    steps: [{act: 'fill', isDrawn: false}, {act: 'arrived'}, {act: 'arriveBetween', answers: 2, kinds: [own]}, {act: 'answer', pick: 0, ok: false}, {act: 'scroll', to: 1}, {act: 'arriveBetween', answers: 1, kinds: [own]}, {act: 'arriveBetween', answers: 1, kinds: [own]}],
  }],
  ['one comes between finding out that nothing is unread and saying so', {
    before: [own], readAtFirst: 0, gap: [0, 0],
    steps: [{act: 'answer', pick: 0, ok: false}, {act: 'scroll', to: 1}, {act: 'arriveBetween', answers: 2, kinds: [mention, own, own, own, own]}],
  }],
  ['one that was missed comes before the place where the conversation is to open', {
    before: [mention, own], readAtFirst: 0, gap: [0, 1],
    steps: [{act: 'arrive', kinds: [mention], isDrawn: false}, {act: 'answer', pick: 0, ok: true}, {act: 'arrive', kinds: [own, own], isDrawn: false}, {act: 'answer', pick: 0, ok: true}],
  }],
  ['a thread turns out to be missing one above the line where it opened', {
    before: [mention, own], readAtFirst: 0, gap: [0, 1], isKnown: false,
    steps: [{act: 'wait', ms: 5000}, {act: 'touch'}, {act: 'answer', pick: 0, ok: false}, {act: 'missAgain', answers: 2, missing: [own], kinds: [own], finds: 1, isFilled: false}, {act: 'arrive', kinds: [own, own, own], isDrawn: false}],
  }],
  ['another device marks the chat as unread from further up just after it opened', {
    before: [mention, own, own, own, mention], readAtFirst: .1667, gap: [0, 0],
    steps: [{act: 'mark', answers: 2, from: 0}, {act: 'scroll', to: 1}],
  }],
  ['another device does that while somebody scrolls here', {
    before: [mention, own, own, own, mention], readAtFirst: .1667, gap: [0, 0],
    steps: [{act: 'answer', pick: 0, ok: true}, {act: 'answer', pick: 0, ok: true}, {act: 'scroll', to: .5001}, {act: 'scroll', to: 1}, {act: 'mark', answers: 0, from: 0}],
  }],
  ['a finger is down while the chat is marked as unread, and then the connection goes', {before: [mention, both, both, both, both], readAtFirst: 0, steps: [{act: 'mark', answers: 2, from: 0.2}, {act: 'touch'}, {act: 'cutOff', isDrawn: false}, {act: 'missAgain', answers: 1, missing: [both], kinds: [both], finds: 3, isFilled: false}, {act: 'answer', pick: 0, ok: false}, {act: 'arriveBetween', answers: 1, kinds: [mention, both, both, both, both]}], gap: [0, 0], isKnown: false}],
  ['achat has just started, and more comes before it has found where to open', {
    before: [mention, both, both, both, both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'reconnect', kinds: [], keeps: null, isLiveFirst: false}, {act: 'arrive', kinds: [mention, both], isDrawn: false}],
  }],
  ['a finger is down at the line while more comes, and the line then moves', {
    before: [mention], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'missAgain', answers: 1, missing: [both], kinds: [both, both, mention], finds: 1, isFilled: false}, {act: 'readElsewhere', upTo: .2, isDrawn: false}, {act: 'touch'}, {act: 'arrive', kinds: [mention, both, both, both, both], isDrawn: false}],
  }],
  ['a finger is down at the end while the list starts over, and more comes while the page is hidden', {
    before: [both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'touch'}, {act: 'reconnect', kinds: [both], keeps: 1, isLiveFirst: false}, {act: 'look', isVisible: false}, {act: 'arriveBetween', answers: 1, kinds: [mention, both, both, both]}, {act: 'wait', ms: 5000}, {act: 'arrive', kinds: [both, both], isDrawn: true}],
  }],
  ['a page lies over a chat that’s at its end, and more comes than fits on the screen', {
    before: [both], readAtFirst: 0, gap: [0, 0],
    steps: [{act: 'answer', pick: 0, ok: true}, {act: 'wait', ms: 5000}, {act: 'cover', isCovered: true}, {act: 'arrive', kinds: [mention, other, other, other, other, other], isDrawn: true}, {act: 'wait', ms: 5000}, {act: 'cover', isCovered: false}, {act: 'wait', ms: 5000}],
  }],
  ['a finger is down after a thread has fallen behind, and what was missing comes in above', {
    before: [both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'reconnect', kinds: [], keeps: null, isLiveFirst: false}, {act: 'answer', pick: 0, ok: false}, {act: 'answer', pick: 2, ok: false}, {act: 'missAgain', answers: 0, missing: [mention, both], kinds: [both], finds: 0, isFilled: false}, {act: 'arriveBetween', answers: 1, kinds: [both, mention]}, {act: 'touch'}],
  }],
  ['somebody touches a thread at its line, and the line goes up to what was missing', {
    before: [both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'missAgain', answers: 0, missing: [both, mention, both, other, both, both], kinds: [both, mention], finds: 2, isFilled: true}, {act: 'touch'}],
  }],
  ['somebody jumps past what they had scrolled through before', {
    before: [both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'arriveBetween', answers: 1, kinds: [both, both, both, both]}, {act: 'scroll', to: 1}, {act: 'arrive', kinds: [other, both, both, both, both], isDrawn: true}, {act: 'scroll', to: 1}, {act: 'arriveBetween', answers: 1, kinds: [both, both, other, both, other]},
      {act: 'answer', pick: 2, ok: true}, {act: 'jump', to: .1788}, {act: 'answer', pick: 3, ok: true}, {act: 'jump', to: .5456}, {act: 'arriveBetween', answers: 2, kinds: [other, other, mention, other]}, {act: 'touch'}, {act: 'jump', to: .5808},
      {act: 'arrive', kinds: [other, mention, other, mention, other, other, other, other], isDrawn: true}, {act: 'wait', ms: 5000}],
  }],
  ['the connection goes again before achat has found where to open', {
    before: [both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'reconnect', kinds: [both, both, both, mention], keeps: null, isLiveFirst: false}, {act: 'cutOff', isDrawn: false}, {act: 'arriveBetween', answers: 1, kinds: [both, both]}, {act: 'arrive', kinds: [both, mention], isDrawn: false}],
  }],
  ['the list starts over while a finger is down at the end, and somebody presses again', {
    before: [both, both, both, both, both, both], readAtFirst: 0, gap: [0, 0], isKnown: false, isLiveAtFirst: false,
    steps: [{act: 'arriveBetween', answers: 1, kinds: [both]}, {act: 'touch'}, {act: 'arrive', kinds: [other, both, both, both, both], isDrawn: false}, {act: 'reconnect', kinds: [both, both], keeps: 1, isLiveFirst: false}, {act: 'touch'}],
  }],
  ['one that was missing from a thread comes above the others while somebody is away', {
    before: [mention, own, mention], readAtFirst: 0, gap: [0, 1], isKnown: false,
    steps: [{act: 'arriveBetween', answers: 1, kinds: [own]}, {act: 'look', isVisible: false}, {act: 'arrive', kinds: [mention, own], isDrawn: false}],
  }],
  ['one that mentions nobody comes between them', {
    before: [own, own, other, own, mention], readAtFirst: 0.2, gap: [0.4, 1], isKnown: false,
    steps: [{act: 'arriveBetween', answers: 1, kinds: [own]}, {act: 'look', isVisible: false}, {act: 'arrive', kinds: [mention, own], isDrawn: false}],
  }],
  ['somebody goes to one near the end, and reads on there', {
    before: Array.from({length: 15}, () => other), readAtFirst: 0, gap: [0, 0],
    steps: [...Array.from({length: 6}, () => ({act: 'answer', pick: 0, ok: true} as const)), {act: 'jump', to: .8}, {act: 'wait', ms: 600}, {act: 'scroll', to: 1}, {act: 'wait', ms: 600}],
  }],
  ['somebody finds on coming back what came while nobody was there, and leaves again at once', {
    before: [both], readAtFirst: 0, gap: [0, 0], isThereAtFirst: false,
    steps: [{act: 'arriveBetween', answers: 1, kinds: [both]}, {act: 'arrive', kinds: [both, mention, both, both], isDrawn: false}, {act: 'leaveUpThere', to: 0, waits: false, kinds: [both]}],
  }],
  ['somebody goes to the newest, which says that they’re done with all of it, and jumps back and forth after that', {
    before: [both, both, both, both, mention], readAtFirst: 0, gap: [.0007, 0], isKnown: false, isThereAtFirst: false,
    steps: [{act: 'answer', pick: 0, ok: false}, {act: 'missAgain', answers: 1, missing: [both, both, both, both, other, both], kinds: [both, own, other], finds: 1, isFilled: false}, {act: 'fill', isDrawn: false}, {act: 'startOver', keeps: 3}, {act: 'cover', isCovered: false}, {act: 'arrived'}, {act: 'readElsewhere', upTo: .0284, isDrawn: false},
      {act: 'newest'}, {act: 'draw'}, {act: 'jump', to: .4905}, {act: 'cutOff', isDrawn: false}, {act: 'answer', pick: 0, ok: true}, {act: 'jump', to: .9908}, {act: 'answer', pick: 0, ok: true}, {act: 'letGo', how: 'click'}, {act: 'draw'}],
  }],
])('nothing is lost when %s', (_, story) => play(story))

fuzz('nothing new counts as read without being seen, whenever achat hears how far was read', 150, fc.asyncProperty(
  fc.record({before: fc.array(kind, {minLength: 1, maxLength: 15}), readAtFirst: share, steps: fc.array(step, {maxLength: 25}), gap: fc.tuple(share, fc.oneof(fc.constant(0), fc.nat(10))), isKnown: fc.boolean(), isLiveAtFirst: fc.boolean(), isThereAtFirst: fc.boolean()}), play))
