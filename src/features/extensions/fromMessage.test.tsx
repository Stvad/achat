import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, screensFacet} from '@/app/extensionPoints'
import {keepCodeHere} from '@/app/extensions/cache.testing'
import {createExtensions} from '@/app/extensions/running'
import {panelHref, roomHref, screenHref, settingsHref, useRoute} from '@/app/route'
import {SECOND_TAP_MS} from '@/app/settled'
import {passTime, stopClock} from '@/app/settled.testing'
import type {Fetching, Identity, Message, RoomExtension, TrustIssue} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Larger} from '../../../shared/codeFile'
import {readClaims} from '../../../shared/extension'
import {extensionsFeature} from './index'
import {lookHref} from './Shown'
import * as texts from './texts'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
const screens = runtime.read(screensFacet)
/** Whichever page the address leads to. */
const Page = () => {
  const {screen, argument} = useRoute()
  const found = screens.find(({id}) => id === screen)
  return found ? <found.Component key={argument} argument={argument} /> : null
}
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
  await vi.waitFor(async () => {
    await settle()
    expect(button(name)?.disabled, name).toBe(false)
  })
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
const put = vi.fn(async () => ({id: 'x', eventId: '$2', addedBy: '@me:x', version: 'v2'}))
/** What the chat has, by its message. */
const THEIRS = {source: CODE, writtenBy: 'Me', writer: {id: '@me:x', mine: true}, version: 'v1'}
const showMessage = async (body: string, over: Partial<Message> = {}) => {
  const message = {id: '1', eventId: '$m', roomId: '!a:x', kind: 'm.text', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, sentAt: 1, edited: false, body, ...over} as Message
  const chat = standIn({
    roomExtensions: {mayChange, put, current: async () => [{id: 'x', eventId: '$1', addedBy: '@me:x'}], load: async () => THEIRS, look: async () => ({...THEIRS, name: readClaims(CODE).name, hash: await hashOf(CODE)})},
    rooms: () => [GARDEN], room: () => ({encrypted, name: 'Garden club'}), oneMessage: async () => message, ownExtensions: {list: () => null},
    identities: {of: () => trust && {trust, unconfirmed: []}, look: vi.fn(async () => ({}))},
    extensionFiles: {in: async ({eventId}: Message) => {
      if (isOffline) throw new Error('offline')
      return eventId === '$file' && file ? {name: file.name, hash: file.hash} : null
    }, load: async (_: Message, following: Fetching) => ({source: await file!.load(following), trustIssue: file!.trustIssue ?? null})},
  })
  const draw = (what: React.ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
  await draw(<InMessage message={message} />)
  return draw
}
/** Draws the message, and after its button the page about the code. */
const show = async (body: string, over: Partial<Message> = {}) => {
  const draw = await showMessage(body, over)
  await settle()
  const link = page.querySelector('.extension-version a')
  if (!link) return null
  location.hash = link.getAttribute('href')!
  await draw(<Page />)
  await vi.waitFor(async () => {
    await settle()
    expect(['', texts.loading, texts.oneMoment, texts.checkingChats].filter(words => (words ? page.textContent!.includes(words) : !page.textContent))).toEqual([])
  })
  return page
}
/** The page with all that they have, with each opened. */
const showOwn = async () => {
  await act(async () => { location.hash = screenHref('extensions') })
  await settle()
  for (const line of page.querySelectorAll<HTMLButtonElement>('.extension-line[aria-expanded=false]')) {
    passTime(SECOND_TAP_MS)
    await act(async () => line.click())
  }
  await settle()
}

it('shows what the message says besides, such as who asked for it, apart from achat’s own words', async () => {
  const shown = (await show(`│ Here it is:\n${block(CODE).replace(/^/gm, '│ ')}\n@ann:x asked for this.`))!
  const claims = [...shown.querySelectorAll('figure.claim')].map(({textContent}) => textContent)
  expect(claims).toContain(`${texts.restOfMessage}@ann:x asked for this.`)
  await press(texts.showCode)
  expect(shown.querySelector('pre')!.textContent!.trim()).toBe(CODE)
})

it('says in an encrypted conversation that whoever sent it isn’t verified', async () => {
  const warns = async (now: typeof trust, over: Partial<Message> = {}, isEncrypted = true) => {
    ;[trust, encrypted] = [now, isEncrypted]
    return (await show(block(CODE), over))!.textContent!.includes(texts.notVerified('Claude'))
  }
  expect([await warns('unverified'), await warns('none'), await warns(null)]).toEqual([true, true, true])
  expect([await warns('verified'), await warns('unverified', {mine: true}), await warns('unverified', {}, false)]).toEqual([false, false, false])
})

it('has the sender’s id on a line of its own, where no name can pass for it', async () => {
  const shown = (await show(block(CODE), {senderName: 'Claude (@claude:x)', senderId: '@evil:x'}))!
  const from = [...shown.querySelectorAll('figure.claim')].find(({textContent}) => textContent?.startsWith(texts.sentBy))!
  expect([from.querySelector('blockquote')!.firstChild!.textContent, from.querySelector('small')!.textContent]).toEqual(['Claude (@claude:x)', '@evil:x'])
})

it('goes on saying whose it was once it’s added', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await press(texts.add)
  await showOwn()
  const ofOne = () => [...button(texts.sendACopy)!.closest('section')!.querySelectorAll('figure.claim')].map(({textContent}) => textContent).filter(words => [texts.sentBy, texts.changedByYou].some(title => words!.startsWith(title)))
  expect(ofOne()).toEqual([`${texts.sentBy}Ann@ann:x`])
  expect(page.textContent).not.toContain(texts.notSure)
  encrypted = false
  await show(block(NEWER), {senderName: 'Ann', senderId: '@ann:x'})
  await press(texts.update)
  await showOwn()
  expect(page.textContent).toContain(texts.notSure)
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
  await press(texts.add)
  await showOwn()
  expect(button(texts.sendACopy)).toBeDefined()
  expect(page.textContent!.includes(texts.notSure)).toBe(isInDoubt)
})

it('remembers whether the code was changed, and no half of a character in a long name, which the engine wouldn’t save', async () => {
  keepCopies()
  await show(block(CODE), {senderName: `${'a'.repeat(59)}👍👍`})
  await press(texts.add)
  expect(extensions.own.list()[0].from).toEqual({id: '@claude:x', name: `${'a'.repeat(59)}👍`, isChanged: false, isSure: true, sentAt: 1})
  await show(block(NEWER))
  await press(texts.editCode)
  await type(`${NEWER}\n// mine`)
  await press(texts.next)
  await press(texts.update)
  expect(extensions.own.list()[0].from).toMatchObject({name: 'Claude', isChanged: true})
})

it('says that a new version is from somebody else than the one it’s for, but not that it’s from the same person', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await press(texts.add)
  await show(block(CODE.replace('[]', '[1]')), {senderName: 'Ann (new phone)', senderId: '@ann:x'})
  expect(page.textContent).toContain(texts.askUpdate('Quiet'))
  expect(page.textContent).not.toContain(texts.fromSomeoneElse)
  await show(block(CODE.replace('[]', '[2]')), {senderName: 'Ann', senderId: '@evil:x'})
  const warning = [...page.querySelectorAll('p')].find(({textContent}) => textContent!.includes(texts.fromSomeoneElse))!
  expect([warning.textContent, warning.querySelector('small')!.textContent]).toEqual([`${texts.fromSomeoneElse} ${texts.yoursIsFrom('Ann')} @ann:x`, '@ann:x'])
  await show(block(CODE.replace('[]', '[3]')), {senderName: 'Me', senderId: '@me:x', mine: true})
  expect(page.textContent, 'that’s no warning about oneself').not.toContain(texts.fromSomeoneElse)
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, extensions.own.list()[0].id))
  await show(block(CODE.replace('[]', '[4]')), {senderName: 'Ann', senderId: '@ann:x'})
  expect(page.textContent, 'written by oneself').toContain(`${texts.fromSomeoneElse} ${texts.yoursIsNotFromThem}`)
})

const LONG = `/** @name Quiet */\nexport default ({messageExtrasFacet}) => [\n${Array.from({length: 9}, (_, i) => `  messageExtrasFacet.of({id: 'part-${i}'}),`).join('\n')}\n]\n// End`
it.each([
  ['other code in its place', `/** @name Quiet */\nexport default ({actionsFacet}) => [\n  actionsFacet.of({id: 'loud'}),\n]\n// End`, false],
  ['other lines around', LONG.replaceAll('  ', '\t').replace('// End', `${'// a note of mine\n'.repeat(40)}// End`), true],
  ['one line of it gone', LONG.replace(/.*part-3.*\n/, ''), true],
])('says whose it was after changes only while much of it is left: %s', async (_, changed, isTheirs) => {
  keepCopies()
  await show(block(LONG), {senderName: 'Ann', senderId: '@ann:x'})
  await press(texts.editCode)
  await type(changed)
  await press(texts.next)
  expect(page.textContent!.includes(texts.changedByYou)).toBe(isTheirs)
  await press(texts.add)
  expect(extensions.own.list()[0].from).toEqual(isTheirs ? {id: '@ann:x', name: 'Ann', isChanged: true, isSure: true, sentAt: 1} : null)
})

it('takes a small change to code on one line for a small one', async () => {
  const line = `/** @name Quiet */ export default () => [${'"x",'.repeat(50)}]`
  await show(block(`${line}\n// End`), {senderName: 'Ann', senderId: '@ann:x'})
  await press(texts.editCode)
  await type(`${line.replace('"x"', '"y"')}\n// End`)
  await press(texts.next)
  expect(page.textContent).toContain(texts.changedByYou)
})

it('has nothing to look at where the address leads to no extension, or to several', async () => {
  for (const [body, argument] of [['Hello', '!a:x $m'], [`${block(CODE)}\n${block(NEWER)}`, '!a:x $m'], [block(CODE), '!a:x'], [block(CODE), null]] as const) {
    const draw = await showMessage(body)
    location.hash = screenHref('extension', argument ?? undefined)
    await draw(<Page />)
    await vi.waitFor(async () => {
      await settle()
      expect(page.textContent).toBe(argument === '!a:x $m' ? `${texts.noneInMessage} ${texts.tryAgain}` : texts.nothingHere)
    })
  }
})

it('says what the card says where it can’t tell', async () => {
  const draw = await showMessage('', {kind: 'undecryptable'})
  location.hash = lookHref('!a:x', '$m')
  await draw(<Page />)
  await vi.waitFor(async () => { await settle(); expect(page.textContent).toBe(`${texts.cannotDecryptYet} ${texts.tryAgain}`) })
  await show(block(CODE))
  expect(page.textContent).toContain(`${texts.youDoNotHaveThis} ${texts.nothingRunsUntil}`)
  vi.spyOn(extensions.own.ofRooms, 'on').mockReturnValue([{roomId: '!g:x', id: 'x', eventId: '$1'}])
  vi.spyOn(extensions.own, 'whole').mockReturnValue([{id: extensions.own.ofRooms.idOf('!g:x', {id: 'x'})} as never])
  vi.spyOn(extensions.own, 'nameOf').mockReturnValue('')
  await show(block(CODE))
  expect(page.textContent).toContain(`${texts.cannotTellYet} ${texts.nothingRunsUntil}`)
})

it('offers nothing where a message has several, because nobody could tell which one is meant', async () => {
  expect(await show(`${block(CODE)}\nor\n${block(CODE.replace('Quiet', 'Loud'))}`)).toBeNull()
})

describe('a new version', () => {
  const ANN = {senderName: 'Ann', senderId: '@ann:x', sentAt: 10}
  const words = () => page.querySelector('.extension-version')!.textContent
  const [NONE, ANOTHER] = [`${texts.youDoNotHaveIt}${texts.takeALook}`, `${texts.youHaveAnother}${texts.seeWhatChanged}`]
  const isBrief = () => button(texts.update) !== undefined && page.textContent!.includes(texts.dangerAsBefore)
  /** Ann's, sent at 10, and on. */
  const have = async (code = CODE, rooms: readonly string[] | null = null) => {
    keepCopies()
    await show(block(code), ANN)
    await press(texts.add)
    await vi.waitFor(() => expect(extensions.own.list()).toHaveLength(1))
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
    expect(await draw(CODE)).toBe(`${texts.youHaveIt.on}${texts.open}`)
    expect(page.querySelector('.extension-card b')!.textContent).toBe('“Quiet”')
    expect(await draw(NEWER, {sentAt: 11})).toBe(ANOTHER)
    expect(await draw(NEWER, {sentAt: 9})).toBe(`${texts.youHaveAnother}${texts.compare}`)
    expect(await draw(NEWER, {sentAt: 11, senderId: '@bob:x'}), 'whoever it’s from').toBe(ANOTHER)
    expect(await draw(NEWER.replace('Quiet', 'Loud'), {sentAt: 11})).toBe(NONE)
    const state = vi.spyOn(extensions.own, 'state').mockReturnValue({kind: 'failed', why: 'x'})
    expect(await draw(CODE)).toBe(`${texts.youHaveIt['not working']}${texts.takeALook}`)
    state.mockRestore()
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    expect(await draw(CODE)).toBe(`${texts.youHaveIt.off}${texts.open}`)
    expect(await draw(CODE, {eventId: null}), 'there’s no page for it before it’s sent').toBe(`${texts.youHaveIt.off}${texts.open}`)
    expect(await draw(NEWER, {eventId: null})).toBe(texts.youHaveAnother)
  })

  it('takes one step from the same person: what changed, and a button that puts it where the one before was', async () => {
    await have(CODE, ['!a:x'])
    const [{id}] = extensions.own.list()
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(true)
    expect([page.querySelector('ins')!.textContent, page.querySelector('del')!.textContent]).toEqual([`${texts.spoken.new} export default () => [0]`, `${texts.spoken.gone} export default () => []`])
    await press(texts.showAllCode)
    expect(page.querySelector('pre')!.textContent).toBe(`${NEWER}\n`)
    await press(texts.update)
    expect(extensions.own.list()).toMatchObject([{id, rooms: ['!a:x'], from: {id: '@ann:x', sentAt: 11}}])
    expect(await extensions.own.code(extensions.own.list()[0].hash)).toBe(`${NEWER}\n`)
  })

  it.each<[string, () => Partial<Message>, string]>([
    ['another person', () => ({senderId: '@bob:x', senderName: 'Bob'}), texts.fromSomeoneElse],
    ['a conversation that isn’t encrypted', () => { encrypted = false; return {} }, texts.unknownWriter],
    ['a message that its sender changed', () => ({edited: true}), texts.messageWasEdited],
    ['a message with a warning', () => ({trustIssue: {text: 'Sent from an unknown device', level: 'warning'}}), 'Sent from an unknown device'],
    ['somebody who isn’t verified by now', () => { trust = 'unverified'; return {} }, texts.notVerified('Ann')],
    ['somebody of whom that isn’t known', () => { trust = null; return {} }, texts.notVerified('Ann')],
  ])('is as visible as anything new when it’s from %s', async (_, given, warning) => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11, ...given()})
    expect(isBrief()).toBe(false)
    for (const words of [warning, texts.danger, texts.changedSince(texts.versionYouHave), texts.updatesYours]) expect(page.textContent).toContain(words)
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
    expect(page.textContent).toContain(`${texts.code}, `)
    expect(page.querySelector('.changes')).toBeNull()
    agreed.mockRestore()
  })

  it('says what it ends: the person’s own changes, and answering by itself', async () => {
    await have()
    const [{id, from}] = extensions.own.list()
    vi.spyOn(extensions.own.answers, 'rooms').mockReturnValue(['!a:x'])
    await act(async () => extensions.own.put({name: 'Quiet', source: `${CODE}\n// mine`, rooms: null, from: {...from!, isChanged: true}}, id))
    await show(block(NEWER), {...ANN, sentAt: 11})
    expect(isBrief()).toBe(true)
    expect(page.textContent).toContain(`${texts.youChangedYours} ${texts.updatingDropsChanges}`)
    expect(page.textContent).toContain(texts.allowRepliesAgain)
    expect(await draw(CODE)).toBe(`${texts.youHaveItChanged}${texts.compare}`)
  })

  it('says when it’s older, and that one that’s off comes on', async () => {
    await have()
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    await show(block(NEWER), {...ANN, sentAt: 9})
    expect(page.textContent).toContain(texts.sentBefore)
    await press(`${texts.useThisVersion} ${texts.andTurnOn}`)
    expect(extensions.own.isOn(extensions.own.list()[0])).toBe(true)
  })

  it.each<[string, Partial<Message>]>([['oneself, who can have pasted it', {mine: true, senderId: '@me:x'}]])('isn’t one step from %s', async (_, given) => {
    keepCopies()
    await show(block(CODE), {...ANN, ...given})
    await press(texts.add)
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
    expect(button(`${texts.update} ${texts.andTurnOn}`)).toBeDefined()
  })

  it('leads back to the conversation once that’s done, and nowhere if the person has gone elsewhere meanwhile', async () => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {})
    keepCopies()
    await show(block(CODE), ANN)
    history.replaceState({before: settingsHref}, '')
    await press(texts.add)
    expect([back.mock.calls.length, location.hash], 'they came from elsewhere').toEqual([0, roomHref('!a:x')])
    await show(block(NEWER), {...ANN, sentAt: 11})
    history.replaceState({before: roomHref('!a:x')}, '')
    await press(texts.update)
    expect(back).toHaveBeenCalledOnce()
    await show(block(NEWER.replace('[0]', '[1]')), {...ANN, sentAt: 12})
    const {put} = extensions.own
    let elsewhere = '#/'
    vi.spyOn(extensions.own, 'put').mockImplementation(async (...given) => {
      location.hash = elsewhere
      return put(...given)
    })
    await press(texts.update)
    expect([back.mock.calls.length, location.hash]).toEqual([1, '#/'])
    await vi.waitFor(() => expect(extensions.own.list()[0].from!.sentAt).toBe(12))
    await settle() // or it would still be under way, and the next page has the same address
    elsewhere = settingsHref
    await show(block(CODE.replace('Quiet', 'Loud')), ANN)
    await press(texts.add)
    await vi.waitFor(() => expect(extensions.own.list()).toHaveLength(2))
    expect([back.mock.calls.length, location.hash], 'nor after adding one').toEqual([1, settingsHref])
  })

  it('is no longer there to add once they have it, also after reloading', async () => {
    await have()
    await show(block(CODE), ANN)
    expect([page.querySelector('.extension-version')]).toEqual([null]) // that leads to their own page
    location.hash = lookHref('!a:x', '$m')
    await vi.waitFor(async () => { await settle(); expect(page.textContent).toContain(texts.youHaveIt.on) })
    expect([button(texts.close) !== undefined, button(texts.update), button(texts.add), page.querySelector('.danger')]).toEqual([true, undefined, undefined, null])
  })

  it('says so if it’s the one they had before', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await press(texts.update)
    await show(block(CODE), {...ANN, sentAt: 12})
    expect(page.textContent).toContain(texts.hadBefore)
  })

  it('knows a version whose code comes a moment later', async () => {
    await have()
    const has = vi.spyOn(extensions.own, 'hasCode').mockReturnValue(false)
    expect(await draw(CODE)).not.toContain(texts.youHaveIt.on)
    has.mockRestore()
    await act(async () => extensions.own.setRooms(extensions.own.list()[0].id, null))
    await settle()
    expect(words()).toContain(texts.youHaveIt.on)
  })

  it('has its button also if the storage never answers', async () => {
    await have()
    vi.spyOn(extensions.own, 'code').mockReturnValue(new Promise(() => {}))
    vi.useFakeTimers()
    await act(async () => root.render(null))
    await showMessage(block(NEWER), {...ANN, sentAt: 11})
    await act(() => vi.advanceTimersByTimeAsync(5000))
    vi.useRealTimers()
    expect([page.querySelector('[data-unknown]'), words()]).toEqual([null, `${texts.cannotTellYet}${texts.takeALook}`])
  })

  it('leads back to the one before in one step, right there', async () => {
    await have()
    await show(block(NEWER), {...ANN, sentAt: 11})
    await press(texts.update)
    expect(await draw(NEWER, {sentAt: 11})).toBe(`${texts.youHaveIt.on}${texts.open}${texts.goBackTo(texts.versionHadBefore)}`)
    await act(async () => extensions.own.turnOff(extensions.own.list()[0].id))
    const back = vi.spyOn(extensions.own, 'goBack')
    await press(`${texts.goBackTo(texts.versionHadBefore)} ${texts.andTurnItOn}`)
    expect(back).toHaveBeenCalledOnce()
    expect(words()).toBe(ANOTHER)
    expect(await draw(CODE)).toBe(`${texts.youHaveIt.on}${texts.open}${texts.goBackTo(texts.versionHadBefore)} ${texts.ifOff}`)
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

    it('is said in the same words, and leads to the chat’s page', async () => {
      expect(await draw(CODE)).toBe(`${texts.youHaveIt.on}${texts.open}`)
      expect(page.querySelector('.extension-version a')!.getAttribute('href')).toBe(panelHref(GARDEN.id, 'extensions'))
      expect(await draw(NEWER, {sentAt: 11})).toBe(ANOTHER)
      expect(await draw(NEWER, {sentAt: 9})).toBe(`${texts.youHaveAnother}${texts.compare}`)
      mayChange.mockResolvedValue(false)
      expect(await draw(NEWER, {sentAt: 11, senderId: '@bob:x'}), 'whoever it’s from, and whether or not they may change it there').toBe(ANOTHER)
    })

    it('is the chat’s, and not theirs, once it’s off for them', async () => {
      extensions.turnOff(GARDEN.id, there)
      expect(await draw(CODE)).toBe(`${texts.isInAChat('Garden club')}${texts.takeALook}`)
      extensions.follow(GARDEN.id, [])
      expect(await draw(CODE)).toBe(NONE)
    })

    it('goes on saying so while the conversation has another version, and says nothing once it has none', async () => {
      extensions.follow(GARDEN.id, [{...there, eventId: '$2'}])
      expect(await draw(CODE)).toBe(`${texts.youHaveIt.on}${texts.open}`)
      expect(await draw(NEWER, {sentAt: 11})).toBe(ANOTHER)
      extensions.follow(GARDEN.id, [])
      expect(await draw(CODE)).toBe(NONE)
    })

    it('goes on saying so while the conversation is getting another version, and nobody knows yet which', async () => {
      let [replaced, has] = [['x'], [{...there, eventId: '$2'}]]
      const leave = extensions.connect(standIn({
        subscribe: () => () => {}, ownExtensions: {list: () => undefined, update: async () => { throw new Error('not now') }},
        roomExtensions: {list: () => [], replaced: () => replaced, ask: async () => has},
      }))
      extensions.follow(GARDEN.id, [])
      expect(await draw(CODE)).toBe(`${texts.youHaveIt.on}${texts.open}`)
      ;[replaced, has] = [[], []]
      expect(await draw(CODE)).toBe(NONE)
      leave()
    })

    it('goes by the one that’s there if another with this name was removed, also before the conversation is opened', async () => {
      const gone = {id: 'gone', eventId: '$0', addedBy: '@me:x'}
      await extensions.own.ofRooms.turnOn('!unopened:x', gone, CODE, {from})
      const leave = extensions.connect(standIn({
        subscribe: () => () => {}, ownExtensions: {list: () => undefined, update: async () => { throw new Error('not now') }},
        roomExtensions: {list: () => [there], ask: async () => []},
      }))
      expect(await draw(NEWER, {sentAt: 11})).toBe(ANOTHER)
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
      expect(await draw(CODE)).toContain(texts.youHaveIt.on)
      has = {}
      await extensions.own.ofRooms.look()
      expect(await draw(CODE)).toBe(NONE)
      leave()
    })

    it('takes its place if they don’t want to send the new version there', async () => {
      await show(block(NEWER), {...ANN, sentAt: 11})
      const [tick] = page.querySelectorAll<HTMLInputElement>('.chats-too input')
      expect(tick.checked, 'it has the version that they have').toBe(true)
      passTime(SECOND_TAP_MS)
      await act(async () => tick.click())
      await press(texts.update)
      expect([put.mock.calls.length, extensions.own.list().map(({rooms}) => rooms), extensions.own.ofRooms.on()]).toEqual([0, [[GARDEN.id]], []])
    })

    it('says what will happen there, with what changed and every warning, and does all of it with one press', async () => {
      await show(block(NEWER), {...ANN, sentAt: 11})
      expect(page.querySelector('.chats-too')!.textContent).toBe(`Garden club${texts.hasYourVersion}`)
      expect(page.querySelector('ins')!.textContent).toContain('[0]')
      for (const words of [texts.goesOutInYourName, texts.theySeeYouNot('Ann'), texts.danger]) expect(page.textContent).toContain(words)
      expect(put, 'nothing is sent before they say so').not.toHaveBeenCalled()
      await press(texts.update)
      expect(put).toHaveBeenCalledExactlyOnceWith(GARDEN.id, {name: 'Quiet', source: `${NEWER}\n`}, 'x', [expect.objectContaining({id: 'x', eventId: '$1'})], expect.anything())
      expect(extensions.own.ofRooms.on()).toEqual([expect.objectContaining({roomId: GARDEN.id, id: 'x', eventId: '$2'})])
      expect(location.hash).toBe(roomHref('!a:x'))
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
    await press(texts.showCode)
    expect(shown.querySelector('pre')!.textContent).toBe(CODE)
    for (const said of ['@ann:x asked for this.', texts.notVerified('Ann'), texts.danger]) expect(shown.textContent).toContain(said)
    await press(texts.add)
    expect(extensions.own.list()).toMatchObject([{name: 'Quiet', from: {id: '@ann:x', sentAt: 10}}])
    expect(await draw()).toBe(`${texts.youHaveIt.on}${texts.open}`)
    await brings(NEWER, async () => { throw new Error('asked for nothing') })
    expect(await draw({sentAt: 11}), 'said without fetching it').toBe(`${texts.youHaveAnother}${texts.seeWhatChanged}`)
  })

  it('warns as the worse of the two does: the message on the screen, and the same as it was found with its file', async () => {
    const warning = {text: 'The sender doesn’t match', level: 'warning'} as const
    const warns = async (shown: TrustIssue | null, found: TrustIssue | null) => {
      await brings(CODE)
      file!.trustIssue = found
      return (await show('quiet.js', {...inFile, trustIssue: shown}))!.textContent!.includes(`The sender doesn’t match. ${texts.maybeSomebodyElse}`)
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
    expect(words()).toBe(`${texts.youDoNotHaveIt}${texts.takeALook}`)
  })

  /** The page, while the file is on its way. */
  const open = async () => {
    const drawn = await showMessage('quiet.js', inFile)
    location.hash = lookHref('!a:x', '$file')
    await drawn(<Page />)
    await settle()
  }

  it('says why it can’t be had, and can be tried again', async () => {
    const load = vi.fn(async () => CODE).mockRejectedValueOnce(new Error('The server doesn’t have its code any more.'))
    await brings(CODE, load)
    await open()
    expect(page.textContent).toBe(`The server doesn’t have its code any more. ${texts.tryAgain}`)
    await press(texts.tryAgain)
    expect(page.textContent).toContain(texts.askAdd('Quiet'))
  })

  it('says how large it is before that much is fetched', async () => {
    const load = vi.fn(async ({most}: Fetching) => {
      if (most! < 12_000_000) throw new Larger(12_000_000)
      return CODE
    })
    await brings(CODE, load)
    await open()
    expect([page.textContent, load.mock.calls.length]).toEqual([`Its code is 12 MB. ${texts.download}`, 1])
    await press(texts.download)
    expect(page.textContent).toContain(texts.askAdd('Quiet'))
  })

  it('can be called off while it’s on its way, also by leaving', async () => {
    const following: Fetching[] = []
    await brings(CODE, given => {
      following.push(given)
      return new Promise(() => {})
    })
    await open()
    await act(async () => following[0].onProgress!(12_000_000, 48_000_000))
    expect(page.textContent).toBe(`${texts.loading}${texts.progress('12', '48 MB')}${texts.cancel}`)
    await press(texts.cancel)
    expect([page.textContent, following[0].signal!.aborted]).toEqual([`${texts.cancelled} ${texts.tryAgain}`, true])
    passTime(SECOND_TAP_MS)
    await act(async () => button(texts.tryAgain)!.click())
    await act(async () => root.render(null))
    expect(following[1].signal!.aborted).toBe(true)
  })

  it('is nothing to look at in any other file, or beside another one in the words', async () => {
    file = null
    expect(await draw()).toBeNull()
    await brings(CODE)
    expect(await draw({caption: block(CODE)})).toBeNull()
  })
})
