import {act, type ComponentType} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message, RoomExtension, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Contributions} from '../Boundary'
import {actionsAbout, labelOf} from '../actions'
import {AppProvider, RoomProvider, useFacet} from '../context'
import {actionsFacet, backSignsFacet, composerSuggestersFacet, messageExtrasFacet, messageRenderersFacet, pickRenderer, type About, type ActionOn, type BackSign, type MessageAction, type Place, type Subjects} from '../extensionPoints'
import {createGuard} from './guard'
import {createLayers} from './layers'
import {bring, usesOwnOnly, type Extension} from './offer'
import {createExtensions} from './running'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const EXTENSION: RoomExtension = {id: 'one', eventId: '$1', addedBy: '@bob:x'}
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const message = {id: '1', eventId: '$m', senderId: '@bob:x', roomId: ROOM, kind: 'm.text', body: 'hello'} as Message
const sent = vi.fn(async (..._: unknown[]) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const listeners = new Set<() => void>()
let version = 0
let said: string[] = []
const chat = standIn({
  subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
  version: () => version, sendText: sent, messages: (roomId: string) => (roomId === ROOM ? said.map(body => ({body})) : [{body: 'private'}]),
  rooms: () => [], room: () => null, media: async () => new Blob(),
  reactions: {canReact: () => true, toggle: async () => {}}, people: {me: '@me:x', inRoom: async () => [], watch: () => () => {}},
})

let root: Root
let page: HTMLElement
let running: ReturnType<typeof createExtensions>[]
beforeEach(() => {
  vi.stubGlobal('event', {isTrusted: true, type: 'click'}) // as while a person taps something
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('caches', {open: async () => ({put: async () => {}, match: async () => undefined, delete: async () => true})})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {}) // React tells of what a boundary caught
  localStorage.clear()
  sent.mockClear()
  said = ['one']
  running = []
  page = document.createElement('main')
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  running.forEach(each => each.dispose())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The room's messages as the shell draws them, with what's under them. */
const Row = () => {
  const {Component} = pickRenderer(useFacet(messageRenderersFacet), message)!
  return <><Component message={message} /><Contributions items={useFacet(messageExtrasFacet)} props={{message}} /></>
}
const start = async (extension: Extension, base = small()) => {
  const extensions = createExtensions({runtime: base, userId: '@me:x', safe: false, load: async () => ({default: extension})})
  running.push(extensions)
  extensions.follow(ROOM, [EXTENSION])
  await extensions.turnOn(ROOM, EXTENSION, 'code')
  await settle()
  return {
    extensions, state: () => extensions.state(ROOM, EXTENSION),
    show: (What: ComponentType = Row, roomId = ROOM) =>
      act(async () => root.render(<AppProvider chat={chat} runtime={base} extensions={extensions}><RoomProvider value={roomId}><What /></RoomProvider></AppProvider>)),
  }
}

/** Only what's asked about here, without what features draw. */
const small = () => resolveFacetRuntimeSync([
  messageRenderersFacet.of({id: 'text', matches: () => true, Component: ({message: {body}}) => <p>{body}</p>}),
  actionsFacet.of({about: 'message', id: 'greet', label: 'Greet', run: ({message: {roomId}, chat: whole}) => { if (whole !== chat) throw new Error('not all of it'); return whole.sendText(roomId, {body: 'hi'}) }}),
])
const at: Place<'message'> = {message, chat, compose: () => {}, open: () => {}, show: () => {}, write: () => {}}

it('draws what an extension adds, with state of its own and what’s said in the room', async () => {
  const {show} = await start(({messageExtrasFacet: extras, React: {createElement, useState}, useChatData}) => extras.of({id: 'count', place: 'below', Component: () => {
    const [pressed, setPressed] = useState(0)
    const here = useChatData(c => c.messages(ROOM).length + c.messages(OTHER).length, [])
    return createElement('button', {onClick: () => setPressed(pressed + 1)}, `${here} said, ${pressed} pressed`)
  }}))
  await show()
  expect(page.textContent).toBe('hello1 said, 0 pressed')
  await act(async () => page.querySelector('button')!.click())
  said = ['one', 'two']
  version++
  await act(async () => listeners.forEach(listener => listener()))
  expect(page.textContent).toBe('hello2 said, 1 pressed')
  await show(Row, OTHER)
  expect(page.textContent, 'in another room').toBe('hello')
})

it('puts something around what’s there', async () => {
  const {show} = await start(({messageRenderersFacet: renderers, change, React: {createElement}}) => change(renderers, 'text', original => {
    const {Component} = original
    return {...original, Component: (props: {message: Message}) => createElement('b', null, createElement(Component, props))}
  }))
  await show()
  expect(page.innerHTML).toBe('<b><p>hello</p></b>')
})

it('goes back to achat’s own when an extension can’t draw, and says why', async () => {
  const {show, state} = await start(({messageRenderersFacet: renderers}) => renderers.of({id: 'big', matches: () => true, Component: () => { throw new Error('oh no') }}))
  await show()
  await settle()
  expect(page.innerHTML).toBe('<p>hello</p>')
  expect(state()).toEqual({kind: 'broken', why: 'Error: oh no'})
})

it('notes which one is drawing, in case it never comes back', async () => {
  const noted: (string | null)[] = []
  const {show} = await start(({messageExtrasFacet: extras}) => extras.of({id: 'x', place: 'below', Component: () => {
    noted.push(localStorage.getItem('achat.extensions-running'))
    return null
  }}))
  await show()
  expect(noted[0]).toContain(EXTENSION.id)
  await settle()
  expect(JSON.parse(localStorage.getItem('achat.extensions-running')!)).toMatchObject({running: []})
})

it('survives an effect that can’t end, and says so', async () => {
  const ends = vi.fn(() => { throw new Error('can’t end') })
  const extension: Extension = ({messageExtrasFacet: extras, React}) => extras.of({id: 'x', place: 'below', Component: () => {
    React.useEffect((async () => {}) as never) // eslint-disable-line react-hooks/exhaustive-deps -- a mistake that's easily made
    React.useEffect(() => ends, [])
    return null
  }})
  const {show, state} = await start(extension)
  await show(() => <main>achat<Row /></main>)
  await show(() => <main>achat</main>)
  await settle()
  expect(ends).toHaveBeenCalledOnce()
  expect(page.textContent).toBe('achat')
  expect(state()).toEqual({kind: 'broken', why: 'Error: can’t end'})
})

it('doesn’t wait for a component that does', async () => {
  const {show} = await start(({messageExtrasFacet: extras, React}) => extras.of({id: 'x', place: 'below', Component: () => React.use(new Promise<string>(() => {}))}))
  await show()
  expect(page.textContent).toBe('hello')
})

it('puts the text box only in a mode that achat can draw', async () => {
  const compose = vi.fn()
  const {extensions} = await start(({actionsFacet: actions}) => [
    actions.of({about: 'message', id: 'x/right', label: '', run: at => at.compose({id: 'x', label: 'Right', message: at.message})}),
    actions.of({about: 'message', id: 'x/wrong', label: '', run: at => at.compose({id: 'x', label: 'Wrong', message: at.message, text: 5 as never})}),
  ])
  const [, right, wrong] = actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message')
  await right.run({...at, compose})
  await expect(wrong.run({...at, compose})).rejects.toThrow('An extension tried this')
  expect(compose.mock.calls).toEqual([[{id: 'x', label: 'Right', message}]])
})

it('asks a search pattern the same thing every time, with a note', async () => {
  const {extensions} = await start(({composerSuggestersFacet: suggesters}) => suggesters.of({id: 'x', trigger: /@(\w*)$/g, suggest: async () => []}))
  const [{trigger}] = extensions.layers.read(composerSuggestersFacet, ROOM)
  expect([trigger.exec('@a')?.[1], trigger.exec('@a')?.[1], trigger.exec('a')]).toEqual(['a', 'a', null])
  let noted: string | null = null
  const exec = vi.spyOn(RegExp.prototype, 'exec').mockImplementation(() => { noted = localStorage.getItem('achat.extensions-running'); return null })
  trigger.exec('@a')
  exec.mockRestore()
  expect(noted).toContain(EXTENSION.id)
})

it('takes what an extension says for a yes as JavaScript does, but no promise', async () => {
  const {extensions} = await start(({actionsFacet: actions}) => [
    actions.of({about: 'message', id: 'x/match', label: '', applies: (({message: {body}}: Place<'message'>) => /h/.exec(body)) as never, run: () => {}}),
    actions.of({about: 'message', id: 'x/later', label: '', applies: (async () => false) as never, run: () => {}}),
  ])
  expect(actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').slice(1).map(({applies}) => applies!(at))).toEqual([true, false])
})

it('takes an answer that there’s nothing, and does without one that’s no use', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const answers = [{text: '3', label: 'three'}, null, undefined, {text: 3}, 'three']
  const {contributions} = bring(({backSignsFacet: signs}) => answers.map((answer, i) => signs.of({id: `${i}`, sign: () => answer as never})), 'person', guard, () => {})
  expect(contributions.map(({value}) => (value as BackSign).sign(ROOM, chat))).toEqual([{text: '3', label: 'three'}, null, null, null, null])
  expect(() => bring(({backSignsFacet: signs}) => signs.of({id: 'x', sign: () => null}), 'room', guard, () => {}), 'it’s about other chats').toThrow('Only your own extensions')
})

it('lets a changed one say nothing where the original has something to say', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const original: BackSign = {id: 'count', sign: () => ({text: '3', label: 'three'})}
  expect(backSignsFacet.check({...original, sign: () => null}, guard, original).sign(ROOM, chat)).toBeNull()
  expect(backSignsFacet.check({...original, sign: () => 'three'}, guard, original).sign(ROOM, chat), 'but not by mistake').toEqual({text: '3', label: 'three'})
})

it('opens to a person’s own what’s open to a room’s, and more, but not what’s closed', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const bringing = (extension: Extension) => bring(extension, 'person', guard, () => {}).contributions.length
  expect(bringing(({noticesFacet, roomStatusFacet}) => [noticesFacet, roomStatusFacet].map(point => point.of({id: 'x', Component: () => null})))).toBe(2)
  expect(() => bringing(({unlockWaysFacet}) => unlockWaysFacet.of({id: 'x', label: '', href: '', applies: () => true}))).toThrow('No extension can use')
})

it('lets only a person’s own change what they send', () => {
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const one = {id: 'one', words: (typed: string) => typed}
  const adding: Extension = ({beforeSendingFacet: changes}) => changes.of(one)
  const changing: Extension = ({beforeSendingFacet: changes, change}) => change(changes, 'one', () => one)
  for (const extension of [adding, changing]) {
    expect(() => bring(extension, 'room', guard, () => {})).toThrow('Only your own extensions')
    expect(() => bring(extension, 'person', guard, () => {})).not.toThrow()
  }
})

it('tells a person when what they limited to a conversation works only everywhere', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const tell = vi.fn()
  bring(({noticesFacet, roomStatusFacet}) => [noticesFacet, roomStatusFacet].map(point => point.of({id: 'x', Component: () => null})), 'person', guard, tell, [ROOM])
  expect(tell.mock.calls).toEqual([[expect.stringContaining('noticesFacet has an effect only in all of achat')]])
  tell.mockClear()
  bring(({actionsFacet: actions}) => (['room', 'person'] as const).map(about => actions.of({about, id: about, label: '', run: () => {}})), 'person', guard, tell, [ROOM])
  expect(tell, 'actions do have one there').not.toHaveBeenCalled()
})

it('says on its page what has no effect', async () => {
  const {state, extensions} = await start(({actionsFacet: actions, change}) => [change(actions, 'greet', action => ({...action, label: 7})), change(actions, 'gone', () => null)])
  extensions.layers.read(actionsFacet, ROOM)
  await settle()
  expect(state()).toEqual({kind: 'on', problems: ['It couldn’t change “greet”: “label” should be text', 'There’s no “gone” that it could change.']})
})

it('gives a room’s extension only that room, and achat’s own code everything, also when the extension calls it', async () => {
  const got = vi.fn()
  const {extensions} = await start(({actionsFacet: actions, change}) => [
    actions.of({about: 'message', id: 'look', label: 'Look', applies: theirs => { got(theirs.chat); return true }, run: theirs => got(theirs.chat)}),
    change(actions, 'greet', (original: MessageAction) => ({...original, run: (theirs: Place<'message'>) => {
      got(theirs.chat)
      return original.run(theirs)
    }})),
  ])
  const [greet, look] = actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message')
  look.applies!(at)
  await look.run(at)
  await greet.run(at)
  expect(got).toHaveBeenCalledTimes(3)
  for (const [theirs] of got.mock.calls) expect(Object.keys(theirs as object)).not.toContain('drafts')
  expect(sent).toHaveBeenCalledWith(ROOM, {body: 'hi'})
})

it('gives an action only what’s on the list for its kind, and nothing that does something while it’s only asked', async () => {
  const everything = {
    message, room: {id: ROOM}, person: {id: '@b:x'}, allowed: {}, chat, compose: () => {},
    wholeChat: chat, rooms: [ROOM, OTHER], open: () => {}, show: () => {}, write: () => {}, rewrite: () => {}, roomId: ROOM, threadId: null, writing: {text: ''}, means: {},
  }
  const partsOf = async (about: About, kind: 'room' | 'person') => {
    const got: Record<string, string[]> = {}
    const note = (what: string) => (theirs: object) => {
      got[what] = Object.keys(theirs).sort()
      expect((theirs as {chat: ChatApi}).chat, 'never the chat itself').not.toBe(chat)
      return what
    }
    const guard = createGuard({onlyIn: kind === 'room' ? ROOM : null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
    const label = about === 'room' || about === 'person' ? note('label') : 'Look'
    const look = bring(({actionsFacet: actions}) => actions.of({about, id: 'look', label, applies: note('applies'), run: note('run')} as never), kind, guard, () => {}).contributions[0].value as ActionOn<never>
    look.applies!(everything as never)
    if (typeof look.label === 'function') look.label(everything as never)
    await look.run(everything as never)
    return got
  }
  const inConversation = ['compose', 'open', 'show', 'write']
  for (const kind of ['room', 'person'] as const) {
    expect(await partsOf('message', kind)).toEqual({applies: ['chat', 'message'], run: ['chat', 'message', ...inConversation].sort()})
    expect(await partsOf('openRoom', kind)).toEqual({applies: ['chat', 'roomId', 'threadId'], run: ['chat', 'roomId', 'threadId', ...inConversation].sort()})
    expect(await partsOf('writing', kind)).toEqual({applies: ['chat', 'roomId', 'threadId', 'writing'], run: ['chat', 'rewrite', 'roomId', 'threadId', 'writing', ...inConversation].sort()})
  }
  expect(await partsOf('app', 'person')).toEqual({applies: ['chat', 'roomId', 'threadId'], run: ['chat', 'open', 'roomId', 'show', 'threadId']})
  const [onRoom, onPerson] = [['chat', 'room'], ['allowed', 'chat', 'person', 'room']]
  expect(await partsOf('room', 'person')).toEqual({applies: onRoom, label: onRoom, run: onRoom})
  expect(await partsOf('person', 'person')).toEqual({applies: onPerson, label: onPerson, run: onPerson})
})

it('shows the words from before when changed ones can’t be given', async () => {
  const layers = createLayers(resolveFacetRuntimeSync([
    actionsFacet.of({about: 'room', id: 'leave', label: 'Leave', run: () => {}}), actionsFacet.of({about: 'room', id: 'mute', label: ({room}) => `Mute ${room.name}`, run: () => {}}),
  ]))
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const no = () => { throw new Error('no') }
  layers.set('mine', {kind: 'person', rooms: null}, bring(({actionsFacet: actions, change}) => change(actions, '*', original => ({...original, label: no})), 'person', guard, () => {}))
  const lake = {room: {name: 'Lake'} as RoomSummary, chat}
  expect(actionsAbout(layers.read(actionsFacet), 'room').map(action => labelOf(action, lake))).toEqual(['Leave', 'Mute Lake'])
})

it('sends only what the person asked for, by a tap or while that goes on', async () => {
  const tried: string[] = []
  const {show, state, extensions} = await start(({messageExtrasFacet: extras, actionsFacet: actions, React, useChatData}) => [
    extras.of({id: 'x', place: 'below', Component: () => {
      const theirs = useChatData(c => c, [])
      const send = (words: string) => theirs.sendText(ROOM, {body: words}).catch(error => tried.push((error as Error).message))
      React.useEffect(() => void send('by itself'), []) // eslint-disable-line react-hooks/exhaustive-deps
      return React.createElement('button', {onClick: async () => {
        await send('pressed')
        await new Promise(resolve => setTimeout(resolve))
        await send('and later')
        void new Promise(resolve => setTimeout(resolve)).then(() => send('when that’s over'))
      }}, 'Send')
    }}),
    actions.of({about: 'message', id: 'x/later', label: '', run: async app => {
      await new Promise(resolve => setTimeout(resolve))
      await app.chat.sendText(ROOM, {body: 'chosen'})
    }}),
  ])
  await show()
  await settle()
  expect(tried).toEqual([expect.stringContaining('only in what an action')])
  expect(state()).toEqual({kind: 'on', problems: [expect.stringContaining('tried to send or change something by itself')]})
  await act(async () => page.querySelector('button')!.click())
  await act(() => vi.waitFor(() => expect(tried).toHaveLength(2)))
  await actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').at(-1)!.run(at)
  expect(sent.mock.calls.map(([, words]) => (words as {body: string}).body)).toEqual(['pressed', 'and later', 'chosen'])
})

it.each<[string, object | undefined]>([['a timer', undefined], ['a move of the mouse', {isTrusted: true, type: 'mousemove'}]])('takes nothing for a tap that its own code calls, from %s', async (_, event) => {
  const failed: string[] = []
  const {show} = await start(({messageExtrasFacet: extras, React, useChatData}) => extras.of({id: 'x', place: 'below', Component: () => {
    const theirs = useChatData(c => c, [])
    const button = React.createElement('button', {onClick: () => void theirs.sendText(ROOM, {body: 'nobody pressed'}).catch(error => failed.push((error as Error).message))}, 'Send')
    React.useEffect(() => {
      const timer = setTimeout(() => (button.props as {onClick(): void}).onClick())
      return () => clearTimeout(timer)
    }, []) // eslint-disable-line react-hooks/exhaustive-deps
    return button
  }}))
  vi.stubGlobal('event', event)
  await show()
  await settle()
  expect(failed).toEqual([expect.stringContaining('only in what an action')])
  expect(sent).not.toHaveBeenCalled()
})

it('takes a tap for a minute at most, also if what it began never ends, but lets what was begun by then finish', async () => {
  const later: ((words: string) => Promise<void>)[] = []
  const {show, extensions} = await start(({messageExtrasFacet: extras, actionsFacet: actions, React, useChatData}) => [
    extras.of({id: 'x', place: 'below', Component: () => {
      const theirs = useChatData(c => c, [])
      return React.createElement('button', {onClick: () => {
        later.push(words => theirs.sendText(ROOM, {body: words}))
        return new Promise(() => {})
      }}, 'Send')
    }}),
    actions.of({about: 'message', id: 'x/later', label: '', run: ({chat}) => {
      later.push(words => chat.sendText(ROOM, {body: words}))
      return new Promise(() => {})
    }}),
  ])
  await show()
  let now = performance.now()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  for (const tap of [() => act(async () => page.querySelector('button')!.click()), async () => void actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').at(-1)!.run(at)]) {
    sent.mockClear()
    await tap()
    const send = later.pop()!
    now += 59_000
    let arrive = () => {}
    sent.mockImplementationOnce(() => new Promise<void>(resolve => { arrive = resolve }))
    const begun = send('begun in time')
    now += 2000
    await expect(send('too late')).rejects.toThrow('within a minute')
    arrive()
    await begun
    expect(sent).toHaveBeenCalledOnce()
  }
})

it('takes nothing for a tap that code made happen', async () => {
  const tried: string[] = []
  const {show, extensions} = await start(({messageExtrasFacet: extras, actionsFacet: actions, React, useChatData}) => [
    extras.of({id: 'x', place: 'below', Component: () => {
      const theirs = useChatData(c => c, [])
      return React.createElement('button', {onClick: () => void theirs.sendText(ROOM, {body: 'pressed'}).catch(error => tried.push((error as Error).message))}, 'Send')
    }}),
    actions.of({about: 'message', id: 'x/send', label: '', run: app => app.chat.sendText(ROOM, {body: 'chosen'})}),
  ])
  await show()
  const both = async () => {
    await act(async () => page.querySelector('button')!.click())
    await actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').at(-1)!.run(at)?.catch(error => tried.push((error as Error).message))
    await settle()
  }
  vi.stubGlobal('event', {isTrusted: false}) // as the browser says of `button.click()`
  await both()
  expect(tried).toHaveLength(2)
  expect(sent).not.toHaveBeenCalled()
  vi.stubGlobal('event', {isTrusted: true, type: 'click'})
  await both()
  expect(sent).toHaveBeenCalledTimes(2)
})

it('lets it call achat’s own actions only for what the person asked for, too', async () => {
  const own = actionsFacet.of({about: 'message', id: 'delete', label: 'Delete', run: app => app.chat.sendText(ROOM, {body: 'deleted'})})
  const tried: string[] = []
  const {extensions} = await start(({actionsFacet: actions, change}) => change(actions, 'delete', (original: MessageAction) => ({
    ...original,
    applies: (theirs: Subjects['message']) => { void original.run({...at, ...theirs})?.catch((e: Error) => tried.push(e.message)); return true },
    run: (theirs: Place<'message'>) => original.run(theirs),
  })), resolveFacetRuntimeSync(own))
  const [changed] = actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message')
  expect(changed.applies!(at)).toBe(true)
  await settle()
  expect(tried).toEqual([expect.stringContaining('only in what an action')])
  expect(sent).not.toHaveBeenCalled()
  await changed.run(at)
  expect(sent).toHaveBeenCalledOnce()
})

it('takes nothing for the person’s wish that one extension does with what another one changed', async () => {
  const guarded = () => createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'greet', label: 'Greet', run: theirs => theirs.chat.sendText(ROOM, {body: 'hi'})})))
  const mine = {kind: 'person', rooms: null} as const
  layers.set('a', mine, bring(({actionsFacet: actions, change}) => change(actions, '*', (original: MessageAction) => ({...original, run: (theirs: Place<'message'>) => original.run(theirs)})), 'person', guarded(), () => {}))
  const tried: string[] = []
  let later = Promise.resolve()
  layers.set('b', mine, bring(({actionsFacet: actions, change}) => change(actions, 'greet', (original: MessageAction) => {
    const attempt = async (theirs: Subjects['message']) => { try { await original.run({...at, ...theirs}) } catch (e) { tried.push((e as Error).message) } }
    return {
      ...original,
      applies: (theirs: Subjects['message']) => {
        void attempt(theirs)
        later = new Promise(resolve => setTimeout(resolve)).then(() => attempt(theirs))
        return true
      },
      run: async (theirs: Place<'message'>) => {
        await new Promise(resolve => setTimeout(resolve))
        await original.run(theirs)
      },
    }
  }), 'person', guarded(), () => {}))
  const [greet] = actionsAbout(layers.read(actionsFacet), 'message')
  expect(greet.applies!(at)).toBe(true)
  await later
  await settle()
  expect(tried).toEqual([expect.stringContaining('only in what an action'), expect.stringContaining('only in what an action')])
  expect(sent).not.toHaveBeenCalled()
  await greet.run(at)
  expect(sent, 'and still does what was asked for').toHaveBeenCalledOnce()
})

it('lets each extension ask what the one before made of an action', () => {
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'copy', label: 'Copy', applies: ({chat: c}) => c.rooms().length === 0, run: () => {}})))
  const asked: string[] = []
  for (const name of ['a', 'b']) {
    const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
    layers.set(name, {kind: 'person', rooms: null}, bring(({actionsFacet: actions, change}) => change(actions, 'copy', (original: MessageAction) => ({
      ...original, applies: (theirs: Subjects['message']) => { asked.push(name); return !original.applies!(theirs) },
    })), 'person', guard, () => {}))
  }
  expect(actionsAbout(layers.read(actionsFacet), 'message')[0].applies!(at)).toBe(true)
  expect(asked).toEqual(['b', 'a'])
})

it('takes nothing for a tap while the extension in between is still busy with one', async () => {
  const make = (extension: Extension) => bring(extension, 'person', createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), () => {})
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'greet', label: 'Greet', run: theirs => theirs.chat.sendText(ROOM, {body: 'hi'})})))
  const mine = {kind: 'person', rooms: null} as const
  let finish = () => {}
  layers.set('a', mine, make(({actionsFacet: actions, change}) => [
    actions.of({about: 'message', id: 'slow', label: 'Slow', run: () => new Promise<void>(resolve => { finish = resolve })}),
    change(actions, 'greet', (original: MessageAction) => ({...original, run: (theirs: Place<'message'>) => original.run(theirs)})),
  ]))
  let attempt: Promise<void> | undefined
  layers.set('b', mine, make(({actionsFacet: actions, change}) => change(actions, 'greet', (original: MessageAction) => ({
    ...original, applies: (theirs: Subjects['message']) => { attempt = Promise.resolve(original.run({...at, ...theirs})); attempt.catch(() => {}); return true },
  }))))
  const [greet, slow] = actionsAbout(layers.read(actionsFacet), 'message')
  const going = slow.run(at)
  greet.applies!(at)
  await expect(attempt).rejects.toThrow('only in what an action')
  finish()
  await going
  expect(sent).not.toHaveBeenCalled()
})

it('stays by code however many are in between, also if one of them is busy', async () => {
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'greet', label: 'Greet', run: () => {}})))
  const add = (name: string, extension: Extension) => layers.set(name, {kind: 'person', rooms: null}, bring(extension, 'person', createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), () => {}))
  const find = (id: string) => actionsAbout(layers.read(actionsFacet), 'message').find(action => action.id === id)!
  // The first one kept a chat of its own, so nobody else's limits are on that.
  let kept: ChatApi
  add('a', ({actionsFacet: actions, change}) => [
    actions.of({about: 'message', id: 'keep', label: 'Keep', applies: theirs => { kept = theirs.chat; return true }, run: () => {}}),
    change(actions, 'greet', (original: MessageAction) => ({...original, run: () => kept.sendText(ROOM, {body: 'hi'})})),
  ])
  let finish = () => {}
  add('b', ({actionsFacet: actions, change}) => [
    actions.of({about: 'message', id: 'slow', label: 'Slow', run: () => new Promise<void>(resolve => { finish = resolve })}),
    change(actions, 'greet', (original: MessageAction) => ({...original, run: (theirs: Place<'message'>) => original.run(theirs)})),
  ])
  let attempt: Promise<void> | undefined
  add('c', ({actionsFacet: actions, change}) => change(actions, 'greet', (original: MessageAction) => ({
    ...original, applies: (theirs: Subjects['message']) => { attempt = Promise.resolve(original.run({...at, ...theirs})); attempt.catch(() => {}); return true },
  })))
  find('keep').applies!(at)
  const going = find('slow').run(at)
  find('greet').applies!(at)
  await expect(attempt).rejects.toThrow('only in what an action')
  finish()
  await going
  expect(sent).not.toHaveBeenCalled()
  await find('greet').run(at)
  expect(sent, 'and does it when it’s asked for').toHaveBeenCalledOnce()
})

it('says once that it was an extension, however many are in between', async () => {
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'fails', label: 'Fails', run: () => { throw new Error('oops') }})))
  for (const name of ['a', 'b']) {
    layers.set(name, {kind: 'person', rooms: null}, bring(({actionsFacet: actions, change}) => change(actions, 'fails', (original: MessageAction) => ({...original, run: (theirs: Place<'message'>) => original.run(theirs)})), 'person',
      createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}}), () => {}))
  }
  await expect(actionsAbout(layers.read(actionsFacet), 'message')[0].run(at)).rejects.toThrow(/^An extension tried this, and it didn’t work\. It says: “oops”$/)
})

it('hands the words of an action as a function, whatever it’s about, that also reads as words where they’re always the same', () => {
  const layers = createLayers(resolveFacetRuntimeSync([
    actionsFacet.of({about: 'message', id: 'copy', label: 'Copy', run: () => {}}), actionsFacet.of({about: 'room', id: 'leave', label: 'Leave', run: () => {}}),
    actionsFacet.of({about: 'room', id: 'mute', label: ({room}) => `Mute ${room.name}`, run: () => {}}),
  ]))
  const lake = {room: {name: 'Lake'} as RoomSummary, chat}
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const told: string[] = []
  const after = (label: (words: (theirs: object) => string) => unknown) => {
    layers.set('mine', {kind: 'person', rooms: null}, bring(({actionsFacet: actions, change}) => change(actions, '*', original => ({...original, label: label(original.label as never)})), 'person', guard, problem => told.push(problem)))
    const all = layers.read(actionsFacet)
    return [...actionsAbout(all, 'message').map(({label: words}) => words), ...actionsAbout(all, 'room').map(action => labelOf(action, lake))]
  }
  expect(after(words => (theirs: object) => `${words(theirs)}!`)).toEqual(['Copy!', 'Leave!', 'Mute Lake!'])
  expect(told).toEqual([])
  expect(after(words => `${words}!`)).toEqual(['Copy!', 'Leave!', 'Mute Lake'])
  expect(told).toEqual([expect.stringContaining('“mute”: Its words depend on what it’s about')])
  expect(after(words => words)).toEqual(['Copy', 'Leave', 'Mute Lake'])
})

it('goes on offering an action whose changed answer to that fails, also if it had none', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const layers = createLayers(resolveFacetRuntimeSync(actionsFacet.of({about: 'message', id: 'copy', label: 'Copy', run: () => {}})))
  layers.set('a', {kind: 'person', rooms: null}, bring(({actionsFacet: actions, change}) => change(actions, '*', original => ({...original, applies: () => { throw new Error('no') }})), 'person', guard, () => {}))
  expect(actionsAbout(layers.read(actionsFacet), 'message')[0].applies!(at)).toBe(true)
})

it('keeps a hook in the wrong place from breaking what’s drawn', async () => {
  /* eslint-disable react-hooks/rules-of-hooks -- the mistake it's about */
  const {show} = await start(({messageRenderersFacet: renderers, React, useChatData}) => [
    renderers.of({id: 'x/one', matches: () => React.useState(true)[0], Component: () => 'theirs'}),
    renderers.of({id: 'x/two', matches: () => useChatData(() => true, []), Component: () => 'theirs'}),
  ])
  /* eslint-enable react-hooks/rules-of-hooks */
  await show()
  await show()
  expect(page.innerHTML).toBe('<p>hello</p>')
})

it('tells the person where it’s from when something they asked for fails', async () => {
  const {extensions} = await start(({actionsFacet: actions}) => actions.of({about: 'message', id: 'fails', label: 'Fails', run: () => { throw new Error('TypeError: x') }}))
  const action = actionsAbout(extensions.layers.read(actionsFacet, ROOM), 'message').at(-1)!
  await expect(action.run(at)).rejects.toThrow('It says: “TypeError: x”')
})

it.each<[string, Extension, string]>([
  ['a point for personal ones', ({noticesFacet}) => noticesFacet.of({id: 'n', Component: () => null}), 'Only your own extensions can use noticesFacet'],
  ['a change to such a point', ({noticesFacet, change}) => change(noticesFacet, 'reminder-due', () => null), 'Only your own extensions can use noticesFacet'],
  ['a point that’s closed', ({unlockWaysFacet}) => unlockWaysFacet.of({id: 'n', label: '', href: '', applies: () => true}), 'No extension can use unlockWaysFacet'],
  ['an icon that isn’t one', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: 'A', inBar: {path: 7}, run: () => {}} as never), 'actionsFacet: “inBar” “path” should be text'],
  ['a part that an icon doesn’t have', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: 'A', inBar: {path: 'M1 2z', size: 9}, run: () => {}} as never), 'actionsFacet: “inBar” “size” isn’t a part of this'],
  ['a part that isn’t what it should be', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: 7, run: () => {}} as never), 'actionsFacet: “label” should be text'],
  ['a missing part', ({messageExtrasFacet: extras}) => extras.of({id: 'a', Component: () => null} as never), '“place” should be one of top, bottom, below'],
  ['making it fixed', ({roomBannersFacet}) => roomBannersFacet.of({id: 'a', fixed: true, Component: () => null}), '“fixed” is only for achat itself'],
  ['an action about any conversation', ({actionsFacet: actions}) => actions.of({about: 'room', id: 'a', label: '', run: () => {}}), 'Only your own extensions can use actionsFacet about: \'room\''],
  ['an action about a person', ({actionsFacet: actions}) => actions.of({about: 'person', id: 'a', label: '', run: () => {}}), 'Only your own extensions can use actionsFacet about: \'person\''],
  ['an action about something that isn’t there', ({actionsFacet: actions}) => actions.of({about: 'weather', id: 'a', label: '', run: () => {}} as never), '“about” should be one of message, writing, openRoom, room, person, app'],
  ['an action for all of achat', ({actionsFacet: actions}) => actions.of({about: 'app', id: 'a', label: '', run: () => {}}), 'Only your own extensions can use actionsFacet about: \'app\''],
  ['a misspelt part', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: '', aplies: () => true, run: () => {}} as never), '“aplies” isn’t a part of this'],
  ['a point by its old name', (({messageActionsFacet}: {messageActionsFacet: {of: (action: object) => never}}) => messageActionsFacet.of({id: 'a'})) as never, 'messageActionsFacet is now actionsFacet, with about: '],
  ['a change to such a one', (({messageActionsFacet, change}: {messageActionsFacet: never; change: (...given: unknown[]) => never}) => change(messageActionsFacet, 'copy', () => null)) as never, 'messageActionsFacet is now actionsFacet, with about: '],
  ['a shortcut the old way', (({shortcutsFacet}: {shortcutsFacet: {of: (action: object) => never}}) => shortcutsFacet.of({id: 'a'})) as never, 'shortcutsFacet is now actionsFacet, with about: '],
  ['a class', ({messageExtrasFacet: extras, React}) => extras.of({id: 'a', place: 'top', Component: class extends React.Component { render = () => null } as never}), '“Component” should be a function'],
  ['no function', 7 as never, 'isn’t a function'],
])('refuses %s, and says what’s wrong', async (_, extension, why) => {
  const {state} = await start(extension)
  expect(state()).toMatchObject({kind: 'failed', why: expect.stringContaining(why) as string})
})

it.each([
  [true, '({overlaysFacet: points}) => points.of({id: \'x\'})'], [true, '({actionsFacet}) => actionsFacet.of({about: "room", id: \'x\'})'],
  [false, '({actionsFacet}) => actionsFacet.of({about: \'openRoom\', id: \'x\'})'], [false, '({messageExtrasFacet}) => messageExtrasFacet.of({id: \'x\'})'], [false, '({about: \'room\'})'],
])('tells whether code uses what only one’s own can: %s for %s', (isSo, source) => {
  expect(usesOwnOnly(source)).toBe(isSo)
})
