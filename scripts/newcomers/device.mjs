// A phone or a computer with achat open, for somebody who can only do with it what people can: see or
// hear what's on the screen, and touch it. Nothing here may say more than that: no names from the code,
// nothing that's out of sight, nor whether a tap did anything.
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {setTimeout as sleep} from 'node:timers/promises'

const SIZES = {
  phone: {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true},
  computer: {viewport: {width: 1280, height: 800}},
}

/** Whether an element can be seen, or only the `words` directly in it, and the middle of what can be seen of
 *  that. Runs in the page. */
const inSight = (element, words) => {
  const area = document.createRange()
  const text = words && [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim() && words.includes(node.textContent.trim().split(/\s/)[0]))
  area.selectNode(text || element)
  let {left, top, right, bottom} = text ? area.getBoundingClientRect() : element.getBoundingClientRect()
  const cut = box => {
    left = Math.max(left, box.left)
    top = Math.max(top, box.top)
    right = Math.min(right, box.right)
    bottom = Math.min(bottom, box.bottom)
  }
  cut({left: 0, top: 0, right: innerWidth, bottom: innerHeight})
  for (let parent = element.parentElement; parent; parent = parent.parentElement)
    if (getComputedStyle(parent).overflow !== 'visible') cut(parent.getBoundingClientRect())
  if (right - left < 2 || bottom - top < 2) return null
  const [x, y] = [(left + right) / 2, (top + bottom) / 2]
  const there = document.elementFromPoint(x, y)
  return there && (element.contains(there) || there.contains(element)) ? {x, y, isSecret: element.type === 'password'} : null
}

const QUIET = new Set(['generic', 'paragraph', 'none', 'presentation', 'strong', 'emphasis', 'time', 'text'])
/** What only holds other things. Naming it helps to find one's way, but there's no point in touching it. */
const HOLDERS = new Set(['navigation', 'main', 'list', 'listitem', 'group', 'region', 'complementary', 'dialog', 'form', 'banner', 'contentinfo', 'article', 'figure', 'radiogroup', 'menu'])
const STATES = ['checked', 'pressed', 'expanded', 'selected', 'disabled', 'active']

const describe = ({role, name, text: written, placeholder, ...node}, isSecret) => {
  const text = isSecret && written ? '•'.repeat(written.length) : written
  const states = STATES.filter(state => node[state]).map(state => (state === 'active' ? 'you are here' : node[state] === true ? state : `${state}: ${node[state]}`))
  return [QUIET.has(role) ? '' : role, name && `“${name}”`, text && (role === 'textbox' ? `says “${text}”` : text), !text && placeholder && `(empty: “${placeholder}”)`, states.length && `(${states.join(', ')})`]
    .filter(Boolean).join(' ')
}

/** What a screen reader has to say about what's in sight, one line for each thing. */
const readAloud = async page => {
  const places = []
  const lines = []
  const placeOf = (ref, words) => page.locator(`aria-ref=${ref}`).evaluate(inSight, words, {timeout: 1000}).catch(() => null)
  const visit = async (node, depth, parent) => {
    if (typeof node === 'string') {
      if (!parent || await placeOf(parent, node)) lines.push(`${'  '.repeat(depth)}${node}`)
      return
    }
    const {children = [], ref} = node
    const isLeaf = !children.length
    const from = lines.length
    const place = ref && (describe(node) || isLeaf) ? await placeOf(ref) : null
    const says = describe(node, place?.isSecret)
    if (isLeaf && !place) return
    if (says) lines.push('')
    const inner = lines.length
    // What a button is called already has the words in it.
    const isNamed = node.name && ['button', 'link', 'checkbox', 'switch', 'radio', 'menuitem', 'option', 'img'].includes(node.role)
    if (!isNamed) for (const child of children) await visit(child, says ? depth + 1 : depth, ref ?? parent)
    if (!says) return
    if (!place && lines.length === inner) return void lines.splice(from)
    lines[from] = `${'  '.repeat(depth)}${place && (isLeaf || !HOLDERS.has(node.role)) ? `[${places.push(place)}] ` : ''}${says}`
  }
  for (const node of await page.ariaSnapshotJSON({mode: 'ai'})) await visit(node, 0)
  return {places, text: lines.join('\n')}
}

/** What the person may hear of a step that didn't work. Anything else is about the machinery. */
class Told extends Error {}

/**
 * `photos` are the files in the phone's gallery. `frontPort` is where every name leads (world.mjs).
 * `sees` is 'picture' or 'words'.
 */
export const openDevice = async ({kind, sees, app, frontPort, photos}) => {
  const browser = await chromium.launch({args: [`--host-resolver-rules=MAP * 127.0.0.1:${frontPort}, EXCLUDE localhost, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'], handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false})
  try {
    return await openIn(browser, {kind, sees, app, photos})
  } catch (error) {
    await browser.close()
    throw error
  }
}

const openIn = async (browser, {kind, sees, app, photos}) => {
  const context = await browser.newContext({...SIZES[kind], locale: 'en-GB', ignoreHTTPSErrors: true, geolocation: {latitude: 52.52, longitude: 13.405}})
  await context.grantPermissions(['clipboard-read', 'clipboard-write', 'microphone', 'geolocation'], {origin: app})
  const problems = []
  let [question, chooser, places, isOffline] = [null, null, [], false]
  /** What the person has outside of the app: files they saved, and what's in their password manager. */
  const kept = []
  let news = null

  // A headless browser asks nothing by itself, and no push service can be reached.
  let onQuestion = () => {}
  const asks = (text, answer) => {
    question = {text: `The browser asks: ${text}`, answer}
    onQuestion()
  }
  await context.exposeFunction('askThePerson', (about, id, password) => new Promise(resolve => {
    if (about === 'notifications') return asks('“achat wants to send you notifications.” Yes is “Allow”, no is “Block”.', resolve)
    asks(`“Save password?” For: ${id}. Yes is “Save”, no is “Never”.`, yes => {
      if (yes) kept.push(`In your password manager, for “${id}”: ${password}`)
      resolve(yes)
    })
  }))
  await context.addInitScript(() => {
    const KEY = 'newcomer.notifications'
    const ask = window.askThePerson
    delete window.askThePerson
    Object.defineProperty(Notification, 'permission', {get: () => localStorage.getItem(KEY) ?? 'default'})
    Notification.requestPermission = async () => {
      if (Notification.permission === 'default') localStorage.setItem(KEY, await ask('notifications') ? 'granted' : 'denied')
      return Notification.permission
    }
    if (globalThis.CredentialsContainer) CredentialsContainer.prototype.store = async ({id, password}) => { void ask('password', id, password) }
    const PUSH = 'newcomer.push'
    const current = () => localStorage.getItem(PUSH) && {
      endpoint: 'https://push.example/device',
      toJSON: () => ({endpoint: 'https://push.example/device', keys: {p256dh: 'key', auth: 'secret'}}),
      unsubscribe: async () => { localStorage.removeItem(PUSH); return true },
    }
    PushManager.prototype.getSubscription = async () => current() || null
    PushManager.prototype.subscribe = async () => {
      localStorage.setItem(PUSH, 'on')
      return current()
    }
  })

  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('dialog', dialog => {
    asks(`“${dialog.message()}” Yes is “OK”, no is “Cancel”.`, yes => (yes ? dialog.accept(dialog.type() === 'prompt' ? dialog.defaultValue() : undefined) : dialog.dismiss()))
  })
  page.on('download', async download => {
    const name = download.suggestedFilename()
    const path = await download.path().catch(() => null)
    if (!path) return
    kept.push(`In your downloads, ${name}:\n${/\.txt$/.test(name) ? readFileSync(path, 'utf8') : '(It opens fine.)'}`)
    news = `The browser says: “${name}” was downloaded.`
  })
  page.on('filechooser', opened => { chooser = opened })
  page.on('pageerror', error => problems.push(`page error: ${error.message}`))
  // The engine grumbles about rooms that it hasn't loaded yet, and files that aren't there are part of signing in.
  page.on('console', message => message.type() === 'error' && !/matrix_sdk|Failed to load resource/.test(message.text()) && problems.push(message.text().slice(0, 300)))
  const cdp = await context.newCDPSession(page)
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points})

  const at = ({number, x, y}) => {
    if (sees === 'words') {
      const place = places[number - 1]
      if (!place) throw new Told('There’s nothing with that number now.')
      return place
    }
    if (typeof x !== 'number' || typeof y !== 'number') throw new Told('Say where, as x and y.')
    return {x, y}
  }
  const {width, height} = SIZES[kind].viewport
  const drag = async (from, to, steps = 12) => {
    await touch('touchStart', [from])
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', [{x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps}])
      await sleep(16)
    }
    await sleep(120) // or it would be flung
    await touch('touchEnd', [])
  }
  const tapAt = ({x, y}) => (kind === 'phone' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))

  const does = {
    /** `slips` taps a second time at once, as impatient or shaky fingers do. */
    tap: async where => {
      const place = at(where)
      await tapAt(place)
      if (!where.slips) return
      await sleep(180)
      if (!question && !chooser) await tapAt(place)
    },
    hold: async where => {
      const place = at(where)
      if (kind === 'computer') return page.mouse.click(place.x, place.y, {button: 'right'})
      await touch('touchStart', [place])
      await sleep(Math.min(Math.max(where.seconds ?? 1, 0.9), 10) * 1000)
      await touch('touchEnd', [])
    },
    scroll: async ({direction, over}) => {
      const middle = over ? at(over) : {x: width / 2, y: height / 2}
      const far = height * 0.5
      if (kind === 'computer') {
        await page.mouse.move(middle.x, middle.y)
        return page.mouse.wheel(0, direction === 'down' ? far : -far)
      }
      const [low, high] = [height * 0.75, height * 0.75 - far]
      return direction === 'down' ? drag({x: middle.x, y: low}, {x: middle.x, y: high}) : drag({x: middle.x, y: high}, {x: middle.x, y: low})
    },
    swipe: async ({direction, ...where}) => {
      const from = at(where)
      return drag(from, {x: from.x + (direction === 'right' ? 160 : -160), y: from.y})
    },
    point: async where => {
      const {x, y} = at(where)
      return page.mouse.move(x, y)
    },
    type: ({text}) => page.keyboard.type(text, {delay: 15}),
    key: ({key}) => page.keyboard.press(key === 'Undo' || key === 'Select all' ? `ControlOrMeta+${key === 'Undo' ? 'z' : 'a'}` : key),
    paste: () => page.keyboard.press('ControlOrMeta+v'),
    back: () => page.goBack({waitUntil: 'commit', timeout: 3000}).catch(() => null),
    reopen: async () => {
      await page.goto('about:blank')
      await page.goto(app)
    },
    see_what_you_kept: () => {
      news = kept.length ? `Outside of the app you have:\n${kept.join('\n')}` : 'You haven’t saved anything outside of the app.'
    },
    airplane_mode: ({on}) => {
      isOffline = on
      return context.setOffline(on)
    },
    wait: ({seconds}) => sleep(Math.min(seconds, 60) * 1000),
    answer: async ({yes}) => {
      const {answer} = question ?? {}
      question = null
      await answer?.(yes)
    },
    choose_photos: async ({names}) => {
      const opened = chooser
      if (!opened) throw new Told('Nothing asks you for photos now.')
      const files = names.map(name => {
        const file = photos.find(photo => photo.name === name)
        if (!file) throw new Told(`There’s no photo called ${name}.`)
        return file.path
      })
      if (files.length > 1 && !opened.isMultiple()) throw new Told('Only one can be picked here.')
      chooser = null
      await opened.setFiles(files)
    },
  }

  /** Pictures of what is there now, and what the system itself shows over the app. */
  const look = async () => {
    // A question of the browser stops the page, and with it any picture.
    if (question) return {text: `${question.text} Use “answer”.`}
    const system = [
      news,
      isOffline && `Above the app, in the bar of the ${kind} itself, there’s the sign for airplane mode.`,
      chooser && `Your ${kind} shows your photos to pick from: ${photos.map(({name}) => name).join(', ')}. Use “choose_photos”, with no names to close it.`,
    ].filter(Boolean)
    news = null
    const picture = await page.screenshot({scale: 'css', caret: 'initial'})
    if (sees === 'picture') return {text: system.join('\n'), picture}
    const heard = await readAloud(page)
    places = heard.places
    return {text: [...system, heard.text || '(The screen is empty.)'].join('\n'), picture}
  }

  await page.goto(app)
  return {
    page, look, problems, kept, kind,
    /** Null if it worked, or what to tell the person. */
    act: async (what, details = {}) => {
      if (question && !['answer', 'wait'].includes(what)) return 'The question of the browser is still there, and has to be answered first.'
      try {
        // A tap that brings up a question of the browser ends only with the answer.
        const done = does[what](details)
        await Promise.race([done, new Promise(resolve => { onQuestion = resolve })])
        done?.catch?.(() => {})
        await sleep(700)
        return null
      } catch (error) {
        if (error instanceof Told) return error.message
        problems.push(`${what}: ${error.message.split('\n')[0]}`)
        return what === 'reopen' ? 'The browser says that it can’t open the page.' : null
      }
    },
    close: () => browser.close(),
  }
}
