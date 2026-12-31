// What happened in a scenario and when, for when it fails: requests, what each sync brought, what was pressed and what came on
// the screen. Tests that fail now and then mostly do because word of something comes at another moment than the thing itself
// (#808), and only the order shows that.
import {AsyncLocalStorage} from 'node:async_hooks'

const SHOWN = 300
const [BEGINNING, END] = [100, 300]
const current = new AsyncLocalStorage()

/** The engine's lines say what's wrong at their end. */
const shorten = text => text.length > BEGINNING + END ? `${text.slice(0, BEGINNING)} … ${text.slice(-END)}` : text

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
    /** In the order in which it happened: what a page notes arrives a little late. */
    read: (most = SHOWN) => {
      const all = kept.toSorted((a, b) => a.at - b.at)
      const shown = all.slice(-most).map(({who, text, at}) => `${((at - start) / 1000).toFixed(3).padStart(8)} ${who}: ${text}`)
      return [...(all.length > most ? [`(${all.length - most} more before that)`] : []), ...shown].join('\n')
    },
  }
}

/** Notes for the scenario that this is called from. Take it at the start: what the network or a browser calls later belongs to none. */
export const noteHere = () => current.getStore() ?? (() => {})

const nameOf = id => id.split(':')[0].slice(0, 8)
const counted = all => Object.entries(Object.groupBy(all, one => one)).map(([one, {length}]) => length > 1 ? `${one} ×${length}` : one).join(', ')

/** All events in there with the room they're in, whichever kind of sync it is. */
const eventsIn = (value, room = '') => {
  if (Array.isArray(value)) return value.flatMap(one => eventsIn(one, room))
  if (!value || typeof value !== 'object') return []
  if (typeof value.type === 'string' && 'content' in value) return [{room, what: value.event_id ? `${value.type} ${value.event_id.slice(0, 6)}` : value.type}]
  return Object.entries(value).flatMap(([key, inside]) => eventsIn(inside, key.startsWith('!') ? nameOf(key) : room))
}

/** What an answer of the server brought, in a line. `path` is without its query. */
export const broughtBy = (path, body) => {
  let answer
  try { answer = JSON.parse(body) } catch { return '' }
  if (answer?.errcode) return `${answer.errcode} ${answer.error ?? ''}`
  if (path.endsWith('/keys/query')) return Object.entries(answer?.device_keys ?? {}).map(([who, devices]) => `${who.split(':')[0]} has ${Object.keys(devices).join(', ') || 'nothing'}`).join('; ')
  if (!path.endsWith('/sync')) return ''
  const changed = (answer?.device_lists ?? answer?.extensions?.e2ee?.device_lists)?.changed ?? []
  const inRooms = Object.entries(Object.groupBy(eventsIn(answer), ({room}) => room)).map(([room, all]) => `${room || 'account'}: ${counted(all.map(({what}) => what))}`)
  return [...(changed.length ? [`devices of ${changed.map(who => who.split(':')[0]).join(', ')}`] : []), ...inRooms].join('; ') || 'nothing new'
}

const isTelling = url => /\/(sync|keys\/query)(\?|$)/.test(url)
const inShort = url => decodeURIComponent(new URL(url, 'http://x').pathname).replace(/^\/_matrix\/(client|media)\/(unstable\/)?/, '').replace(/([!$][^/:]{8})[^/]*/g, '$1…')

let requests = 0
/** Notes a request, and gives what notes how it ended. */
const noteAsked = (note, who, method, url) => {
  const [nth, at, path] = [++requests, Date.now(), new URL(url, 'http://x').pathname]
  note(who, `→ #${nth} ${method} ${inShort(url)}`)
  return (how, body = '') => note(who, `← #${nth} ${how} after ${Date.now() - at} ms ${broughtBy(path, body)}`)
}

/** Notes a request that reached a server of ours, and when all of its answer was sent, whoever gave it. */
export const noteRequest = (note, who, incoming, response) => {
  if (incoming.method === 'OPTIONS') return
  const answered = noteAsked(note, who, incoming.method, incoming.url)
  const parts = []
  for (const name of ['write', 'end']) {
    const send = response[name]
    response[name] = function (part, ...more) {
      if (part && typeof part !== 'function' && (isTelling(incoming.url) || response.statusCode >= 400)) parts.push(Buffer.from(part))
      return send.call(this, part, ...more)
    }
  }
  response.once('close', () => answered(response.writableFinished ? response.statusCode : 'cut off', Buffer.concat(parts).toString()))
}

/** Sends a client's requests with `send`, and notes them. */
export const notingRequests = (note, who, send = fetch) => async (url, options) => {
  const answered = noteAsked(note, who, options?.method ?? 'GET', url)
  try {
    const response = await send(url, options)
    answered(response.status, isTelling(url) || !response.ok ? await response.clone().text() : '')
    return response
  } catch (error) {
    answered(`failed: ${error.message} ${error.cause?.message ?? ''}`)
    throw error
  }
}

/** Runs in the page. */
const watchPage = () => {
  if (window !== top) return
  const tell = (text, at = Date.now()) => window.noteForTimeline?.(text, at)
  const wordsOf = node => (node.nodeType === Node.ELEMENT_NODE && node.getAttribute('aria-label') || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const called = target => target instanceof Element ? `${target.localName}${typeof target.className === 'string' && target.className ? `.${target.className.split(' ')[0]}` : ''} “${wordsOf(target)}”` : ''
  for (const type of ['pointerdown', 'click', 'keydown', 'beforeinput', 'focusin', 'close', 'toggle', 'submit', 'hashchange', 'popstate', 'resize', 'online', 'offline', 'pageshow', 'pagehide', 'visibilitychange']) {
    addEventListener(type, event => {
      const ago = Math.round(performance.now() - event.timeStamp)
      const late = ago > 20 ? ago : 0
      const detail = {keydown: event.key, hashchange: location.hash, popstate: location.hash, resize: `${innerWidth}×${innerHeight}`, visibilitychange: document.visibilityState}[type] ?? ''
      // `timeStamp` is when it happened, and the page may hear of it later.
      tell(`${type} ${detail} ${called(event.target)}${late ? ` (heard ${late} ms later)` : ''}`, Date.now() - late)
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
