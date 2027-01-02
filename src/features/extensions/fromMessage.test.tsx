import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {panelHref, roomHref, settingsHref} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {Fetching, Identity, Message, RoomExtension, TrustIssue} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
const Page = runtime.read(screensFacet)[0].Component
const CODE = '/** @name Quiet */\nexport default () => []\n// End'
const NEWER = CODE.replace('[]', '[0]')
const block = (code: string) => `\`\`\`\n${code}\n\`\`\``

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let encrypted: boolean
let trust: Identity['trust'] | null
let isOffline = false
/** What a message with a file brings. */
let file: {name: string; hash: string; load: (following: Fetching) => Promise<string>; trustIssue?: TrustIssue | null} | null = null
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
/** Until what it does is done: a button can't be pressed meanwhile. */
const press = async (name: string) => {
  passTime(SECOND_TAP_MS)
  const pressed = button(name)!
  await act(async () => pressed.click())
  await vi.waitFor(async () => {
    await settle()
    expect(pressed.isConnected && pressed.disabled).toBe(false)
  })
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  stopClock()
  localStorage.clear()
  ;[encrypted, trust] = [true, 'verified']
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: ({textLinksFacet}) => textLinksFacet.of({id: 'quiet', find: () => []})})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  location.hash = ''
  history.replaceState({}, '') // or the next test would seem to come from there, too
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const keepCopies = () => {
  keepCodeHere()
}
const type = (code: string) => act(async () => {
  const field = page.querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, code)
  field.dispatchEvent(new Event('input', {bubbles: true}))
})
const GARDEN = {id: '!g:x', name: 'Garden club', encrypted: true, invited: false}
const mayChange = vi.fn(async () => true)
const put = vi.fn(async () => ({id: 'x', eventId: '$2', addedBy: '@me:x'}))
const showMessage = async (body: string, over: Partial<Message> = {}) => {
  const chat = standIn({
    roomExtensions: {mayChange, put, current: async () => [{id: 'x', eventId: '$1', addedBy: '@me:x'}], load: async () => ({source: CODE, writtenBy: 'Me', writer: {id: '@me:x', mine: true}}), look: async () => ({name: readClaims(CODE).name, writtenBy: 'Me', writer: {id: '@me:x', mine: true}})},
    rooms: () => [GARDEN], room: () => ({encrypted, name: 'Garden club'}), ownExtensions: {list: () => null},
    identities: {of: () => trust && {trust, unconfirmed: []}, look: vi.fn(async () => ({}))},
    extensionFiles: {in: async ({eventId}: Message) => {
      if (isOffline) throw new Error('offline')
      return eventId === '$file' && file ? {name: file.name, hash: file.hash} : null
    }, load: async (_: Message, following: Fetching) => ({source: await file!.load(following), trustIssue: file!.trustIssue ?? null})},
  })
  const message = {id: '1', roomId: '!a:x', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, sentAt: 1, edited: false, body, ...over} as Message
  const draw = (what: React.ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
  await draw(<InMessage message={message} />)
  return draw
}
/** Draws the message, and after its button the page about the code. */
const show = async (body: string, over: Partial<Message> = {}) => {
  const draw = await showMessage(body, over)
  await settle()
  const [chip] = page.querySelectorAll('button')
  if (!chip) return null
  await press(chip.textContent!)
  await draw(<Page argument={null} />)
  await settle()
  return page
}

it('shows what the message says besides, such as who asked for it, apart from achat’s own words', async () => {
  const shown = (await show(`│ Here it is:\n${block(CODE).replace(/^/gm, '│ ')}\n@ann:x asked for this.`))!
  const claims = [...shown.querySelectorAll('figure.claim')].map(({textContent}) => textContent)
  expect(claims).toContain('The rest of the message@ann:x asked for this.')
  await press('Show code')
  expect(shown.querySelector('pre')!.textContent!.trim()).toBe(CODE)
})

it('says in an encrypted conversation that whoever sent it isn’t verified', async () => {
  const warns = async (now: typeof trust, over: Partial<Message> = {}, isEncrypted = true) => {
    ;[trust, encrypted] = [now, isEncrypted]
    return (await show(block(CODE), over))!.textContent!.includes('You haven’t verified Claude.')
  }
  expect([await warns('unverified'), await warns('none'), await warns(null)]).toEqual([true, true, true])
  expect([await warns('verified'), await warns('unverified', {mine: true}), await warns('unverified', {}, false)]).toEqual([false, false, false])
})

it('has the sender’s id on a line of its own, where no name can pass for it', async () => {
  const shown = (await show(block(CODE), {senderName: 'Claude (@claude:x)', senderId: '@evil:x'}))!
  const from = [...shown.querySelectorAll('figure.claim')].find(({textContent}) => textContent?.startsWith('Sent by'))!
  expect([from.querySelector('blockquote')!.firstChild!.textContent, from.querySelector('small')!.textContent]).toEqual(['Claude (@claude:x)', '@evil:x'])
})

it('goes on saying whose it was once it’s added', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Turn on')
  const ofOne = () => [...button('Send a copy')!.closest('section')!.querySelectorAll('figure.claim')].map(({textContent}) => textContent).filter(words => /^Sent by|The original was sent by/.test(words!))
  expect(ofOne()).toEqual(['Sent byAnn@ann:x'])
  expect(page.textContent).not.toContain('can’t confirm that they sent it')
  encrypted = false
  await show(block(NEWER), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Update')
  expect(page.textContent).toContain('can’t confirm that they sent it')
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, extensions.own.list()[0].id))
  await settle()
  expect(ofOne(), 'typed by oneself').toEqual([])
})

it.each<[string, Identity['trust'] | null, Partial<Message>, boolean]>([
  ['verified', 'verified', {}, false], ['oneself', null, {mine: true}, false],
  ['not verified', 'unverified', {}, true], ['without keys', 'none', {}, true], ['not known yet', null, {}, true],
  ['verified, but the message has a warning', 'verified', {trustIssue: {text: 'Not encrypted', level: 'warning'}}, true],
])('goes on saying whether it’s sure who sent it, for somebody %s', async (_, now, over, isInDoubt) => {
  keepCopies()
  trust = now
  await show(block(CODE), over)
  await press('Turn on')
  expect(button('Send a copy')).toBeDefined()
  expect(page.textContent!.includes('can’t confirm that they sent it')).toBe(isInDoubt)
})

it('remembers whether the code was changed, and no half of a character in a long name, which the engine wouldn’t save', async () => {
  keepCopies()
  await show(block(CODE), {senderName: `${'a'.repeat(59)}👍👍`})
  await press('Turn on')
  expect(extensions.own.list()[0].from).toEqual({id: '@claude:x', name: `${'a'.repeat(59)}👍`, isChanged: false, isSure: true, sentAt: 1})
  await show(block(NEWER))
  await press('Edit the code')
  await type(`${NEWER}\n// mine`)
  await press('Next')
  await press('Update')
  expect(extensions.own.list()[0].from).toMatchObject({name: 'Claude', isChanged: true})
})

it('says that a new version is from somebody else than the one it’s for, but not that it’s from the same person', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Turn on')
  await show(block(CODE.replace('[]', '[1]')), {senderName: 'Ann (new phone)', senderId: '@ann:x'})
  expect(page.textContent).toContain('This takes the place of the version you have')
  expect(page.textContent).not.toContain('from someone else')
  await show(block(CODE.replace('[]', '[2]')), {senderName: 'Ann', senderId: '@evil:x'})
  const warning = [...page.querySelectorAll('p')].find(({textContent}) => textContent!.includes('from someone else'))!
  expect([warning.textContent, warning.querySelector('small')!.textContent]).toEqual(['This version is from someone else. Yours is from Ann @ann:x', '@ann:x'])
  await show(block(CODE.replace('[]', '[3]')), {senderName: 'Me', senderId: '@me:x', mine: true})
  expect(page.textContent, 'that’s no warning about oneself').not.toContain('from someone else')
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, extensions.own.list()[0].id))
  await show(block(CODE.replace('[]', '[4]')), {senderName: 'Ann', senderId: '@ann:x'})
  expect(page.textContent, 'written by oneself').toContain('This version is from someone else. Yours didn’t come from them')
})

const LONG = `/** @name Quiet */\nexport default ({messageExtrasFacet}) => [\n${Array.from({length: 9}, (_, i) => `  messageExtrasFacet.of({id: 'part-${i}'}),`).join('\n')}\n]\n// End`
it.each([
  ['other code in its place', `/** @name Quiet */\nexport default ({actionsFacet}) => [\n  actionsFacet.of({id: 'loud'}),\n]\n// End`, false],
  ['other lines around', LONG.replaceAll('  ', '\t').replace('// End', `${'// a note of mine\n'.repeat(40)}// End`), true],
  ['one line of it gone', LONG.replace(/.*part-3.*\n/, ''), true],
])('says whose it was after changes only while much of it is left: %s', async (_, changed, isTheirs) => {
  keepCopies()
  await show(block(LONG), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Edit the code')
  await type(changed)
  await press('Next')
  expect(page.textContent!.includes('You changed this. The original was sent by')).toBe(isTheirs)
  await press('Turn on')
  expect(extensions.own.list()[0].from).toEqual(isTheirs ? {id: '@ann:x', name: 'Ann', isChanged: true, isSure: true, sentAt: 1} : null)
})

it('takes a small change to code on one line for a small one', async () => {
  const line = `/** @name Quiet */ export default () => [${'"x",'.repeat(50)}]`
  await show(block(`${line}\n// End`), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Edit the code')
  await type(`${line.replace('"x"', '"y"')}\n// End`)
  await press('Next')
  expect(page.textContent).toContain('You changed this. The original was sent by')
})

it('offers nothing where a message has several, because nobody could tell which one is meant', async () => {
  expect(await show(`${block(CODE)}\nor\n${block(CODE.replace('Quiet', 'Loud'))}`)).toBeNull()
})

describe('a new version', () => {
  const ANN = {senderName: 'Ann', senderId: '@ann:x', sentAt: 10}
  const words = () => page.querySelector('.extension-version')!.textContent
  const isBrief = () => button('Update') !== undefined && !page.textContent!.includes('Who should have it?')
  /** Ann's, sent at 10, and on. */
  const have = async (code = CODE, rooms: readonly string[] | null = null) => {
    keepCopies()
    await show(block(code), ANN)
    await press('Turn on')
    await act(async () => extensions.own.setRooms(extensions.own.list()[0].id, rooms))
  }
  /** Only the message. */
  const draw = async (code: string, over: Partial<Message> = {}) => {
    await act(async () => root.render(null))
    await showMessage(block(code), {...ANN, ...over})
    await settle()
    return words()
  }

  it('says under each message what its code is to the one that the person has', async () => {
    await have()
    expect(await draw(CODE)).toBe('You have this version.Open')
    expect(await draw(NEWER, {sentAt: 11})).toBe('Update “Quiet”')
    expect(await draw(NEWER, {sentAt: 9})).toBe('You have a newer version.Look at this one')
    expect(await draw(NEWER, {sentAt: 11, senderId: '@bob:x'}), 'nothing says that this is a version of Ann’s').toBe('Look at this extension')
    expect(await draw(NEWER.replace('Quiet', 'Loud'), {sentAt: 11})).toBe('Look at this extension')
    const state = vi.spyOn(extensions.own, 'state').mockReturnValue({kind: 'failed', why: 'x'})
    expect(await draw(CODE)).toBe('You have this version, but it isn’t working.Open')
    state.mockRestore()
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    expect(await draw(CODE)).toBe('You have this version. It’s off.Open')
    await act(async () => extensions.own.put({name: 'Quiet', source: 'other', rooms: null}))
    expect(await draw(NEWER, {sentAt: 11}), 'of which one?').toBe('Look at this extension')
    expect(await draw(CODE), 'that’s still so').toContain('You have this version')
  })

  it('takes one step from the same person: what changed, and a button that puts it where the one before was', async () => {
    await have(CODE, ['!a:x'])
    const [{id}] = extensions.own.list()
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(true)
    expect(page.textContent).toContain('Like the version you have, it can do anything you can do in achat.')
    expect([page.querySelector('ins')!.textContent, page.querySelector('del')!.textContent]).toEqual(['Added: export default () => [0]', 'Removed: export default () => []'])
    await press('Show all the code')
    expect(page.querySelector('pre')!.textContent).toBe(`${NEWER}\n`)
    await press('Update')
    expect(extensions.own.list()).toMatchObject([{id, rooms: ['!a:x'], from: {id: '@ann:x', sentAt: 11}}])
    expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(`${NEWER}\n`)
  })

  it.each<[string, () => Partial<Message>, string]>([
    ['another person', () => ({senderId: '@bob:x', senderName: 'Bob'}), 'This version is from someone else.'],
    ['a conversation that isn’t encrypted', () => { encrypted = false; return {} }, 'achat can’t tell who wrote this.'],
    ['a message that its sender changed', () => ({edited: true}), 'This message was edited after it was sent.'],
    ['a message with a warning', () => ({trustIssue: {text: 'Sent from an unknown device', level: 'warning'}}), 'Sent from an unknown device'],
    ['somebody who isn’t verified by now', () => { trust = 'unverified'; return {} }, 'You haven’t verified Ann.'],
    ['somebody of whom that isn’t known', () => { trust = null; return {} }, 'You haven’t verified Ann.'],
  ])('is as visible as anything new when it’s from %s', async (_, given, warning) => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11, ...given()})
    expect(isBrief()).toBe(false)
    for (const words of [warning, 'This code can do anything you can do in achat', 'Code, ', 'Who should have it?', 'What changed since the version you have']) expect(page.textContent).toContain(words)
  })

  it('isn’t one step if the one before was never sure to be from them', async () => {
    encrypted = false
    await have()
    encrypted = true
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(false)
  })

  it('compares with nothing that the person never looked at on this device', async () => {
    await have()
    const agreed = vi.spyOn(extensions.own, 'agreedHash').mockReturnValue(null)
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(false)
    expect(page.textContent).toContain('Code, ')
    expect(page.textContent).not.toContain('What changed')
    agreed.mockRestore()
  })

  it('says what it ends: the person’s own changes, and answering by itself', async () => {
    await have()
    const [{id, from}] = extensions.own.list()
    vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
    await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// mine`, rooms: null, from: {...from!, isChanged: true}}, id))
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(true)
    expect(page.textContent).toContain('You’ve changed the version you have yourself. Your changes aren’t in this one, so updating drops them.')
    expect(page.textContent).toContain('may reply by itself. You’ll have to allow that again for this one.')
    expect(await draw(CODE)).toBe('You have this version, with your own changes.Look at this one')
  })

  it('says when it’s older, and that one that’s off comes on', async () => {
    await have()
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    await show(block(NEWER), {...ANN, sentAt: 9})
    expect(page.textContent).toContain('This was sent before the version you have.')
    await press('Use this version and turn on')
    expect(extensions.own.isOn(extensions.own.list()[0])).toBe(true)
  })

  it('can become another one beside it', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await press('Add it as another one')
    expect(button('Update')).toBeUndefined()
    await press('Turn on')
    expect(extensions.own.list()).toHaveLength(2)
  })
  it.each<[string, Partial<Message>]>([['oneself, who can have pasted it', {mine: true, senderId: '@me:x'}]])('isn’t one step from %s', async (_, given) => {
    keepCopies()
    await show(block(CODE), {...ANN, ...given})
    await press('Turn on')
    await show(block(NEWER), {...ANN, sentAt: 11, ...given})
    expect(isBrief()).toBe(false)
  })

  it('isn’t one step where several have the name', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await act(async () => extensions.own.put({name: 'Quiet', source: 'other', rooms: null}))
    await settle()
    expect(isBrief()).toBe(false)
  })

  it('says “Update and turn on” with every warning too', async () => {
    await have()
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    encrypted = false
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(button('Update and turn on')).toBeDefined()
  })

  it('leads back once that’s done, if the person came from a conversation, unlike one that’s new', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {})
    const pressHavingComeFrom = async (before: string, name: string) => {
      history.replaceState({before}, '')
      await press(name)
    }
    keepCopies()
    await show(block(CODE), ANN)
    await pressHavingComeFrom(roomHref('!a:x'), 'Turn on')
    expect(back).not.toHaveBeenCalled()
    await show(block(NEWER), {...ANN, sentAt: 11})
    const here = location.hash
    await pressHavingComeFrom(settingsHref, 'Update')
    expect([location.hash, back.mock.calls.length]).toEqual([here, 0])
    await show(block(NEWER.replace('[0]', '[1]')), {...ANN, sentAt: 12})
    await pressHavingComeFrom(roomHref('!a:x'), 'Update')
    expect(back).toHaveBeenCalledOnce()
  })

  it('says so if it’s the one they had before', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await press('Update')
    await show(block(CODE), {...ANN, sentAt: 12})
    expect(page.textContent).toContain('You’ve had this version before.')
  })

  it('knows a version whose code comes a moment later', async () => {
    await have()
    const has = vi.spyOn(extensions.own, 'hasCode').mockReturnValue(false)
    expect(await draw(CODE)).not.toContain('You have this version')
    has.mockRestore()
    await act(async () => extensions.own.setRooms(extensions.own.list()[0].id, null))
    await settle()
    expect(words()).toContain('You have this version.')
  })

  it('has its button also if the storage never answers', async () => {
    await have()
    vi.spyOn(extensions.own, 'code').mockReturnValue(new Promise(() => {}))
    vi.useFakeTimers()
    await act(async () => root.render(null))
    await showMessage(block(NEWER), {...ANN, sentAt: 11})
    await act(() => vi.advanceTimersByTimeAsync(5000))
    vi.useRealTimers()
    expect([page.querySelector('[data-unknown]'), words()]).toEqual([null, 'Update “Quiet”'])
  })

  it('leads back to the one before in one step, right there', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await press('Update')
    expect(await draw(NEWER, {sentAt: 11})).toBe('You have this version.OpenGo back to the version you had before')
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    const back = vi.spyOn(extensions.own, 'goBack')
    await press('Go back to the version you had before and turn it on')
    expect(back).toHaveBeenCalledOnce()
    expect(words()).toBe('Update “Quiet”')
    expect(await draw(CODE)).toBe('You have this version.OpenGo back to the version you had before (off)')
  })

  describe('of one that a conversation has', () => {
    const there = {id: 'x', eventId: '$1', addedBy: '@me:x'}
    const from = {id: '@ann:x', name: 'Ann', isChanged: false, isSure: true, sentAt: 10}
    beforeEach(async () => {
      keepCopies()
      mayChange.mockResolvedValue(true)
      extensions.follow(GARDEN.id, [there])
      await extensions.own.ofRooms.turnOn(GARDEN.id, there, CODE, {from})
    })

    it('says so, with where it is', async () => {
      expect(await draw(CODE)).toBe('You have this version in “Garden club”.Open')
      expect(await draw(NEWER, {sentAt: 11})).toBe('Update “Quiet” in “Garden club”')
      expect(await draw(NEWER, {sentAt: 9})).toBe('You have a newer version in “Garden club”.Look at this one')
      expect(await draw(NEWER, {sentAt: 11, senderId: '@bob:x'})).toBe('Look at this extension')
      mayChange.mockResolvedValue(false)
      expect(await draw(NEWER, {sentAt: 11}), 'only who may change it can update it').toBe('Look at this extension')
      await act(async () => extensions.own.put({name: 'Quiet', source: 'other', rooms: null, from}))
      expect(await draw(NEWER, {sentAt: 11}), 'their own comes first').toBe('Update “Quiet”')
    })

    it('goes on saying so while the conversation has another version, and says nothing once it has none', async () => {
      extensions.follow(GARDEN.id, [{...there, eventId: '$2'}])
      expect(await draw(CODE)).toBe('You have this version in “Garden club”.Open')
      expect(await draw(NEWER, {sentAt: 11})).toBe('Update “Quiet” in “Garden club”')
      extensions.follow(GARDEN.id, [])
      expect(await draw(CODE)).toBe('Look at this extension')
    })

    it('goes on saying so while the conversation is getting another version, and nobody knows yet which', async () => {
      let [replaced, has] = [['x'], [{...there, eventId: '$2'}]]
      const leave = extensions.connect(standIn({
        subscribe: () => () => {}, ownExtensions: {list: () => undefined, update: async () => { throw new Error('not now') }},
        roomExtensions: {list: () => [], replaced: () => replaced, ask: async () => has},
      }))
      extensions.follow(GARDEN.id, [])
      expect(await draw(CODE)).toBe('You have this version in “Garden club”.Open')
      ;[replaced, has] = [[], []]
      expect(await draw(CODE)).toBe('Look at this extension')
      leave()
    })

    it('goes by the one that’s there if another with this name was removed, also before the conversation is opened', async () => {
      const gone = {id: 'gone', eventId: '$0', addedBy: '@me:x'}
      await extensions.own.ofRooms.turnOn('!unopened:x', gone, CODE, {from})
      const leave = extensions.connect(standIn({
        subscribe: () => () => {}, ownExtensions: {list: () => undefined, update: async () => { throw new Error('not now') }},
        roomExtensions: {list: () => [there], ask: async () => []},
      }))
      expect(await draw(NEWER, {sentAt: 11})).toBe('Update “Quiet” in “Garden club”')
      leave()
    })

    it('says so also where the conversation isn’t open and has another version by now, but not once it has none', async () => {
      const elsewhere = {id: 'y', eventId: '$5', addedBy: '@me:x'}
      let has: Record<string, RoomExtension[]> = {'!unopened:x': [{...elsewhere, eventId: '$6'}]}
      extensions.follow(GARDEN.id, [])
      await extensions.own.ofRooms.turnOn('!unopened:x', elsewhere, CODE, {from})
      const leave = extensions.connect(standIn({
        subscribe: () => () => {}, ownExtensions: {list: () => undefined, update: async () => { throw new Error('not now') }},
        roomExtensions: {list: () => [], ask: async roomId => has[roomId] ?? []},
      }))
      expect(await draw(CODE)).toContain('You have this version in “')
      has = {}
      await extensions.own.ofRooms.look()
      expect(await draw(CODE)).toBe('Look at this extension')
      leave()
    })

    it('turns that one off for whoever takes the new version only for themselves', async () => {
      await show(block(NEWER), {...ANN, sentAt: 11})
      const choose = async (label: string) => {
        passTime(SECOND_TAP_MS)
        await act(async () => [...page.querySelectorAll('label')].find(({textContent}) => textContent!.startsWith(label))!.querySelector('input')!.click())
        await settle()
      }
      await choose('Just me, everywhere in achat')
      expect(page.textContent).toContain('is turned off for you then, or you’d have it twice there')
      await press('Turn on')
      expect([extensions.own.list().length, extensions.own.ofRooms.on()]).toEqual([1, []])
    })

    it('leads to what will happen there, with what changed and all of the code', async () => {
      await show(block(NEWER), {...ANN, sentAt: 11})
      await vi.waitFor(async () => { await settle(); expect(button('Update')?.disabled).toBe(false) })
      expect(page.textContent).toContain('This replaces the version that’s there')
      expect(page.querySelector('ins')!.textContent).toContain('[0]')
      for (const words of ['Code, ', 'This code can do anything you can do in achat']) expect(page.textContent).toContain(words)
      expect(put, 'nothing is sent before they say so').not.toHaveBeenCalled()
      await press('Update')
      expect(put).toHaveBeenCalledExactlyOnceWith(GARDEN.id, {name: 'Quiet', source: `${NEWER}\n`}, 'x', [expect.objectContaining({id: 'x', eventId: '$1'})], expect.anything())
      expect(extensions.own.ofRooms.on()).toEqual([expect.objectContaining({roomId: GARDEN.id, id: 'x', eventId: '$2'})])
      expect(location.hash).toBe(panelHref(GARDEN.id, 'extensions'))
    })
  })
})

describe('code in a file', () => {
  const words = () => page.querySelector('.extension-version')?.textContent ?? null
  const inFile = {kind: 'm.file', eventId: '$file', caption: '│ Here it is\n@ann:x asked for this.', senderName: 'Ann', senderId: '@ann:x', sentAt: 10} as const
  const brings = async (code: string, load: (following: Fetching) => Promise<string> = async () => code) => { file = {name: 'Quiet', hash: await hashOf(code), load} }
  const draw = async (over: Partial<Message> = {}) => {
    await act(async () => root.render(null))
    await showMessage('quiet.js', {...inFile, ...over})
    await settle()
    return words()
  }

  it('has the same button and the same page, with everything that the message says of it', async () => {
    keepCopies()
    trust = 'unverified'
    await brings(CODE)
    const shown = (await show('quiet.js', inFile))!
    await press('Show code')
    expect(shown.querySelector('pre')!.textContent).toBe(CODE)
    for (const said of ['@ann:x asked for this.', 'You haven’t verified Ann.', 'This code can do anything you can do in achat']) expect(shown.textContent).toContain(said)
    await press('Turn on')
    expect(extensions.own.list()).toMatchObject([{name: 'Quiet', from: {id: '@ann:x', sentAt: 10}}])
    expect(await draw()).toBe('You have this version.Open')
    await brings(NEWER, async () => { throw new Error('asked for nothing') })
    expect(await draw({sentAt: 11}), 'said without fetching it').toBe('Update “Quiet”')
  })

  it('warns as the worse of the two does: the message on the screen, and the same as it was found with its file', async () => {
    const warning = {text: 'The sender doesn’t match', level: 'warning'} as const
    const warns = async (shown: TrustIssue | null, found: TrustIssue | null) => {
      await brings(CODE)
      file!.trustIssue = found
      return (await show('quiet.js', {...inFile, trustIssue: shown}))!.textContent!.includes('The sender doesn’t match. Someone else could have written this')
    }
    expect([await warns(null, warning), await warns(warning, null), await warns({text: 'Old', level: 'sign'}, warning), await warns(null, null)]).toEqual([true, true, true, false])
  })

  it('looks again when it couldn’t be found out, such as without a connection', async () => {
    await brings(CODE)
    const again = vi.spyOn(globalThis, 'setTimeout')
    isOffline = true
    expect(await draw()).toBeNull()
    isOffline = false
    const [retry] = again.mock.calls.findLast(([, ms]) => ms === 5000)!
    await act(async () => (retry as (ms: number) => void)(5000))
    await settle()
    expect(words()).toBe('Look at this extension')
  })

  it('says why it can’t be had, and can be tried again', async () => {
    const load = vi.fn(async () => CODE).mockRejectedValueOnce(new Error('The server doesn’t have its code any more.'))
    await brings(CODE, load)
    expect(await draw()).toBe('Look at this extension')
    await press('Look at this extension')
    expect([words(), location.hash]).toEqual(['Look at this extensionThe server doesn’t have its code any more.', ''])
    await press('Look at this extension')
    expect(location.hash).toContain('extensions')
  })

  it('can be called off while it’s on its way, and leads nowhere then', async () => {
    let following: Fetching | undefined
    await brings(CODE, given => {
      following = given
      return new Promise(() => {})
    })
    await draw()
    passTime(SECOND_TAP_MS)
    await act(async () => button('Look at this extension')!.click())
    await act(async () => following!.onProgress!(12_000_000, 48_000_000))
    expect(words()).toBe('One moment…12 of 48 MBCancel')
    await press('Cancel')
    expect([words(), following!.signal!.aborted, location.hash]).toEqual(['Look at this extensionCancelled.', true, ''])
  })

  it('takes nobody away who has gone elsewhere by the time it’s there', async () => {
    const {promise, resolve} = Promise.withResolvers<string>()
    await brings(CODE, () => promise)
    await draw()
    passTime(SECOND_TAP_MS)
    await act(async () => button('Look at this extension')!.click())
    expect(words()).toBe('One moment…')
    await act(async () => root.render(null))
    resolve(CODE)
    await settle()
    expect(location.hash).toBe('')
  })

  it('is nothing to look at in any other file, or beside another one in the words', async () => {
    file = null
    expect(await draw()).toBeNull()
    await brings(CODE)
    expect(await draw({caption: block(CODE)})).toBeNull()
  })
})
