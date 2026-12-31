// Guides through the steps, and tells the server whatever happens in here.
import {STEPS} from '/steps.mjs'

const [say, press, list, answers] = ['say', 'press', 'list', 'answers'].map(id => document.getElementById(id))
const page = Math.random().toString(36).slice(2, 7) // another one each time it's loaded
const state = JSON.parse(localStorage.getItem('state') ?? '{"next":0,"runs":[]}')
const save = () => localStorage.setItem('state', JSON.stringify(state))
const tell = (what, more = {}) => fetch('/log', {method: 'POST', keepalive: true, body: JSON.stringify({from: 'page', page, what, address: location.pathname + location.search + location.hash, seen: document.visibilityState, ...more})}).catch(() => {})
const isInstalled = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
/** Of which notification the address is. */
const arrivedAt = () => Number(/\/arrived(?:\/|\?n=)(\d+)/.exec(location.href)?.[1] ?? 0)

const database = () => new Promise((resolve, reject) => {
  const opening = indexedDB.open('tap-lab', 1)
  opening.onupgradeneeded = () => opening.result.createObjectStore('kept')
  opening.onsuccess = () => resolve(opening.result)
  opening.onerror = () => reject(opening.error)
})
const readShown = async () => {
  const opened = await database()
  const asked = opened.transaction('kept').objectStore('kept').get('shown')
  return new Promise(resolve => { asked.onsuccess = () => { opened.close(); resolve(asked.result) } })
}

let heard = null
const draw = () => {
  list.replaceChildren(...state.runs.map(({step, outcome, picture}) => Object.assign(document.createElement('li'), {textContent: `${STEPS[step].way}, ${STEPS[step].state}: ${outcome ?? '…'}${picture ? `. Picture: ${picture}` : ''}`})))
  const last = state.runs.at(-1)
  const asks = !!last?.outcome && STEPS[last.step].hasPicture && !last.picture && last.outcome !== 'no notification came'
  answers.replaceChildren(...(asks ? ['a white cross on blue', 'plain orange', 'I didn’t see'] : []).map(picture => Object.assign(document.createElement('button'), {textContent: picture, onclick: () => {
    last.picture = picture
    save()
    void tell('picture', {step: last.step, way: STEPS[last.step].way, picture})
    draw()
  }})))
  if (asks) {
    say.textContent = 'Which picture did that notification have?'
    press.hidden = true
    return
  }
  const step = STEPS[state.next]
  const waiting = state.runs.at(-1)?.outcome === null
  say.textContent = !step ? 'All done. Thank you!' : waiting ? 'Waiting for your tap on the notification.' : `Test ${state.next + 1} of ${STEPS.length}. ${step.say}`
  Object.assign(press, {hidden: !step, textContent: waiting ? 'No notification came' : 'Start', onclick: waiting ? () => finish('no notification came') : start})
}
const finish = outcome => {
  const run = state.runs.at(-1)
  if (!run || run.outcome !== null) return
  run.outcome = outcome
  state.next++
  save()
  void tell('outcome', {step: run.step, ...STEPS[run.step], say: undefined, outcome})
  draw()
}
const start = async () => {
  history.replaceState(null, '', '/')
  heard = null
  state.runs.push({step: state.next, at: Date.now(), outcome: null})
  save()
  draw()
  await fetch('/go', {method: 'POST', body: JSON.stringify({step: state.next})})
}
/** Once it's back: did the tap lead to the notification's address, or did the worker say so, or nothing? */
let looking = null
const look = why => {
  clearTimeout(looking)
  if (document.visibilityState !== 'visible' || state.runs.at(-1)?.outcome !== null) return
  looking = setTimeout(async () => {
    const run = state.runs.at(-1)
    const registration = await navigator.serviceWorker.getRegistration()
    const [there, shown, inCache, locks] = await Promise.all([registration.getNotifications().then(all => all.map(({tag, navigate}) => ({tag, navigate}))), readShown().catch(String), caches.match('/shown').then(kept => kept?.text()), navigator.locks.query().then(({held}) => held.length)])
    void tell('back', {why, step: run.step, there, shown, inCache, locks, heard, arrived: arrivedAt()})
    if (there.length) return void (say.textContent = 'The notification is still there. Please tap it (swipe down from the top).')
    if (!arrivedAt() && !heard && Date.now() - run.at < STEPS[run.step].waitsMs) return // came back before it was sent
    finish(arrivedAt() ? 'the address was opened' : heard ? 'the worker told the page' : 'came up, but led nowhere')
  }, 2500)
}

for (const type of ['visibilitychange', 'freeze', 'resume']) document.addEventListener(type, () => { void tell(type); look(type) })
for (const type of ['focus', 'blur', 'pageshow', 'pagehide', 'hashchange', 'popstate']) addEventListener(type, event => { void tell(type, {persisted: event.persisted}); look(type) })
self.navigation?.addEventListener('navigate', ({navigationType, destination}) => void tell('navigate', {navigationType, to: new URL(destination.url).pathname + new URL(destination.url).hash}))
self.launchQueue?.setConsumer(({targetURL}) => void tell('launched', {targetURL}))
navigator.serviceWorker.addEventListener('message', ({data}) => {
  heard = data
  void tell('message from the worker', {data})
  look('message')
})
void navigator.locks.request('page-is-here', {mode: 'shared'}, () => new Promise(() => {}))

const setUp = async () => {
  void tell('loaded', {agent: navigator.userAgent, isInstalled, type: performance.getEntriesByType('navigation')[0]?.type, permission: self.Notification?.permission})
  if (!isInstalled) return void (say.textContent = 'Share → Add to Home Screen → Add. Then open “Tap test” from the home screen.')
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  const subscribe = async () => {
    const key = await (await fetch('/key')).json()
    const subscribing = registration.pushManager.getSubscription().then(there => there ?? registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key}))
    const late = new Promise((_, reject) => { setTimeout(() => reject(new Error('The system’s push service doesn’t answer.')), 15_000) }) // as in the simulator, which has none
    const subscription = await Promise.race([subscribing, late])
    await fetch('/subscribe', {method: 'POST', body: JSON.stringify(subscription)})
    draw()
    look('loaded')
  }
  if (Notification.permission === 'granted') return subscribe()
  say.textContent = 'This app sends itself a few notifications. Nothing else leaves it.'
  Object.assign(press, {hidden: false, textContent: 'Allow notifications', onclick: async () => {
    const answer = await Notification.requestPermission()
    void tell('permission', {answer})
    if (answer === 'granted') await subscribe().catch(fail)
  }})
}
const fail = error => {
  void tell('failed', {why: String(error)})
  press.hidden = true
  say.textContent = `That didn’t work: ${error.message}`
}
setUp().catch(fail)
