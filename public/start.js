// Helps when achat's own script doesn't start, because then nothing else can. In the seconds of a deploy, a browser
// can get the page of one version and ask for a file that only the other has. Until the server said that a file is
// missing, browsers also kept achat's page as that file, for good, so that loading the page again didn't help.
//
// The connection can also go before the script comes, or the browser can lose what was kept of it.
//
// Always the newest: this address never changes, and no browser may keep it (public/_headers). The service worker keeps a copy for
// when there's no connection.
{
  const ONCE = 'achat.loaded-again'
  const PAUSE_MS = 2000
  const MOST_TRIES = 10
  const ANSWER_MS = 10_000
  const root = document.getElementById('root')
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  /** Null if that fails, or takes for ever, as a request on a phone in a tunnel can. */
  const soon = work => Promise.race([work.catch(() => null), wait(ANSWER_MS).then(() => null)])
  /** Null in a browser that keeps nothing for a page. */
  const storage = (() => {
    try {
      return sessionStorage
    } catch {
      return null
    }
  })()

  /** `cache`: `reload` goes past what the browser has, and replaces that. */
  const isRight = async (path, cache) => {
    const response = await fetch(path, {cache}).catch(() => null)
    return !!response?.ok && !response.headers.get('content-type')?.startsWith('text/html')
  }
  /** Whether the service worker has a version that it opens without a connection. This page can be a newer one, of which not all has come. */
  const isKept = async () => !!await (await caches.match('/', {cacheName: 'achat-shell-v1'}))?.text()
  /** How often in a row the server couldn't be asked. A single request can get lost. */
  let unanswered = 0
  /** Whether achat may start if the page is loaded again: all that the newest one begins with can be loaded now, or there's no connection, but a version that's kept. */
  const mayStart = async () => {
    const page = await soon(fetch('/', {cache: 'no-store'}).then(response => response.text()))
    unanswered = page === null ? unanswered + 1 : 0
    if (page === null) return unanswered > 1 && await soon(isKept())
    const paths = [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, path]) => path)
    const right = await Promise.all(paths.map(async path => await isRight(path, 'force-cache') || isRight(path, 'reload')))
    return right.length > 0 && right.every(Boolean)
  }

  const say = () => {
    const [box, words, button] = ['main', 'p', 'button'].map(name => document.createElement(name))
    box.className = 'gate'
    words.textContent = 'achat didn’t start. Maybe the connection broke off, or a new version is just coming in.'
    button.className = 'primary'
    button.textContent = 'Try again'
    button.onclick = () => {
      storage?.removeItem(ONCE)
      location.reload()
    }
    box.append(words, button)
    root.append(box)
  }

  const look = async () => {
    if ('runs' in root.dataset) return storage?.removeItem(ONCE)
    // Only once by itself, or it could go on for ever.
    if (storage && !storage.getItem(ONCE)) for (let tries = 0; tries < MOST_TRIES; tries++) {
      if (await mayStart()) {
        storage.setItem(ONCE, 'yes')
        return location.reload()
      }
      await wait(PAUSE_MS)
    }
    say()
  }
  // The page counts as loaded only once achat's script has run, or couldn't.
  if (document.readyState === 'complete') void look().catch(say)
  else addEventListener('load', () => void look().catch(say))
}
