/** As in public/sw/tap.js, which goes by it: this page knows the question. */
const TELLS = 'achat-tells-if-seen'

/**
 * Tells the service worker, after a tap on a notification, once this page has drawn something. `visibilityState` alone doesn't show that
 * it's on the screen: Chrome on Android sets that before Android brings the window up, and also if Android never does.
 */
export const tellIfSeen = () => {
  navigator.serviceWorker?.addEventListener('message', ({data, ports: [port]}: MessageEvent<{isSeen?: unknown} | null>) => {
    if (data?.isSeen !== true || !port) return
    port.postMessage('heard')
    const draw = () => requestAnimationFrame(() => requestAnimationFrame(() => { // the second comes once the first was drawn
      if (document.visibilityState === 'visible') port.postMessage('drawn')
      else draw()
    }))
    draw()
  })
  void navigator.locks?.request(TELLS, {mode: 'shared'}, () => new Promise(() => {})).catch(() => {}) // then the browser's word counts, as before
}
