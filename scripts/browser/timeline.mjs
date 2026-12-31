// What happened in a scenario and when, for when it fails: requests, what each sync brought, what was pressed and what came on
// the screen. Tests that fail now and then mostly do because word of something comes at another moment than the thing itself
// (#808), and only the order shows that.
import {AsyncLocalStorage} from 'node:async_hooks'

const MOST_SHOWN = 2000
const [BEGINNING, END] = [100, 300]
const current = new AsyncLocalStorage()
const repeating = new AsyncLocalStorage()

/** The engine's lines say what's wrong at their end. */
const shorten = text => text.length > BEGINNING + END ? `${text.slice(0, BEGINNING)} … ${text.slice(-END)}` : text

const isComplaint = ({text}) => /^(warning|error) /.test(text)
/** The engine complains of the same over and over, about another message each time. The last one stays, with how many there were. */
const onlyOnce = all => {
  const same = Map.groupBy(all.filter(isComplaint), ({who, text}) => `${who} ${text.slice(-60)}`)
  const counts = new Map([...same.values()].map(those => [those.at(-1), those.length]))
  return all.filter(one => !isComplaint(one) || counts.has(one)).map(one => counts.get(one) > 1 ? {...one, text: `${one.text} (×${counts.get(one)})`} : one)
}

export const startTimeline = () => {
  const start = Date.now()
  const kept = []
  const note = (who, text, at = Date.now()) => {
    kept.push({who, text: shorten(String(text).replace(/\s+/g, ' ').trim()), at})
  }
  return {
    note,
    /** What `work` does is noted here, whatever else runs beside it. */
    during: work => current.run(note, work),
    /** The last while, in the order in which it happened: what a page notes arrives a little late. */
    read: (ms = Infinity) => {
      const all = onlyOnce(kept.toSorted((a, b) => a.at - b.at))
      const from = Math.max(all.findIndex(({at}) => at >= Date.now() - ms), all.length - MOST_SHOWN, 0)
      const answered = new Set(all.map(({text}) => /^← (#\d+)/.exec(text)?.[1]))
      // A request that nobody has answered matters, however long ago it was.
      const isOpen = ({text}) => { const [, nth] = /^→ (#\d+)/.exec(text) ?? []; return nth && !answered.has(nth) }
      const inWords = ({who, text, at}) => `${((at - start) / 1000).toFixed(3).padStart(8)} ${who}: ${text}`
      return [...all.slice(0, from).filter(isOpen).map(one => `${inWords(one)} (never answered)`), ...(from ? [`(${from} lines before that)`] : []), ...all.slice(from).map(inWords)].join('\n')
    },
  }
}

/** Notes for the scenario that this is called from. Take it at the start: what the network or a browser calls later belongs to none. */
export const noteHere = () => current.getStore() ?? (() => {})

/** For what is asked over and over until it says yes: what a client of ours asks for that isn't noted, or nothing else would be left. */
export const unnoted = look => repeating.run(true, look)
export const isAskedAgain = () => repeating.getStore() === true

const nameOf = id => id.split(':')[0].slice(0, 8)
const counted = all => Object.entries(Object.groupBy(all, one => one)).map(([one, {length}]) => length > 1 ? `${one} ×${length}` : one).join(', ')

/** All events in there with the room they're in, whichever kind of sync it is. */
const eventsIn = (value, room = '') => {
  if (Array.isArray(value)) return value.flatMap(one => eventsIn(one, room))
  if (!value || typeof value !== 'object') return []
  if (typeof value.type === 'string' && 'content' in value) return [{room, what: value.event_id ? `${value.type} ${value.event_id.slice(0, 6)}` : value.type}]
  return Object.entries(value).flatMap(([key, inside]) => {
    if (!key.startsWith('!')) return eventsIn(inside, room)
    const all = eventsIn(inside, nameOf(key))
    return all.length ? all : [{room: nameOf(key), what: Object.keys(inside ?? {}).join(' ')}] // such as another count of what's unread
  })
}

/** What an answer of the server brought, in a line. `path` is without its query. An answer can be anything, and noting it may not fail a test. */
export const broughtBy = (path, body) => {
  try { return tellOf(path, JSON.parse(body)) } catch { return '' }
}
const tellOf = (path, answer) => {
  if (answer?.errcode) return `${answer.errcode} ${answer.error ?? ''}`
  if (path.endsWith('/keys/query')) return Object.entries(answer?.device_keys ?? {}).map(([who, devices]) => `${who.split(':')[0]} has ${Object.keys(devices).join(', ') || 'nothing'}`).join('; ')
  if (path.endsWith('/keys/signatures/upload')) return Object.keys(answer?.failures ?? {}).length ? `refused: ${JSON.stringify(answer.failures).slice(0, 300)}` : 'took them all'
  if (!path.endsWith('/sync')) return ''
  const changed = (answer?.device_lists ?? answer?.extensions?.e2ee?.device_lists)?.changed ?? []
  const inRooms = Object.entries(Object.groupBy(eventsIn(answer), ({room}) => room)).map(([room, all]) => `${room || 'account'}: ${counted(all.map(({what}) => what))}`)
  return [...(changed.length ? [`devices of ${changed.map(who => who.split(':')[0]).join(', ')}`] : []), ...inRooms].join('; ') || 'no events'
}

const isTelling = url => /\/(sync|keys\/query|keys\/signatures\/upload)(\?|$)/.test(url)
const decoded = path => { try { return decodeURIComponent(path) } catch { return path } }
const inShort = url => decoded(new URL(url, 'http://x').pathname).replace(/^\/_matrix\/(client|media)\/(unstable\/)?/, '').replace(/([!$][^/:]{8})[^/]*/g, '$1…')

let requests = 0
/** Notes a request, and gives what notes how it ended. */
const noteAsked = (note, who, method, url) => {
  const [nth, at, path] = [++requests, Date.now(), new URL(url, 'http://x').pathname]
  note(who, `→ #${nth} ${method} ${inShort(url)}`)
  return {
    ended: (how, body = '') => note(who, `← #${nth} ${how} after ${Date.now() - at} ms ${broughtBy(path, body)}`),
    say: text => note(who, `  #${nth} ${text}`),
  }
}

/** Notes a request that reached a server of ours, and when all of its answer was sent, whoever gave it. Gives what notes more about it. */
export const noteRequest = (note, who, incoming, response) => {
  if (incoming.method === 'OPTIONS') return () => {}
  const {ended, say} = noteAsked(note, who, incoming.method, incoming.url)
  const parts = []
  for (const name of ['write', 'end']) {
    const send = response[name]
    response[name] = function (part, ...more) {
      if (part && typeof part !== 'function' && (isTelling(incoming.url) || response.statusCode >= 400)) parts.push(Buffer.from(part))
      return send.call(this, part, ...more)
    }
  }
  response.once('close', () => ended(response.writableFinished ? response.statusCode : 'cut off', Buffer.concat(parts).toString()))
  return say
}

/** Sends a client's requests with `send`, and notes them. */
export const notingRequests = (note, who, send = fetch) => async (url, options) => {
  if (isAskedAgain()) return send(url, options)
  const {ended} = noteAsked(note, who, options?.method ?? 'GET', url)
  try {
    const response = await send(url, options)
    ended(response.status, isTelling(url) || !response.ok ? await response.clone().text() : '')
    return response
  } catch (error) {
    ended(`failed: ${error.message} ${error.cause?.message ?? ''}`)
    throw error
  }
}

/** Runs in the page. */
export const watchPage = () => {
  if (window !== top) return
  // Some scenarios put a clock of their own in their place later.
  const [now, sinceStart] = [Date.now.bind(Date), performance.now.bind(performance)]
  const tell = (text, at = now()) => window.noteForTimeline?.(text, at)
  const wordsOf = node => (node.nodeType === Node.ELEMENT_NODE && node.getAttribute('aria-label') || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const called = target => target instanceof Element ? `${target.localName}${typeof target.className === 'string' && target.className ? `.${target.className.split(' ')[0]}` : ''} “${wordsOf(target)}”` : ''
  for (const type of ['pointerdown', 'click', 'keydown', 'beforeinput', 'focusin', 'close', 'toggle', 'submit', 'hashchange', 'popstate', 'resize', 'online', 'offline', 'pageshow', 'pagehide', 'visibilitychange']) {
    addEventListener(type, event => {
      const ago = Math.round(sinceStart() - event.timeStamp)
      const late = ago > 20 && ago < 60_000 ? ago : 0 // or it's another clock
      const detail = {keydown: event.key, hashchange: location.hash, popstate: location.hash, resize: `${innerWidth}×${innerHeight}`, visibilitychange: document.visibilityState}[type] ?? ''
      // `timeStamp` is when it happened, and the page may hear of it later.
      tell(`${type} ${detail} ${called(event.target)}${late ? ` (heard ${late} ms later)` : ''}`, now() - late)
    }, {capture: true, passive: true})
  }
  const SOME = 6
  const said = nodes => {
    const all = nodes.map(wordsOf).filter(Boolean)
    return [...new Set(all.slice(0, SOME))].map(words => `“${words}”`).join(' ') + (all.length > SOME ? ` and ${all.length - SOME} more` : '')
  }
  new MutationObserver(changes => {
    const [came, went] = [said(changes.flatMap(({type, addedNodes, target}) => type === 'characterData' ? [target] : [...addedNodes])), said(changes.flatMap(({removedNodes}) => [...removedNodes]))]
    if (came || went) tell(`on the screen: ${came && `+ ${came}`} ${went && `− ${went}`}`)
  }).observe(document, {childList: true, subtree: true, characterData: true})
}

/** Notes what happens in all pages of a browser context, from now on. */
export const watchContext = async (note, context, name = 'page') => {
  const names = new WeakMap()
  let pages = 0
  const nameOfPage = page => {
    if (!page) return name
    if (!names.has(page)) names.set(page, pages++ ? `${name}.${pages}` : name)
    return names.get(page)
  }
  // The requests are noted already, with what came of them.
  const noteConsole = who => message => ['error', 'warning'].includes(message.type()) && !message.text().startsWith('Failed to load resource') && note(who, `${message.type()} ${message.text()}`)
  context.on('console', message => noteConsole(nameOfPage(message.page()))(message))
  context.on('weberror', error => note(nameOfPage(error.page()), `page error ${error.error()?.message ?? error.error()}`))
  context.on('serviceworker', worker => {
    note(name, 'a service worker started')
    worker.on('console', noteConsole('service worker'))
  })
  await context.exposeBinding('noteForTimeline', ({page}, text, at) => note(nameOfPage(page), text, at))
  await context.addInitScript(watchPage)
}
