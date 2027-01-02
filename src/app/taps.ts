// Taps on notifications while achat is open: goes where they lead, and tells the service worker (public/sw/tap.js) what came of it. That
// can't see it from outside. Chrome on Android calls a window visible before Android brings it up, and also if Android never does.
import {noteOnceDrawn, onceDrawn} from './attendance'
import {openPlacesNow} from './openPlaces'
import {goWhereTapped, isWhereTapped, type Tapped} from './route'

/** As in public/sw/tap.js, which goes by it: this page knows the question. */
const TELLS = 'achat-tells-if-seen'
/** After that the service worker doesn't listen any more, and nobody expects the tap to lead anywhere: a page can hear of it only when it
 *  wakes up, because somebody opened achat by hand. */
const UNTIL_MS = 20_000

/** `mayGo` if this is the window that the tap was for. `to` is missing if it leads nowhere in particular. `saysOpen` for a push instead of a tap: what it's
 *  about has to be announced, unless it's in a conversation that's open in front of somebody. */
interface Question extends Tapped { isSeen?: unknown; mayGo?: unknown; to?: Tapped; saysOpen?: unknown }

/** Whether that conversation is what the page shows. The address alone doesn't say that, such as while achat still starts. */
const isShown = ({openRoom, inThread}: Tapped) => {
  const {room, thread} = document.querySelector<HTMLElement>('[data-room]')?.dataset ?? {}
  return typeof openRoom !== 'string' || (room === openRoom && (typeof inThread !== 'string' || thread === inThread))
}

export const followNotificationTaps = () => {
  /** Of several quick taps, the last one says where to go. */
  let newest = 0
  /** When this page began, and with which address. */
  const [beganAt, beganWith] = [Date.now(), location.hash]
  let followed: unknown
  /** The service worker says twice where a tap leads, in case the page misses the first. The address can't tell whether it did: it may have shown that
   *  room before. A window that the tap opened began with the address, until another tap leads elsewhere. */
  const hasFollowed = (to: Tapped) => typeof to.at === 'number' && (to.at === followed || (followed === undefined && beganAt >= to.at && to.address === `/${beganWith}`))
  /** Once for each tap: a second time would take the cursor from somebody who has begun to write. */
  const follow = (to: Tapped) => {
    if (hasFollowed(to)) return
    followed = to.at
    goWhereTapped(to)
  }
  navigator.serviceWorker?.addEventListener('message', ({data, ports: [port]}: MessageEvent<Question | null>) => {
    if (typeof data !== 'object' || !data) return
    const until = (typeof data.at === 'number' ? data.at : Date.now()) + UNTIL_MS
    const isOver = () => Date.now() >= until // `performance.now` can stand still while a phone sleeps
    if (isOver()) return
    if (data.isSeen !== true || !port) {
      if (typeof data.openRoom !== 'string') return
      newest++
      noteOnceDrawn()
      return follow(data)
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
          const open = openPlacesNow()
          if (!open) port.postMessage('nobody')
          else if (data.saysOpen === true) port.postMessage({open})
          port.postMessage('drawn')
          const isMissed = mine !== null && typeof to.at === 'number' && !hasFollowed(to)
          if (isMissed || !isWhereTapped(to)) {
            port.postMessage('elsewhere')
            if (mine === newest) follow(to)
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
