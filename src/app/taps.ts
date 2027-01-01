// Taps on notifications while achat is open: goes where they lead, and tells the service worker (public/sw/tap.js) what came of it. That
// can't see it from outside. Chrome on Android calls a window visible before Android brings it up, and also if Android never does.
import {isSomebodyThere, noteOnceDrawn, onceDrawn} from './attendance'
import {goWhereTapped, isWhereTapped, type Tapped} from './route'

/** As in public/sw/tap.js, which goes by it: this page knows the question. */
const TELLS = 'achat-tells-if-seen'
/** After that the service worker doesn't listen any more, and nobody expects the tap to lead anywhere: a page can hear of it only when it
 *  wakes up, because somebody opened achat by hand. */
const UNTIL_MS = 20_000

/** `mayGo` if this is the window that the tap was for. `to` is missing if it leads nowhere in particular. */
interface Question extends Tapped { isSeen?: unknown; mayGo?: unknown; to?: Tapped; at?: unknown }

/** Whether that conversation is what the page shows. The address alone doesn't say that, such as while achat still starts. */
const isShown = ({openRoom, inThread}: Tapped) => {
  const {room, thread} = document.querySelector<HTMLElement>('[data-room]')?.dataset ?? {}
  return typeof openRoom !== 'string' || (room === openRoom && (typeof inThread !== 'string' || thread === inThread))
}

export const followNotificationTaps = () => {
  /** Of several quick taps, the last one says where to go. */
  let newest = 0
  navigator.serviceWorker?.addEventListener('message', ({data, ports: [port]}: MessageEvent<Question | null>) => {
    if (typeof data !== 'object' || !data) return
    const until = (typeof data.at === 'number' ? data.at : Date.now()) + UNTIL_MS
    const isOver = () => Date.now() >= until // `performance.now` can stand still while a phone sleeps
    if (isOver()) return
    if (data.isSeen !== true || !port) {
      if (typeof data.openRoom !== 'string') return
      newest++
      noteOnceDrawn()
      return goWhereTapped(data)
    }
    const {to = {}, mayGo} = data
    const mine = mayGo === true ? ++newest : null
    if (mine !== null) noteOnceDrawn()
    port.postMessage('heard')
    let [hasDrawn, isOnWay] = [false, false]
    const look = () => {
      if (isOver()) return
      if (document.visibilityState === 'visible') {
        if (!hasDrawn) {
          hasDrawn = true
          if (!isSomebodyThere()) port.postMessage('nobody') // for a push: what it's about has to be announced, though achat is on the screen
          port.postMessage('drawn')
          if (!isWhereTapped(to)) {
            port.postMessage('elsewhere')
            if (mine === newest) goWhereTapped(to)
          }
        }
        if (isWhereTapped(to)) {
          if (!isOnWay) port.postMessage('onWay')
          isOnWay = true
          if (isShown(to)) return port.postMessage('there')
        }
      }
      onceDrawn(look)
    }
    onceDrawn(look)
  })
  void navigator.locks?.request(TELLS, {mode: 'shared'}, () => new Promise(() => {})).catch(() => {}) // then the browser's word counts, as before
}
