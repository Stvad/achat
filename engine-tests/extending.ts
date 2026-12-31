// achat's extensions beside its chat, connected as src/app/App.tsx and src/app/RoomView.tsx connect them, but without achat's own features, and so without what those do in
// the background. What the screens say of extensions is in src/features/extensions.
import {expect, onTestFinished} from 'vitest'
import type {RoomExtension} from '@/chat/api'
import {type Started, soon} from './achat.ts'

/** An extension that makes a link of the word, to there. */
export const linking = (word: string, href: string, name = 'Links') => ({name, source: `/** @name ${name} */
export default ({textLinksFacet}) => textLinksFacet.of({id: '${name}', find: text => { const start = text.indexOf('${word}'); return start < 0 ? [] : [{start, end: start + ${word.length}, href: '${href}'}] }})`})

/** `at` is what comes after achat's address, such as `?safe`. */
export const extend = ({page: {achat, run}, chat, me, untilItHas, stop, cutOff}: Started, at = '') => {
  if (at) run(`location.search = ${JSON.stringify(at)}`)
  /** Every text of code that ran in this page. */
  const ran: string[] = []
  const userId = me.session.user_id
  const extensions = achat.createExtensions({
    runtime: achat.resolveFacetRuntimeSync([]), userId,
    // The service worker gives a page the copy that was kept on the device (scripts/service-worker.test.mjs).
    load: async address => {
      const code = (await achat.readCode(address))!
      ran.push(code)
      return {default: run(code.replace('export default', 'const achat =')) as never}
    },
  })
  const endings = [extensions.connect(chat), achat.passOnArrivals(extensions.contributed, chat, userId), extensions.dispose]
  onTestFinished(() => endings.forEach(end => end()))

  const {own} = extensions
  const only = (roomId: string): RoomExtension => {
    const [one, ...others] = chat.roomExtensions.list(roomId)
    if (!one || others.length) throw new Error(`The conversation has ${others.length ? 'several extensions' : 'none'}`)
    return one
  }
  /** What the page about the conversation's one says of it, or null while there's none. */
  const stateIn = (roomId: string) => (chat.roomExtensions.list(roomId).length ? extensions.state(roomId, only(roomId)).kind : null)
  const linksIn = (roomId: string, words: string) => extensions.layers.read(achat.points.textLinksFacet, roomId).flatMap(({find}) => find(words)).map(({href}) => href)
  /** The browser tells a page that it goes. Without that, what has just started would seem to have got stuck. */
  const hide = () => void run('dispatchEvent(new Event("pagehide"))')
  return {
    extensions, own, ran, only, stateIn, linksIn,
    /** What's said of the conversation's one, and where the links in these words lead there. */
    nowIn: (roomId: string, words: string) => ({state: stateIn(roomId), links: linksIn(roomId, words)}),
    /** As somebody closes achat, and everything gets saved. */
    close: async () => {
      hide()
      await stop()
    },
    /** As when it's loaded again, in the middle of anything. */
    leave: () => {
      hide()
      cutOff()
    },
    /** As a conversation comes on the screen. */
    enter: async (roomId: string) => {
      await untilItHas(roomId)
      chat.messages(roomId)
      chat.roomExtensions.open(roomId)
      extensions.follow(roomId, chat.roomExtensions.list(roomId))
    },
    untilIn: (roomId: string, state: string | null) => soon(() => expect(stateIn(roomId)).toBe(state)),
    /** Reads the code of the conversation's one, again if its key isn't there yet, and turns on what it read. Gives what the page shows of it. */
    turnOn: async (roomId: string) => {
      const extension = only(roomId)
      const code = await soon(() => chat.roomExtensions.load(roomId, extension))
      await extensions.turnOn(roomId, extension, code.source, {version: code.version})
      await soon(() => expect(stateIn(roomId)).toBe('on'))
      return code
    },
  }
}
