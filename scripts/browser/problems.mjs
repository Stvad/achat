/**
 * WebKit reports some things as page errors even when the page handles them: a request cut off by going offline, which
 * scenarios do on purpose, and a call of its cache when the page is left or its storage process ends. If the service worker
 * made the request, that's two errors. Playwright takes all up to a colon for the name. The list of emoji is the one
 * file that's loaded without anyone asking. What nobody handles is named "Unhandled Promise Rejection".
 */
const isHandled = ({name, message}) => /access control checks/.test(message)
  || (name === 'FetchEvent.respondWith received an error' && message === 'TypeError: Load failed')
  || (name === 'Cannot load http' && /\/assets\/EmojiPicker-[^/]+\.js\.$/.test(message))
  || name === 'Cache API operation failed'

/** Every page of a scenario needs this: what it adds fails the scenario. */
export const notePageErrors = (page, problems) =>
  void page.on('pageerror', error => isHandled(error) || problems.push(`page error: ${error.message}`))
