import {act, type ComponentType} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message, RoomExtension} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Contributions} from '../Boundary'
import {AppProvider, RoomProvider, useFacet} from '../context'
import {actionsFacet, composerSuggestersFacet, messageExtrasFacet, messageRenderersFacet, pickRenderer, type MessagePlace, type OnMessage} from '../extensionPoints'
import {createGuard} from './guard'
import {bring, type Extension} from './offer'
import {createExtensions} from './running'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const EXTENSION: RoomExtension = {id: 'one', eventId: '$1', addedBy: '@bob:x'}
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 5)))
const message = {id: '1', eventId: '$m', senderId: '@bob:x', roomId: ROOM, kind: 'm.text', body: 'hello'} as Message
const sent = vi.fn(async (..._: unknown[]) => {}) // eslint-disable-line @typescript-eslint/no-unused-vars
const listeners = new Set<() => void>()
let version = 0
let said: string[] = []
const chat = {
  subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
  version: () => version, sendText: sent, messages: (roomId: string) => (roomId === ROOM ? said.map(body => ({body})) : [{body: 'private'}]),
  rooms: () => [], room: () => null, ready: () => true, media: async () => new Blob(),
  reactions: {canReact: () => true, toggle: async () => {}}, people: {me: '@me:x', inRoom: async () => [], watch: () => () => {}},
  drafts: createDevice().reopen(),
} as unknown as ChatApi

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
const at: MessagePlace = {message, chat, compose: () => {}}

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
  const [, right, wrong] = extensions.layers.read(actionsFacet, ROOM)
  await right.run({message, chat, compose})
  await expect(wrong.run({message, chat, compose})).rejects.toThrow('comes from an extension')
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
    actions.of({about: 'message', id: 'x/match', label: '', applies: (({message: {body}}: MessagePlace) => /h/.exec(body)) as never, run: () => {}}),
    actions.of({about: 'message', id: 'x/later', label: '', applies: (async () => false) as never, run: () => {}}),
  ])
  expect(extensions.layers.read(actionsFacet, ROOM).slice(1).map(({applies}) => applies!(at))).toEqual([true, false])
})

it('opens to a person’s own what’s open to a room’s, and more, but not what’s closed', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const bringing = (extension: Extension) => bring(extension, 'person', guard, () => {}).contributions.length
  expect(bringing(({noticesFacet, roomStatusFacet}) => [noticesFacet, roomStatusFacet].map(point => point.of({id: 'x', Component: () => null})))).toBe(2)
  expect(() => bringing(({unlockWaysFacet}) => unlockWaysFacet.of({id: 'x', label: '', href: '', applies: () => true}))).toThrow('No extension can use')
})

it('tells a person when what they limited to a conversation works only everywhere', () => {
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const tell = vi.fn()
  bring(({noticesFacet, roomStatusFacet}) => [noticesFacet, roomStatusFacet].map(point => point.of({id: 'x', Component: () => null})), 'person', guard, tell, [ROOM])
  expect(tell.mock.calls).toEqual([[expect.stringContaining('noticesFacet has an effect only in all of achat')]])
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
    change(actions, 'greet', original => ({...original, run: (theirs: MessagePlace) => {
      got(theirs.chat)
      return original.run(theirs)
    }})),
  ])
  const [greet, look] = extensions.layers.read(actionsFacet, ROOM)
  look.applies!(at)
  await look.run(at)
  await greet.run(at)
  expect(got).toHaveBeenCalledTimes(3)
  for (const [theirs] of got.mock.calls) expect(Object.keys(theirs as object)).not.toContain('drafts')
  expect(sent).toHaveBeenCalledWith(ROOM, {body: 'hi'})
})

it('gives an action on a message only what it may have, and nothing that does something while it’s only asked', async () => {
  const got = vi.fn()
  const {extensions} = await start(({actionsFacet: actions}) => actions.of({about: 'message', id: 'look', label: 'Look', applies: theirs => { got(theirs); return true }, run: got}))
  const look = extensions.layers.read(actionsFacet, ROOM).at(-1)!
  const more = {...at, wholeChat: chat, rooms: [ROOM, OTHER]}
  look.applies!(more)
  await look.run(more)
  expect(got.mock.calls.map(([theirs]) => Object.keys(theirs as object).sort())).toEqual([['chat', 'message'], ['chat', 'compose', 'message']])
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
        await new Promise(resolve => setTimeout(resolve, 20))
        await send('and later')
        void new Promise(resolve => setTimeout(resolve, 20)).then(() => send('when that’s over'))
      }}, 'Send')
    }}),
    actions.of({about: 'message', id: 'x/later', label: '', run: async app => {
      await new Promise(resolve => setTimeout(resolve, 20))
      await app.chat.sendText(ROOM, {body: 'chosen'})
    }}),
  ])
  await show()
  await settle()
  expect(tried).toEqual([expect.stringContaining('only in what an action')])
  expect(state()).toEqual({kind: 'on', problems: [expect.stringContaining('tried to send or change something by itself')]})
  await act(async () => page.querySelector('button')!.click())
  await act(() => new Promise(resolve => setTimeout(resolve, 60)))
  expect(tried).toHaveLength(2)
  await extensions.layers.read(actionsFacet, ROOM).at(-1)!.run(at)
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
    await extensions.layers.read(actionsFacet, ROOM).at(-1)!.run(at)?.catch(error => tried.push((error as Error).message))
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
  const {extensions} = await start(({actionsFacet: actions, change}) => change(actions, 'delete', original => ({
    ...original,
    applies: (theirs: OnMessage) => { void original.run({...theirs, compose: () => {}})?.catch((e: Error) => tried.push(e.message)); return true },
    run: (theirs: MessagePlace) => original.run(theirs),
  })), resolveFacetRuntimeSync(own))
  const [changed] = extensions.layers.read(actionsFacet, ROOM)
  expect(changed.applies!(at)).toBe(true)
  await settle()
  expect(tried).toEqual([expect.stringContaining('only in what an action')])
  expect(sent).not.toHaveBeenCalled()
  await changed.run(at)
  expect(sent).toHaveBeenCalledOnce()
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
  const action = extensions.layers.read(actionsFacet, ROOM).at(-1)!
  await expect(action.run(at)).rejects.toThrow('It says: “TypeError: x”')
})

it.each<[string, Extension, string]>([
  ['a point for personal ones', ({noticesFacet}) => noticesFacet.of({id: 'n', Component: () => null}), 'Only your own extensions can use noticesFacet'],
  ['a change to such a point', ({noticesFacet, change}) => change(noticesFacet, 'reminder-due', () => null), 'Only your own extensions can use noticesFacet'],
  ['a point that’s closed', ({unlockWaysFacet}) => unlockWaysFacet.of({id: 'n', label: '', href: '', applies: () => true}), 'No extension can use unlockWaysFacet'],
  ['a part that isn’t what it should be', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: 7, run: () => {}} as never), 'actionsFacet: “label” should be text'],
  ['a missing part', ({messageExtrasFacet: extras}) => extras.of({id: 'a', Component: () => null} as never), '“place” should be one of top, bottom, below'],
  ['making it fixed', ({roomBannersFacet}) => roomBannersFacet.of({id: 'a', fixed: true, Component: () => null}), '“fixed” is only for achat itself'],
  ['an action about something that isn’t there', ({actionsFacet: actions}) => actions.of({about: 'weather', id: 'a', label: '', run: () => {}} as never), '“about” should be one of message'],
  ['a misspelt part', ({actionsFacet: actions}) => actions.of({about: 'message', id: 'a', label: '', aplies: () => true, run: () => {}} as never), '“aplies” isn’t a part of this'],
  ['a point by its old name', (({messageActionsFacet}: {messageActionsFacet: {of: (action: object) => never}}) => messageActionsFacet.of({id: 'a'})) as never, 'messageActionsFacet is now actionsFacet, with about: '],
  ['a change to such a one', (({messageActionsFacet, change}: {messageActionsFacet: never; change: (...given: unknown[]) => never}) => change(messageActionsFacet, 'copy', () => null)) as never, 'messageActionsFacet is now actionsFacet, with about: '],
  ['a class', ({messageExtrasFacet: extras, React}) => extras.of({id: 'a', place: 'top', Component: class extends React.Component { render = () => null } as never}), '“Component” should be a function'],
  ['no function', 7 as never, 'isn’t a function'],
])('refuses %s, and says what’s wrong', async (_, extension, why) => {
  const {state} = await start(extension)
  expect(state()).toMatchObject({kind: 'failed', why: expect.stringContaining(why) as string})
})
